import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import type {
  HseRecord,
  Permit,
  PermitStatus,
  PortalEntry,
  PortalEntryStatus,
  PortalModuleId,
  PortalSeverity,
  SafetyColorCode,
  Worker,
  WorkerStatus,
} from '../types';
import { db } from './firebase';
import {
  CACHE_TTL,
  cachedFetch,
  computeTrainingTotalHours,
  computeWeeklyTotalHours,
  isQuotaCircuitOpen,
  isQuotaError,
  normalizeLegacyRecord,
  normalizeLegacyStatus,
  peekCache,
  recordNetworkQuery,
  setCacheEntry,
  tripQuotaCircuit,
} from './readOptimizer';
import type { UserRoleRecord } from './userRolesService';
import type { AppUserRole } from './authErrors';

/**
 * V3 Migrated Data Adapter & Live Diagnostic Audit.
 * Strictly reads ONLY from V3 Firestore (`gen-lang-client-0048081749` /
 * `ai-studio-9d49bd83-995b-47ff-bdb0-92b5f81e8879`).
 * ZERO imports or calls touching legacy `rmed-c2cbd`.
 * ZERO writes — strictly read-only mapping so migrated docs appear
 * immediately across Dashboard, Supervisors, Users, Workers, Permits, and Reports.
 */

export const MIGRATED_ROOT = 'migratedLegacy';

export const ALL_MIGRATED_COLLECTIONS = [
  'workers',
  'employeeFileExtras',
  'induction',
  'train',
  'permits',
  'employeeViolations',
  'violations',
  'ncr',
  'observations',
  'nearMiss',
  'powerTools',
  'electricPanels',
  'fireExtinguishers',
  'liftingEquipment',
  'heavyEquipment',
  'vehicles',
  'scaffolds',
  'storeTransactions',
  'clinicTransactions',
  'users',
] as const;

export const ROOT_V3_COLLECTIONS = [
  'workers',
  'records',
  'permits',
  'portalEntries',
  'dailyCounts',
  'inventoryItems',
  'userRoles',
  'userProfiles',
  'activityLogs',
] as const;

export interface CollectionAuditRow {
  path: string;
  count: number | null;
  status: 'OK' | 'EMPTY' | 'PERMISSION_DENIED' | 'ERROR';
  note?: string;
}

export interface V3AuditReport {
  checkedAt: string;
  rootCounts: CollectionAuditRow[];
  migratedCounts: CollectionAuditRow[];
  totalRootDocs: number;
  totalMigratedDocs: number;
}

function asStr(val: unknown, maxLen = 500): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim().slice(0, maxLen);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val).slice(0, maxLen);
  return '';
}

function asNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[^\d.-]/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function pick(raw: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    const v = raw[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function normalizeDateStr(val: unknown): string {
  if (!val) return '';
  if (val instanceof Timestamp) {
    return val.toDate().toISOString().slice(0, 10);
  }
  if (typeof val === 'object' && val !== null && 'seconds' in val) {
    const secs = Number((val as { seconds?: unknown }).seconds);
    if (Number.isFinite(secs)) {
      return new Date(secs * 1000).toISOString().slice(0, 10);
    }
  }
  const s = asStr(val, 40);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return '';
}

function normalizeTimestamp(val: unknown): Timestamp | null {
  if (val instanceof Timestamp) return val;
  if (typeof val === 'string' && val.trim()) {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return Timestamp.fromDate(d);
  }
  return null;
}

function normalizeWorkerStatus(val: unknown): WorkerStatus {
  const s = asStr(val, 40).toLowerCase();
  if (s.includes('resign') || s.includes('استقال') || s.includes('ترك')) return 'Resigned';
  if (s.includes('exclud') || s.includes('suspend') || s.includes('استبعاد') || s.includes('موقوف')) return 'Excluded';
  return 'Active';
}

function normalizePermitStatus(val: unknown): PermitStatus {
  const s = asStr(val, 40).toLowerCase();
  if (s.includes('clos') || s.includes('مغلق') || s.includes('منته')) return 'Closed';
  if (s.includes('cancel') || s.includes('ملغ')) return 'Cancelled';
  if (s.includes('deliver') || s.includes('تسليم')) return 'Delivered';
  return 'Open';
}

function normalizePortalStatus(val: unknown, fallback: PortalEntryStatus = 'Open'): PortalEntryStatus {
  const s = asStr(val, 40).toLowerCase();
  if (!s) return fallback;
  if (normalizeLegacyStatus(s) === 'مغلق') return 'Closed';
  if (s.includes('progress') || s.includes('قيد') || s.includes('متابعة')) return 'InProgress';
  if (s.includes('fail') || s.includes('reject') || s.includes('unsafe') || s.includes('invalid') || s.includes('مرفوض') || s.includes('غير')) return 'Fail';
  if (s.includes('pass') || s.includes('safe') || s.includes('valid') || s.includes('ok') || s.includes('سليم') || s.includes('مطابق') || s.includes('erect')) return 'Pass';
  if (normalizeLegacyStatus(s) === 'مفتوح') return 'Open';
  return fallback;
}

function normalizeSeverity(val: unknown): PortalSeverity {
  const s = asStr(val, 40).toLowerCase();
  if (s.includes('crit') || s.includes('حرج')) return 'Critical';
  if (s.includes('high') || s.includes('عالي') || s.includes('كبير')) return 'High';
  if (s.includes('low') || s.includes('منخفض') || s.includes('minor') || s.includes('بسيط')) return 'Low';
  return 'Medium';
}

function normalizeColorCode(val: unknown): SafetyColorCode {
  const s = asStr(val, 24).toLowerCase();
  if (s.includes('green') || s.includes('أخضر')) return 'Green';
  if (s.includes('yellow') || s.includes('أصفر')) return 'Yellow';
  if (s.includes('brown') || s.includes('بني')) return 'Brown';
  if (s.includes('blue') || s.includes('أزرق')) return 'Blue';
  if (s.includes('red') || s.includes('أحمر')) return 'Red';
  return '';
}

function safeImg(val: unknown): string {
  const s = asStr(val, 300_000);
  if (!s || s.startsWith('[OVERSIZED_BASE64') || s.startsWith('[base64 image')) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(s)) return s;
  return '';
}

export interface PairedAuditRow {
  name: string;
  hasRoot: boolean;
  rootCount: number | null;
  rootStatus: CollectionAuditRow['status'] | 'N/A';
  rootError?: string;
  hasMigrated: boolean;
  migratedCount: number | null;
  migratedStatus: CollectionAuditRow['status'] | 'N/A';
  migratedError?: string;
}

export function buildPairedAuditRows(report: V3AuditReport): PairedAuditRow[] {
  const orderedNames: string[] = [];
  const seen = new Set<string>();
  const addName = (name: string) => {
    if (!seen.has(name)) {
      seen.add(name);
      orderedNames.push(name);
    }
  };
  ROOT_V3_COLLECTIONS.forEach(addName);
  ALL_MIGRATED_COLLECTIONS.forEach(addName);

  const rootMap = new Map(report.rootCounts.map((r) => [r.path, r]));
  const migMap = new Map(
    report.migratedCounts.map((r) => {
      const m = r.path.match(/^migratedLegacy\/([^/]+)\/docs$/);
      return [m ? m[1] : r.path, r];
    }),
  );

  return orderedNames.map((name) => {
    const r = rootMap.get(name);
    const m = migMap.get(name);
    return {
      name,
      hasRoot: Boolean(r),
      rootCount: r ? r.count : null,
      rootStatus: r ? r.status : 'N/A',
      rootError: r?.note,
      hasMigrated: Boolean(m),
      migratedCount: m ? m.count : null,
      migratedStatus: m ? m.status : 'N/A',
      migratedError: m?.note,
    };
  });
}

let inFlightAudit: Promise<V3AuditReport> | null = null;
let lastAuditReport: { report: V3AuditReport; at: number } | null = null;

/**
 * Counts every root V3 collection and every migratedLegacy/{col}/docs collection
 * using cheap `getCountFromServer` index reads and logs a console table diagnostic.
 * Deduplicates concurrent calls and supports optional forceRefresh.
 */
export async function runV3CollectionAudit(options?: {
  logToConsole?: boolean;
  forceRefresh?: boolean;
  includeRoot?: boolean;
}): Promise<V3AuditReport> {
  const logToConsole = options?.logToConsole !== false;
  const forceRefresh = options?.forceRefresh === true;
  // Root collections are empty while data lives under migratedLegacy/{col}/docs; skip by default to save quota.
  const includeRoot = options?.includeRoot === true;

  if (!forceRefresh && lastAuditReport && Date.now() - lastAuditReport.at < 30 * 60 * 1000) {
    if (logToConsole && typeof console !== 'undefined') {
      logAuditToConsole(lastAuditReport.report);
    }
    return lastAuditReport.report;
  }

  if (inFlightAudit && !forceRefresh) {
    const report = await inFlightAudit;
    if (logToConsole && typeof console !== 'undefined') {
      logAuditToConsole(report);
    }
    return report;
  }

  const checkPath = async (segments: [string, ...string[]], label: string): Promise<CollectionAuditRow> => {
    if (isQuotaCircuitOpen()) {
      return {
        path: label,
        count: null,
        status: 'ERROR',
        note: 'Quota circuit open — skipped to protect daily read quota',
      };
    }
    try {
      const snap = await getCountFromServer(collection(db, ...segments));
      const count = snap.data().count;
      return {
        path: label,
        count,
        status: count > 0 ? 'OK' : 'EMPTY',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isQuotaError(err)) {
        tripQuotaCircuit(msg);
      }
      return {
        path: label,
        count: null,
        status: msg.toLowerCase().includes('permission') ? 'PERMISSION_DENIED' : 'ERROR',
        note: msg.slice(0, 160),
      };
    }
  };

  const task = (async (): Promise<V3AuditReport> => {
    const rootCounts: CollectionAuditRow[] = includeRoot
      ? await Promise.all(ROOT_V3_COLLECTIONS.map((col) => checkPath([col], col)))
      : [];
    // Sequential-batched (small chunks) with immediate abort on quota error
    const migratedCounts: CollectionAuditRow[] = [];
    for (const col of ALL_MIGRATED_COLLECTIONS) {
      if (isQuotaCircuitOpen()) {
        migratedCounts.push({
          path: `${MIGRATED_ROOT}/${col}/docs`,
          count: null,
          status: 'ERROR',
          note: 'Stopped immediately: Quota limit exceeded',
        });
        continue;
      }
      migratedCounts.push(
        await checkPath([MIGRATED_ROOT, col, 'docs'], `${MIGRATED_ROOT}/${col}/docs`),
      );
    }
    recordNetworkQuery(rootCounts.length + migratedCounts.length, true);

    const report: V3AuditReport = {
      checkedAt: new Date().toISOString(),
      rootCounts,
      migratedCounts,
      totalRootDocs: rootCounts.reduce((s, r) => s + (r.count ?? 0), 0),
      totalMigratedDocs: migratedCounts.reduce((s, r) => s + (r.count ?? 0), 0),
    };
    lastAuditReport = { report, at: Date.now() };
    return report;
  })();

  inFlightAudit = task;
  try {
    const report = await task;
    if (logToConsole && typeof console !== 'undefined') {
      logAuditToConsole(report);
    }
    return report;
  } finally {
    if (inFlightAudit === task) {
      inFlightAudit = null;
    }
  }
}

function logAuditToConsole(report: V3AuditReport): void {
  try {
    console.log(
      `[RMED V3 Diagnostic] Root docs: ${report.totalRootDocs} | Migrated legacy docs: ${report.totalMigratedDocs} | Checked: ${report.checkedAt}`,
    );
    if (typeof console.table === 'function') {
      console.table([...report.rootCounts, ...report.migratedCounts]);
    }
  } catch {
    // Ignore console formatting errors in restricted iframe sandboxes
  }
}

export async function fetchMigratedDocsSafe(
  colName: string,
  maxDocs = 25,
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  if (isQuotaCircuitOpen()) {
    if (typeof console !== 'undefined') {
      console.warn(`[RMED V3] Skipping ${MIGRATED_ROOT}/${colName}/docs: live session quota circuit is open.`);
    }
    return [];
  }
  const safeLimit = Math.max(1, Math.min(25, maxDocs));
  try {
    const q = query(collection(db, MIGRATED_ROOT, colName, 'docs'), limit(safeLimit));
    const snap = await getDocs(q);
    recordNetworkQuery(Math.max(1, snap.size), false);
    return snap.docs.map((d) => ({
      id: d.id,
      data: d.data() as Record<string, unknown>,
    }));
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    } else if (typeof console !== 'undefined') {
      console.warn(`[RMED V3] Failed reading ${MIGRATED_ROOT}/${colName}/docs:`, err);
    }
    return [];
  }
}

