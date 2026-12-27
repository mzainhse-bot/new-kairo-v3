import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type { NavViewId, PortalModuleId } from '../types';
import type { AppUserRole } from './authErrors';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { READ_ONLY_RECONNECTION_MODE } from './legacyFirebase';
import {
  CACHE_TTL,
  cachedFetch,
  isQuotaError,
  recordNetworkQuery,
  tripQuotaCircuit,
} from './readOptimizer';
import { USE_SUPABASE } from './supabaseClient';
import { sbGetCollection, sbUpsertDoc } from './supabaseAdapter';

export const CAIRO_TIMEZONE = 'Africa/Cairo';

export type ActivityEntityType =
  | 'permit'
  | 'observation'
  | 'near_miss'
  | 'violation'
  | 'ncr'
  | 'training'
  | 'worker'
  | 'other';

export type ActivityAction = 'create' | 'update' | 'delete' | 'status_change';

export interface ActivityLogEntry {
  id: string;
  actorUid: string;
  actorName: string;
  actorEmail?: string;
  actorRole: 'ADMIN' | 'SUPERVISOR' | 'MEDICAL' | 'EMPLOYEE';
  action: ActivityAction;
  entityType: ActivityEntityType;
  entityId: string;
  entityCode?: string;
  summary: string;
  count: number;
  targetView?: NavViewId;
  dateKey: string;
  createdAt?: Timestamp | null;
  createdAtDate: Date | null;
}

export const ACTIVITY_TYPE_META: Record<
  ActivityEntityType,
  { labelAr: string; shortPlural: string; badgeCls: string }
> = {
  permit: {
    labelAr: 'تصاريح',
    shortPlural: 'تصاريح',
    badgeCls: 'bg-sky-500/15 text-sky-300 border-sky-400/30',
  },
  observation: {
    labelAr: 'ملاحظات سلامة',
    shortPlural: 'ملاحظات',
    badgeCls: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/30',
  },
  near_miss: {
    labelAr: 'Near Miss',
    shortPlural: 'Near Miss',
    badgeCls: 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30',
  },
  violation: {
    labelAr: 'مخالفات مقاولين',
    shortPlural: 'مخالفات',
    badgeCls: 'bg-rose-500/15 text-rose-300 border-rose-400/30',
  },
  ncr: {
    labelAr: 'تقارير NCR',
    shortPlural: 'NCR',
    badgeCls: 'bg-amber-500/15 text-amber-300 border-amber-400/30',
  },
  training: {
    labelAr: 'تدريبات',
    shortPlural: 'تدريبات',
    badgeCls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
  },
  worker: {
    labelAr: 'عمال',
    shortPlural: 'عمال',
    badgeCls: 'bg-purple-500/15 text-purple-300 border-purple-400/30',
  },
  other: {
    labelAr: 'عمليات أخرى',
    shortPlural: 'أخرى',
    badgeCls: 'bg-white/10 text-slate-300 border-white/15',
  },
};

export const ACTIVITY_ACTION_LABELS: Record<ActivityAction, string> = {
  create: 'إضافة',
  update: 'تعديل',
  delete: 'حذف',
  status_change: 'تغيير حالة',
};

export const ACTIVITY_FILTER_OPTIONS: Array<{
  id: 'all' | ActivityEntityType;
  label: string;
}> = [
  { id: 'all', label: 'الكل' },
  { id: 'permit', label: 'تصاريح' },
  { id: 'observation', label: 'ملاحظات سلامة' },
  { id: 'near_miss', label: 'Near Miss' },
  { id: 'violation', label: 'مخالفات مقاولين' },
  { id: 'ncr', label: 'تقارير NCR' },
  { id: 'training', label: 'تدريبات' },
  { id: 'worker', label: 'عمال' },
];

export function mapPortalModuleToActivityType(module: PortalModuleId): ActivityEntityType {
  if (module === 'observation') return 'observation';
  if (module === 'near_miss') return 'near_miss';
  if (module === 'contractor_violation' || module === 'employee_violation') return 'violation';
  if (module === 'ncr') return 'ncr';
  if (module === 'induction' || module === 'weekly') return 'training';
  return 'other';
}

