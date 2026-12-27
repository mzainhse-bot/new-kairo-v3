import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Timestamp,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  PORTAL_MODULES,
  type HseRecord,
  type Permit,
  type PortalEntry,
} from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  CACHE_TTL,
  cachedFetch,
  isQuotaCircuitOpen,
  isQuotaError,
  peekCache,
  recordNetworkQuery,
  setCacheEntry,
  tripQuotaCircuit,
} from './readOptimizer';
import { USE_SUPABASE } from './supabaseClient';
import { sbGetDoc, sbUpsertDoc } from './supabaseAdapter';

export interface UserProfileDoc {
  uid: string;
  displayName: string;
  email: string;
  phone: string;
  photoURL: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SaveProfileInput {
  displayName: string;
  email: string;
  phone: string;
  photoURL: string;
}

export const MAX_PROFILE_PHOTO_CHARS = 65_000;

export function isValidProfilePhotoUrl(val: string): boolean {
  const clean = val.trim();
  if (clean === '') return true;
  if (/^https?:\/\//i.test(clean) && clean.length <= 2048) return true;
  if (
    /^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(clean) &&
    clean.length <= MAX_PROFILE_PHOTO_CHARS
  ) {
    return true;
  }
  return false;
}

/**
 * Resizes and compresses a user-selected avatar image in-browser to JPEG
 * strictly under Firestore's 65KB data URL validation limit.
 */
export function compressAvatarToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('يرجى اختيار ملف صورة صالح (JPG / PNG / WebP).'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذّر قراءة ملف الصورة.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('تعذّر معالجة الصورة المختارة.'));
      img.onload = () => {
        const maxSide = 220;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('المتصفح لا يدعم ضغط الصور محلياً.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const qualities = [0.82, 0.7, 0.56, 0.42];
        for (const q of qualities) {
          const dataUrl = canvas.toDataURL('image/jpeg', q);
          if (dataUrl.length <= MAX_PROFILE_PHOTO_CHARS) {
            resolve(dataUrl);
            return;
          }
        }
        reject(new Error('حجم الصورة كبير جداً بعد الضغط. جرّب صورة أصغر.'));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export async function loadMyUserProfile(user: User, forceRefresh = false): Promise<UserProfileDoc | null> {
  const cacheKey = `userProfile:${user.uid}:v1`;
  if (!USE_SUPABASE && !forceRefresh && isQuotaCircuitOpen()) {
    return peekCache<UserProfileDoc | null>(cacheKey);
  }
  try {
    const res = await cachedFetch<UserProfileDoc | null>(
      cacheKey,
      CACHE_TTL.USERS_ROLES_MS,
      async () => {
        if (USE_SUPABASE) {
          const sbDoc = await sbGetDoc('userProfiles', user.uid, {
            forceRefresh,
            useCache: false,
          });
          if (!sbDoc) return null;
          const data = sbDoc.data as Partial<UserProfileDoc>;
          return {
            uid: user.uid,
            displayName: typeof data.displayName === 'string' ? data.displayName : (user.displayName || ''),
            email: typeof data.email === 'string' ? data.email : (user.email || ''),
            phone: typeof data.phone === 'string' ? data.phone : '',
            photoURL: typeof data.photoURL === 'string' ? data.photoURL : '',
            createdAt: data.createdAt ?? null,
            updatedAt: data.updatedAt ?? null,
          };
        }
        const snap = await getDoc(doc(db, 'userProfiles', user.uid));
        recordNetworkQuery(1, false, `userProfiles/${user.uid}`, 'getDoc');
        if (!snap.exists()) return null;
        const data = snap.data() as Partial<UserProfileDoc>;
        return {
          uid: user.uid,
          displayName: typeof data.displayName === 'string' ? data.displayName : (user.displayName || ''),
          email: typeof data.email === 'string' ? data.email : (user.email || ''),
          phone: typeof data.phone === 'string' ? data.phone : '',
          photoURL: typeof data.photoURL === 'string' ? data.photoURL : '',
          createdAt: data.createdAt ?? null,
          updatedAt: data.updatedAt ?? null,
        };
      },
      {
        forceRefresh,
        persistLocal: true,
        shouldCache: () => USE_SUPABASE || !isQuotaCircuitOpen(),
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return res.data;
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
    }
    return peekCache<UserProfileDoc | null>(cacheKey);
  }
}

/**
 * Self-service save strictly limited to allowed personal fields (`displayName`,
 * `email`, `phone`, `photoURL`, `updatedAt`). Never writes role/permission fields.
 */
export async function saveMyUserProfile(
  user: User,
  input: SaveProfileInput,
): Promise<UserProfileDoc> {
  const displayName = input.displayName.trim().slice(0, 120);
  const email = input.email.trim().slice(0, 160);
  const phone = input.phone.trim().slice(0, 30);
  const photoURL = input.photoURL.trim();

  if (!displayName) {
    throw new Error('يرجى إدخال الاسم الكامل.');
  }
  if (!isValidProfilePhotoUrl(photoURL)) {
    throw new Error('رابط أو حجم الصورة غير صالح (يجب أن يكون JPG/WebP مصغراً أو رابط https).');
  }

  const ref = doc(db, 'userProfiles', user.uid);
  const cacheKey = `userProfile:${user.uid}:v1`;
  try {
    const cachedExisting = peekCache<UserProfileDoc | null>(cacheKey);
    const savedDoc: UserProfileDoc = {
      uid: user.uid,
      displayName,
      email,
      phone,
      photoURL,
      createdAt: cachedExisting?.createdAt ?? null,
      updatedAt: cachedExisting?.updatedAt ?? null,
    };
    if (USE_SUPABASE) {
      await sbUpsertDoc(
        'userProfiles',
        user.uid,
        {
          uid: user.uid,
          displayName,
          email,
          phone,
          photoURL,
          updatedAt: new Date().toISOString(),
        },
        user.uid,
      );
      setCacheEntry(cacheKey, savedDoc, CACHE_TTL.USERS_ROLES_MS, true);
      return savedDoc;
    }
    if (cachedExisting) {
      await updateDoc(ref, {
        displayName,
        email,
        phone,
        photoURL,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        ref,
        {
          uid: user.uid,
          displayName,
          email,
          phone,
          photoURL,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }
    setCacheEntry(cacheKey, savedDoc, CACHE_TTL.USERS_ROLES_MS, true);
    return savedDoc;
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
    }
    handleFirestoreError(err, OperationType.WRITE, `userProfiles/${user.uid}`);
  }
}

export function formatRelativeTimeAr(dateValue: Date | string | null | undefined, nowMs = Date.now()): string {
  if (!dateValue) return '—';
  const parsed = dateValue instanceof Date ? dateValue : new Date(dateValue);
  const ts = parsed.getTime();
  if (!Number.isFinite(ts)) return '—';

  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'الآن';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return diffMin === 1 ? 'قبل دقيقة' : `قبل ${diffMin} دقيقة`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    if (diffHr === 1) return 'قبل ساعة';
    if (diffHr === 2) return 'قبل ساعتين';
    return `قبل ${diffHr} ساعات`;
  }
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'أمس';
  if (diffDays === 2) return 'قبل يومين';
  if (diffDays < 30) return `قبل ${diffDays} أيام`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths === 1) return 'قبل شهر';
  return `قبل ${diffMonths} أشهر`;
}

export interface ActivityTimelineItem {
  id: string;
  kind: 'permit' | 'training' | 'safety' | 'record';
  title: string;
  moduleLabel: string;
  date: Date;
  reference?: string;
}

export interface MonthlyActivityPoint {
  monthKey: string;
  label: string;
  count: number;
  milestone?: string;
}

export interface UserActivityAnalytics {
  activityPoints: number;
  permitsCount: number;
  trainingCount: number;
  safetyReportsCount: number;
  monthlySeries: MonthlyActivityPoint[];
  growthPercent: number | null;
  timeline: ActivityTimelineItem[];
}

function toSafeDate(tsOrStr: Timestamp | string | null | undefined): Date | null {
  if (!tsOrStr) return null;
  if (typeof tsOrStr === 'string') {
    const d = new Date(tsOrStr);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof tsOrStr === 'object' && 'toDate' in tsOrStr && typeof tsOrStr.toDate === 'function') {
    const d = tsOrStr.toDate();
    return Number.isFinite(d.getTime()) ? d : null;
  }
  return null;
}

function formatMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabelAr(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1, 1);
  return new Intl.DateTimeFormat('ar-EG', { month: 'short', year: '2-digit' }).format(d);
}

const SAFETY_MODULES = new Set([
  'observation',
  'near_miss',
  'ncr',
  'accident',
  'first_aid',
  'contractor_violation',
  'employee_violation',
  'scaffolds',
  'power_tools',
  'heavy_equipment',
  'lifting_equipment',
  'lifting_accessories',
  'safety_harness',
  'vehicles',
  'electric_panels',
  'fire_extinguishers',
  'store_inspection',
]);

export function computeUserActivityAnalytics(
  uid: string,
  joinDate: Date | null,
  sources: {
    permits: Permit[];
    records: HseRecord[];
    portalEntries: PortalEntry[];
  },
  now: Date = new Date(),
): UserActivityAnalytics {
  const myPermits = sources.permits.filter((p) => p.createdBy === uid);
  const myRecords = sources.records.filter((r) => r.createdBy === uid);
  const myPortalEntries = sources.portalEntries.filter((e) => e.createdBy === uid);

  const trainingRecords = myRecords.filter((r) => r.kind === 'training');
  const trainingPortal = myPortalEntries.filter(
    (e) => e.module === 'induction' || e.module === 'weekly',
  );
  const safetyPortal = myPortalEntries.filter((e) => SAFETY_MODULES.has(e.module));
  const incidentRecords = myRecords.filter((r) => r.kind === 'incident');

  const permitsCount = myPermits.length;
  const trainingCount = trainingRecords.length + trainingPortal.length;
  const safetyReportsCount = safetyPortal.length + incidentRecords.length;
  const activityPoints = myPermits.length + myRecords.length + myPortalEntries.length;

  const timeline: ActivityTimelineItem[] = [];
  for (const p of myPermits) {
    const dt = toSafeDate(p.createdAt) || toSafeDate(p.date) || now;
    timeline.push({
      id: `permit-${p.id}`,
      kind: 'permit',
      title: `تصريح عمل: ${p.permitNo} — ${p.zone}`,
      moduleLabel: 'تصاريح العمل (PTW)',
      date: dt,
      reference: p.permitNo,
    });
  }
  for (const r of myRecords) {
    const dt = toSafeDate(r.createdAt) || toSafeDate(r.date) || now;
    timeline.push({
      id: `record-${r.id}`,
      kind: r.kind === 'training' ? 'training' : r.kind === 'incident' ? 'safety' : 'record',
      title: `${r.title}${r.workerName ? ` — ${r.workerName}` : ''}`,
      moduleLabel:
        r.kind === 'training' ? 'التدريب' : r.kind === 'incident' ? 'حادث / مخالفة' : 'سجل سلامة / PPE',
      date: dt,
    });
  }
  for (const e of myPortalEntries) {
    const dt = toSafeDate(e.createdAt) || toSafeDate(e.date) || now;
    const modMeta = PORTAL_MODULES[e.module];
    timeline.push({
      id: `portal-${e.id}`,
      kind:
        e.module === 'induction' || e.module === 'weekly'
          ? 'training'
          : SAFETY_MODULES.has(e.module)
            ? 'safety'
            : 'record',
      title: e.title,
      moduleLabel: modMeta ? modMeta.titleAr : e.module,
      date: dt,
      reference: e.reference,
    });
  }
  timeline.sort((a, b) => b.date.getTime() - a.date.getTime());

  // Build monthly series from join date (or earliest real activity) up to current month
  const monthBuckets = new Map<string, number>();
  let earliestDate = joinDate && Number.isFinite(joinDate.getTime()) ? new Date(joinDate) : new Date(now);
  for (const item of timeline) {
    if (item.date < earliestDate) earliestDate = new Date(item.date);
    const key = formatMonthKey(item.date);
    monthBuckets.set(key, (monthBuckets.get(key) || 0) + 1);
  }

  const allMonths: string[] = [];
  const cursor = new Date(earliestDate.getFullYear(), earliestDate.getMonth(), 1);
  const endMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  while (cursor <= endMonth) {
    allMonths.push(formatMonthKey(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }
  const visibleMonths = allMonths.length > 12 ? allMonths.slice(-12) : allMonths;

  const monthlySeries: MonthlyActivityPoint[] = visibleMonths.map((monthKey) => ({
    monthKey,
    label: formatMonthLabelAr(monthKey),
    count: monthBuckets.get(monthKey) || 0,
  }));

  // Real data-driven milestone pins only
  if (monthlySeries.length > 0) {
    monthlySeries[0].milestone = 'البداية والانضمام';
  }
  const firstTrainingItem = [...timeline].reverse().find((i) => i.kind === 'training');
  if (firstTrainingItem) {
    const k = formatMonthKey(firstTrainingItem.date);
    const slot = monthlySeries.find((m) => m.monthKey === k);
    if (slot && !slot.milestone) slot.milestone = 'إتمام تدريبات';
  }
  const peakPoint = monthlySeries.reduce<MonthlyActivityPoint | null>(
    (best, cur) => (cur.count > 0 && (!best || cur.count > best.count) ? cur : best),
    null,
  );
  if (peakPoint && peakPoint.count > 0) {
    peakPoint.milestone = peakPoint.milestone ? `${peakPoint.milestone} · أعلى نشاط` : 'أعلى شهر نشاط';
  }

  // Honest growth % comparing latest month to first month (null if baseline == 0 or <2 months)
  let growthPercent: number | null = null;
  if (monthlySeries.length >= 2) {
    const firstVal = monthlySeries[0].count;
    const lastVal = monthlySeries[monthlySeries.length - 1].count;
    if (firstVal > 0) {
      growthPercent = Math.round(((lastVal - firstVal) / firstVal) * 100);
    }
  }

  return {
    activityPoints,
    permitsCount,
    trainingCount,
    safetyReportsCount,
    monthlySeries,
    growthPercent,
    timeline: timeline.slice(0, 15),
  };
}