function normalizeMatchKey(val: unknown): string {
  return String(val ?? '').trim().toLowerCase();
}

function workerMatchesLookup(w: Worker | null | undefined, needleLower: string): boolean {
  if (!w || !needleLower) return false;
  const fields = [
    w.docId,
    w.workerId,
    w.code,
    w.qrCode,
    w.employeeId,
    w.nationalId,
  ];
  return fields.some((f) => normalizeMatchKey(f) === needleLower);
}

function rawDocMatchesLookup(
  docId: string,
  data: Record<string, unknown> | null | undefined,
  needleLower: string,
): boolean {
  if (!needleLower) return false;
  if (normalizeMatchKey(docId) === needleLower) return true;
  if (!data) return false;
  const keys = [
    'id',
    '_legacyDocId',
    'workerId',
    'code',
    'workerCode',
    'empCode',
    'employeeCode',
    'qrCode',
    'employeeId',
    'empId',
    'nationalId',
    'nid',
    'idNumber',
    'NationalID',
    'national_number',
  ];
  return keys.some((k) => normalizeMatchKey(data[k]) === needleLower);
}

/**
 * Step 1 (0 Reads): Search all 30-min local cache buckets for a Worker matching
 * any of: docId, workerId, code, qrCode, employeeId, or nationalId.
 */