/**
 * Returns YYYY-MM-DD in Africa/Cairo timezone.
 */
export function getCairoDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CAIRO_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value || '1970';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

/**
 * Computes exact UTC Date corresponding to 00:00:00.000 of today in Africa/Cairo,
 * accurately respecting Egypt DST transitions without hardcoded UTC+2 assumptions.
 */
export function getStartOfTodayCairo(now: Date = new Date()): Date {
  const key = getCairoDateKey(now);
  const [y, m, d] = key.split('-').map(Number);
  // Start with UTC midnight of that calendar date and measure Cairo's rendered local wall-clock time
  const probeUtc = Date.UTC(y, m - 1, d, 0, 0, 0, 0);
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: CAIRO_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = dtf.formatToParts(new Date(probeUtc));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || '0');
  const cairoHour = get('hour') === 24 ? 0 : get('hour');
  const renderedAsUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    cairoHour,
    get('minute'),
    get('second'),
    0,
  );
  const offsetMs = renderedAsUtc - probeUtc;
  return new Date(probeUtc - offsetMs);
}

export function formatCairoDateLabelAr(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: CAIRO_TIMEZONE,
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date);
  } catch {
    return getCairoDateKey(date);
  }
}

export function formatCairoTimeExactAr(date: Date | null): string {
  if (!date || Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: CAIRO_TIMEZONE,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  } catch {
    return date.toTimeString().slice(0, 5);
  }
}

export interface LogActivityInput {
  action: ActivityAction;
  entityType: ActivityEntityType;
  entityId: string;
  entityCode?: string;
  summary: string;
  count?: number;
  targetView?: NavViewId;
  actorRole?: AppUserRole;
}

/**
 * Lightweight, non-blocking audit log writer for RMED V3.
 * Never writes while READ_ONLY_RECONNECTION_MODE is true and never throws to interrupt parent saves.
 */
