import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import type {
  HseRecord,
  InventoryItem,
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
  invalidateCache,
  isQuotaCircuitOpen,
  isQuotaError,
  normalizeLegacyRecord,
  normalizeLegacyStatus,
  peekCache,
  QUOTA_EXCEEDED_MESSAGE_AR,
  QuotaExceededError,
  recordNetworkQuery,
  setCacheEntry,
  tripQuotaCircuit,
} from './readOptimizer';
import type { UserRoleRecord } from './userRolesService';
import type { AppUserRole } from './authErrors';
import { extractQrLookupToken } from './validation';
import {
  evaluateStrictWorkerOwnership,
  isRecordOwnedByWorker,
  matchMigratedDocToWorker,
  normalizeFullName,
  toWorker360Identity,
  type FlexibleWorkerMatch,
} from './worker360';
import {
  sbGetCollection,
  sbGetDoc,
  sbQueryByField,
  sbUpsertDoc,
  USE_SUPABASE,
} from './supabaseAdapter';

export { USE_SUPABASE, isRecordOwnedByWorker, normalizeFullName };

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

  if (!forceRefresh && lastAuditReport && Date.now() - lastAuditReport.at < 6 * 60 * 60 * 1000) {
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
      recordNetworkQuery(1, true, label, 'getCountFromServer');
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

function extractDocSortMs(data: Record<string, unknown> | undefined): number {
  if (!data) return 0;
  for (const key of ['updatedAt', 'createdAt', '_migratedAt', 'date']) {
    const val = data[key];
    if (!val) continue;
    if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate?: () => Date }).toDate === 'function') {
      const ms = (val as { toDate: () => Date }).toDate().getTime();
      if (Number.isFinite(ms)) return ms;
    }
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string') {
      const ms = Date.parse(val);
      if (Number.isFinite(ms)) return ms;
    }
  }
  return 0;
}

function sortDocsNewestFirst(
  rows: Array<{ id: string; data: Record<string, unknown> }>,
): Array<{ id: string; data: Record<string, unknown> }> {
  return [...rows].sort((a, b) => extractDocSortMs(b.data) - extractDocSortMs(a.data));
}

export async function fetchMigratedDocsSafe(
  colName: string,
  maxDocs = 25,
  forceRefresh = false,
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const cleanCol = colName.trim();
  const safeLimit = USE_SUPABASE
    ? Math.max(1, Math.min(10000, maxDocs <= 25 ? 5000 : maxDocs))
    : Math.max(1, Math.min(25, maxDocs));
  const colCacheKey = `v3:migCol:${cleanCol}:${safeLimit}:v1`;

  // Unified 6-hour localStorage cache per migratedLegacy collection (0 Reads on refresh/reopen)
  if (!forceRefresh) {
    const cached = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(colCacheKey);
    if (Array.isArray(cached) && (!USE_SUPABASE || cached.length > 0)) {
      return sortDocsNewestFirst(cached);
    }
  }

  if (!USE_SUPABASE && isQuotaCircuitOpen()) {
    if (typeof console !== 'undefined') {
      console.warn(`[RMED V3] Skipping ${MIGRATED_ROOT}/${cleanCol}/docs: session quota guard active.`);
    }
    return sortDocsNewestFirst(
      peekCache<Array<{ id: string; data: Record<string, unknown> }>>(colCacheKey) || [],
    );
  }

  try {
    const res = await cachedFetch<Array<{ id: string; data: Record<string, unknown> }>>(
      colCacheKey,
      CACHE_TTL.COLLECTION_PAGE_MS,
      async () => {
        if (USE_SUPABASE) {
          const sbRows = await sbGetCollection(cleanCol, {
            limit: safeLimit,
            forceRefresh,
            useCache: false,
          });
          return sortDocsNewestFirst(
            sbRows.map((d) => ({
              id: d.id,
              data: d.data,
            })),
          );
        }
        const q = query(collection(db, MIGRATED_ROOT, cleanCol, 'docs'), limit(safeLimit));
        const snap = await getDocs(q);
        recordNetworkQuery(Math.max(1, snap.size), false, `${MIGRATED_ROOT}/${cleanCol}/docs`, 'getDocs');
        return sortDocsNewestFirst(
          snap.docs.map((d) => ({
            id: d.id,
            data: d.data() as Record<string, unknown>,
          })),
        );
      },
      {
        forceRefresh,
        persistLocal: true,
        isValidCache: (v) => Array.isArray(v) && (!USE_SUPABASE || v.length > 0),
        // Avoid caching empty arrays in Supabase mode so migrated/new data always appears immediately
        shouldCache: (v) => (USE_SUPABASE ? Array.isArray(v) && v.length > 0 : !isQuotaCircuitOpen()),
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return sortDocsNewestFirst(res.data);
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err), 'firebase');
    } else if (typeof console !== 'undefined') {
      console.warn(`[RMED V3] Failed reading ${MIGRATED_ROOT}/${cleanCol}/docs:`, err);
    }
    return sortDocsNewestFirst(
      peekCache<Array<{ id: string; data: Record<string, unknown> }>>(colCacheKey) || [],
    );
  }
}

function normalizeMatchKey(val: unknown): string {
  return String(val ?? '').trim().toLowerCase();
}