export function findCachedWorkerByAnyId(rawId: string): Worker | null {
  const needle = normalizeMatchKey(rawId);
  if (!needle) return null;

  const listBuckets = [
    peekCache<{ workers?: Worker[] }>('dashboard:initialSnapshot:v3')?.workers,
    peekCache<{ workers?: Worker[] }>('v3:migratedBundle:clinic:v2')?.workers,
    peekCache<{ workers?: Worker[] }>('v3:migratedBundle:noclinic:v2')?.workers,
    peekCache<Worker[]>('v3:migPage:workers:15:v1'),
    peekCache<Worker[]>('v3:migPage:workers:25:v1'),
  ];
  for (const list of listBuckets) {
    if (!Array.isArray(list)) continue;
    const hit = list.find((w) => workerMatchesLookup(w, needle));
    if (hit) return hit;
  }

  // Scan single-doc worker cache entries in localStorage (0 Firestore reads)
  try {
    if (typeof localStorage !== 'undefined') {
      const prefix = 'rmed_ro_cache_v2:';
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const inner = k.slice(prefix.length);
        if (
          !inner.startsWith('v3:migDoc:workers:') &&
          !inner.startsWith('workerPrivate:')
        ) {
          continue;
        }
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as { value?: unknown; expiresAt?: number };
        if (!parsed || (typeof parsed.expiresAt === 'number' && Date.now() > parsed.expiresAt)) {
          continue;
        }
        if (inner.startsWith('v3:migDoc:workers:')) {
          const val = parsed.value as { id?: string; data?: Record<string, unknown> } | null;
          if (val?.id && val?.data && rawDocMatchesLookup(val.id, val.data, needle)) {
            return mapMigratedWorker(val.id, val.data);
          }
        } else if (inner.startsWith('workerPrivate:')) {
          const val = parsed.value as Worker | null;
          if (workerMatchesLookup(val, needle)) return val;
        }
      }
    }
  } catch {
    // Ignore restricted/corrupt localStorage
  }

  return null;
}

/**
 * Step 1 (0 Reads) helper returning raw migrated doc from 30-min cache when available.
 */
function findCachedMigratedDoc(
  cleanCol: string,
  cleanId: string,
): { id: string; data: Record<string, unknown> } | null {
  const direct = peekCache<{ id: string; data: Record<string, unknown> }>(
    `v3:migDoc:${cleanCol}:${cleanId}:v1`,
  );
  if (direct?.id && direct?.data) return direct;

  if (cleanCol !== 'workers') return null;

  const needle = normalizeMatchKey(cleanId);
  try {
    if (typeof localStorage !== 'undefined') {
      const prefix = 'rmed_ro_cache_v2:v3:migDoc:workers:';
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as {
          value?: { id?: string; data?: Record<string, unknown> } | null;
          expiresAt?: number;
        };
        if (!parsed || (typeof parsed.expiresAt === 'number' && Date.now() > parsed.expiresAt)) {
          continue;
        }
        const val = parsed.value;
        if (val?.id && val?.data && rawDocMatchesLookup(val.id, val.data, needle)) {
          return { id: val.id, data: val.data };
        }
      }
    }
  } catch {
    // Ignore storage issues
  }
  return null;
}

/**
 * 3-step low-read single-document reader against `migratedLegacy/{colName}/docs/{docId}`:
 *   Step 1 (0 Reads): Check 30-min local cache matching docId/id/workerId/code/qrCode/employeeId/nationalId.
 *   Step 2 (1 Read): Direct `getDoc` at `migratedLegacy/{colName}/docs/{docId}`.
 *   Step 3 (Fallback, `limit(1)` only): Query `where(field, '==', value)` with `limit(1)` across
 *     `['workerId', 'code', 'qrCode']` (for workers) or caller-supplied `fallbackFields`.
 *   Caches found documents immediately for 30 min under both lookup key & real `doc.id`. Never caches `null`.
 */
export async function fetchMigratedDocById(
  colName: string,
  docId: string,
  forceRefresh = false,
  fallbackFields?: string[],
): Promise<{ id: string; data: Record<string, unknown> } | null> {
  const cleanCol = colName.trim();
  const cleanId = docId.trim();
  if (!cleanCol || !cleanId || isQuotaCircuitOpen()) return null;

  // Step 1: 0-read cache lookup (unless explicit refresh requested)
  if (!forceRefresh) {
    const cachedHit = findCachedMigratedDoc(cleanCol, cleanId);
    if (cachedHit) return cachedHit;
  }

  const cacheResult = (hit: { id: string; data: Record<string, unknown> }) => {
    setCacheEntry(`v3:migDoc:${cleanCol}:${hit.id}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
    if (hit.id !== cleanId) {
      setCacheEntry(`v3:migDoc:${cleanCol}:${cleanId}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
    }
  };

  try {
    // Step 2: Direct getDoc (1 read)
    const directSnap = await getDoc(doc(db, MIGRATED_ROOT, cleanCol, 'docs', cleanId));
    recordNetworkQuery(1, false);
    if (directSnap.exists()) {
      const hit = { id: directSnap.id, data: directSnap.data() as Record<string, unknown> };
      cacheResult(hit);
      return hit;
    }

    // Step 3: Bounded limit(1) fallback across identity fields
    const fields =
      fallbackFields && fallbackFields.length > 0
        ? fallbackFields
        : cleanCol === 'workers'
          ? ['workerId', 'code', 'qrCode']
          : [];

    if (fields.length > 0) {
      const valueVariants = Array.from(
        new Set([cleanId, cleanId.toUpperCase()].filter(Boolean)),
      );
      const colRef = collection(db, MIGRATED_ROOT, cleanCol, 'docs');
      for (const field of fields) {
        for (const val of valueVariants) {
          const snap = await getDocs(query(colRef, where(field, '==', val), limit(1)));
          recordNetworkQuery(Math.max(1, snap.size), false);
          if (!snap.empty) {
            const d = snap.docs[0];
            const hit = { id: d.id, data: d.data() as Record<string, unknown> };
            cacheResult(hit);
            return hit;
          }
        }
      }
    }

    return null;
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    return null;
  }
}