export async function logActivityEvent(input: LogActivityInput): Promise<void> {
  if (READ_ONLY_RECONNECTION_MODE) return;
  const user = auth.currentUser;
  if (!user) return;

  const actorRole: ActivityLogEntry['actorRole'] =
    input.actorRole === 'SUPERVISOR' ||
    input.actorRole === 'MEDICAL' ||
    input.actorRole === 'EMPLOYEE'
      ? input.actorRole
      : 'ADMIN';

  const now = new Date();
  const id = `act-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const safeCount = Math.min(10_000, Math.max(1, Math.round(input.count ?? 1)));
  const safeSummary = input.summary.trim().slice(0, 300) || 'تحديث سجل في النظام';
  const safeName = (user.displayName || user.email?.split('@')[0] || 'مستخدم النظام').trim().slice(0, 120);

  const payload: Record<string, unknown> = {
    actorUid: user.uid,
    actorName: safeName,
    actorRole,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId.slice(0, 80),
    summary: safeSummary,
    count: safeCount,
    dateKey: getCairoDateKey(now),
    createdAt: serverTimestamp(),
  };

  if (user.email) {
    payload.actorEmail = user.email.slice(0, 160);
  }
  if (input.entityCode) {
    payload.entityCode = input.entityCode.slice(0, 64);
  }
  if (input.targetView) {
    payload.targetView = input.targetView.slice(0, 40);
  }

  try {
    if (USE_SUPABASE) {
      await sbUpsertDoc(
        'activityLogs',
        id,
        {
          ...payload,
          createdAt: now.toISOString(),
        },
        user.uid,
      );
      return;
    }
    await setDoc(doc(db, 'activityLogs', id), payload);
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
    }
    // Non-blocking audit log: ignore errors so main write flow succeeds safely
  }
}

function mapDocToEntry(id: string, raw: Record<string, unknown>): ActivityLogEntry {
  const ts = raw.createdAt instanceof Timestamp ? raw.createdAt : null;
  let createdAtDate: Date | null = ts ? ts.toDate() : null;
  if (!createdAtDate && typeof raw.createdAt === 'string') {
    const d = new Date(raw.createdAt);
    if (Number.isFinite(d.getTime())) createdAtDate = d;
  }
  const entityType = (
    typeof raw.entityType === 'string' && raw.entityType in ACTIVITY_TYPE_META
      ? raw.entityType
      : 'other'
  ) as ActivityEntityType;
  const action = (
    raw.action === 'update' || raw.action === 'delete' || raw.action === 'status_change'
      ? raw.action
      : 'create'
  ) as ActivityAction;
  const role = (
    raw.actorRole === 'SUPERVISOR' || raw.actorRole === 'MEDICAL' || raw.actorRole === 'EMPLOYEE'
      ? raw.actorRole
      : 'ADMIN'
  ) as ActivityLogEntry['actorRole'];

  return {
    id,
    actorUid: typeof raw.actorUid === 'string' ? raw.actorUid : '',
    actorName: typeof raw.actorName === 'string' ? raw.actorName : 'مستخدم',
    actorEmail: typeof raw.actorEmail === 'string' ? raw.actorEmail : undefined,
    actorRole: role,
    action,
    entityType,
    entityId: typeof raw.entityId === 'string' ? raw.entityId : id,
    entityCode: typeof raw.entityCode === 'string' ? raw.entityCode : undefined,
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    count: typeof raw.count === 'number' && Number.isFinite(raw.count) ? Math.max(1, Math.round(raw.count)) : 1,
    targetView: typeof raw.targetView === 'string' ? (raw.targetView as NavViewId) : undefined,
    dateKey: typeof raw.dateKey === 'string' ? raw.dateKey : '',
    createdAt: ts,
    createdAtDate,
  };
}

function buildTodayQuery(now: Date = new Date()) {
  const startOfToday = getStartOfTodayCairo(now);
  return query(
    collection(db, 'activityLogs'),
    where('createdAt', '>=', Timestamp.fromDate(startOfToday)),
    orderBy('createdAt', 'desc'),
    limit(25),
  );
}

/**
 * Fetches ONLY today's activity logs (from 00:00:00 Africa/Cairo onwards) from V3 Firestore.
 */
export async function loadTodayActivityLogs(
  now: Date = new Date(),
  forceRefresh = false,
): Promise<ActivityLogEntry[]> {
  const todayKey = getCairoDateKey(now);
  try {
    const result = await cachedFetch<ActivityLogEntry[]>(
      `activity:today:${todayKey}:v1`,
      CACHE_TTL.ACTIVITY_TODAY_MS,
      async () => {
        if (USE_SUPABASE) {
          const sbRows = await sbGetCollection('activityLogs', {
            limit: 200,
            forceRefresh,
            useCache: false,
          });
          return sbRows
            .map((d) => mapDocToEntry(d.id, d.data))
            .filter((e) => !e.dateKey || e.dateKey === todayKey)
            .sort((a, b) => (b.createdAtDate?.getTime() || 0) - (a.createdAtDate?.getTime() || 0))
            .slice(0, 25);
        }
        const snap = await getDocs(buildTodayQuery(now));
        recordNetworkQuery(Math.max(1, snap.docs.length), false, 'activityLogs', 'getDocs');
        return snap.docs
          .map((d) => mapDocToEntry(d.id, d.data() as Record<string, unknown>))
          .filter((e) => !e.dateKey || e.dateKey === todayKey);
      },
      {
        forceRefresh,
        persistLocal: true,
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return result.data.map((e) => ({
      ...e,
      createdAtDate:
        e.createdAtDate instanceof Date
          ? e.createdAtDate
          : typeof e.createdAtDate === 'string'
            ? new Date(e.createdAtDate)
            : null,
    }));
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
    }
    if (USE_SUPABASE) return [];
    handleFirestoreError(err, OperationType.LIST, 'activityLogs');
  }
}

/**
 * One-shot 30-min cached reader (replaces legacy onSnapshot listener to eliminate live read waste).
 */
export function subscribeTodayActivityLogs(
  onData: (entries: ActivityLogEntry[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  let cancelled = false;
  void loadTodayActivityLogs(new Date(), false)
    .then((rows) => {
      if (!cancelled) onData(rows);
    })
    .catch((err) => {
      if (!cancelled) onError?.(err);
    });
  return () => {
    cancelled = true;
  };
}

export interface UserDailyContribution {
  actorUid: string;
  actorName: string;
  actorRole: ActivityLogEntry['actorRole'];
  totalCount: number;
  byType: Partial<Record<ActivityEntityType, number>>;
  summaryLine: string;
  lastActivityAt: Date | null;
}

export interface TodayActivityStats {
  totalOperations: number;
  activeUsersCount: number;
  topType: { type: ActivityEntityType; label: string; count: number } | null;
  lastActivityAt: Date | null;
  userBreakdown: UserDailyContribution[];
}

export function computeTodayActivityStats(entries: ActivityLogEntry[]): TodayActivityStats {
  let totalOperations = 0;
  let lastActivityAt: Date | null = null;
  const typeTotals = new Map<ActivityEntityType, number>();
  const userMap = new Map<
    string,
    {
      actorUid: string;
      actorName: string;
      actorRole: ActivityLogEntry['actorRole'];
      totalCount: number;
      byType: Partial<Record<ActivityEntityType, number>>;
      lastActivityAt: Date | null;
    }
  >();

  for (const e of entries) {
    totalOperations += e.count;
    typeTotals.set(e.entityType, (typeTotals.get(e.entityType) || 0) + e.count);

    if (e.createdAtDate && (!lastActivityAt || e.createdAtDate.getTime() > lastActivityAt.getTime())) {
      lastActivityAt = e.createdAtDate;
    }

    const existing = userMap.get(e.actorUid) || {
      actorUid: e.actorUid,
      actorName: e.actorName,
      actorRole: e.actorRole,
      totalCount: 0,
      byType: {},
      lastActivityAt: null,
    };
    existing.totalCount += e.count;
    existing.byType[e.entityType] = (existing.byType[e.entityType] || 0) + e.count;
    if (
      e.createdAtDate &&
      (!existing.lastActivityAt || e.createdAtDate.getTime() > existing.lastActivityAt.getTime())
    ) {
      existing.lastActivityAt = e.createdAtDate;
    }
    userMap.set(e.actorUid, existing);
  }

  let topType: TodayActivityStats['topType'] = null;
  for (const [type, count] of typeTotals.entries()) {
    if (!topType || count > topType.count) {
      topType = {
        type,
        label: ACTIVITY_TYPE_META[type].labelAr,
        count,
      };
    }
  }

  const userBreakdown: UserDailyContribution[] = Array.from(userMap.values())
    .sort((a, b) => b.totalCount - a.totalCount)
    .map((u) => {
      const parts = (Object.entries(u.byType) as Array<[ActivityEntityType, number]>)
        .filter(([, cnt]) => cnt > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([type, cnt]) => `${cnt} ${ACTIVITY_TYPE_META[type].shortPlural}`);
      return {
        ...u,
        summaryLine: parts.join(' • '),
      };
    });

  return {
    totalOperations,
    activeUsersCount: userMap.size,
    topType,
    lastActivityAt,
    userBreakdown,
  };
}

export function filterTodayActivityLogs(
  entries: ActivityLogEntry[],
  filters: {
    actorUid: string;
    entityType: 'all' | ActivityEntityType;
    search: string;
  },
): ActivityLogEntry[] {
  const q = filters.search.trim().toLowerCase();
  return entries.filter((e) => {
    if (filters.actorUid !== 'all' && e.actorUid !== filters.actorUid) return false;
    if (filters.entityType !== 'all' && e.entityType !== filters.entityType) return false;
    if (q) {
      const hay = `${e.actorName} ${e.actorEmail || ''} ${e.summary} ${e.entityCode || ''} ${e.entityId} ${ACTIVITY_TYPE_META[e.entityType].labelAr}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