function workerMatchesLookup(w: Worker | null | undefined, needleLower: string): boolean {
  if (!w || !needleLower) return false;
  const fields = [
    (w as Worker & { id?: string }).id,
    w.docId,
    w.legacyId,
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
    'docId',
    '_legacyDocId',
    'legacyId',
    'workerId',
    'personId',
    'code',
    'workerCode',
    'empCode',
    'employeeCode',
    'qrCode',
    'qr',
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
 * Step 1 (0 Reads): Search all 60-min local cache buckets for a Worker matching
 * any legacy/new QR URL or identifier: id, docId, workerId, code, qrCode, employeeId, nationalId, or legacyId.
 */
export function findCachedWorkerByAnyId(rawId: string): Worker | null {
  const token = extractQrLookupToken(rawId);
  const needle = normalizeMatchKey(token || rawId);
  if (!needle) return null;

  const snapCache = peekCache<CompactPublicSnapshot>('v3:compactSnapshot:v1');
  const snapWorkers = snapCache?.workers?.length
    ? snapCache.workers.map((cw) => compactSnapshotWorkerToWorker(cw))
    : undefined;

  const listBuckets = [
    snapWorkers,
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

  // Scan ALL single-doc, unified col-cache, and QR worker cache entries in localStorage (0 Firestore reads)
  try {
    if (typeof localStorage !== 'undefined') {
      const prefix = 'rmed_ro_cache_v2:';
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const inner = k.slice(prefix.length);
        if (
          !inner.startsWith('v3:migDoc:workers:') &&
          !inner.startsWith('v3:migCol:workers:') &&
          !inner.startsWith('workerPrivate:') &&
          !inner.startsWith('qr:')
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
        } else if (inner.startsWith('v3:migCol:workers:')) {
          const arr = parsed.value as Array<{ id?: string; data?: Record<string, unknown> }> | null;
          if (Array.isArray(arr)) {
            const hit = arr.find((d) => d?.id && d?.data && rawDocMatchesLookup(d.id, d.data, needle));
            if (hit?.id && hit?.data) return mapMigratedWorker(hit.id, hit.data);
          }
        } else if (inner.startsWith('workerPrivate:')) {
          const val = parsed.value as Worker | null;
          if (workerMatchesLookup(val, needle)) return val;
        } else if (inner.startsWith('qr:')) {
          const val = parsed.value as { worker?: Worker | null } | null;
          if (workerMatchesLookup(val?.worker, needle)) return val!.worker!;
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
 *   Step 1 (0 Reads): Check 60-min local cache matching id/docId/workerId/code/qrCode/employeeId/nationalId/legacyId.
 *   Step 2 (1 Read): Direct `getDoc` at `migratedLegacy/{colName}/docs/{docId}`.
 *   Step 3 (Fallback, `limit(1)` only): Query `where(field, '==', value)` with `limit(1)` across
 *     `['workerId', 'qrCode', 'code', 'nationalId']` (for workers) or caller-supplied `fallbackFields`.
 *   Caches found documents immediately for 60 min under both lookup key & real `doc.id`.
 *   Throws QuotaExceededError on HTTP 429 / resource-exhausted so UI NEVER shows "العامل غير موجود" on quota errors!
 */
export async function fetchMigratedDocById(
  colName: string,
  docId: string,
  forceRefresh = false,
  fallbackFields?: string[],
): Promise<{ id: string; data: Record<string, unknown> } | null> {
  const cleanCol = colName.trim();
  const extracted = cleanCol === 'workers' ? extractQrLookupToken(docId) : docId.trim();
  const cleanId = (extracted || docId).trim();
  if (!cleanCol || !cleanId) return null;

  // Step 1: 0-read cache lookup (unless explicit refresh requested)
  if (!forceRefresh) {
    const cachedHit = findCachedMigratedDoc(cleanCol, cleanId);
    if (cachedHit) return cachedHit;
  }

  if (!USE_SUPABASE && isQuotaCircuitOpen()) {
    throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
  }

  const cacheResult = (hit: { id: string; data: Record<string, unknown> }) => {
    setCacheEntry(`v3:migDoc:${cleanCol}:${hit.id}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
    if (hit.id !== cleanId) {
      setCacheEntry(`v3:migDoc:${cleanCol}:${cleanId}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
    }
  };

  try {
    if (USE_SUPABASE) {
      const sbDirect = await sbGetDoc(cleanCol, cleanId, {
        forceRefresh,
        useCache: false,
      });
      if (sbDirect) {
        const hit = { id: sbDirect.id, data: sbDirect.data };
        cacheResult(hit);
        return hit;
      }
      const sbFields =
        fallbackFields && fallbackFields.length > 0
          ? fallbackFields
          : cleanCol === 'workers'
            ? ['code', 'qrCode', 'workerCode', 'workerId', 'employeeCode', 'nationalId']
            : [];
      for (const field of sbFields) {
        const matches = await sbQueryByField(cleanCol, field, cleanId, 1);
        if (matches.length > 0) {
          const hit = { id: matches[0].id, data: matches[0].data };
          cacheResult(hit);
          return hit;
        }
      }
      return null;
    }

    // Step 2: Direct getDoc (1 read)
    const directSnap = await getDoc(doc(db, MIGRATED_ROOT, cleanCol, 'docs', cleanId));
    recordNetworkQuery(1, false, `${MIGRATED_ROOT}/${cleanCol}/docs/${cleanId}`, 'getDoc');
    if (directSnap.exists()) {
      const hit = { id: directSnap.id, data: directSnap.data() as Record<string, unknown> };
      cacheResult(hit);
      return hit;
    }

    // Step 3: Bounded limit(1) fallback across workerId / qrCode / code / nationalId
    const fields =
      fallbackFields && fallbackFields.length > 0
        ? fallbackFields
        : cleanCol === 'workers'
          ? ['workerId', 'qrCode', 'code', 'nationalId']
          : [];

    if (fields.length > 0) {
      const colRef = collection(db, MIGRATED_ROOT, cleanCol, 'docs');
      for (const field of fields) {
        if (isQuotaCircuitOpen()) {
          throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
        }
        const snap = await getDocs(query(colRef, where(field, '==', cleanId), limit(1)));
        recordNetworkQuery(Math.max(1, snap.size), false, `${MIGRATED_ROOT}/${cleanCol}/docs`, `where(${field}, limit 1)`);
        if (!snap.empty) {
          const d = snap.docs[0];
          const hit = { id: d.id, data: d.data() as Record<string, unknown> };
          cacheResult(hit);
          return hit;
        }
      }
    }

    return null;
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err), 'firebase');
      throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
    }
    throw err;
  }
}

export function mapMigratedWorker(docId: string, raw: Record<string, unknown>): Worker {
  const code = asStr(
    pick(raw, ['code', 'empCode', 'employeeCode', 'workerCode', 'employeeId', '_legacyDocId']),
    40,
  ) || docId;
  const legacyId = asStr(pick(raw, ['legacyId', '_legacyDocId']), 120) || undefined;
  const workerId = asStr(pick(raw, ['workerId', 'empId', 'personId']), 64) || undefined;
  const employeeId = asStr(pick(raw, ['employeeId']), 64) || undefined;
  const qrCode = asStr(pick(raw, ['qrCode', 'qr']), 120) || undefined;
  const name = asStr(pick(raw, ['name', 'fullName', 'employeeName', 'workerName', 'Name']), 120) || code;
  const notes = asStr(pick(raw, ['notes', 'note', 'remarks', 'Notes']), 1000);
  return {
    docId,
    legacyId,
    workerId,
    employeeId,
    qrCode,
    code,
    name,
    nameEn: asStr(pick(raw, ['nameEn', 'fullNameEn', 'englishName']), 120) || undefined,
    nationalId: asStr(pick(raw, ['nationalId', 'nid', 'idNumber', 'NationalID', 'national_number']), 30) || undefined,
    idType:
      asStr(pick(raw, ['idType']), 20).toLowerCase() === 'foreign'
        ? 'foreign'
        : asStr(pick(raw, ['idType']), 20).toLowerCase() === 'egyptian'
          ? 'egyptian'
          : undefined,
    nationality: asStr(pick(raw, ['nationality', 'country']), 60) || undefined,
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
    idCardBackImage: safeImg(pick(raw, ['idCardBackImage', 'idCardBack', 'nationalIdBackImage'])) || undefined,
    medicalQuestionnaireImages: Array.isArray(raw.medicalQuestionnaireImages)
      ? (raw.medicalQuestionnaireImages as unknown[])
          .map((item) => safeImg(item))
          .filter((s): s is string => Boolean(s))
          .slice(0, 2)
      : undefined,
    trainingCount: asNum(pick(raw, ['trainingCount', 'trainings']), 0),
    incidentCount: asNum(pick(raw, ['incidentCount', 'incidents']), 0),
    ppeCount: asNum(pick(raw, ['ppeCount', 'ppe']), 0),
    createdBy: asStr(pick(raw, ['createdBy', 'by', 'reporter', '_migratedBy']), 120) || 'migrated',
    created_by: asStr(pick(raw, ['created_by']), 120) || undefined,
    createdByUid: asStr(pick(raw, ['createdByUid', 'created_by']), 120) || undefined,
    createdByEmail: asStr(pick(raw, ['createdByEmail']), 160) || undefined,
    createdByName: asStr(pick(raw, ['createdByName']), 120) || undefined,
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
    workerCode: asStr(pick(raw, ['workerCode', 'employeeCode', 'empCode']), 40) || undefined,
    workerId: asStr(pick(raw, ['workerId', 'employeeId', 'personId']), 64) || undefined,
    workerName: asStr(pick(raw, ['workerName', 'employeeName']), 120) || undefined,
    nationalId: asStr(pick(raw, ['nationalId', 'nid', 'idNumber']), 30) || undefined,
    legacyId: asStr(pick(raw, ['legacyId', '_legacyDocId']), 120) || undefined,
    date,
    endDate: normalizeDateStr(pick(raw, ['endDate'])) || undefined,
    startTime: asStr(pick(raw, ['startTime']), 16) || undefined,
    endTime: asStr(pick(raw, ['endTime']), 16) || undefined,
    status: normalizePermitStatus(pick(raw, ['status', 'state'])),
    notes: asStr(pick(raw, ['notes', 'desc', 'description']), 500) || undefined,
    createdBy: asStr(pick(raw, ['createdBy', 'reporterUid', 'uid']), 120) || safetyOfficer || supervisor || engineer || 'migrated',
    created_by: asStr(pick(raw, ['created_by']), 120) || undefined,
    createdByUid: asStr(pick(raw, ['createdByUid', 'created_by']), 120) || undefined,
    createdByEmail: asStr(pick(raw, ['createdByEmail']), 160) || undefined,
    createdByName: asStr(pick(raw, ['createdByName']), 120) || undefined,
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
    workerId: asStr(pick(raw, ['workerId', 'employeeId', 'personId']), 64) || undefined,
    nationalId: asStr(pick(raw, ['nationalId', 'nid', 'idNumber']), 30) || undefined,
    legacyId: asStr(pick(raw, ['legacyId', '_legacyDocId']), 120) || undefined,
    workerName,
    kind: 'training',
    title,
    subtitle,
    location: asStr(pick(raw, ['location', 'place', 'site', 'zone']), 120) || undefined,
    quantity,
    date: normalizeDateStr(pick(raw, ['date', 'trainingDate', 'createdAt', '_migratedAt'])),
    notes: asStr(pick(raw, ['notes', 'remarks', 'desc']), 1000) || undefined,
    createdBy: asStr(pick(raw, ['createdBy', 'uid']), 120) || owner || 'migrated',
    created_by: asStr(pick(raw, ['created_by']), 120) || undefined,
    createdByUid: asStr(pick(raw, ['createdByUid', 'created_by']), 120) || undefined,
    createdByEmail: asStr(pick(raw, ['createdByEmail']), 160) || undefined,
    createdByName: asStr(pick(raw, ['createdByName']), 120) || undefined,
    createdAt: normalizeTimestamp(pick(raw, ['createdAt', '_migratedAt'])),
  };
}

export const OPERATOR_PHOTO_FIELDS = [
  'driverPhoto',
  'driverPhotoUrl',
  'operatorPhoto',
  'operatorPhotoUrl',
  'photo',
  'photoUrl',
  'image',
  'imageUrl',
  'avatar',
  'workerPhoto',
  'idCardPhoto',
] as const;

export function normalizeArabicName(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
    .replace(/\u0640/g, '') // tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[\u064B-\u065F\u0670]/g, '') // tashkeel
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normPhotoLookupText(val: unknown): string {
  return normalizeArabicName(val);
}

function compactArabicName(norm: string): string {
  return norm.replace(/\s+/g, '');
}

/**
 * Smart normalized Arabic name match (0 false positives on single names):
 * - Exact normalized match
 * - Space-insensitive match (e.g. "عبد الله" vs "عبدالله")
 * - Token-prefix / subset match when shorter name has >= 2 tokens
 *   (e.g. "محمد شحات سعد" matches "محمد شحات سعد احمد")
 */
function arabicNamesMatch(aNorm: string, bNorm: string): boolean {
  if (!aNorm || !bNorm || aNorm.length < 2 || bNorm.length < 2) return false;
  if (aNorm === bNorm) return true;
  const aCompact = compactArabicName(aNorm);
  const bCompact = compactArabicName(bNorm);
  if (aCompact === bCompact) return true;

  const aTokens = aNorm.split(' ').filter(Boolean);
  const bTokens = bNorm.split(' ').filter(Boolean);
  const [shorter, longer] = aTokens.length <= bTokens.length ? [aTokens, bTokens] : [bTokens, aTokens];
  if (shorter.length >= 2) {
    // Ordered prefix match: "محمد شحات سعد" matches "محمد شحات سعد علي"
    const isPrefix = shorter.every((tok, idx) => longer[idx] === tok);
    if (isPrefix) return true;
    // If shorter has >= 3 tokens, allow full token-inclusion match regardless of spacing/extra middle name
    if (shorter.length >= 3) {
      const longerSet = new Set(longer);
      if (shorter.every((tok) => longerSet.has(tok))) return true;
    }
  }
  return false;
}

const PERMIT_PHONE_FIELDS = [
  'phone',
  'driverPhone',
  'operatorPhone',
  'mobile',
  'contactNumber',
  'tel',
  'phoneNumber',
  'driverMobile',
  'operatorMobile',
] as const;

const PERMIT_INDUCTION_FIELDS = [
  'inductionDate',
  'awarenessDate',
  'trainingDate',
  'orientationDate',
  'safetyDate',
  'lectureDate',
] as const;

type PermitWorkerLike = {
  id?: string;
  docId?: string;
  code?: string;
  workerId?: string;
  nationalId?: string;
  legacyId?: string;
  name?: string;
  nameEn?: string;
  phone?: string;
  hireDate?: string;
  inductionDate?: string;
  awarenessDate?: string;
  trainingDate?: string;
  orientationDate?: string;
  photoUrl?: string;
  photo?: string;
  driverPhoto?: string;
  operatorPhoto?: string;
};

interface CachedLookupRow {
  id: string;
  data: Record<string, unknown>;
}

function getAllCachedWorkerRows(extraWorkers?: PermitWorkerLike[]): CachedLookupRow[] {
  const rows: CachedLookupRow[] = [];
  const seen = new Set<string>();
  const pushRow = (id: string, data: Record<string, unknown> | null | undefined) => {
    if (!data || typeof data !== 'object') return;
    const key = (id || String(data.code || data.workerCode || data.nationalId || data.name || '')).trim().toLowerCase();
    if (!key) return;
    // Allow merge even if same id appears across snapshot (compact) and full migCol doc:
    // Use composite key that keeps richer row first when pushed before compact ones.
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ id: id || key, data });
  };

  // 1) In-memory workers passed from React state (usually richest & freshest)
  if (Array.isArray(extraWorkers)) {
    for (const w of extraWorkers) {
      if (!w) continue;
      pushRow(String(w.docId || w.id || w.code || ''), w as unknown as Record<string, unknown>);
    }
  }

  if (typeof localStorage === 'undefined') return rows;

  try {
    const prefix = 'rmed_ro_cache_v2:';
    // 2) Full migrated worker docs & collection caches (contain full phone, photoUrl, inductionDate)
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const inner = k.slice(prefix.length);
      if (inner.startsWith('v3:migCol:workers:')) {
        const cached = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(inner);
        if (!Array.isArray(cached)) continue;
        for (const item of cached) {
          if (item?.id && item?.data) pushRow(item.id, item.data);
        }
      } else if (inner.startsWith('v3:migDoc:workers:')) {
        const cached = peekCache<{ id?: string; data?: Record<string, unknown> }>(inner);
        if (cached?.id && cached?.data) pushRow(cached.id, cached.data);
      } else if (inner.startsWith('workerPrivate:')) {
        const cached = peekCache<Record<string, unknown>>(inner);
        if (cached) pushRow(String(cached.docId || cached.id || cached.code || inner), cached);
      } else if (inner.startsWith('qr:')) {
        const cached = peekCache<{ worker?: Record<string, unknown> | null }>(inner);
        if (cached?.worker) {
          pushRow(String(cached.worker.docId || cached.worker.id || cached.worker.code || inner), cached.worker);
        }
      }
    }

    // 3) Dashboard snapshot, migrated bundles, paged workers, and compact snapshot (0 extra reads)
    const workerLists: unknown[] = [
      peekCache<{ workers?: unknown[] }>('dashboard:initialSnapshot:v3')?.workers,
      peekCache<{ workers?: unknown[] }>('v3:migratedBundle:clinic:v2')?.workers,
      peekCache<{ workers?: unknown[] }>('v3:migratedBundle:noclinic:v2')?.workers,
      peekCache<unknown[]>('v3:migPage:workers:15:v1'),
      peekCache<unknown[]>('v3:migPage:workers:25:v1'),
      peekCache<CompactPublicSnapshot>('v3:compactSnapshot:v1')?.workers,
    ];
    for (const list of workerLists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const w = item as Record<string, unknown>;
        pushRow(String(w.docId || w.id || w.code || ''), w);
      }
    }
  } catch {
    // Ignore restricted localStorage safely
  }

  return rows;
}

function getAllCachedInductionRows(): CachedLookupRow[] {
  const rows: CachedLookupRow[] = [];
  const seen = new Set<string>();
  const pushRow = (id: string, data: Record<string, unknown> | null | undefined) => {
    if (!data || typeof data !== 'object') return;
    const key = (id || `${String(data.workerCode || data.code || '')}|${String(data.workerName || data.name || '')}|${String(data.date || '')}`).toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    rows.push({ id: id || key, data });
  };

  if (typeof localStorage === 'undefined') return rows;

  try {
    // 1) Unified induction collection cache (`v3:migCol:induction:*`)
    for (const item of getCachedRowsByPrefix('v3:migCol:induction:')) {
      pushRow(item.id, item.data);
    }

    // 2) Dashboard snapshot & migrated bundles (`portalEntries` + `records`)
    const snapKeys = [
      'dashboard:initialSnapshot:v3',
      'v3:migratedBundle:clinic:v2',
      'v3:migratedBundle:noclinic:v2',
    ];
    for (const sk of snapKeys) {
      const snap = peekCache<{
        portalEntries?: Array<Record<string, unknown>>;
        records?: Array<Record<string, unknown>>;
      }>(sk);
      if (snap?.portalEntries && Array.isArray(snap.portalEntries)) {
        for (const e of snap.portalEntries) {
          if (e && e.module === 'induction') pushRow(String(e.id || ''), e);
        }
      }
      if (snap?.records && Array.isArray(snap.records)) {
        for (const r of snap.records) {
          if (r && r.kind === 'training') pushRow(String(r.id || ''), r);
        }
      }
    }

    // 3) Local synced training links cache
    const localRaw = localStorage.getItem('rmed_worker_training_links_v1');
    if (localRaw) {
      const parsed = JSON.parse(localRaw) as unknown;
      if (Array.isArray(parsed)) {
        for (const r of parsed) {
          if (r && typeof r === 'object') {
            const rec = r as Record<string, unknown>;
            pushRow(String(rec.id || ''), rec);
          }
        }
      }
    }
  } catch {
    // Ignore restricted localStorage safely
  }

  return rows;
}

function getLocalVehicleMediaPhotoFallback(
  record: Record<string, unknown>,
  parsedExtra: Record<string, unknown>,
  nameCandidates: Set<string>,
): string {
  if (typeof localStorage === 'undefined') return '';
  try {
    const raw = localStorage.getItem('rmed_vehicle_media_v1');
    if (!raw) return '';
    const map = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    if (!map || typeof map !== 'object') return '';
    const keyCandidates = [
      record.id,
      record.reference,
      record.itemCode,
      record.code,
      parsedExtra.code,
      parsedExtra.plateNumber,
    ]
      .map((x) => String(x || '').trim())
      .filter(Boolean);
    for (const k of keyCandidates) {
      const hit = map[k];
      if (!hit) continue;
      for (const f of OPERATOR_PHOTO_FIELDS) {
        const img = safeImg(hit[f]);
        if (img) return img;
      }
    }
    if (nameCandidates.size > 0) {
      for (const hit of Object.values(map)) {
        if (!hit || typeof hit !== 'object') continue;
        const dName = normPhotoLookupText(hit.driverName || hit.operatorName);
        if (!dName) continue;
        if (Array.from(nameCandidates).some((cand) => arabicNamesMatch(cand, dName))) {
          for (const f of OPERATOR_PHOTO_FIELDS) {
            const img = safeImg(hit[f]);
            if (img) return img;
          }
        }
      }
    }
  } catch {
    // Ignore malformed localStorage
  }
  return '';
}

function extractLookupIdentities(
  record: Record<string, unknown>,
  parsedExtra: Record<string, unknown>,
): { idCandidates: Set<string>; nameCandidates: Set<string> } {
  const pickTxt = (keys: string[]): string[] => {
    const out: string[] = [];
    for (const k of keys) {
      const a = String(record[k] ?? '').trim();
      const b = String(parsedExtra[k] ?? '').trim();
      if (a && !out.includes(a)) out.push(a);
      if (b && !out.includes(b)) out.push(b);
    }
    return out;
  };
  const idCandidates = new Set(
    pickTxt([
      'workerId',
      'driverId',
      'operatorId',
      'workerCode',
      'employeeCode',
      'empCode',
      'nationalId',
      'nid',
      'idNumber',
      'legacyId',
    ])
      .map((s) => s.toLowerCase())
      .filter(Boolean),
  );
  const nameCandidates = new Set(
    pickTxt(['driverName', 'operatorName', 'operator', 'workerName', 'employeeName', 'driver', 'name'])
      .map(normPhotoLookupText)
      .filter((s) => s.length >= 2),
  );
  return { idCandidates, nameCandidates };
}

function rowMatchesIdentity(
  rowId: string,
  d: Record<string, unknown>,
  idCandidates: Set<string>,
  nameCandidates: Set<string>,
): 'id' | 'name' | null {
  if (idCandidates.size > 0) {
    const wIds = [
      rowId,
      d.id,
      d.docId,
      d.code,
      d.workerCode,
      d.employeeCode,
      d.empCode,
      d.workerId,
      d.employeeId,
      d.driverId,
      d.nationalId,
      d.nid,
      d.idNumber,
      d.legacyId,
      d._legacyDocId,
    ]
      .map((x) => String(x || '').trim().toLowerCase())
      .filter(Boolean);
    if (wIds.some((id) => idCandidates.has(id))) return 'id';
  }
  if (nameCandidates.size > 0) {
    const wNames = [d.name, d.nameEn, d.fullName, d.workerName, d.employeeName, d.driverName, d.operatorName, d.traineeName]
      .map(normPhotoLookupText)
      .filter((s) => s.length >= 2);
    for (const nm of wNames) {
      for (const cand of nameCandidates) {
        if (arabicNamesMatch(cand, nm)) return 'name';
      }
    }
  }
  return null;
}

/**
 * Resolves a valid driver/operator photo URL or base64 data URL from any vehicle/equipment record.
 * Order (0 extra Firestore reads):
 *  1) Record top-level fields & parsed `extraJson` across all standard photo keys.
 *  2) Local `rmed_vehicle_media_v1` cache.
 *  3) ALL cached workers (`extraWorkers`, `v3:migCol:workers:*`, `v3:migDoc:workers:*`,
 *     `dashboard:initialSnapshot:v3`, `v3:compactSnapshot:v1`, migrated bundles, `workerPrivate:*`, `qr:*`)
 *     matching IDs first, then normalized Arabic name (including prefix/token subset match).
 */
export function resolveOperatorPhoto(
  record: Record<string, unknown> | null | undefined,
  extraWorkers?: PermitWorkerLike[],
): string {
  if (!record || typeof record !== 'object') return '';
  const parsedExtra = parseExtraJsonRecord(record.extraJson);

  for (const field of OPERATOR_PHOTO_FIELDS) {
    const direct = safeImg(record[field]);
    if (direct) return direct;
    const nested = safeImg(parsedExtra[field]);
    if (nested) return nested;
  }

  const { idCandidates, nameCandidates } = extractLookupIdentities(record, parsedExtra);

  const localVehiclePhoto = getLocalVehicleMediaPhotoFallback(record, parsedExtra, nameCandidates);
  if (localVehiclePhoto) return localVehiclePhoto;

  if (idCandidates.size === 0 && nameCandidates.size === 0) return '';

  const allWorkers = getAllCachedWorkerRows(extraWorkers);
  const pickRowPhoto = (d: Record<string, unknown>): string => {
    for (const field of OPERATOR_PHOTO_FIELDS) {
      const hit = safeImg(d[field]);
      if (hit) return hit;
    }
    return '';
  };

  // Pass 1: exact ID match (highest precision)
  if (idCandidates.size > 0) {
    for (const row of allWorkers) {
      const wPhoto = pickRowPhoto(row.data);
      if (!wPhoto) continue;
      if (rowMatchesIdentity(row.id, row.data, idCandidates, new Set()) === 'id') {
        return wPhoto;
      }
    }
  }

  // Pass 2: normalized Arabic name match (supports "محمد شحات سعد" -> "محمد شحات سعد احمد")
  if (nameCandidates.size > 0) {
    for (const row of allWorkers) {
      const wPhoto = pickRowPhoto(row.data);
      if (!wPhoto) continue;
      if (rowMatchesIdentity(row.id, row.data, new Set(), nameCandidates) === 'name') {
        return wPhoto;
      }
    }
  }

  return '';
}

export interface VehicleOperatorDetails {
  phone: string;
  inductionDate: string;
  inductionFromRealSource: boolean;
  personPhoto: string;
  matchedWorker: boolean;
  matchedInduction: boolean;
}

/**
 * Unified 0-read resolver for vehicle / heavy equipment / lifting equipment operator details:
 * - Phone: checks `record` & `extraJson` (`phone`, `driverPhone`, `operatorPhone`, `mobile`,
 *   `contactNumber`, `tel`, `phoneNumber`, `driverMobile`, `operatorMobile`), then ALL cached workers
 *   and inductions by ID or normalized Arabic name.
 * - Induction Date: checks explicit fields (`inductionDate`, `awarenessDate`, `trainingDate`,
 *   `orientationDate`, `safetyDate`, `lectureDate`), then cached inductions (`v3:migCol:induction:*`,
 *   snapshots, bundles, `rmed_worker_training_links_v1`), then cached workers (including `hireDate`),
 *   then `options.inductionDetail`, and finally `record.date` / `extraJson.date`.
 * - Driver/Operator Photo: delegates to `resolveOperatorPhoto` with normalized Arabic name fallback.
 */
export function resolveVehicleOperatorDetails(
  record: Record<string, unknown> | null | undefined,
  extraWorkers?: PermitWorkerLike[],
  options?: {
    personName?: string;
    inductionDetail?: string;
  },
): VehicleOperatorDetails {
  if (!record || typeof record !== 'object') {
    return {
      phone: '',
      inductionDate: '',
      inductionFromRealSource: false,
      personPhoto: '',
      matchedWorker: false,
      matchedInduction: false,
    };
  }

  const parsedExtra = parseExtraJsonRecord(record.extraJson);
  const enrichedRecord: Record<string, unknown> = {
    ...record,
    ...(options?.personName
      ? {
          driverName: options.personName,
          operatorName: options.personName,
        }
      : {}),
  };

  let phone = '';
  for (const field of PERMIT_PHONE_FIELDS) {
    const val = String(enrichedRecord[field] ?? parsedExtra[field] ?? '').trim();
    if (val) {
      phone = val;
      break;
    }
  }

  let inductionDate = '';
  let inductionFromRealSource = false;
  for (const field of PERMIT_INDUCTION_FIELDS) {
    const d = normalizeDateStr(enrichedRecord[field] ?? parsedExtra[field]);
    if (d) {
      inductionDate = d;
      inductionFromRealSource = true;
      break;
    }
  }

  const { idCandidates, nameCandidates } = extractLookupIdentities(enrichedRecord, parsedExtra);
  let matchedWorker = false;
  let matchedInduction = false;

  if ((idCandidates.size > 0 || nameCandidates.size > 0) && (!phone || !inductionDate)) {
    const allWorkers = getAllCachedWorkerRows(extraWorkers);
    for (const row of allWorkers) {
      const m = rowMatchesIdentity(row.id, row.data, idCandidates, nameCandidates);
      if (!m) continue;
      matchedWorker = true;
      if (!phone) {
        const wPhone = asStr(pick(row.data, [...PERMIT_PHONE_FIELDS]), 40);
        if (wPhone) phone = wPhone;
      }
      if (!inductionDate) {
        const wInd = normalizeDateStr(pick(row.data, [...PERMIT_INDUCTION_FIELDS]));
        if (wInd) {
          inductionDate = wInd;
          inductionFromRealSource = true;
        }
      }
      if (phone && inductionDate) break;
    }

    const allInductions = getAllCachedInductionRows();
    for (const row of allInductions) {
      const m = rowMatchesIdentity(row.id, row.data, idCandidates, nameCandidates);
      if (!m) continue;
      matchedInduction = true;
      if (!phone) {
        const iPhone = asStr(pick(row.data, [...PERMIT_PHONE_FIELDS]), 40);
        if (iPhone) phone = iPhone;
      }
      if (!inductionDate) {
        const iDate = normalizeDateStr(pick(row.data, [...PERMIT_INDUCTION_FIELDS, 'date', 'createdAt']));
        if (iDate) {
          inductionDate = iDate;
          inductionFromRealSource = true;
        }
      }
      if (phone && inductionDate) break;
    }

    // Fallback to worker `hireDate` when no explicit induction record date exists
    if (!inductionDate && matchedWorker) {
      for (const row of allWorkers) {
        if (!rowMatchesIdentity(row.id, row.data, idCandidates, nameCandidates)) continue;
        const hd = normalizeDateStr(pick(row.data, ['hireDate', 'date']));
        if (hd) {
          inductionDate = hd;
          inductionFromRealSource = true;
          break;
        }
      }
    }
  }

  if (!inductionDate && options?.inductionDetail) {
    const matchedDate = options.inductionDetail.match(/\d{4}-\d{2}-\d{2}/)?.[0] || '';
    if (matchedDate) {
      inductionDate = matchedDate;
      inductionFromRealSource = true;
    }
  }

  // Final fallback requested by spec: record.date / extraJson.date
  if (!inductionDate) {
    const fallbackDate = normalizeDateStr(enrichedRecord.date ?? parsedExtra.date);
    if (fallbackDate) inductionDate = fallbackDate;
  }

  const personPhoto = resolveOperatorPhoto(
    {
      ...enrichedRecord,
      ...parsedExtra,
      driverName: options?.personName || enrichedRecord.driverName || parsedExtra.driverName,
      operatorName: options?.personName || enrichedRecord.operatorName || parsedExtra.operatorName,
    },
    extraWorkers,
  );

  return {
    phone,
    inductionDate,
    inductionFromRealSource,
    personPhoto,
    matchedWorker,
    matchedInduction,
  };
}

export interface SafetyPermitCardData {
  moduleKey: 'vehicles' | 'heavy_equipment' | 'lifting_equipment';
  headerTitle: string;
  code: string;
  personName: string;
  personPhoto: string;
  equipmentType: string;
  plateOrAssetLabel: string;
  plateOrAssetCode: string;
  phone: string;
  inductionDate: string;
  inductionAttended: boolean;
  contractor: string;
  approved: boolean;
  statusLabelAr: string;
  statusLabelEn: string;
  qrUrl: string;
}

const PERMIT_HEADER_TITLES: Record<'vehicles' | 'heavy_equipment' | 'lifting_equipment', string> = {
  vehicles: 'NEWKAIRO • VEHICLE SAFETY PERMIT',
  heavy_equipment: 'NEWKAIRO • HEAVY EQUIPMENT PERMIT',
  lifting_equipment: 'NEWKAIRO • LIFTING EQUIPMENT PERMIT',
};

export type QrAssetModuleKey = 'vehicles' | 'heavy_equipment' | 'lifting_equipment';

const QR_ASSET_TARGETS: Array<{ col: 'vehicles' | 'heavyEquipment' | 'liftingEquipment'; module: QrAssetModuleKey }> = [
  { col: 'vehicles', module: 'vehicles' },
  { col: 'heavyEquipment', module: 'heavy_equipment' },
  { col: 'liftingEquipment', module: 'lifting_equipment' },
];

export function inferQrAssetModuleByCode(rawCode: string): QrAssetModuleKey | null {
  const upper = rawCode.trim().toUpperCase();
  if (/^(VE|VEH|CAR|TRK|BUS|VAN)-/.test(upper)) return 'vehicles';
  if (/^(HE|HV|HEAVY|EQ|EXC|LDR|GEN)-/.test(upper)) return 'heavy_equipment';
  if (/^(LE|LIFT|CRN|CRANE|FRK|MANLIFT)-/.test(upper)) return 'lifting_equipment';
  return null;
}

export function isLikelyAssetQrCode(rawCode: string): boolean {
  return inferQrAssetModuleByCode(rawCode) !== null;
}

function parseExtraJsonRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function buildAssetPermitCard(
  moduleKey: QrAssetModuleKey,
  entry: PortalEntry,
  rawData?: Record<string, unknown>,
): SafetyPermitCardData {
  const merged: Record<string, unknown> = {
    ...(rawData || {}),
    ...(entry as unknown as Record<string, unknown>),
  };
  const extra = parseExtraJsonRecord(merged.extraJson);
  const code = String(
    entry.reference || entry.itemCode || merged.code || entry.id || '',
  ).trim() || '—';
  const personName = String(
    entry.driverName ||
      entry.operatorName ||
      entry.operator ||
      entry.workerName ||
      extra.driverName ||
      extra.operatorName ||
      '—',
  ).trim() || '—';
  const equipmentType = String(
    entry.title ||
      merged.vehicleType ||
      merged.equipmentType ||
      extra.vehicleType ||
      extra.equipmentType ||
      entry.subType ||
      '—',
  ).trim() || '—';
  const contractor = String(
    entry.contractor || merged.company || extra.contractor || extra.company || '',
  ).trim();
  return resolveSafetyPermitCardData(moduleKey, merged, {
    code,
    personName,
    equipmentType,
    contractor,
    status: entry.status,
  });
}

function assetRowMatchesToken(
  rowId: string,
  raw: Record<string, unknown>,
  needleLower: string,
): boolean {
  if (!needleLower) return false;
  const extra = parseExtraJsonRecord(raw.extraJson);
  const candidates = [
    rowId,
    raw._legacyDocId,
    raw.code,
    raw.reference,
    raw.itemCode,
    raw.plateNumber,
    raw.vehicleNumber,
    raw.plateNo,
    raw.carNumber,
    raw.equipmentNumber,
    raw.assetCode,
    raw.serialNumber,
    raw.serial,
    extra.code,
    extra.plateNumber,
    extra.vehicleNumber,
    extra.equipmentNumber,
    extra.assetCode,
    extra.serialNumber,
  ];
  return candidates.some((c) => typeof c === 'string' && c.trim().toLowerCase() === needleLower);
}

/**
 * 0-Read local cache lookup for vehicle / heavy equipment / lifting equipment QR codes.
 */
export function findCachedMigratedAssetByCode(rawToken: string): {
  module: QrAssetModuleKey;
  entry: PortalEntry;
  permitCard: SafetyPermitCardData;
} | null {
  const token = rawToken.trim();
  if (!token) return null;
  const needleLower = token.toLowerCase();

  for (const target of QR_ASSET_TARGETS) {
    // Direct single-doc cache hit
    const direct = peekCache<{ id: string; data: Record<string, unknown> }>(
      `v3:migDoc:${target.col}:${token}:v1`,
    );
    if (direct && direct.data) {
      const entry = mapMigratedPortalDoc(target.module, target.col, direct.id, direct.data);
      return {
        module: target.module,
        entry,
        permitCard: buildAssetPermitCard(target.module, entry, direct.data),
      };
    }
    // Cached collection bucket hit
    const rows = getCachedRowsByPrefix(`v3:migCol:${target.col}:`);
    for (const row of rows) {
      if (assetRowMatchesToken(row.id, row.data, needleLower)) {
        const entry = mapMigratedPortalDoc(target.module, target.col, row.id, row.data);
        return {
          module: target.module,
          entry,
          permitCard: buildAssetPermitCard(target.module, entry, row.data),
        };
      }
    }
  }

  // Fallback to cached dashboard snapshot portalEntries (0 reads)
  const snap = peekCache<{ portalEntries?: PortalEntry[] }>('dashboard:initialSnapshot:v3')
    || peekCache<{ portalEntries?: PortalEntry[] }>('v3:migratedBundle:clinic:v2');
  if (snap && Array.isArray(snap.portalEntries)) {
    for (const e of snap.portalEntries) {
      if (
        e.module !== 'vehicles' &&
        e.module !== 'heavy_equipment' &&
        e.module !== 'lifting_equipment'
      ) {
        continue;
      }
      const rawMap = e as unknown as Record<string, unknown>;
      if (assetRowMatchesToken(e.id, rawMap, needleLower)) {
        return {
          module: e.module,
          entry: e,
          permitCard: buildAssetPermitCard(e.module, e),
        };
      }
    }
  }
  return null;
}

/**
 * Low-read public QR asset resolver for vehicles / heavyEquipment / liftingEquipment:
 *   Step 1 (0 Reads): Check localStorage cache first.
 *   Step 2 (1 Read): Direct `getDoc` on `migratedLegacy/{col}/docs/{code}` using prefix inference
 *   and cache result locally for 6 hours.
 */
export async function loadPublicQrAssetByCode(
  rawToken: string,
  forceRefresh = false,
): Promise<{
  module: QrAssetModuleKey;
  entry: PortalEntry;
  permitCard: SafetyPermitCardData;
} | null> {
  const token = rawToken.trim();
  if (!token) return null;

  if (!forceRefresh) {
    const cached = findCachedMigratedAssetByCode(token);
    if (cached) return cached;
  }

  if (!USE_SUPABASE && isQuotaCircuitOpen()) {
    throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
  }

  const inferred = inferQrAssetModuleByCode(token);
  const targetsToTry = inferred
    ? QR_ASSET_TARGETS.filter((t) => t.module === inferred)
    : QR_ASSET_TARGETS;

  const lookupIds = Array.from(new Set([token, token.toUpperCase(), token.toLowerCase()]));
  let lastError: unknown = null;

  for (const target of targetsToTry) {
    for (const idCandidate of lookupIds) {
      try {
        if (USE_SUPABASE) {
          const sbAsset = await sbGetDoc(target.col, idCandidate, {
            forceRefresh,
            useCache: false,
          });
          if (sbAsset) {
            const hit = { id: sbAsset.id, data: sbAsset.data };
            setCacheEntry(`v3:migDoc:${target.col}:${hit.id}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
            if (hit.id !== token) {
              setCacheEntry(`v3:migDoc:${target.col}:${token}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
            }
            const entry = mapMigratedPortalDoc(target.module, target.col, hit.id, hit.data);
            return {
              module: target.module,
              entry,
              permitCard: buildAssetPermitCard(target.module, entry, hit.data),
            };
          }
          break;
        }
        const directSnap = await getDoc(doc(db, MIGRATED_ROOT, target.col, 'docs', idCandidate));
        recordNetworkQuery(1, false, `${MIGRATED_ROOT}/${target.col}/docs/${idCandidate}`, 'getDoc');
        if (directSnap.exists()) {
          const hit = { id: directSnap.id, data: directSnap.data() as Record<string, unknown> };
          setCacheEntry(`v3:migDoc:${target.col}:${hit.id}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
          if (hit.id !== token) {
            setCacheEntry(`v3:migDoc:${target.col}:${token}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
          }
          const entry = mapMigratedPortalDoc(target.module, target.col, hit.id, hit.data);
          return {
            module: target.module,
            entry,
            permitCard: buildAssetPermitCard(target.module, entry, hit.data),
          };
        }
        // Only try alternate case variants if token differs in case and first wasn't exact uppercase
        break;
      } catch (err) {
        if (!USE_SUPABASE && isQuotaError(err)) {
          tripQuotaCircuit(err instanceof Error ? err.message : String(err), 'firebase');
          throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
        }
        lastError = err;
      }
    }
    // Single bounded limit(1) fallback by reference/code/plateNumber when prefix matches this collection
    if (inferred) {
      for (const field of ['reference', 'code', 'plateNumber', 'itemCode']) {
        try {
          if (USE_SUPABASE) {
            const matches = await sbQueryByField(target.col, field, token, 1);
            if (matches.length > 0) {
              const hit = { id: matches[0].id, data: matches[0].data };
              setCacheEntry(`v3:migDoc:${target.col}:${hit.id}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
              setCacheEntry(`v3:migDoc:${target.col}:${token}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
              const entry = mapMigratedPortalDoc(target.module, target.col, hit.id, hit.data);
              return {
                module: target.module,
                entry,
                permitCard: buildAssetPermitCard(target.module, entry, hit.data),
              };
            }
            continue;
          }
          if (isQuotaCircuitOpen()) throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
          const snap = await getDocs(
            query(collection(db, MIGRATED_ROOT, target.col, 'docs'), where(field, '==', token), limit(1)),
          );
          recordNetworkQuery(Math.max(1, snap.size), false, `${MIGRATED_ROOT}/${target.col}/docs`, `where(${field}, limit 1)`);
          if (!snap.empty) {
            const d = snap.docs[0];
            const hit = { id: d.id, data: d.data() as Record<string, unknown> };
            setCacheEntry(`v3:migDoc:${target.col}:${hit.id}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
            setCacheEntry(`v3:migDoc:${target.col}:${token}:v1`, hit, CACHE_TTL.WORKER_PROFILE_MS, true);
            const entry = mapMigratedPortalDoc(target.module, target.col, hit.id, hit.data);
            return {
              module: target.module,
              entry,
              permitCard: buildAssetPermitCard(target.module, entry, hit.data),
            };
          }
        } catch (err) {
          if (!USE_SUPABASE && (err instanceof QuotaExceededError || isQuotaError(err))) {
            tripQuotaCircuit(err instanceof Error ? err.message : String(err), 'firebase');
            throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
          }
          lastError = err;
        }
      }
    }
  }

  if (lastError) throw lastError;
  return null;
}

function getCachedRowsByPrefix(
  innerPrefix: string,
): Array<{ id: string; data: Record<string, unknown> }> {
  if (typeof localStorage === 'undefined') return [];
  const rows: Array<{ id: string; data: Record<string, unknown> }> = [];
  const seen = new Set<string>();
  try {
    const prefix = 'rmed_ro_cache_v2:';
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const inner = k.slice(prefix.length);
      if (!inner.startsWith(innerPrefix)) continue;
      const cached = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(inner);
      if (!Array.isArray(cached)) continue;
      for (const item of cached) {
        if (!item || !item.id || seen.has(item.id)) continue;
        seen.add(item.id);
        rows.push(item);
      }
    }
  } catch {
    // Ignore restricted localStorage safely
  }
  return rows;
}

/**
 * Builds the unified, print-friendly Safety Permit Card payload for
 * `vehicles`, `heavy_equipment`, and `lifting_equipment` with **0 extra Reads**.
 */
export function resolveSafetyPermitCardData(
  moduleKey: 'vehicles' | 'heavy_equipment' | 'lifting_equipment',
  record: Record<string, unknown>,
  options: {
    code: string;
    personName: string;
    equipmentType: string;
    contractor?: string;
    status?: string;
    inductionAttended?: boolean;
    inductionDetail?: string;
    extraWorkers?: Array<{
      id?: string;
      code?: string;
      workerId?: string;
      nationalId?: string;
      legacyId?: string;
      name?: string;
      nameEn?: string;
      phone?: string;
      hireDate?: string;
      photoUrl?: string;
    }>;
  },
): SafetyPermitCardData {
  const parsedExtra = parseExtraJsonRecord(record.extraJson);

  const cleanCode = String(options.code || record.reference || record.itemCode || record.id || '').trim() || '—';
  const operatorDetails = resolveVehicleOperatorDetails(record, options.extraWorkers, {
    personName: options.personName,
    inductionDetail: options.inductionDetail,
  });
  const personPhoto = operatorDetails.personPhoto;
  const phone = operatorDetails.phone;
  const inductionDate = operatorDetails.inductionDate;
  const inductionAttended = Boolean(
    options.inductionAttended ||
      (operatorDetails.inductionFromRealSource && (operatorDetails.matchedInduction || operatorDetails.matchedWorker || inductionDate)),
  );

  // Plate / Asset Code priority list (record + extraJson)
  const plateFields = [
    'plateNumber',
    'vehicleNumber',
    'plateNo',
    'carNumber',
    'equipmentNumber',
    'assetCode',
    'serialNumber',
    'plate',
    'code',
    'equipmentCode',
    'serial',
    'itemCode',
    'reference',
  ];
  let plateOrAssetCode = '';
  for (const field of plateFields) {
    const val = String(record[field] ?? parsedExtra[field] ?? '').trim();
    if (val) {
      plateOrAssetCode = val;
      break;
    }
  }
  if (!plateOrAssetCode) plateOrAssetCode = cleanCode;

  const rawStatus = String(options.status || record.status || 'Pass').trim();
  const approved = rawStatus !== 'Fail' && rawStatus !== 'InProgress';
  const statusLabelAr =
    rawStatus === 'Fail' ? 'مرفوض' : rawStatus === 'InProgress' ? 'تحت الصيانة' : 'فحص فني معتمد';
  const statusLabelEn =
    rawStatus === 'Fail' ? 'REJECTED' : rawStatus === 'InProgress' ? 'MAINTENANCE' : 'APPROVED';

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const qrUrl = `${origin}/?code=${encodeURIComponent(cleanCode)}`;

  return {
    moduleKey,
    headerTitle: PERMIT_HEADER_TITLES[moduleKey],
    code: cleanCode,
    personName: options.personName.trim() || 'غير محدد',
    personPhoto,
    equipmentType: options.equipmentType.trim() || 'غير محدد',
    plateOrAssetLabel: moduleKey === 'vehicles' ? 'رقم اللوحة / المركبة' : 'كود / رقم المعدة',
    plateOrAssetCode,
    phone,
    inductionDate,
    inductionAttended,
    contractor: String(options.contractor || record.contractor || '').trim(),
    approved,
    statusLabelAr,
    statusLabelEn,
    qrUrl,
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
    workerId: asStr(pick(raw, ['workerId', 'employeeId', 'personId']), 64) || undefined,
    nationalId: asStr(pick(raw, ['nationalId', 'nid', 'idNumber']), 30) || undefined,
    legacyId: asStr(pick(raw, ['legacyId', '_legacyDocId']), 120) || undefined,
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
    extraJson:
      typeof raw.extraJson === 'string'
        ? raw.extraJson
        : raw.extraJson && typeof raw.extraJson === 'object'
          ? JSON.stringify(raw.extraJson)
          : undefined,
    driverId: asStr(pick(raw, ['driverId', 'operatorId']), 64) || undefined,
    driverName: asStr(pick(raw, ['driverName', 'driver']), 120) || undefined,
    operatorName: asStr(pick(raw, ['operatorName', 'operator']), 120) || undefined,
    driverPhoto: safeImg(raw.driverPhoto) || undefined,
    driverPhotoUrl: safeImg(raw.driverPhotoUrl) || undefined,
    operatorPhoto: safeImg(raw.operatorPhoto) || undefined,
    operatorPhotoUrl: safeImg(raw.operatorPhotoUrl) || undefined,
    photo: safeImg(raw.photo) || undefined,
    photoUrl: safeImg(raw.photoUrl) || undefined,
    image: safeImg(raw.image) || undefined,
    imageUrl: safeImg(raw.imageUrl) || undefined,
    avatar: safeImg(raw.avatar) || undefined,
    workerPhoto: safeImg(raw.workerPhoto) || undefined,
    idCardPhoto: safeImg(raw.idCardPhoto) || undefined,
    plateNumber: asStr(pick(raw, ['plateNumber', 'plateNo', 'plate']), 60) || undefined,
    vehicleNumber: asStr(pick(raw, ['vehicleNumber', 'carNumber']), 60) || undefined,
    plateNo: asStr(pick(raw, ['plateNo']), 60) || undefined,
    carNumber: asStr(pick(raw, ['carNumber']), 60) || undefined,
    equipmentNumber: asStr(pick(raw, ['equipmentNumber']), 60) || undefined,
    assetCode: asStr(pick(raw, ['assetCode']), 60) || undefined,
    serialNumber: asStr(pick(raw, ['serialNumber', 'serialNo', 'serial']), 80) || undefined,
    plate: asStr(pick(raw, ['plate']), 60) || undefined,
    phone: asStr(pick(raw, ['phone', 'driverPhone', 'operatorPhone', 'mobile', 'contactNumber', 'tel', 'phoneNumber', 'driverMobile', 'operatorMobile']), 40) || undefined,
    driverPhone: asStr(pick(raw, ['driverPhone', 'driverMobile']), 40) || undefined,
    operatorPhone: asStr(pick(raw, ['operatorPhone', 'operatorMobile']), 40) || undefined,
    mobile: asStr(pick(raw, ['mobile', 'phoneNumber']), 40) || undefined,
    contactNumber: asStr(pick(raw, ['contactNumber']), 40) || undefined,
    inductionDate: normalizeDateStr(pick(raw, ['inductionDate', 'awarenessDate', 'trainingDate', 'orientationDate', 'safetyDate', 'lectureDate'])) || undefined,
    createdBy: asStr(pick(raw, ['createdBy', 'uid']), 120) || owner || 'migrated',
    created_by: asStr(pick(raw, ['created_by']), 120) || undefined,
    createdByUid: asStr(pick(raw, ['createdByUid', 'created_by']), 120) || undefined,
    createdByEmail: asStr(pick(raw, ['createdByEmail']), 160) || undefined,
    createdByName: asStr(pick(raw, ['createdByName']), 120) || undefined,
    createdAt: normalizeTimestamp(pick(raw, ['createdAt', '_migratedAt'])),
  };
}

export interface MigratedDashboardBundle {
  workers: Worker[];
  records: HseRecord[];
  permits: Permit[];
  portalEntries: PortalEntry[];
  sourceBackend?: 'supabase' | 'firebase';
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

const HEAVY_DASHBOARD_COLLECTIONS = new Set(['workers', 'induction', 'powerTools']);

function buildMigratedBundleFromRaw(params: {
  rawWorkers: Array<{ id: string; data: Record<string, unknown> }>;
  rawPermits: Array<{ id: string; data: Record<string, unknown> }>;
  rawTrain: Array<{ id: string; data: Record<string, unknown> }>;
  rawInduction: Array<{ id: string; data: Record<string, unknown> }>;
  portalDocsByCol: Map<string, Array<{ id: string; data: Record<string, unknown> }>>;
}): MigratedDashboardBundle {
  const workers = params.rawWorkers.map((d) => mapMigratedWorker(d.id, d.data));
  const permits = params.rawPermits.map((d) => mapMigratedPermit(d.id, d.data));
  const records: HseRecord[] = [
    ...params.rawTrain.map((d) => mapMigratedTrainingToRecord('train', d.id, d.data)),
    ...params.rawInduction.map((d) => mapMigratedTrainingToRecord('induction', d.id, d.data)),
  ];

  const portalEntries: PortalEntry[] = [];
  PORTAL_SOURCE_MAP.forEach((spec) => {
    const docs = params.portalDocsByCol.get(spec.col) || [];
    for (const d of docs) {
      portalEntries.push(mapMigratedPortalDoc(spec.module, spec.col, d.id, d.data));
    }
  });

  // Sort by date desc in memory safely (never drops docs missing createdAt!)
  permits.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  records.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  portalEntries.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  return {
    workers,
    records,
    permits,
    portalEntries,
    sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
  };
}

/**
 * Fetches & maps real migrated legacy data from Supabase / V3 `migratedLegacy/{col}/docs`.
 * Supports two-phase loading (`deferHeavy: true` + `onHeavyReady`) so light collections render
 * immediately while heavy base64-image collections (`workers`, `induction`, `powerTools`) sync
 * silently in the background.
 */
export async function loadMigratedDashboardBundle(options?: {
  includeClinic?: boolean;
  forceRefresh?: boolean;
  deferHeavy?: boolean;
  onHeavyReady?: (bundle: MigratedDashboardBundle) => void;
  onHeavyError?: (err: unknown) => void;
}): Promise<MigratedDashboardBundle> {
  console.log('[SB MODE]', USE_SUPABASE);
  const includeClinic = options?.includeClinic !== false;
  const cacheKey = includeClinic ? 'v3:migratedBundle:clinic:v2' : 'v3:migratedBundle:noclinic:v2';
  const coreLimit = USE_SUPABASE ? 5000 : 25;

  // Two-phase fast-first path: await light collections only, return immediately with any cached heavy docs,
  // and finish heavy collections (`workers`, `induction`, `powerTools`) silently in the background.
  if (options?.deferHeavy && USE_SUPABASE) {
    const lightSpecs = PORTAL_SOURCE_MAP.filter((spec) => !HEAVY_DASHBOARD_COLLECTIONS.has(spec.col));
    const heavySpecs = PORTAL_SOURCE_MAP.filter((spec) => HEAVY_DASHBOARD_COLLECTIONS.has(spec.col));

    const [rawPermits, rawTrain, ...lightPortalResults] = await Promise.all([
      fetchMigratedDocsSafe('permits', coreLimit, options.forceRefresh),
      fetchMigratedDocsSafe('train', coreLimit, options.forceRefresh),
      ...lightSpecs.map((spec) =>
        spec.col === 'clinicTransactions' && !includeClinic
          ? Promise.resolve([] as Array<{ id: string; data: Record<string, unknown> }>)
          : fetchMigratedDocsSafe(spec.col, USE_SUPABASE ? 5000 : spec.cap, options.forceRefresh),
      ),
    ]);

    const portalDocsByCol = new Map<string, Array<{ id: string; data: Record<string, unknown> }>>();
    lightSpecs.forEach((spec, idx) => {
      portalDocsByCol.set(spec.col, lightPortalResults[idx] || []);
    });

    // Seed heavy collections from existing localStorage cache if present so UI never flashes empty
    const cachedWorkersRaw =
      peekCache<Array<{ id: string; data: Record<string, unknown> }>>(`v3:migCol:workers:${coreLimit}:v1`) || [];
    const cachedInductionRaw =
      peekCache<Array<{ id: string; data: Record<string, unknown> }>>(`v3:migCol:induction:${coreLimit}:v1`) || [];
    heavySpecs.forEach((spec) => {
      const cap = USE_SUPABASE ? 5000 : spec.cap;
      const cachedHeavy =
        peekCache<Array<{ id: string; data: Record<string, unknown> }>>(`v3:migCol:${spec.col}:${cap}:v1`) || [];
      portalDocsByCol.set(spec.col, cachedHeavy);
    });

    const initialBundle = buildMigratedBundleFromRaw({
      rawWorkers: cachedWorkersRaw,
      rawPermits,
      rawTrain,
      rawInduction: cachedInductionRaw,
      portalDocsByCol,
    });

    // Fire heavy collections in the background (non-blocking)
    void Promise.all([
      fetchMigratedDocsSafe('workers', coreLimit, options.forceRefresh),
      fetchMigratedDocsSafe('induction', coreLimit, options.forceRefresh),
      ...heavySpecs.map((spec) =>
        fetchMigratedDocsSafe(spec.col, USE_SUPABASE ? 5000 : spec.cap, options.forceRefresh),
      ),
    ])
      .then(([rawWorkers, rawInduction, ...heavyPortalResults]) => {
        const fullPortalDocsByCol = new Map(portalDocsByCol);
        heavySpecs.forEach((spec, idx) => {
          fullPortalDocsByCol.set(spec.col, heavyPortalResults[idx] || []);
        });
        const fullBundle = buildMigratedBundleFromRaw({
          rawWorkers,
          rawPermits,
          rawTrain,
          rawInduction,
          portalDocsByCol: fullPortalDocsByCol,
        });
        if (
          fullBundle.workers.length > 0 ||
          fullBundle.records.length > 0 ||
          fullBundle.permits.length > 0 ||
          fullBundle.portalEntries.length > 0
        ) {
          setCacheEntry(cacheKey, fullBundle, CACHE_TTL.COLLECTION_PAGE_MS, true);
        }
        options.onHeavyReady?.(fullBundle);
      })
      .catch((heavyErr) => {
        console.warn('[SB HEAVY BG ERROR]', heavyErr);
        options.onHeavyError?.(heavyErr);
      });

    return initialBundle;
  }

  const result = await cachedFetch<MigratedDashboardBundle>(
    cacheKey,
    CACHE_TTL.COLLECTION_PAGE_MS,
    async () => {
      const [rawWorkers, rawPermits, rawTrain, rawInduction, ...portalResults] = await Promise.all([
        fetchMigratedDocsSafe('workers', coreLimit, options?.forceRefresh),
        fetchMigratedDocsSafe('permits', coreLimit, options?.forceRefresh),
        fetchMigratedDocsSafe('train', coreLimit, options?.forceRefresh),
        fetchMigratedDocsSafe('induction', coreLimit, options?.forceRefresh),
        ...PORTAL_SOURCE_MAP.map((spec) =>
          spec.col === 'clinicTransactions' && !includeClinic
            ? Promise.resolve([] as Array<{ id: string; data: Record<string, unknown> }>)
            : fetchMigratedDocsSafe(spec.col, USE_SUPABASE ? 5000 : spec.cap, options?.forceRefresh),
        ),
      ]);

      const portalDocsByCol = new Map<string, Array<{ id: string; data: Record<string, unknown> }>>();
      PORTAL_SOURCE_MAP.forEach((spec, idx) => {
        portalDocsByCol.set(spec.col, portalResults[idx] || []);
      });

      return buildMigratedBundleFromRaw({
        rawWorkers,
        rawPermits,
        rawTrain,
        rawInduction,
        portalDocsByCol,
      });
    },
    {
      forceRefresh: options?.forceRefresh,
      persistLocal: true,
      isValidCache: (v) =>
        !USE_SUPABASE ||
        (v?.sourceBackend === 'supabase' &&
          ((v.workers?.length || 0) > 0 ||
            (v.records?.length || 0) > 0 ||
            (v.permits?.length || 0) > 0 ||
            (v.portalEntries?.length || 0) > 0)),
      shouldCache: (v) =>
        USE_SUPABASE
          ? (v.workers?.length || 0) > 0 ||
            (v.records?.length || 0) > 0 ||
            (v.permits?.length || 0) > 0 ||
            (v.portalEntries?.length || 0) > 0
          : !isQuotaCircuitOpen(),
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
  const safeLimit = USE_SUPABASE
    ? Math.max(1, Math.min(1000, maxDocs <= 25 ? 1000 : maxDocs))
    : Math.max(1, Math.min(25, maxDocs));
  const result = await cachedFetch<UserRoleRecord[]>(
    `v3:migratedUsers:${safeLimit}:v2`,
    CACHE_TTL.USERS_ROLES_MS,
    async () => {
      const docs = await fetchMigratedDocsSafe('users', safeLimit, forceRefresh);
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
      shouldCache: () => USE_SUPABASE || !isQuotaCircuitOpen(),
      sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
    },
  );

  return result.data;
}

// ============================================================================
// Unified Worker 360 Aggregator (migratedLegacy/{col}/docs ONLY — ZERO rmed-c2cbd)
// + Optimistic Local Cache Updaters (0 extra reads after writes)
// ============================================================================

export type Worker360SectionKey =
  | 'induction'
  | 'training'
  | 'violations'
  | 'observations'
  | 'incidents'
  | 'permits'
  | 'clinic'
  | 'ppe'
  | 'others';

export interface Worker360UnifiedItem {
  id: string;
  sourceCol: string;
  section: Worker360SectionKey;
  sectionLabelAr: string;
  title: string;
  detail: string;
  date: string;
  location?: string;
  quantity: number;
  match: FlexibleWorkerMatch;
  /** Strict ownership fields carried for render-time re-verification via `isRecordOwnedByWorker`. */
  ownerRef: Record<string, unknown>;
}

export interface Worker360MigratedResult {
  workerKey: string;
  fetchedAt: number;
  fromCache: boolean;
  items: Worker360UnifiedItem[];
  bySection: Record<Worker360SectionKey, Worker360UnifiedItem[]>;
  sourcesScanned: string[];
}

const WORKER_360_MIGRATED_SOURCES: Array<{
  col: string;
  section: Worker360SectionKey;
  labelAr: string;
  queryFields: string[];
  allowNameFallback: boolean;
  isMedical?: boolean;
}> = [
  { col: 'induction', section: 'induction', labelAr: 'التوعية الأولية', queryFields: ['code', 'workerCode', 'workerId', 'nationalId'], allowNameFallback: true },
  { col: 'train', section: 'training', labelAr: 'التدريب', queryFields: ['code', 'workerCode', 'workerId', 'nationalId'], allowNameFallback: true },
  { col: 'employeeViolations', section: 'violations', labelAr: 'مخالفات العاملين', queryFields: ['code', 'workerCode', 'workerId', 'nationalId'], allowNameFallback: true },
  { col: 'violations', section: 'violations', labelAr: 'المخالفات', queryFields: ['workerCode', 'workerId', 'nationalId'], allowNameFallback: false },
  { col: 'observations', section: 'observations', labelAr: 'ملاحظات السلامة', queryFields: ['workerCode', 'workerId', 'nationalId'], allowNameFallback: true },
  { col: 'nearMiss', section: 'incidents', labelAr: 'الحوادث الوشيكة', queryFields: ['workerCode', 'workerId', 'nationalId'], allowNameFallback: true },
  { col: 'permits', section: 'permits', labelAr: 'تصاريح العمل', queryFields: ['workerCode', 'workerId', 'nationalId'], allowNameFallback: false },
  { col: 'clinicTransactions', section: 'clinic', labelAr: 'العيادة والإسعافات', queryFields: ['workerCode', 'workerId', 'nationalId'], allowNameFallback: true, isMedical: true },
  { col: 'storeTransactions', section: 'ppe', labelAr: 'المخزن ومهمات الوقاية PPE', queryFields: ['workerCode', 'workerId', 'nationalId'], allowNameFallback: true },
  { col: 'ncr', section: 'others', labelAr: 'عدم المطابقة (NCR)', queryFields: ['workerCode', 'workerId', 'nationalId'], allowNameFallback: false },
  { col: 'employeeFileExtras', section: 'others', labelAr: 'مرفقات ملف العامل', queryFields: ['code', 'workerCode', 'workerId', 'nationalId'], allowNameFallback: true },
  { col: 'scaffolds', section: 'others', labelAr: 'السقالات', queryFields: ['workerCode', 'workerId'], allowNameFallback: false },
  { col: 'powerTools', section: 'others', labelAr: 'الأدوات الكهربائية', queryFields: ['workerCode', 'workerId'], allowNameFallback: false },
  { col: 'electricPanels', section: 'others', labelAr: 'لوحات الكهرباء', queryFields: ['workerCode', 'workerId'], allowNameFallback: false },
  { col: 'fireExtinguishers', section: 'others', labelAr: 'طفايات الحريق', queryFields: ['workerCode', 'workerId'], allowNameFallback: false },
  { col: 'liftingEquipment', section: 'others', labelAr: 'معدات الرفع', queryFields: ['workerCode', 'workerId'], allowNameFallback: false },
  { col: 'heavyEquipment', section: 'others', labelAr: 'المعدات الثقيلة', queryFields: ['workerCode', 'workerId'], allowNameFallback: false },
  { col: 'vehicles', section: 'others', labelAr: 'المركبات', queryFields: ['workerCode', 'workerId'], allowNameFallback: false },
];

function emptySections(): Record<Worker360SectionKey, Worker360UnifiedItem[]> {
  return {
    induction: [],
    training: [],
    violations: [],
    observations: [],
    incidents: [],
    permits: [],
    clinic: [],
    ppe: [],
    others: [],
  };
}

function buildStrictOwnerRef(raw: Record<string, unknown>): Record<string, unknown> {
  return {
    workerCode: raw.workerCode,
    code: raw.code,
    workerId: raw.workerId,
    employeeId: raw.employeeId,
    nationalId: raw.nationalId,
    workerName: raw.workerName,
    employeeName: raw.employeeName,
    empName: raw.empName,
    traineeName: raw.traineeName,
    patientName: raw.patientName,
    injuredName: raw.injuredName,
    fullName: raw.fullName,
    name: raw.name,
  };
}

function buildUnifiedItem(
  col: string,
  section: Worker360SectionKey,
  labelAr: string,
  docId: string,
  raw: Record<string, unknown>,
  match: FlexibleWorkerMatch,
): Worker360UnifiedItem {
  const title =
    asStr(
      pick(raw, ['title', 'topic', 'course', 'trainingType', 'description', 'desc', 'observation', 'itemName', 'medName', 'permitNo', 'workType', 'name', 'type']),
      180,
    ) || labelAr;
  const location = asStr(pick(raw, ['location', 'zone', 'workLocation', 'place', 'site', 'area']), 120) || undefined;
  const detailParts = [
    asStr(pick(raw, ['company', 'contractor', 'companyName']), 80),
    asStr(pick(raw, ['subtitle', 'status', 'severity', 'actionTaken']), 100),
    asStr(pick(raw, ['notes', 'remarks', 'correctiveAction']), 220),
  ].filter(Boolean);
  const date = normalizeDateStr(pick(raw, ['date', 'trainingDate', 'inspectionDate', 'createdAt', '_migratedAt']));
  const quantity = Math.max(0, asNum(pick(raw, ['quantity', 'qty', 'count', 'attendance', 'workerCount']), 1));
  return {
    id: `${col}:${docId}`,
    sourceCol: col,
    section,
    sectionLabelAr: labelAr,
    title,
    detail: detailParts.join(' · '),
    date,
    location,
    quantity,
    match,
    ownerRef: buildStrictOwnerRef(raw),
  };
}

/**
 * Gathers cached records from ALL 30-min localStorage buckets for zero-read Worker 360 display.
 */
function gatherCachedBundleRecordsForWorker(
  worker: Worker,
  includeClinic: boolean,
): Worker360UnifiedItem[] {
  const identity = toWorker360Identity(worker);
  const itemsById = new Map<string, Worker360UnifiedItem>();
  const dash = peekCache<{
    records?: HseRecord[];
    permits?: Permit[];
    portalEntries?: PortalEntry[];
  }>('dashboard:initialSnapshot:v3');
  const bundle =
    peekCache<MigratedDashboardBundle>('v3:migratedBundle:clinic:v2') ||
    peekCache<MigratedDashboardBundle>('v3:migratedBundle:noclinic:v2');

  const allRecords = [...(dash?.records || []), ...(bundle?.records || [])];
  for (const r of allRecords) {
    const ownerRef: Record<string, unknown> = {
      workerCode: r.workerCode,
      workerId: r.workerId,
      nationalId: r.nationalId,
      workerName: r.workerName,
    };
    const match = matchMigratedDocToWorker(identity, r.id, ownerRef, { allowNameFallback: true });
    if (!match.matched) continue;
    const isInduction = r.id.startsWith('mig-induction-') || /توعية أولية|induction/i.test(r.title || '');
    const section: Worker360SectionKey =
      r.kind === 'ppe'
        ? 'ppe'
        : r.kind === 'incident'
          ? 'violations'
          : isInduction
            ? 'induction'
            : 'training';
    const labelAr =
      section === 'induction'
        ? 'التوعية الأولية'
        : section === 'training'
          ? 'التدريب'
          : section === 'ppe'
            ? 'المخزن ومهمات الوقاية PPE'
            : 'المخالفات والحوادث';
    const key = `rec:${r.id}`;
    if (!itemsById.has(key)) {
      itemsById.set(key, {
        id: r.id,
        sourceCol: section === 'induction' ? 'induction' : section === 'training' ? 'train' : section === 'ppe' ? 'storeTransactions' : 'employeeViolations',
        section,
        sectionLabelAr: labelAr,
        title: r.title,
        detail: [r.subtitle, r.notes].filter(Boolean).join(' · '),
        date: r.date || '',
        location: r.location,
        quantity: r.quantity || 1,
        match,
        ownerRef,
      });
    }
  }

  const allPermits = [...(dash?.permits || []), ...(bundle?.permits || [])];
  for (const p of allPermits) {
    // Strictly exclude supervisor/engineer/safetyOfficer/company matching on permits
    const ownerRef: Record<string, unknown> = {
      workerCode: p.workerCode,
      workerId: p.workerId,
      nationalId: p.nationalId,
      workerName: p.workerName,
    };
    const match = matchMigratedDocToWorker(identity, p.id, ownerRef, { allowNameFallback: false });
    if (!match.matched) continue;
    const key = `prm:${p.id}`;
    if (!itemsById.has(key)) {
      itemsById.set(key, {
        id: p.id,
        sourceCol: 'permits',
        section: 'permits',
        sectionLabelAr: 'تصاريح العمل',
        title: `تصريح ${p.permitNo} — ${p.workType}`,
        detail: [p.contractor, p.status, p.notes].filter(Boolean).join(' · '),
        date: p.date || '',
        location: p.zone,
        quantity: p.workerCount || 1,
        match,
        ownerRef,
      });
    }
  }

  const allEntries = [...(dash?.portalEntries || []), ...(bundle?.portalEntries || [])];
  for (const e of allEntries) {
    if (e.module === 'clinic' && !includeClinic) continue;
    // Strictly worker-owned fields ONLY (NO owner, NO operator, NO company, NO createdBy, NO phone)
    const ownerRef: Record<string, unknown> = {
      workerCode: e.workerCode,
      workerId: e.workerId,
      nationalId: e.nationalId,
      workerName: e.workerName,
    };
    const allowName = [
      'employee_violation',
      'observation',
      'near_miss',
      'accident',
      'clinic',
      'first_aid',
      'store_stock',
      'induction',
      'weekly',
    ].includes(e.module);
    const match = matchMigratedDocToWorker(identity, e.id, ownerRef, { allowNameFallback: allowName });
    if (!match.matched) continue;
    let section: Worker360SectionKey = 'others';
    let labelAr = 'أقسام أخرى';
    if (e.module === 'employee_violation' || e.module === 'contractor_violation') {
      section = 'violations';
      labelAr = 'المخالفات';
    } else if (e.module === 'observation') {
      section = 'observations';
      labelAr = 'ملاحظات السلامة';
    } else if (e.module === 'near_miss' || e.module === 'accident') {
      section = 'incidents';
      labelAr = 'الحوادث / الوشيكة';
    } else if (e.module === 'clinic' || e.module === 'first_aid') {
      section = 'clinic';
      labelAr = 'العيادة والإسعافات';
    } else if (e.module === 'store_stock') {
      section = 'ppe';
      labelAr = 'المخزن ومهمات الوقاية PPE';
    } else if (e.module === 'induction') {
      section = 'induction';
      labelAr = 'التوعية الأولية';
    } else if (e.module === 'weekly') {
      section = 'training';
      labelAr = 'التدريب';
    }
    const key = `ent:${e.id}`;
    if (!itemsById.has(key)) {
      itemsById.set(key, {
        id: e.id,
        sourceCol: e.module,
        section,
        sectionLabelAr: labelAr,
        title: e.title,
        detail: [e.contractor, e.status, e.notes].filter(Boolean).join(' · '),
        date: e.date || '',
        location: e.location,
        quantity: e.quantity || 1,
        match,
        ownerRef,
      });
    }
  }

  return Array.from(itemsById.values());
}

/**
 * Unified Worker 360 loader against `migratedLegacy/{col}/docs` ONLY (never touches `rmed-c2cbd`).
 * Strategy:
 *   1) Reads 30-min cached snapshot (`v3:migWorker360:{workerKey}:v1`) + cached dashboard bundles first (0 Reads).
 *   2) On cache miss or `forceRefresh`, performs bounded targeted queries (`limit(15)` on ID equality)
 *      across core `migratedLegacy` collections (0 `onSnapshot`) and caches for 30 minutes.
 */
export async function loadWorker360FromMigrated(
  worker: Worker,
  options?: {
    includeClinic?: boolean;
    forceRefresh?: boolean;
  },
): Promise<Worker360MigratedResult> {
  const includeClinic = options?.includeClinic === true;
  const forceRefresh = options?.forceRefresh === true;
  const workerKey = normalizeMatchKey(worker.docId || worker.code || worker.nationalId || worker.name) || 'unknown';
  const cacheKey = `v3:migWorker360:${workerKey}:${includeClinic ? 'clinic' : 'pub'}:v2`;

  // Always check cache first (0 Reads), AND re-verify strict ownership on cached items
  const cachedSnap = !forceRefresh ? peekCache<Worker360MigratedResult>(cacheKey) : null;
  if (cachedSnap && Array.isArray(cachedSnap.items)) {
    const strictItems = cachedSnap.items.filter((item) =>
      item.ownerRef ? isRecordOwnedByWorker(item.ownerRef, worker) : false,
    );
    const strictBySection = emptySections();
    for (const item of strictItems) {
      strictBySection[item.section].push(item);
    }
    return {
      ...cachedSnap,
      items: strictItems,
      bySection: strictBySection,
      fromCache: true,
    };
  }

  const identity = toWorker360Identity(worker);
  const collected = new Map<string, Worker360UnifiedItem>();
  const sourcesScanned: string[] = [];

  // Seed instantly from existing 6-hour bundle caches (0 extra reads)
  for (const item of gatherCachedBundleRecordsForWorker(worker, includeClinic)) {
    collected.set(item.id, item);
  }

  // Targeted bounded queries against migratedLegacy/{col}/docs ONLY when cache is cold
  if (USE_SUPABASE || !isQuotaCircuitOpen()) {
    const probeVal = (worker.code || worker.workerId || worker.nationalId || '').trim();
    const probeFieldHint = worker.code
      ? 'code'
      : worker.workerId
        ? 'workerId'
        : worker.nationalId
          ? 'nationalId'
          : '';
    if (probeVal) {
      const coreSources = WORKER_360_MIGRATED_SOURCES.filter((s) => {
        if (s.isMedical && !includeClinic) return false;
        return s.allowNameFallback;
      }).slice(0, forceRefresh ? 10 : 6);

      for (const src of coreSources) {
        if (!USE_SUPABASE && isQuotaCircuitOpen()) break;
        sourcesScanned.push(src.col);
        const targetField =
          probeFieldHint && src.queryFields.includes(probeFieldHint)
            ? probeFieldHint
            : src.queryFields[0];
        if (!targetField) continue;

        const queryCacheKey = `v3:mig360Q:${src.col}:${targetField}:${probeVal.toLowerCase()}:v2`;
        try {
          let docs = !forceRefresh
            ? peekCache<Array<{ id: string; data: Record<string, unknown> }>>(queryCacheKey)
            : null;
          if (!docs) {
            if (USE_SUPABASE) {
              const sbRows = await sbQueryByField(src.col, targetField, probeVal, 100);
              docs = sbRows.map((d) => ({ id: d.id, data: d.data }));
            } else {
              const colRef = collection(db, MIGRATED_ROOT, src.col, 'docs');
              const snap = await getDocs(query(colRef, where(targetField, '==', probeVal), limit(15)));
              recordNetworkQuery(
                Math.max(1, snap.size),
                false,
                `${MIGRATED_ROOT}/${src.col}/docs`,
                `worker360:${targetField}`,
              );
              docs = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
            }
            setCacheEntry(queryCacheKey, docs, CACHE_TTL.WORKER_PROFILE_MS, true);
          }

          for (const d of docs) {
            const strict = evaluateStrictWorkerOwnership(d.data, identity, {
              allowFullNameMatch: src.allowNameFallback,
            });
            if (!strict.owned) continue;
            const match: FlexibleWorkerMatch = {
              matched: true,
              matchType: strict.matchType,
              matchedField: strict.matchedField,
              matchedValueMasked: strict.matchedValueMasked,
              isExactId: strict.isExactId,
            };
            const unified = buildUnifiedItem(src.col, src.section, src.labelAr, d.id, d.data, match);
            const dedupKey = `${src.col}:${d.id}`;
            if (!collected.has(dedupKey) && !collected.has(`mig-${src.col}-${d.id}`)) {
              collected.set(dedupKey, unified);
            }
          }
        } catch (err) {
          if (!USE_SUPABASE && isQuotaError(err)) {
            tripQuotaCircuit(err instanceof Error ? err.message : String(err), 'firebase');
            break;
          }
        }
      }
    }
  }

  const items = Array.from(collected.values()).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const bySection = emptySections();
  for (const item of items) {
    bySection[item.section].push(item);
  }

  const result: Worker360MigratedResult = {
    workerKey,
    fetchedAt: Date.now(),
    fromCache: false,
    items,
    bySection,
    sourcesScanned,
  };

  if (USE_SUPABASE || !isQuotaCircuitOpen()) {
    setCacheEntry(cacheKey, result, CACHE_TTL.WORKER_PROFILE_MS, true);
  }
  return result;
}

function invalidateWorker360CachesForWorker(tokens: Array<string | undefined>): void {
  if (typeof localStorage === 'undefined') return;
  const needles = tokens.map((t) => normalizeMatchKey(t)).filter(Boolean);
  if (needles.length === 0) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k.includes('v3:migWorker360:')) {
        if (needles.some((n) => k.toLowerCase().includes(n))) {
          keysToRemove.push(k);
        }
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage issues
  }
}

export function optimisticUpsertWorkerInCache(worker: Worker, previousCode?: string): void {
  const realKey = worker.docId || worker.code;
  const prevNorm = normalizeMatchKey(previousCode);
  const currNorm = normalizeMatchKey(worker.code);
  const docNorm = normalizeMatchKey(worker.docId);

  if (realKey) {
    setCacheEntry(`workerPrivate:${realKey}:v2`, worker, CACHE_TTL.WORKER_PROFILE_MS, true);
  }
  if (worker.code) {
    setCacheEntry(`workerPrivate:${worker.code}:v2`, worker, CACHE_TTL.WORKER_PROFILE_MS, true);
  }
  if (previousCode && previousCode !== worker.code) {
    invalidateCache(`workerPrivate:${previousCode}:`);
    invalidateCache(`qr:${previousCode}:`);
  }
  if (worker.code) {
    invalidateCache(`qr:${worker.code}:`);
  }
  if (worker.docId) {
    invalidateCache(`qr:${worker.docId}:`);
  }

  const isSameWorker = (w: Worker): boolean => {
    if (worker.docId && w.docId && w.docId === worker.docId) return true;
    const wCodeNorm = normalizeMatchKey(w.code);
    const wDocNorm = normalizeMatchKey(w.docId);
    if (currNorm && (wCodeNorm === currNorm || (docNorm && wDocNorm === docNorm))) return true;
    if (prevNorm && (wCodeNorm === prevNorm || wDocNorm === prevNorm)) return true;
    return false;
  };

  const updateList = (list: Worker[] | undefined): Worker[] => {
    const arr = Array.isArray(list) ? list : [];
    const matchedIdx = arr.findIndex(isSameWorker);
    if (matchedIdx < 0) {
      return [worker, ...arr];
    }
    const existing = arr[matchedIdx];
    const merged: Worker = { ...existing, ...worker, docId: worker.docId || existing.docId };
    const next: Worker[] = [];
    for (let i = 0; i < arr.length; i++) {
      if (i === matchedIdx) {
        next.push(merged);
      } else if (!isSameWorker(arr[i])) {
        next.push(arr[i]);
      }
    }
    return next;
  };

  const dash = peekCache<MigratedDashboardBundle & Record<string, unknown>>('dashboard:initialSnapshot:v3');
  if (dash) {
    setCacheEntry(
      'dashboard:initialSnapshot:v3',
      { ...dash, workers: updateList(dash.workers) },
      CACHE_TTL.COLLECTION_PAGE_MS,
      true,
    );
  }
  for (const key of ['v3:migratedBundle:clinic:v2', 'v3:migratedBundle:noclinic:v2']) {
    const b = peekCache<MigratedDashboardBundle>(key);
    if (b) {
      setCacheEntry(key, { ...b, workers: updateList(b.workers) }, CACHE_TTL.COLLECTION_PAGE_MS, true);
    }
  }
  // Keep unified collection cache (v3:migCol:workers:* and v3:sbCol:workers:*) synchronized in-place by row.id (0 Reads)
  try {
    if (typeof localStorage !== 'undefined') {
      const prefix = 'rmed_ro_cache_v2:';
      const docKey = String(worker.docId || worker.workerId || worker.code || '').trim();
      if (docKey) {
        const rawPatch: Record<string, unknown> = {
          id: docKey,
          docId: docKey,
          workerId: worker.workerId || worker.code || docKey,
          code: worker.code || docKey,
          qrCode: worker.qrCode || worker.code || docKey,
          name: worker.name,
          nameEn: worker.nameEn || '',
          nationalId: worker.nationalId || '',
          idType: worker.idType || 'egyptian',
          nationality: worker.nationality || '',
          job: worker.job || '',
          company: worker.company || '',
          hireDate: worker.hireDate || '',
          health: worker.health || '',
          phone: worker.phone || '',
          emergency: worker.emergency || '',
          kin: worker.kin || '',
          status: worker.status || 'Active',
          notes: worker.notes || '',
          isRehab: Boolean(worker.isRehab),
          photoUrl: worker.photoUrl || '',
          trainingCount: worker.trainingCount ?? 0,
          incidentCount: worker.incidentCount ?? 0,
          ppeCount: worker.ppeCount ?? 0,
        };
        const isMatchingRow = (row: { id: string; data: Record<string, unknown> }): boolean => {
          if (row.id === docKey) return true;
          const rCode = normalizeMatchKey(row.data?.code);
          const rWid = normalizeMatchKey(row.data?.workerId);
          if (currNorm && (rCode === currNorm || rWid === currNorm)) return true;
          if (prevNorm && (rCode === prevNorm || rWid === prevNorm || normalizeMatchKey(row.id) === prevNorm)) {
            return true;
          }
          return false;
        };
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k || !k.startsWith(prefix)) continue;
          const inner = k.slice(prefix.length);
          if (!inner.startsWith('v3:migCol:workers:') && !inner.startsWith('v3:sbCol:workers:')) continue;
          const arr = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(inner);
          if (!Array.isArray(arr)) continue;
          const matchedIdx = arr.findIndex(isMatchingRow);
          if (matchedIdx < 0) {
            setCacheEntry(inner, [{ id: docKey, data: rawPatch }, ...arr], CACHE_TTL.COLLECTION_PAGE_MS, true);
          } else {
            const existingRow = arr[matchedIdx];
            const mergedRow = {
              ...existingRow,
              id: existingRow.id || docKey,
              data: { ...existingRow.data, ...rawPatch, id: existingRow.id || docKey },
            };
            const next = arr
              .map((row, idx) => (idx === matchedIdx ? mergedRow : row))
              .filter((row, idx) => idx === matchedIdx || !isMatchingRow(row));
            setCacheEntry(inner, next, CACHE_TTL.COLLECTION_PAGE_MS, true);
          }
        }
      }
    }
  } catch {
    // Ignore restricted localStorage
  }
  // Also update compact snapshot cache optimistically (0 Reads)
  try {
    const snap = peekCache<CompactPublicSnapshot>(PUBLIC_SNAPSHOT_CACHE_KEY);
    if (snap && Array.isArray(snap.workers)) {
      const compactItem = workerToCompactSnapshotWorker(worker);
      const isMatchingCompact = (w: CompactPublicSnapshot['workers'][number]): boolean => {
        if (compactItem.id && w.id === compactItem.id) return true;
        const wCode = normalizeMatchKey(w.code);
        if (currNorm && wCode === currNorm) return true;
        if (prevNorm && wCode === prevNorm) return true;
        return false;
      };
      const idx = snap.workers.findIndex(isMatchingCompact);
      let nextWorkers: CompactPublicSnapshot['workers'];
      if (idx >= 0) {
        const mergedCompact = { ...snap.workers[idx], ...compactItem };
        nextWorkers = snap.workers
          .map((w, i) => (i === idx ? mergedCompact : w))
          .filter((w, i) => i === idx || !isMatchingCompact(w));
      } else {
        nextWorkers = [compactItem, ...snap.workers];
      }
      const nextSnap: CompactPublicSnapshot = {
        ...snap,
        workers: nextWorkers,
        totalWorkers: nextWorkers.length,
        stats: {
          ...snap.stats,
          workersCount: nextWorkers.length,
        },
      };
      setCacheEntry(PUBLIC_SNAPSHOT_CACHE_KEY, nextSnap, CACHE_TTL.SNAPSHOT_MS, true);
    }
  } catch {
    // Ignore storage issues
  }
}

export function optimisticRemoveWorkerFromCache(params: {
  worker: Worker;
  removeInduction: boolean;
  removeWorker: boolean;
  deletedInductionIds?: string[];
  deletedWorkerIds?: string[];
}): void {
  const { worker, removeInduction, removeWorker, deletedInductionIds = [], deletedWorkerIds = [] } =
    params;

  const targetIdentity = {
    code: worker.code,
    docId: worker.docId,
    workerId: worker.workerId,
    employeeId: worker.employeeId,
    qrCode: worker.qrCode,
    legacyId: worker.legacyId,
    nationalId: worker.nationalId,
  };

  const indIdSet = new Set(
    [
      ...deletedInductionIds,
      worker.code ? `ind-${worker.code}` : '',
      worker.docId ? `ind-${worker.docId}` : '',
    ]
      .map((s) => String(s || '').trim())
      .filter(Boolean),
  );
  const workerIdSet = new Set(
    [...deletedWorkerIds, worker.docId, worker.code, worker.workerId, worker.legacyId]
      .map((s) => String(s || '').trim())
      .filter(Boolean),
  );
  const normalizedTokens = Array.from(
    new Set(
      [worker.docId, worker.code, worker.workerId, worker.qrCode, worker.legacyId]
        .map((s) => normalizeMatchKey(s))
        .filter(Boolean),
    ),
  );

  const matchesWorkerObj = (w: Worker): boolean => {
    const wKeys = [w.docId, w.code, w.workerId, w.legacyId]
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    if (wKeys.some((k) => workerIdSet.has(k))) return true;
    return isRecordOwnedByWorker(
      {
        code: w.code,
        docId: w.docId,
        workerId: w.workerId,
        employeeId: w.employeeId,
        qrCode: w.qrCode,
        legacyId: w.legacyId,
        nationalId: w.nationalId,
      },
      targetIdentity,
      { allowFullNameMatch: false },
    );
  };

  const matchesInductionRecord = (r: HseRecord): boolean => {
    if (!r || !r.id || !r.id.startsWith('mig-induction-')) return false;
    const rawId = r.id.slice('mig-induction-'.length);
    if (indIdSet.has(rawId)) return true;
    return isRecordOwnedByWorker(
      {
        workerCode: r.workerCode,
        workerId: r.workerId,
        nationalId: r.nationalId,
        legacyId: r.legacyId,
        code: r.workerCode,
      },
      targetIdentity,
      { allowFullNameMatch: false },
    );
  };

  const dash = peekCache<MigratedDashboardBundle & Record<string, unknown>>('dashboard:initialSnapshot:v3');
  if (dash) {
    setCacheEntry(
      'dashboard:initialSnapshot:v3',
      {
        ...dash,
        workers: removeWorker ? (dash.workers || []).filter((w) => !matchesWorkerObj(w)) : dash.workers,
        records: removeInduction
          ? (dash.records || []).filter((r) => !matchesInductionRecord(r))
          : dash.records,
      },
      CACHE_TTL.COLLECTION_PAGE_MS,
      true,
    );
  }

  for (const key of ['v3:migratedBundle:clinic:v2', 'v3:migratedBundle:noclinic:v2']) {
    const b = peekCache<MigratedDashboardBundle>(key);
    if (b) {
      setCacheEntry(
        key,
        {
          ...b,
          workers: removeWorker ? (b.workers || []).filter((w) => !matchesWorkerObj(w)) : b.workers,
          records: removeInduction
            ? (b.records || []).filter((r) => !matchesInductionRecord(r))
            : b.records,
        },
        CACHE_TTL.COLLECTION_PAGE_MS,
        true,
      );
    }
  }

  if (removeWorker) {
    try {
      const snap = peekCache<CompactPublicSnapshot>(PUBLIC_SNAPSHOT_CACHE_KEY);
      if (snap && Array.isArray(snap.workers)) {
        const nextWorkers = snap.workers.filter((w) => {
          if (w.id && workerIdSet.has(w.id)) return false;
          const normCode = normalizeMatchKey(w.code);
          if (normCode && normalizedTokens.includes(normCode)) return false;
          return true;
        });
        const nextSnap: CompactPublicSnapshot = {
          ...snap,
          workers: nextWorkers,
          totalWorkers: nextWorkers.length,
          stats: {
            ...snap.stats,
            workersCount: nextWorkers.length,
          },
        };
        setCacheEntry(PUBLIC_SNAPSHOT_CACHE_KEY, nextSnap, CACHE_TTL.SNAPSHOT_MS, true);
      }
    } catch {
      // Ignore storage issues
    }
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const prefix = 'rmed_ro_cache_v2:';
      const keysToRemove: string[] = [];
      const colKeysToRewrite: Array<{
        inner: string;
        rows: Array<{ id: string; data: Record<string, unknown> }>;
      }> = [];

      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const inner = k.slice(prefix.length);

        if (
          removeInduction &&
          (inner.startsWith('v3:migCol:induction:') || inner.startsWith('v3:sbCol:induction:'))
        ) {
          const arr = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(inner);
          if (Array.isArray(arr)) {
            const next = arr.filter(
              (row) =>
                !indIdSet.has(row.id) &&
                !isRecordOwnedByWorker(row.data, targetIdentity, { allowFullNameMatch: false }),
            );
            if (next.length !== arr.length) {
              colKeysToRewrite.push({ inner, rows: next });
            }
          }
          continue;
        }

        if (
          removeWorker &&
          (inner.startsWith('v3:migCol:workers:') || inner.startsWith('v3:sbCol:workers:'))
        ) {
          const arr = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(inner);
          if (Array.isArray(arr)) {
            const next = arr.filter(
              (row) =>
                !workerIdSet.has(row.id) &&
                !isRecordOwnedByWorker(row.data, targetIdentity, { allowFullNameMatch: false }),
            );
            if (next.length !== arr.length) {
              colKeysToRewrite.push({ inner, rows: next });
            }
          }
          continue;
        }

        if (
          removeInduction &&
          (inner.startsWith('v3:migDoc:induction:') || inner.startsWith('v3:sbDoc:induction:'))
        ) {
          const docIdPart = inner.split(':')[3] || '';
          const normPart = normalizeMatchKey(docIdPart);
          if (indIdSet.has(docIdPart) || (normPart && normalizedTokens.includes(normPart))) {
            keysToRemove.push(k);
          }
          continue;
        }

        if (
          removeWorker &&
          (inner.startsWith('v3:migDoc:workers:') ||
            inner.startsWith('v3:sbDoc:workers:') ||
            inner.startsWith('workerPrivate:') ||
            inner.startsWith('qr:'))
        ) {
          const idPart =
            inner.startsWith('workerPrivate:') || inner.startsWith('qr:')
              ? inner.split(':')[1] || ''
              : inner.split(':')[3] || '';
          const normPart = normalizeMatchKey(idPart);
          if (workerIdSet.has(idPart) || (normPart && normalizedTokens.includes(normPart))) {
            keysToRemove.push(k);
          }
        }
      }

      for (const item of colKeysToRewrite) {
        setCacheEntry(item.inner, item.rows, CACHE_TTL.COLLECTION_PAGE_MS, true);
      }
      for (const k of keysToRemove) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore storage issues
  }

  invalidateWorker360CachesForWorker([
    worker.code,
    worker.docId,
    worker.workerId,
    worker.qrCode,
    worker.nationalId,
    worker.legacyId,
  ]);
}

export interface NextWorkerCodeResult {
  nextCode: string;
  lastCode: string | null;
  lastNumber: number;
  prefix: string;
  scannedCount: number;
}

interface ParsedCodeToken {
  prefix: string;
  num: number;
  padLen: number;
  raw: string;
}

const PURE_SEQ_RE = /^(\d{1,9})$/;
const PREFIXED_SEQ_RE = /^([A-Za-z]{1,8}[-_])(\d{1,9})$/;
const COMPACT_PREFIX_SEQ_RE = /^([A-Za-z]{1,6})(\d{2,9})$/;

function parseSequentialCodeToken(rawVal: unknown): ParsedCodeToken | null {
  const raw = String(rawVal || '').trim();
  if (!raw || raw.length > 32) return null;
  // Exclude 14-digit Egyptian National IDs or long timestamp/numeric strings
  if (/^\d{10,}$/.test(raw)) return null;

  const mPref = raw.match(PREFIXED_SEQ_RE);
  if (mPref) {
    const num = Number.parseInt(mPref[2], 10);
    if (Number.isFinite(num) && num >= 0 && num < 999_999_999) {
      return { prefix: mPref[1].toUpperCase(), num, padLen: mPref[2].length, raw };
    }
  }

  const mPure = raw.match(PURE_SEQ_RE);
  if (mPure) {
    const num = Number.parseInt(mPure[1], 10);
    if (Number.isFinite(num) && num >= 0 && num < 999_999_999) {
      return { prefix: '', num, padLen: mPure[1].length, raw };
    }
  }

  const mCompact = raw.match(COMPACT_PREFIX_SEQ_RE);
  if (mCompact) {
    const prefix = mCompact[1].toUpperCase();
    // Skip common non-worker auto-ID prefixes
    if (prefix === 'REIND' || prefix === 'MIG' || prefix === 'PRM' || prefix === 'TRN' || prefix === 'OBS') {
      return null;
    }
    const num = Number.parseInt(mCompact[2], 10);
    if (Number.isFinite(num) && num >= 0 && num < 999_999_999) {
      return { prefix, num, padLen: mCompact[2].length, raw };
    }
  }

  return null;
}

interface LocalCodeEntry {
  tokens: Set<string>;
  code: string;
  name: string;
  candidateStrings: string[];
}

function collectLocalWorkerCodeEntries(inMemoryWorkers?: Worker[]): LocalCodeEntry[] {
  const entries: LocalCodeEntry[] = [];
  const addWorkerObj = (w: Worker | null | undefined) => {
    if (!w) return;
    const rawIds = [w.docId, w.workerId, w.code, w.qrCode]
      .map((x) => String(x || '').trim())
      .filter(Boolean);
    if (rawIds.length === 0) return;
    const tokens = new Set(rawIds.map((x) => normalizeMatchKey(x)).filter(Boolean));
    entries.push({
      tokens,
      code: String(w.code || w.workerId || w.docId || '').trim(),
      name: String(w.name || w.nameEn || '').trim(),
      candidateStrings: rawIds,
    });
  };

  if (Array.isArray(inMemoryWorkers)) {
    for (const w of inMemoryWorkers) addWorkerObj(w);
  }

  const snapForCodes = peekCache<CompactPublicSnapshot>(PUBLIC_SNAPSHOT_CACHE_KEY);
  const snapWorkersForCodes = snapForCodes?.workers?.length
    ? snapForCodes.workers.map((cw) => compactSnapshotWorkerToWorker(cw))
    : undefined;

  const listBuckets = [
    snapWorkersForCodes,
    peekCache<{ workers?: Worker[] }>('dashboard:initialSnapshot:v3')?.workers,
    peekCache<{ workers?: Worker[] }>('v3:migratedBundle:clinic:v2')?.workers,
    peekCache<{ workers?: Worker[] }>('v3:migratedBundle:noclinic:v2')?.workers,
    peekCache<Worker[]>('v3:migPage:workers:15:v1'),
    peekCache<Worker[]>('v3:migPage:workers:25:v1'),
  ];
  for (const list of listBuckets) {
    if (!Array.isArray(list)) continue;
    for (const w of list) addWorkerObj(w);
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const prefix = 'rmed_ro_cache_v2:';
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const inner = k.slice(prefix.length);
        if (
          !inner.startsWith('v3:migCol:workers:') &&
          !inner.startsWith('v3:migCol:induction:')
        ) {
          continue;
        }
        const arr = peekCache<Array<{ id?: string; data?: Record<string, unknown> }>>(inner);
        if (!Array.isArray(arr)) continue;
        for (const row of arr) {
          const d = row?.data || {};
          const rawIds = [
            row?.id,
            d.id,
            d.docId,
            d.workerId,
            d.code,
            d.workerCode,
            d.qrCode,
          ]
            .map((x) => String(x || '').trim())
            .filter(Boolean);
          if (rawIds.length === 0) continue;
          const tokens = new Set(rawIds.map((x) => normalizeMatchKey(x)).filter(Boolean));
          entries.push({
            tokens,
            code: String(d.code || d.workerCode || d.workerId || row?.id || '').trim(),
            name: String(d.name || d.workerName || d.fullName || '').trim(),
            candidateStrings: rawIds,
          });
        }
      }
    }
  } catch {
    // Ignore restricted localStorage
  }

  return entries;
}

/**
 * 0-Read local duplicate check against in-memory workers and 60-min cached
 * `v3:migCol:workers:*` / `v3:migCol:induction:*` docs matching id, workerId, code, and qrCode.
 */
export function findDuplicateWorkerCodeLocal(
  candidateCode: string,
  inMemoryWorkers?: Worker[],
  excludeCode?: string,
): { code: string; name: string } | null {
  const needle = normalizeMatchKey(candidateCode);
  if (!needle) return null;
  const excludeNeedle = excludeCode ? normalizeMatchKey(excludeCode) : '';

  const entries = collectLocalWorkerCodeEntries(inMemoryWorkers);
  for (const entry of entries) {
    if (excludeNeedle && entry.tokens.has(excludeNeedle)) continue;
    if (entry.tokens.has(needle)) {
      return {
        code: entry.code || candidateCode,
        name: entry.name || 'عامل مسجّل',
      };
    }
  }
  return null;
}

/**
 * 0-Read sequential code generator: inspects all workers in memory and the
 * 60-min local cache (`v3:migCol:workers:*` + `induction`), extracts the highest
 * numeric sequence (preserving its prefix/format like `RM-10685` or `10685`),
 * and returns `max + 1` guaranteed free from collisions.
 */
export function computeNextSequentialWorkerCode(
  inMemoryWorkers?: Worker[],
): NextWorkerCodeResult {
  const entries = collectLocalWorkerCodeEntries(inMemoryWorkers);
  const usedTokens = new Set<string>();
  let best: ParsedCodeToken | null = null;

  for (const entry of entries) {
    for (const tok of entry.tokens) usedTokens.add(tok);
    for (const raw of entry.candidateStrings) {
      const parsed = parseSequentialCodeToken(raw);
      if (!parsed) continue;
      if (!best || parsed.num > best.num) {
        best = parsed;
      }
    }
  }

  const basePrefix = best ? best.prefix : 'RM-';
  const basePad = best ? best.padLen : 4;
  let nextNum = best ? best.num + 1 : 1001;

  const formatCandidate = (n: number) => {
    const numStr = basePad > 0 ? String(n).padStart(basePad, '0') : String(n);
    return `${basePrefix}${numStr}`;
  };

  let candidate = formatCandidate(nextNum);
  let guard = 0;
  while (usedTokens.has(normalizeMatchKey(candidate)) && guard < 1000) {
    nextNum += 1;
    candidate = formatCandidate(nextNum);
    guard += 1;
  }

  return {
    nextCode: candidate,
    lastCode: best ? best.raw : null,
    lastNumber: best ? best.num : 0,
    prefix: basePrefix,
    scannedCount: entries.length,
  };
}

/**
 * Unified 0-read optimistic upsert across EVERY cached `v3:migCol:{colName}:*` bucket
 * in localStorage (prepends new docs at index 0 so newest items stay visible after Refresh).
 */
export function upsertIntoMigratedColCache(
  colName: string,
  docId: string,
  rawPatch: Record<string, unknown>,
  matchFn?: (row: { id: string; data: Record<string, unknown> }) => boolean,
): void {
  const cleanCol = colName.trim();
  const cleanId = docId.trim();
  if (!cleanCol || !cleanId || typeof localStorage === 'undefined') return;
  try {
    const prefix = 'rmed_ro_cache_v2:';
    const targetPrefix = `v3:migCol:${cleanCol}:`;
    const nowIso = new Date().toISOString();
    const stampedPatch: Record<string, unknown> = {
      ...rawPatch,
      updatedAt: rawPatch.updatedAt || nowIso,
      createdAt: rawPatch.createdAt || nowIso,
    };
    const keysToUpdate: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const inner = k.slice(prefix.length);
      if (inner.startsWith(targetPrefix)) keysToUpdate.push(inner);
    }
    for (const inner of keysToUpdate) {
      const arr = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(inner);
      if (!Array.isArray(arr)) continue;
      const idx = arr.findIndex((row) =>
        matchFn ? matchFn(row) : row.id === cleanId,
      );
      let next: Array<{ id: string; data: Record<string, unknown> }>;
      if (idx >= 0) {
        const merged = { id: arr[idx].id, data: { ...arr[idx].data, ...stampedPatch } };
        next = [merged, ...arr.filter((_, i) => i !== idx)];
      } else {
        next = [{ id: cleanId, data: stampedPatch }, ...arr];
      }
      setCacheEntry(inner, next, CACHE_TTL.COLLECTION_PAGE_MS, true);
    }
  } catch {
    // Ignore restricted localStorage
  }
}

export function optimisticUpsertRecordInCache(record: HseRecord): void {
  const updateList = (list: HseRecord[] | undefined): HseRecord[] => {
    const arr = Array.isArray(list) ? [...list] : [];
    const idx = arr.findIndex((r) => r.id === record.id);
    if (idx >= 0) {
      const merged = { ...arr[idx], ...record };
      return [merged, ...arr.filter((_, i) => i !== idx)];
    }
    return [record, ...arr];
  };
  const dash = peekCache<MigratedDashboardBundle & Record<string, unknown>>('dashboard:initialSnapshot:v3');
  if (dash) {
    setCacheEntry(
      'dashboard:initialSnapshot:v3',
      { ...dash, records: updateList(dash.records) },
      CACHE_TTL.COLLECTION_PAGE_MS,
      true,
    );
  }
  for (const key of ['v3:migratedBundle:clinic:v2', 'v3:migratedBundle:noclinic:v2']) {
    const b = peekCache<MigratedDashboardBundle>(key);
    if (b) {
      setCacheEntry(key, { ...b, records: updateList(b.records) }, CACHE_TTL.COLLECTION_PAGE_MS, true);
    }
  }
  const targetCol =
    record.id.startsWith('mig-induction-')
      ? 'induction'
      : record.kind === 'training'
        ? 'train'
        : record.kind === 'incident'
          ? 'employeeViolations'
          : 'storeTransactions';
  const rawDocId = record.id.startsWith(`mig-${targetCol}-`)
    ? record.id.slice(`mig-${targetCol}-`.length)
    : record.id;
  upsertIntoMigratedColCache(targetCol, rawDocId, {
    workerCode: record.workerCode,
    workerId: record.workerId || '',
    nationalId: record.nationalId || '',
    legacyId: record.legacyId || '',
    workerName: record.workerName || '',
    kind: record.kind,
    title: record.title,
    subtitle: record.subtitle || '',
    location: record.location || '',
    quantity: record.quantity || 0,
    date: record.date || '',
    notes: record.notes || '',
    createdBy: record.createdBy || '',
  });
  invalidateWorker360CachesForWorker([record.workerCode, record.workerId, record.nationalId, record.legacyId]);
}

export function optimisticUpsertPortalEntryInCache(entry: PortalEntry): void {
  const updateList = (list: PortalEntry[] | undefined): PortalEntry[] => {
    const arr = Array.isArray(list) ? [...list] : [];
    const idx = arr.findIndex((e) => e.id === entry.id);
    if (idx >= 0) {
      const merged = { ...arr[idx], ...entry };
      return [merged, ...arr.filter((_, i) => i !== idx)];
    }
    return [entry, ...arr];
  };
  const dash = peekCache<MigratedDashboardBundle & Record<string, unknown>>('dashboard:initialSnapshot:v3');
  if (dash) {
    setCacheEntry(
      'dashboard:initialSnapshot:v3',
      { ...dash, portalEntries: updateList(dash.portalEntries) },
      CACHE_TTL.COLLECTION_PAGE_MS,
      true,
    );
  }
  for (const key of ['v3:migratedBundle:clinic:v2', 'v3:migratedBundle:noclinic:v2']) {
    const b = peekCache<MigratedDashboardBundle>(key);
    if (b) {
      setCacheEntry(key, { ...b, portalEntries: updateList(b.portalEntries) }, CACHE_TTL.COLLECTION_PAGE_MS, true);
    }
  }
  // Immediately update ALL v3:migCol:{collection}:* buckets so Refresh keeps the new entry (0 Reads)
  const spec = PORTAL_SOURCE_MAP.find((s) => s.module === entry.module);
  let targetCol = spec?.col || '';
  let rawDocId = entry.id;
  if (entry.id.startsWith('mig-')) {
    const rest = entry.id.slice(4);
    const sepIdx = rest.indexOf('-');
    if (sepIdx > 0) {
      targetCol = rest.slice(0, sepIdx);
      rawDocId = rest.slice(sepIdx + 1);
    }
  }
  if (targetCol) {
    upsertIntoMigratedColCache(targetCol, rawDocId, {
      ...(entry as unknown as Record<string, unknown>),
      id: rawDocId,
    });
  }
  invalidateWorker360CachesForWorker([entry.workerCode, entry.workerId, entry.nationalId, entry.legacyId]);
}

export function optimisticRemovePortalEntryInCache(entryId: string, moduleId?: PortalModuleId): void {
  const cleanId = entryId.trim();
  if (!cleanId) return;
  const dash = peekCache<MigratedDashboardBundle & Record<string, unknown>>('dashboard:initialSnapshot:v3');
  if (dash && Array.isArray(dash.portalEntries)) {
    setCacheEntry(
      'dashboard:initialSnapshot:v3',
      { ...dash, portalEntries: dash.portalEntries.filter((e) => e.id !== cleanId) },
      CACHE_TTL.COLLECTION_PAGE_MS,
      true,
    );
  }
  for (const key of ['v3:migratedBundle:clinic:v2', 'v3:migratedBundle:noclinic:v2']) {
    const b = peekCache<MigratedDashboardBundle>(key);
    if (b && Array.isArray(b.portalEntries)) {
      setCacheEntry(
        key,
        { ...b, portalEntries: b.portalEntries.filter((e) => e.id !== cleanId) },
        CACHE_TTL.COLLECTION_PAGE_MS,
        true,
      );
    }
  }
  let targetCol = moduleId ? PORTAL_SOURCE_MAP.find((s) => s.module === moduleId)?.col || '' : '';
  let rawDocId = cleanId;
  if (cleanId.startsWith('mig-')) {
    const rest = cleanId.slice(4);
    const sepIdx = rest.indexOf('-');
    if (sepIdx > 0) {
      targetCol = rest.slice(0, sepIdx);
      rawDocId = rest.slice(sepIdx + 1);
    }
  }
  if (targetCol && typeof localStorage !== 'undefined') {
    try {
      const prefix = 'rmed_ro_cache_v2:';
      const targetPrefix = `v3:migCol:${targetCol}:`;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const inner = k.slice(prefix.length);
        if (!inner.startsWith(targetPrefix)) continue;
        const arr = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(inner);
        if (!Array.isArray(arr)) continue;
        const next = arr.filter((row) => row.id !== rawDocId && row.id !== cleanId);
        setCacheEntry(inner, next, CACHE_TTL.COLLECTION_PAGE_MS, true);
      }
    } catch {
      // Ignore storage error
    }
  }
}

/**
 * Derives live InventoryItem balances for Store Stock (PPE) or Clinic entirely
 * from cached `migratedLegacy/storeTransactions/docs` or `clinicTransactions/docs`
 * portal entries — ZERO extra Firestore reads.
 */
export function deriveInventoryItemsFromLogs(
  scope: 'store' | 'clinic',
  logs: PortalEntry[],
): InventoryItem[] {
  const targetModule: PortalModuleId = scope === 'clinic' ? 'clinic' : 'store_stock';
  const defaultCategory = scope === 'clinic' ? 'أدوية ومستلزمات' : 'PPE (مهمات وقاية)';
  const defaultUnit = scope === 'clinic' ? 'علبة' : 'قطعة';
  const byKey = new Map<string, InventoryItem>();
  const deletedKeys = new Set<string>();

  // Process oldest → newest so inbound/outbound/delete markers replay deterministically
  const relevant = [...logs]
    .filter((l) => l.module === targetModule)
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.id || '').localeCompare(b.id || ''));

  for (const l of relevant) {
    const extra = (() => {
      if (!l.extraJson) return {} as Record<string, unknown>;
      try {
        const parsed = JSON.parse(l.extraJson);
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      } catch {
        return {} as Record<string, unknown>;
      }
    })();

    const rawTitle = String(l.title || '').trim();
    const cleanedName = String(
      extra.itemName ||
        extra.name ||
        rawTitle
          .replace(/^وارد:\s*/i, '')
          .replace(/^صرف\s*(?:PPE|دواء|صنف):\s*/i, '')
          .replace(/^حذف\s*صنف:\s*/i, '')
          .trim(),
    ).trim();

    const itemId = String(extra.itemId || l.reference || '').trim();
    const key = (cleanedName || itemId).toLowerCase();
    if (!key) continue;

    if (extra.deleted === true || l.txType === 'delete') {
      deletedKeys.add(key);
      if (itemId) deletedKeys.add(itemId.toLowerCase());
      byKey.delete(key);
      continue;
    }

    const txType = String(l.txType || extra.txType || '').toLowerCase();
    const isInbound =
      txType === 'inbound' ||
      txType === 'in' ||
      txType === 'receive' ||
      rawTitle.startsWith('وارد:');
    const qty = Math.max(0, Number(l.quantity) || 0);
    const delta = isInbound ? qty : -qty;

    deletedKeys.delete(key);
    const existing = byKey.get(key);
    const resolvedCategory = String(
      extra.category || (isInbound ? l.subType : '') || existing?.category || defaultCategory,
    ).trim();
    const resolvedUnit = String(
      extra.unit || (!isInbound ? l.subType : '') || existing?.unit || defaultUnit,
    ).trim();
    const resolvedMinStock = Number(extra.minStock ?? existing?.minStock ?? 10);
    const resolvedExpiry = String(l.calExpiry || extra.expiryDate || existing?.expiryDate || '').trim();
    const resolvedSupplier = String(
      (isInbound ? l.contractor || extra.supplier : '') || existing?.lastSupplier || '',
    ).trim();

    if (existing) {
      existing.qty = Math.max(0, existing.qty + delta);
      if (itemId && !existing.id.startsWith('inv-')) existing.id = itemId;
      existing.category = resolvedCategory || existing.category;
      existing.unit = resolvedUnit || existing.unit;
      if (Number.isFinite(resolvedMinStock) && resolvedMinStock >= 0) existing.minStock = resolvedMinStock;
      if (resolvedExpiry) existing.expiryDate = resolvedExpiry;
      if (isInbound && resolvedSupplier) existing.lastSupplier = resolvedSupplier;
      if (isInbound && l.date) existing.lastInboundDate = l.date;
    } else {
      byKey.set(key, {
        id: itemId || `inv-${scope}-${encodeURIComponent(key).slice(0, 32)}`,
        scope,
        name: cleanedName || itemId,
        category: resolvedCategory || defaultCategory,
        unit: resolvedUnit || defaultUnit,
        qty: Math.max(0, delta),
        minStock: Number.isFinite(resolvedMinStock) && resolvedMinStock >= 0 ? resolvedMinStock : 10,
        expiryDate: resolvedExpiry || undefined,
        lastSupplier: resolvedSupplier || undefined,
        lastInboundDate: isInbound ? l.date || undefined : undefined,
        createdBy: l.createdBy || '',
      });
    }
  }

  return Array.from(byKey.entries())
    .filter(([k, item]) => !deletedKeys.has(k) && !deletedKeys.has(item.id.toLowerCase()))
    .map(([, item]) => item)
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

export function optimisticUpsertPermitInCache(permit: Permit): void {
  const updateList = (list: Permit[] | undefined): Permit[] => {
    const arr = Array.isArray(list) ? [...list] : [];
    const idx = arr.findIndex((p) => p.id === permit.id);
    if (idx >= 0) {
      const merged = { ...arr[idx], ...permit };
      return [merged, ...arr.filter((_, i) => i !== idx)];
    }
    return [permit, ...arr];
  };
  const dash = peekCache<MigratedDashboardBundle & Record<string, unknown>>('dashboard:initialSnapshot:v3');
  if (dash) {
    setCacheEntry(
      'dashboard:initialSnapshot:v3',
      { ...dash, permits: updateList(dash.permits) },
      CACHE_TTL.COLLECTION_PAGE_MS,
      true,
    );
  }
  for (const key of ['v3:migratedBundle:clinic:v2', 'v3:migratedBundle:noclinic:v2']) {
    const b = peekCache<MigratedDashboardBundle>(key);
    if (b) {
      setCacheEntry(key, { ...b, permits: updateList(b.permits) }, CACHE_TTL.COLLECTION_PAGE_MS, true);
    }
  }
  const rawDocId = permit.id.startsWith('mig-permit-')
    ? permit.id.slice('mig-permit-'.length)
    : permit.id;
  upsertIntoMigratedColCache('permits', rawDocId, {
    ...(permit as unknown as Record<string, unknown>),
    id: rawDocId,
  });
  invalidateWorker360CachesForWorker([permit.workerCode, permit.workerId, permit.nationalId, permit.legacyId]);
}

// ============================================================================
// Single-Document Compact Snapshot Architecture (Spark Free-Tier Optimization)
// Stores minimal worker index + dashboard stats in ONE doc (or 2 if > 820 KB):
//   migratedLegacy/settings/docs/publicSnapshot (+ publicSnapshot_2 if split)
// ============================================================================

export const PUBLIC_SNAPSHOT_DOC_ID = 'publicSnapshot';
export const PUBLIC_SNAPSHOT_PART2_DOC_ID = 'publicSnapshot_2';
export const PUBLIC_SNAPSHOT_CACHE_KEY = 'v3:compactSnapshot:v1';
const SNAPSHOT_MAX_BYTES = 820_000; // safe ceiling below Firestore's 1 MiB doc limit

export interface CompactSnapshotWorker {
  id: string;
  workerId: string;
  code: string;
  qrCode: string;
  name: string;
  company: string;
  trade: string;
  nationalId: string;
  status: WorkerStatus;
}

export interface CompactSnapshotStats {
  workersCount: number;
  permitsCount: number;
  trainingCount: number;
  observationsCount: number;
  violationsCount: number;
  incidentsCount: number;
  safeManHours: number;
  projectStatus: 'ACTIVE' | 'PAUSED';
}

export interface CompactPublicSnapshot {
  version: number;
  updatedAt: string;
  updatedBy: string;
  partCount: 1 | 2;
  totalWorkers: number;
  approxBytes: number;
  stats: CompactSnapshotStats;
  workers: CompactSnapshotWorker[];
}

export function workerToCompactSnapshotWorker(w: Worker): CompactSnapshotWorker {
  const realId = String(w.docId || w.workerId || w.code || '').trim();
  const code = String(w.code || realId).trim();
  return {
    id: realId,
    workerId: String(w.workerId || realId).trim(),
    code,
    qrCode: String(w.qrCode || realId).trim(),
    name: String(w.name || w.nameEn || code).trim().slice(0, 120),
    company: String(w.company || '').trim().slice(0, 100),
    trade: String(w.job || '').trim().slice(0, 80),
    nationalId: String(w.nationalId || '').trim().slice(0, 20),
    status: (w.status === 'Resigned' || w.status === 'Excluded' ? w.status : 'Active') as WorkerStatus,
  };
}

export function compactSnapshotWorkerToWorker(cw: CompactSnapshotWorker): Worker {
  return {
    docId: cw.id || cw.code,
    workerId: cw.workerId || cw.id || cw.code,
    code: cw.code || cw.id,
    qrCode: cw.qrCode || cw.id || cw.code,
    name: cw.name || cw.code,
    company: cw.company || '',
    job: cw.trade || '',
    nationalId: cw.nationalId || '',
    status: (cw.status === 'Resigned' || cw.status === 'Excluded' ? cw.status : 'Active') as WorkerStatus,
    isRehab: false,
    trainingCount: 0,
    incidentCount: 0,
    ppeCount: 0,
    createdBy: '',
  };
}

function measureUtf8Bytes(obj: unknown): number {
  const str = JSON.stringify(obj);
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length * 2;
}

export function peekCompactSnapshot(): CompactPublicSnapshot | null {
  return peekCache<CompactPublicSnapshot>(PUBLIC_SNAPSHOT_CACHE_KEY);
}

/**
 * Search workers strictly inside the local 6-hour Compact Snapshot (0 Firestore reads).
 */
export function searchWorkersInSnapshot(
  rawQuery: string,
  maxResults = 12,
): CompactSnapshotWorker[] {
  const snap = peekCompactSnapshot();
  if (!snap?.workers?.length) return [];
  const q = rawQuery.trim().toLowerCase();
  if (!q) return snap.workers.slice(0, maxResults);
  const token = extractQrLookupToken(rawQuery).toLowerCase();
  const out: CompactSnapshotWorker[] = [];
  for (const w of snap.workers) {
    const fields = [w.id, w.workerId, w.code, w.qrCode, w.name, w.company, w.trade, w.nationalId];
    if (
      fields.some((f) => {
        const s = String(f || '').toLowerCase();
        return s && (s.includes(q) || (token && s.includes(token)));
      })
    ) {
      out.push(w);
      if (out.length >= maxResults) break;
    }
  }
  return out;
}

/**
 * Reads the single Compact Snapshot document (`1 Read`, or `2 Reads` if split)
 * and caches it in localStorage for 6 hours (`CACHE_TTL.SNAPSHOT_MS`).
 * Refreshes automatically when TTL expires or when `forceRefresh = true`.
 */
export async function loadCompactSnapshot(options?: {
  forceRefresh?: boolean;
}): Promise<CompactPublicSnapshot | null> {
  console.log('[SB MODE]', USE_SUPABASE);
  if (!USE_SUPABASE && isQuotaCircuitOpen()) {
    return peekCompactSnapshot();
  }
  try {
    const res = await cachedFetch<CompactPublicSnapshot | null>(
      PUBLIC_SNAPSHOT_CACHE_KEY,
      CACHE_TTL.SNAPSHOT_MS,
      async () => {
        let data1: Partial<CompactPublicSnapshot> | null = null;
        if (USE_SUPABASE) {
          const sbPart1 = await sbGetDoc('settings', PUBLIC_SNAPSHOT_DOC_ID, {
            forceRefresh: options?.forceRefresh,
            useCache: false,
          });
          if (!sbPart1) return null;
          data1 = sbPart1.data as Partial<CompactPublicSnapshot>;
        } else {
          const part1Snap = await getDoc(
            doc(db, MIGRATED_ROOT, 'settings', 'docs', PUBLIC_SNAPSHOT_DOC_ID),
          );
          recordNetworkQuery(
            1,
            false,
            `${MIGRATED_ROOT}/settings/docs/${PUBLIC_SNAPSHOT_DOC_ID}`,
            'getDoc',
          );
          if (!part1Snap.exists()) return null;
          data1 = part1Snap.data() as Partial<CompactPublicSnapshot>;
        }
        let workers: CompactSnapshotWorker[] = Array.isArray(data1.workers)
          ? data1.workers
          : [];

        const partCount: 1 | 2 = data1.partCount === 2 ? 2 : 1;
        if (partCount === 2) {
          try {
            let data2: { workers?: CompactSnapshotWorker[] } | null = null;
            if (USE_SUPABASE) {
              const sbPart2 = await sbGetDoc('settings', PUBLIC_SNAPSHOT_PART2_DOC_ID, {
                forceRefresh: options?.forceRefresh,
                useCache: false,
              });
              data2 = sbPart2 ? (sbPart2.data as { workers?: CompactSnapshotWorker[] }) : null;
            } else {
              const part2Snap = await getDoc(
                doc(db, MIGRATED_ROOT, 'settings', 'docs', PUBLIC_SNAPSHOT_PART2_DOC_ID),
              );
              recordNetworkQuery(
                1,
                false,
                `${MIGRATED_ROOT}/settings/docs/${PUBLIC_SNAPSHOT_PART2_DOC_ID}`,
                'getDoc',
              );
              data2 = part2Snap.exists()
                ? (part2Snap.data() as { workers?: CompactSnapshotWorker[] })
                : null;
            }
            if (data2 && Array.isArray(data2.workers)) {
              workers = [...workers, ...data2.workers];
            }
          } catch {
            // Keep part 1 workers if part 2 fails
          }
        }

        const stats: CompactSnapshotStats = {
          workersCount: Number(data1.stats?.workersCount) || workers.length,
          permitsCount: Number(data1.stats?.permitsCount) || 0,
          trainingCount: Number(data1.stats?.trainingCount) || 0,
          observationsCount: Number(data1.stats?.observationsCount) || 0,
          violationsCount: Number(data1.stats?.violationsCount) || 0,
          incidentsCount: Number(data1.stats?.incidentsCount) || 0,
          safeManHours: Number(data1.stats?.safeManHours) || 0,
          projectStatus: data1.stats?.projectStatus === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
        };

        return {
          version: Number(data1.version) || 1,
          updatedAt: typeof data1.updatedAt === 'string' ? data1.updatedAt : new Date().toISOString(),
          updatedBy: typeof data1.updatedBy === 'string' ? data1.updatedBy : '',
          partCount,
          totalWorkers: workers.length,
          approxBytes: Number(data1.approxBytes) || measureUtf8Bytes({ workers, stats }),
          stats,
          workers,
        };
      },
      {
        forceRefresh: options?.forceRefresh,
        persistLocal: true,
        shouldCache: (val) => val !== null,
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return res.data;
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
    }
    return peekCompactSnapshot();
  }
}

export interface BuildSnapshotInput {
  workers?: Worker[];
  stats?: Partial<CompactSnapshotStats>;
  updatedBy: string;
}

export interface BuildSnapshotResult {
  snapshot: CompactPublicSnapshot;
  docsWritten: 1 | 2;
  approxBytes: number;
  approxKb: number;
}

/**
 * Owner-only write helper: builds the compact worker snapshot from current
 * in-memory / local cache (0 extra reads when data is already loaded) and
 * writes it in ONE `setDoc` call (or 2 if payload exceeds 820 KB).
 */
export async function buildAndSaveCompactSnapshot(
  input: BuildSnapshotInput,
): Promise<BuildSnapshotResult> {
  // Gather workers from passed list -> local cache (0 reads) -> bounded fallback only if completely empty
  let sourceWorkers: Worker[] = Array.isArray(input.workers) && input.workers.length > 0
    ? input.workers
    : [];

  if (sourceWorkers.length === 0) {
    const dash = peekCache<{ workers?: Worker[] }>('dashboard:initialSnapshot:v3');
    const bundleClinic = peekCache<{ workers?: Worker[] }>('v3:migratedBundle:clinic:v2');
    const bundleNoClinic = peekCache<{ workers?: Worker[] }>('v3:migratedBundle:noclinic:v2');
    sourceWorkers =
      (dash?.workers?.length ? dash.workers : null) ||
      (bundleClinic?.workers?.length ? bundleClinic.workers : null) ||
      (bundleNoClinic?.workers?.length ? bundleNoClinic.workers : null) ||
      [];
  }

  if (sourceWorkers.length === 0) {
    const rawRows = await fetchMigratedDocsSafe('workers', 3000, false);
    sourceWorkers = rawRows.map((r) => mapMigratedWorker(r.id, r.data));
  }

  // Deduplicate by id/code and strip down to minimal compact fields
  const seen = new Map<string, CompactSnapshotWorker>();
  for (const w of sourceWorkers) {
    const cw = workerToCompactSnapshotWorker(w);
    const key = normalizeMatchKey(cw.id || cw.code);
    if (!key || seen.has(key)) continue;
    seen.set(key, cw);
  }
  const compactWorkers = Array.from(seen.values());

  const dashCache = peekCache<{
    permits?: Permit[];
    records?: HseRecord[];
    portalEntries?: PortalEntry[];
  }>('dashboard:initialSnapshot:v3');

  const stats: CompactSnapshotStats = {
    workersCount: input.stats?.workersCount ?? compactWorkers.length,
    permitsCount: input.stats?.permitsCount ?? (dashCache?.permits?.length || 0),
    trainingCount:
      input.stats?.trainingCount ??
      (dashCache?.records?.filter((r) => r.kind === 'training').length || 0),
    observationsCount:
      input.stats?.observationsCount ??
      (dashCache?.portalEntries?.filter((e) => e.module === 'observation').length || 0),
    violationsCount:
      input.stats?.violationsCount ??
      (dashCache?.portalEntries?.filter(
        (e) => e.module === 'employee_violation' || e.module === 'contractor_violation',
      ).length || 0),
    incidentsCount:
      input.stats?.incidentsCount ??
      (dashCache?.portalEntries?.filter((e) => e.module === 'accident').length || 0),
    safeManHours: Math.max(0, Math.floor(Number(input.stats?.safeManHours) || 0)),
    projectStatus: input.stats?.projectStatus === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
  };

  const updatedAt = new Date().toISOString();
  const fullPayload = {
    version: 1,
    updatedAt,
    updatedBy: input.updatedBy,
    partCount: 1 as 1 | 2,
    totalWorkers: compactWorkers.length,
    stats,
    workers: compactWorkers,
  };

  const totalBytes = measureUtf8Bytes(fullPayload);
  let docsWritten: 1 | 2 = 1;

  if (totalBytes <= SNAPSHOT_MAX_BYTES) {
    if (USE_SUPABASE) {
      await sbUpsertDoc(
        'settings',
        PUBLIC_SNAPSHOT_DOC_ID,
        {
          ...fullPayload,
          approxBytes: totalBytes,
        },
        input.updatedBy,
      );
    } else {
      await setDoc(doc(db, MIGRATED_ROOT, 'settings', 'docs', PUBLIC_SNAPSHOT_DOC_ID), {
        ...fullPayload,
        approxBytes: totalBytes,
      });
    }
  } else {
    docsWritten = 2;
    const mid = Math.ceil(compactWorkers.length / 2);
    const part1Workers = compactWorkers.slice(0, mid);
    const part2Workers = compactWorkers.slice(mid);
    const p1 = {
      version: 1,
      updatedAt,
      updatedBy: input.updatedBy,
      partCount: 2,
      totalWorkers: compactWorkers.length,
      approxBytes: totalBytes,
      stats,
      workers: part1Workers,
    };
    const p2 = {
      version: 1,
      updatedAt,
      updatedBy: input.updatedBy,
      partIndex: 2,
      workers: part2Workers,
    };
    if (USE_SUPABASE) {
      await Promise.all([
        sbUpsertDoc('settings', PUBLIC_SNAPSHOT_DOC_ID, p1, input.updatedBy),
        sbUpsertDoc('settings', PUBLIC_SNAPSHOT_PART2_DOC_ID, p2, input.updatedBy),
      ]);
    } else {
      await Promise.all([
        setDoc(doc(db, MIGRATED_ROOT, 'settings', 'docs', PUBLIC_SNAPSHOT_DOC_ID), p1),
        setDoc(doc(db, MIGRATED_ROOT, 'settings', 'docs', PUBLIC_SNAPSHOT_PART2_DOC_ID), p2),
      ]);
    }
  }

  const savedSnapshot: CompactPublicSnapshot = {
    ...fullPayload,
    partCount: docsWritten,
    approxBytes: totalBytes,
  };

  // Refresh local 6-hour cache immediately (0 Reads)
  setCacheEntry(PUBLIC_SNAPSHOT_CACHE_KEY, savedSnapshot, CACHE_TTL.SNAPSHOT_MS, true);

  return {
    snapshot: savedSnapshot,
    docsWritten,
    approxBytes: totalBytes,
    approxKb: Math.max(1, Math.round(totalBytes / 1024)),
  };
}

// ============================================================================
// Ultra Low-Read "My Reports" Query for Employee / Visitor Mode
// Single bounded query: where('createdBy', '==', uid) + limit(20), 60-min cache
// ============================================================================

export function myReportsCacheKey(uid: string): string {
  return `v3:myReports:${uid}:v1`;
}

export async function loadMyReportsLowRead(
  uid: string,
  forceRefresh = false,
): Promise<PortalEntry[]> {
  if (!uid) return [];
  if (!USE_SUPABASE && isQuotaCircuitOpen()) {
    return peekCache<PortalEntry[]>(myReportsCacheKey(uid)) || [];
  }
  try {
    const res = await cachedFetch<PortalEntry[]>(
      myReportsCacheKey(uid),
      CACHE_TTL.COLLECTION_PAGE_MS,
      async () => {
        if (USE_SUPABASE) {
          const sbRows = await sbQueryByField('observations', 'createdBy', uid, 20);
          return sbRows.map((d) =>
            mapMigratedPortalDoc('observation', 'observations', d.id, d.data),
          );
        }
        const snap = await getDocs(
          query(
            collection(db, MIGRATED_ROOT, 'observations', 'docs'),
            where('createdBy', '==', uid),
            limit(20),
          ),
        );
        recordNetworkQuery(
          Math.max(1, snap.size),
          false,
          `${MIGRATED_ROOT}/observations/docs (myReports)`,
          'getDocs(where createdBy, limit 20)',
        );
        return snap.docs.map((d) =>
          mapMigratedPortalDoc('observation', 'observations', d.id, d.data() as Record<string, unknown>),
        );
      },
      {
        forceRefresh,
        persistLocal: true,
        shouldCache: () => USE_SUPABASE || !isQuotaCircuitOpen(),
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return res.data || [];
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
    }
    return peekCache<PortalEntry[]>(myReportsCacheKey(uid)) || [];
  }
}

export function optimisticAddMyReportToCache(uid: string, entry: PortalEntry): void {
  if (!uid) return;
  const key = myReportsCacheKey(uid);
  const existing = peekCache<PortalEntry[]>(key) || [];
  const next = [entry, ...existing.filter((e) => e.id !== entry.id)].slice(0, 40);
  setCacheEntry(key, next, CACHE_TTL.COLLECTION_PAGE_MS, true);
}