export function mapMigratedWorker(docId: string, raw: Record<string, unknown>): Worker {
  const code = asStr(
    pick(raw, ['code', 'empCode', 'employeeCode', 'workerCode', 'employeeId', '_legacyDocId']),
    40,
  ) || docId;
  const workerId = asStr(pick(raw, ['workerId', 'empId']), 64) || undefined;
  const employeeId = asStr(pick(raw, ['employeeId']), 64) || undefined;
  const qrCode = asStr(pick(raw, ['qrCode', 'qr']), 120) || undefined;
  const name = asStr(pick(raw, ['name', 'fullName', 'employeeName', 'workerName', 'Name']), 120) || code;
  const notes = asStr(pick(raw, ['notes', 'note', 'remarks', 'Notes']), 1000);
  return {
    docId,
    workerId,
    employeeId,
    qrCode,
    code,
    name,
    nameEn: asStr(pick(raw, ['nameEn', 'fullNameEn', 'englishName']), 120) || undefined,
    nationalId: asStr(pick(raw, ['nationalId', 'nid', 'idNumber', 'NationalID', 'national_number']), 30) || undefined,
    birthDate: normalizeDateStr(pick(raw, ['birthDate', 'dob'])) || undefined,
    age: asNum(pick(raw, ['age']), 0) || undefined,
    governorate: asStr(pick(raw, ['governorate', 'gov', 'city']), 60) || undefined,
    gender: (asStr(pick(raw, ['gender']), 10) as Worker['gender']) || undefined,
    job: asStr(pick(raw, ['job', 'profession', 'position', 'jobTitle', 'Job']), 80) || 'عامل',
    company: asStr(pick(raw, ['company', 'companyName', 'contractor', 'Company']), 100) || undefined,
    hireDate: normalizeDateStr(pick(raw, ['hireDate', 'hire', 'startDate', 'date', 'joinDate'])) || undefined,
    health: asStr(pick(raw, ['health', 'healthStatus', 'Health']), 60) || undefined,
    phone: asStr(pick(raw, ['phone', 'phoneNumber', 'mobile', 'tel', 'Phone']), 30) || undefined,
    emergency: asStr(pick(raw, ['emergency', 'emergencyPhone', 'emergencyNumber']), 30) || undefined,
    kin: asStr(pick(raw, ['kin', 'relationship', 'relation']), 40) || undefined,
    status: normalizeWorkerStatus(pick(raw, ['status', 'state', 'Status'])),
    notes: notes || undefined,
    isRehab: Boolean(raw.isRehab) || /rehab|تأهيل/i.test(notes),
    photoUrl: safeImg(pick(raw, ['photoUrl', 'photo', 'img', 'image', 'avatar'])) || undefined,
    idCardFrontImage: safeImg(pick(raw, ['idCardFrontImage', 'idCardImage', 'nationalIdImage'])) || undefined,
    trainingCount: asNum(pick(raw, ['trainingCount', 'trainings']), 0),
    incidentCount: asNum(pick(raw, ['incidentCount', 'incidents']), 0),
    ppeCount: asNum(pick(raw, ['ppeCount', 'ppe']), 0),
    createdBy: asStr(pick(raw, ['createdBy', 'by', 'reporter', '_migratedBy']), 120) || 'migrated',
    createdAt: normalizeTimestamp(pick(raw, ['createdAt', '_migratedAt'])),
    updatedAt: normalizeTimestamp(pick(raw, ['updatedAt', 'createdAt', '_migratedAt'])),
  };
}

export function mapMigratedPermit(docId: string, raw: Record<string, unknown>): Permit {
  const permitNo = asStr(pick(raw, ['permitNo', 'permitNumber', 'num', 'number', 'code']), 40) || `PTW-${docId.slice(0, 6)}`;
  const date = normalizeDateStr(pick(raw, ['date', 'startDate', 'createdAt', '_migratedAt'])) || new Date().toISOString().slice(0, 10);
  const supervisor = asStr(pick(raw, ['supervisor', 'supervisorName']), 100);
  const engineer = asStr(pick(raw, ['engineer', 'engineerName']), 100);
  const safetyOfficer = asStr(pick(raw, ['safetyOfficer', 'safety', 'hseOfficer', 'reporter', 'by']), 100);
  return {
    id: `mig-permit-${docId}`,
    permitNo,
    zone: asStr(pick(raw, ['zone', 'location', 'workLocation', 'place', 'site', 'area']), 120) || 'NEWKAIRO',
    contractor: asStr(pick(raw, ['contractor', 'company', 'companyName']), 100) || 'غير محدد',
    workerCount: asNum(pick(raw, ['workerCount', 'workersCount', 'workers', 'count', 'numWorkers']), 1),
    workType: asStr(pick(raw, ['workType', 'permitType', 'type', 'work']), 100) || 'General',
    supervisor: supervisor || undefined,
    engineer: engineer || undefined,
    safetyOfficer: safetyOfficer || undefined,
    date,
    endDate: normalizeDateStr(pick(raw, ['endDate'])) || undefined,
    startTime: asStr(pick(raw, ['startTime']), 16) || undefined,
    endTime: asStr(pick(raw, ['endTime']), 16) || undefined,
    status: normalizePermitStatus(pick(raw, ['status', 'state'])),
    notes: asStr(pick(raw, ['notes', 'desc', 'description']), 500) || undefined,
    createdBy: asStr(pick(raw, ['createdBy', 'reporterUid', 'uid']), 120) || safetyOfficer || supervisor || engineer || 'migrated',
    createdAt: normalizeTimestamp(pick(raw, ['createdAt', '_migratedAt'])),
    updatedAt: normalizeTimestamp(pick(raw, ['updatedAt', 'createdAt', '_migratedAt'])),
  };
}

export function mapMigratedTrainingToRecord(
  sourceCol: 'train' | 'induction',
  docId: string,
  raw: Record<string, unknown>,
): HseRecord {
  const workerCode = asStr(pick(raw, ['workerCode', 'employeeCode', 'empCode', 'code']), 40) || 'SITE';
  const workerName = asStr(pick(raw, ['workerName', 'employeeName', 'fullName', 'name']), 120) || undefined;
  const title =
    asStr(pick(raw, ['title', 'topic', 'course', 'trainingType', 'type', 'subject']), 160) ||
    (sourceCol === 'induction' ? 'توعية أولية (Induction)' : 'تدريب سلامة مهنية');
  const owner = asStr(pick(raw, ['trainer', 'instructor', 'reporter', 'by', 'safetyOfficer']), 120);
  const quantity = Math.max(1, asNum(pick(raw, ['quantity', 'qty', 'attendance', 'count']), 1));
  const durationHours = Math.max(0.5, asNum(pick(raw, ['durationHours', 'hours', 'duration']), 1));
  const totalTrainingHours = computeTrainingTotalHours({
    totalTrainingHours: pick(raw, ['totalTrainingHours']),
    totalHours: pick(raw, ['totalHours']),
    traineesCount: quantity,
    trainees: raw.trainees,
    durationHours,
  });
  const baseSubtitle = asStr(pick(raw, ['company', 'companyName', 'notes', 'desc']), 160);
  const subtitle = totalTrainingHours > 0
    ? [baseSubtitle, `${totalTrainingHours} ساعة تدريب`].filter(Boolean).join(' · ')
    : baseSubtitle || undefined;
  return {
    id: `mig-${sourceCol}-${docId}`,
    workerCode,
    workerName,
    kind: 'training',
    title,
    subtitle,
    location: asStr(pick(raw, ['location', 'place', 'site', 'zone']), 120) || undefined,
    quantity,
    date: normalizeDateStr(pick(raw, ['date', 'trainingDate', 'createdAt', '_migratedAt'])),
    notes: asStr(pick(raw, ['notes', 'remarks', 'desc']), 1000) || undefined,
    createdBy: asStr(pick(raw, ['createdBy', 'uid']), 120) || owner || 'migrated',
    createdAt: normalizeTimestamp(pick(raw, ['createdAt', '_migratedAt'])),
  };
}

export function mapMigratedPortalDoc(
  module: PortalModuleId,
  sourceCol: string,
  docId: string,
  raw: Record<string, unknown>,
): PortalEntry {
  const owner = asStr(
    pick(raw, ['reporter', 'reporterName', 'inspector', 'inspectorName', 'owner', 'by', 'receiver', 'createdByName']),
    120,
  );
  const contractor = asStr(pick(raw, ['company', 'companyName', 'contractor', 'supplier']), 100);
  const title =
    asStr(
      pick(raw, [
        'title',
        'desc',
        'description',
        'observation',
        'itemName',
        'medName',
        'name',
        'type',
        'toolType',
        'vehicleType',
        'scaffoldType',
      ]),
      200,
    ) || `${module} — ${docId.slice(0, 8)}`;

  const defaultStatus: PortalEntryStatus =
    module === 'ncr' || module === 'observation' || module === 'near_miss' || module === 'contractor_violation' || module === 'employee_violation'
      ? 'Open'
      : 'Pass';

  const normalized = normalizeLegacyRecord(raw, module);
  const norm = normalized._normalized;
  const computedHoursNote =
    module === 'weekly' && norm.totalHours > 0 && !raw.totalHours
      ? `إجمالي الساعات المحسوبة تلقائياً: ${computeWeeklyTotalHours(raw)}`
      : '';
  const mergedNotes = [asStr(pick(raw, ['notes', 'remarks', 'action', 'actionTaken']), 1400), computedHoursNote]
    .filter(Boolean)
    .join(' | ');
  const classificationRaw = asStr(pick(raw, ['classification', 'class']), 160);
  const classification =
    norm.isFatality && !classificationRaw.toLowerCase().includes('fatality') && !classificationRaw.includes('وفاة')
      ? [classificationRaw, 'حالة وفاة (Fatality)'].filter(Boolean).join(' - ')
      : classificationRaw;

  return {
    id: `mig-${sourceCol}-${docId}`,
    module,
    title,
    reference: asStr(pick(raw, ['reference', 'ref', 'num', 'scaffoldNo', 'warningNo', 'code', 'panelCode', 'toolCode', 'equipmentCode', 'extinguisherCode']), 60) || undefined,
    location: asStr(pick(raw, ['location', 'workLocation', 'place', 'site', 'zone', 'building']), 140) || undefined,
    contractor: contractor || undefined,
    owner: owner || undefined,
    workerCode: asStr(pick(raw, ['workerCode', 'employeeCode', 'empCode', 'code']), 32) || undefined,
    workerName: asStr(pick(raw, ['workerName', 'employeeName', 'violator', 'name']), 120) || undefined,
    status: normalizePortalStatus(pick(raw, ['status', 'state', 'condition']), defaultStatus),
    severity: norm.isFatality ? 'Critical' : normalizeSeverity(pick(raw, ['severity', 'class', 'classification', 'priority'])),
    quantity: Math.max(0, asNum(pick(raw, ['quantity', 'qty', 'count', 'attendance']), 1)),
    date: normalizeDateStr(pick(raw, ['date', 'inspectionDate', 'erectionDate', 'createdAt', '_migratedAt'])),
    notes: mergedNotes || undefined,
    dueDate: normalizeDateStr(pick(raw, ['dueDate', 'due'])) || undefined,
    closeDate: norm.closeDate || normalizeDateStr(pick(raw, ['closeDate', 'closedDate'])) || undefined,
    colorCode: normalizeColorCode(pick(raw, ['colorCode', 'color'])) || undefined,
    serial: asStr(pick(raw, ['serial', 'serialNo', 'chassisNumber']), 80) || undefined,
    calExpiry: normalizeDateStr(pick(raw, ['calExpiry', 'calibrationExpiry', 'licenseExpiry', 'expiry'])) || undefined,
    operator: asStr(pick(raw, ['operator', 'operatorName', 'driver', 'driverName']), 120) || undefined,
    directCause: asStr(pick(raw, ['directCause', 'direct']), 500) || undefined,
    rootCause: asStr(pick(raw, ['rootCause', 'root']), 500) || undefined,
    correctiveAction: asStr(pick(raw, ['correctiveAction', 'corrective', 'action']), 500) || undefined,
    preventiveAction: asStr(pick(raw, ['preventiveAction', 'preventive']), 500) || undefined,
    classification: classification || undefined,
    warningNo: asStr(pick(raw, ['warningNo', 'warning']), 40) || undefined,
    amount: asNum(pick(raw, ['amount', 'deduct', 'fine', 'deduction']), 0) || undefined,
    txType: asStr(pick(raw, ['txType', 'type']), 40) || undefined,
    subType: asStr(pick(raw, ['subType', 'observationType', 'toolType', 'vehicleType', 'scaffoldType']), 100) || undefined,
    createdBy: asStr(pick(raw, ['createdBy', 'uid']), 120) || owner || 'migrated',
    createdAt: normalizeTimestamp(pick(raw, ['createdAt', '_migratedAt'])),
  };
}

export interface MigratedDashboardBundle {
  workers: Worker[];
  records: HseRecord[];
  permits: Permit[];
  portalEntries: PortalEntry[];
}

export const PORTAL_SOURCE_MAP: Array<{ col: string; module: PortalModuleId; cap: number }> = [
  { col: 'ncr', module: 'ncr', cap: 15 },
  { col: 'observations', module: 'observation', cap: 15 },
  { col: 'nearMiss', module: 'near_miss', cap: 15 },
  { col: 'violations', module: 'contractor_violation', cap: 15 },
  { col: 'employeeViolations', module: 'employee_violation', cap: 15 },
  { col: 'scaffolds', module: 'scaffolds', cap: 15 },
  { col: 'powerTools', module: 'power_tools', cap: 15 },
  { col: 'electricPanels', module: 'electric_panels', cap: 15 },
  { col: 'fireExtinguishers', module: 'fire_extinguishers', cap: 15 },
  { col: 'liftingEquipment', module: 'lifting_equipment', cap: 15 },
  { col: 'heavyEquipment', module: 'heavy_equipment', cap: 15 },
  { col: 'vehicles', module: 'vehicles', cap: 15 },
  { col: 'storeTransactions', module: 'store_stock', cap: 15 },
  { col: 'clinicTransactions', module: 'clinic', cap: 15 },
];

/**
 * Fetches & maps real migrated legacy data from V3 `migratedLegacy/{col}/docs`
 * with strict bounded queries (`limit(15)` / `limit(25)`), ZERO automatic `getCountFromServer`,
 * ZERO strict `orderBy`, and 30-minute memory + localStorage caching to prevent 429 quota exhaustion.
 */
export async function loadMigratedDashboardBundle(options?: {
  includeClinic?: boolean;
  forceRefresh?: boolean;
}): Promise<MigratedDashboardBundle> {
  const includeClinic = options?.includeClinic !== false;
  const cacheKey = includeClinic ? 'v3:migratedBundle:clinic:v2' : 'v3:migratedBundle:noclinic:v2';

  const result = await cachedFetch<MigratedDashboardBundle>(
    cacheKey,
    CACHE_TTL.COLLECTION_PAGE_MS,
    async () => {
      const [rawWorkers, rawPermits, rawTrain, rawInduction, ...portalResults] = await Promise.all([
        fetchMigratedDocsSafe('workers', 25),
        fetchMigratedDocsSafe('permits', 25),
        fetchMigratedDocsSafe('train', 25),
        fetchMigratedDocsSafe('induction', 25),
        ...PORTAL_SOURCE_MAP.map((spec) =>
          spec.col === 'clinicTransactions' && !includeClinic
            ? Promise.resolve([] as Array<{ id: string; data: Record<string, unknown> }>)
            : fetchMigratedDocsSafe(spec.col, spec.cap),
        ),
      ]);

      const workers = rawWorkers.map((d) => mapMigratedWorker(d.id, d.data));
      const permits = rawPermits.map((d) => mapMigratedPermit(d.id, d.data));
      const records: HseRecord[] = [
        ...rawTrain.map((d) => mapMigratedTrainingToRecord('train', d.id, d.data)),
        ...rawInduction.map((d) => mapMigratedTrainingToRecord('induction', d.id, d.data)),
      ];

      const portalEntries: PortalEntry[] = [];
      PORTAL_SOURCE_MAP.forEach((spec, idx) => {
        const docs = portalResults[idx] || [];
        for (const d of docs) {
          portalEntries.push(mapMigratedPortalDoc(spec.module, spec.col, d.id, d.data));
        }
      });

      // Sort by date desc in memory safely (never drops docs missing createdAt!)
      permits.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      records.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      portalEntries.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

      return { workers, records, permits, portalEntries };
    },
    {
      forceRefresh: options?.forceRefresh,
      persistLocal: true,
      isValidCache: (b) =>
        b.workers.length > 0 ||
        b.permits.length > 0 ||
        b.records.length > 0 ||
        b.portalEntries.length > 0,
      shouldCache: (b) =>
        !isQuotaCircuitOpen() &&
        (b.workers.length > 0 ||
          b.permits.length > 0 ||
          b.records.length > 0 ||
          b.portalEntries.length > 0),
    },
  );

  return result.data;
}

/**
 * Reads migrated password-free user metadata from `migratedLegacy/users/docs`
 * strictly as read-only pending `VISITOR` rows (ZERO auto-privilege escalation),
 * bounded to max 25 docs and cached for 30 minutes in memory + localStorage.
 */
export async function loadMigratedUsersReadOnly(
  maxDocs = 25,
  forceRefresh = false,
): Promise<UserRoleRecord[]> {
  const safeLimit = Math.max(1, Math.min(25, maxDocs));
  const result = await cachedFetch<UserRoleRecord[]>(
    `v3:migratedUsers:${safeLimit}:v2`,
    CACHE_TTL.USERS_ROLES_MS,
    async () => {
      const docs = await fetchMigratedDocsSafe('users', safeLimit);
      return docs.map((d) => {
        const raw = d.data;
        const email = asStr(pick(raw, ['email']), 160);
        const displayName = asStr(pick(raw, ['displayName', 'name']), 120) || email.split('@')[0] || d.id;
        const company = asStr(pick(raw, ['company', 'companyName']), 100) || undefined;
        const legacyRole = asStr(pick(raw, ['legacyRole', 'mappedTargetRole']), 40);
        return {
          uid: `migrated-${d.id}`,
          email,
          displayName,
          company,
          notes: legacyRole
            ? `حساب مُرحَّل (الدور السابق: ${legacyRole}) — بانتظار تسجيل الدخول والاعتماد`
            : 'حساب مُرحَّل — بانتظار تسجيل الدخول والاعتماد',
          role: 'VISITOR' as AppUserRole,
          active: false,
          updatedBy: 'migrated',
          createdAt: normalizeTimestamp(pick(raw, ['_migratedAt'])),
          updatedAt: normalizeTimestamp(pick(raw, ['_migratedAt'])),
        };
      });
    },
    {
      forceRefresh,
      persistLocal: true,
      isValidCache: (rows) => rows.length > 0,
      shouldCache: (rows) => !isQuotaCircuitOpen() && rows.length > 0,
    },
  );

  return result.data;
}
