import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  DailyCountRecord,
  HseRecord,
  InventoryItem,
  Permit,
  PermitStatus,
  PortalEntry,
  PortalEntryStatus,
  PortalModuleId,
  PortalSeverity,
  PublicCard,
  QrSettings,
  RecordKind,
  SafetyColorCode,
  Worker,
} from '../types';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL, db, handleFirestoreError, OperationType } from './firebase';
import { parseEgyptianNationalId } from './egyptianId';
import {
  buildCodeCandidates,
  buildQrUrl,
  extractQrLookupToken,
  getTodayIso,
  normalizeWorkerCode,
  resolveWorkerQrId,
  safePhotoSrc,
  validateForeignIdNumber,
  type RecordFormInput,
  type WorkerFormInput,
} from './validation';
import { READ_ONLY_RECONNECTION_MODE } from './legacyFirebase';
import { logActivityEvent, mapPortalModuleToActivityType } from './activityLogService';
import { syncWorkerToHseTeamIfSafety } from './hseTeamsService';
import {
  buildAndSaveCompactSnapshot,
  compactSnapshotWorkerToWorker,
  computeNextSequentialWorkerCode,
  deriveInventoryItemsFromLogs,
  fetchMigratedDocById,
  fetchMigratedDocsSafe,
  findCachedMigratedAssetByCode,
  findCachedWorkerByAnyId,
  findDuplicateWorkerCodeLocal,
  isLikelyAssetQrCode,
  isRecordOwnedByWorker,
  loadCompactSnapshot,
  loadMigratedDashboardBundle,
  loadMyReportsLowRead,
  loadPublicQrAssetByCode,
  loadWorker360FromMigrated,
  type MigratedDashboardBundle,
  mapMigratedPermit,
  mapMigratedPortalDoc,
  mapMigratedTrainingToRecord,
  mapMigratedWorker,
  MIGRATED_ROOT,
  optimisticAddMyReportToCache,
  optimisticRemovePortalEntryInCache,
  optimisticRemoveWorkerFromCache,
  optimisticUpsertPermitInCache,
  optimisticUpsertPortalEntryInCache,
  optimisticUpsertRecordInCache,
  optimisticUpsertWorkerInCache,
  peekCompactSnapshot,
  PORTAL_SOURCE_MAP,
  searchWorkersInSnapshot,
  upsertIntoMigratedColCache,
  USE_SUPABASE,
} from './v3MigratedAdapter';
import {
  sbDeleteDoc,
  sbGetCollection,
  sbGetDoc,
  sbQueryByField,
  sbUpsertDoc,
} from './supabaseAdapter';
import {
  canModifyRecord,
  UNAUTHORIZED_MODIFY_MESSAGE,
  type RecordOwnershipRef,
} from './permissionsService';
export {
  buildAndSaveCompactSnapshot,
  compactSnapshotWorkerToWorker,
  computeNextSequentialWorkerCode,
  deriveInventoryItemsFromLogs,
  findCachedMigratedAssetByCode,
  findCachedWorkerByAnyId,
  findDuplicateWorkerCodeLocal,
  isLikelyAssetQrCode,
  isRecordOwnedByWorker,
  loadCompactSnapshot,
  loadMyReportsLowRead,
  loadPublicQrAssetByCode,
  loadWorker360FromMigrated,
  MIGRATED_ROOT,
  optimisticRemovePortalEntryInCache,
  optimisticRemoveWorkerFromCache,
  peekCompactSnapshot,
  searchWorkersInSnapshot,
  upsertIntoMigratedColCache,
  USE_SUPABASE,
};
import type { AppUserRole } from './authErrors';
import {
  CACHE_TTL,
  cachedFetch,
  invalidateCache,
  isQuotaCircuitOpen,
  isQuotaError,
  PAGE_SIZES,
  peekCache,
  peekCacheStale,
  QUOTA_EXCEEDED_MESSAGE_AR,
  QuotaExceededError,
  recordNetworkQuery,
  setCacheEntry,
  tripQuotaCircuit,
} from './readOptimizer';

export const READ_ONLY_MODE = READ_ONLY_RECONNECTION_MODE;

function migratedMeta(uid: string) {
  return {
    _sourceProject: 'rmed-c2cbd',
    _sourceDatabase: '(default)',
    _migratedBy: uid,
    _migratedAt: serverTimestamp(),
  };
}

function parseMigratedPortalId(entryId: string): { col: string; rawDocId: string } | null {
  if (!entryId.startsWith('mig-')) return null;
  const rest = entryId.slice(4);
  const sepIdx = rest.indexOf('-');
  if (sepIdx <= 0) return null;
  const col = rest.slice(0, sepIdx);
  const rawDocId = rest.slice(sepIdx + 1);
  if (!rawDocId) return null;
  const spec = PORTAL_SOURCE_MAP.find((s) => s.col === col);
  if (!spec) return null;
  return { col, rawDocId };
}

function getCachedWorkersList(): Worker[] {
  const seen = new Map<string, Worker>();
  const addList = (list?: Worker[] | null) => {
    if (!Array.isArray(list)) return;
    for (const w of list) {
      if (w && w.code && !seen.has(w.code)) seen.set(w.code, w);
    }
  };
  addList(peekCache<{ workers?: Worker[] }>('dashboard:initialSnapshot:v3')?.workers);
  addList(peekCache<{ workers?: Worker[] }>('v3:migratedBundle:clinic:v2')?.workers);
  addList(peekCache<{ workers?: Worker[] }>('v3:migratedBundle:noclinic:v2')?.workers);
  addList(peekCache<Worker[]>('v3:migPage:workers:15:v1'));
  addList(peekCache<Worker[]>('v3:migPage:workers:25:v1'));
  try {
    if (typeof localStorage !== 'undefined') {
      const prefix = 'rmed_ro_cache_v2:';
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const inner = k.slice(prefix.length);
        if (!inner.startsWith('v3:migCol:workers:')) continue;
        const rows = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(inner);
        if (!Array.isArray(rows)) continue;
        for (const r of rows) {
          if (!r?.id || !r?.data) continue;
          const mapped = mapMigratedWorker(r.id, r.data);
          if (mapped.code && !seen.has(mapped.code)) seen.set(mapped.code, mapped);
        }
      }
    }
  } catch {
    // Ignore restricted localStorage
  }
  return Array.from(seen.values());
}

function resolveWorkerLinkFields(input: {
  workerCode?: string;
  workerId?: string;
  nationalId?: string;
  workerName?: string;
  legacyId?: string;
}): {
  workerCode: string;
  workerId: string;
  nationalId: string;
  workerName: string;
  legacyId: string;
} {
  const candidates = [input.workerCode, input.workerId, input.nationalId, input.legacyId]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  let matched: Worker | null = null;
  for (const c of candidates) {
    matched = findCachedWorkerByAnyId(c);
    if (matched) break;
  }
  const workerCode = normalizeWorkerCode(input.workerCode || matched?.code || '');
  const workerId = String(input.workerId || matched?.workerId || matched?.employeeId || matched?.docId || '').trim();
  const nationalId = String(input.nationalId || matched?.nationalId || '').trim();
  const workerName = String(input.workerName || matched?.name || '').trim();
  const legacyId = String(input.legacyId || matched?.legacyId || matched?.docId || '').trim();
  return { workerCode, workerId, nationalId, workerName, legacyId };
}

function assertWritesAllowed(operation: string): void {
  if (READ_ONLY_MODE) {
    throw new Error(
      `وضع القراءة فقط مفعّل أثناء إعادة ربط البيانات التاريخية (${operation}). تم منع عمليات الإضافة والتعديل والحذف لحماية قاعدة البيانات.`,
    );
  }
}

export function creatorIdentityFields(): {
  created_by: string;
  createdBy: string;
  createdByUid: string;
  createdByEmail: string;
  createdByName: string;
} {
  const u = auth.currentUser;
  const uid = String(u?.uid || '').trim();
  const email = String(u?.email || '').trim().toLowerCase();
  const name = String(u?.displayName || '').trim() || (email ? email.split('@')[0] : uid);
  return {
    created_by: uid,
    createdBy: uid || email || name || 'unknown',
    createdByUid: uid,
    createdByEmail: email,
    createdByName: name,
  };
}

async function assertCurrentUserCanModify(record: RecordOwnershipRef | null | undefined): Promise<void> {
  const u = auth.currentUser;
  if (!u) throw new Error('يجب تسجيل الدخول أولاً.');
  const isAdmin = await checkIsAdmin(u.uid, u.email, u.emailVerified);
  if (isAdmin) return;
  if (!record || !canModifyRecord({ uid: u.uid, email: u.email, emailVerified: u.emailVerified, isAdmin: false }, record)) {
    throw new Error(UNAUTHORIZED_MODIFY_MESSAGE);
  }
}

export function isUserBootstrappedAdmin(email?: string | null, emailVerified?: boolean | null): boolean {
  return !!email && emailVerified === true && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
}

export async function checkIsAdmin(uid: string, email?: string | null, emailVerified?: boolean | null): Promise<boolean> {
  if (isUserBootstrappedAdmin(email, emailVerified)) return true;
  if (!uid) return false;
  const cacheKey = `auth:isAdmin:${uid}:v1`;
  if (!USE_SUPABASE && isQuotaCircuitOpen()) return peekCache<boolean>(cacheKey) === true;
  try {
    const res = await cachedFetch<boolean>(
      cacheKey,
      CACHE_TTL.USERS_ROLES_MS,
      async () => {
        if (USE_SUPABASE) {
          const sbAdmin = await sbGetDoc('admins', uid, { useCache: false });
          return Boolean(sbAdmin);
        }
        const snap = await getDoc(doc(db, 'admins', uid));
        recordNetworkQuery(1, false, `admins/${uid}`, 'getDoc');
        return snap.exists();
      },
      {
        persistLocal: true,
        shouldCache: () => USE_SUPABASE || !isQuotaCircuitOpen(),
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return res.data;
  } catch {
    return peekCache<boolean>(cacheKey) === true;
  }
}

const APPROVED_ROLES = new Set<AppUserRole>(['ADMIN', 'SUPERVISOR', 'EMPLOYEE', 'MEDICAL']);

/**
 * Resolves the signed-in user's explicit role strictly from server-side documents
 * with a 6-hour localStorage cache to avoid repeated getDoc calls on every refresh.
 */
export async function resolveUserRole(
  uid: string,
  email?: string | null,
  emailVerified?: boolean | null,
): Promise<AppUserRole> {
  if (isUserBootstrappedAdmin(email, emailVerified)) return 'ADMIN';
  if (!uid) return 'VISITOR';
  const cacheKey = `auth:role:${uid}:${emailVerified ? 'v' : 'u'}:v1`;
  if (!USE_SUPABASE && isQuotaCircuitOpen()) return peekCache<AppUserRole>(cacheKey) || 'VISITOR';
  try {
    const res = await cachedFetch<AppUserRole>(
      cacheKey,
      CACHE_TTL.USERS_ROLES_MS,
      async () => {
        if (USE_SUPABASE) {
          try {
            const sbAdmin = await sbGetDoc('admins', uid, { useCache: false });
            if (sbAdmin) return 'ADMIN';
          } catch {
            // Fall through safely to userRoles check / VISITOR default
          }
          if (emailVerified !== true) return 'VISITOR';
          try {
            const sbRole = await sbGetDoc('userRoles', uid, { useCache: false });
            if (sbRole?.data) {
              const data = sbRole.data as { role?: unknown; active?: unknown };
              if (data.active === true && typeof data.role === 'string') {
                const normalized = data.role.trim().toUpperCase() as AppUserRole;
                if (APPROVED_ROLES.has(normalized)) {
                  return normalized;
                }
              }
            }
          } catch {
            // Default safely to VISITOR
          }
          return 'VISITOR';
        }

        try {
          const adminSnap = await getDoc(doc(db, 'admins', uid));
          recordNetworkQuery(1, false, `admins/${uid}`, 'getDoc');
          if (adminSnap.exists()) return 'ADMIN';
        } catch {
          // Fall through safely to userRoles check / VISITOR default
        }

        if (emailVerified !== true) return 'VISITOR';

        try {
          const roleSnap = await getDoc(doc(db, 'userRoles', uid));
          recordNetworkQuery(1, false, `userRoles/${uid}`, 'getDoc');
          if (roleSnap.exists()) {
            const data = roleSnap.data() as { role?: unknown; active?: unknown };
            if (data.active === true && typeof data.role === 'string') {
              const normalized = data.role.trim().toUpperCase() as AppUserRole;
              if (APPROVED_ROLES.has(normalized)) {
                return normalized;
              }
            }
          }
        } catch {
          // Permission denied or missing doc MUST default safely to VISITOR
        }
        return 'VISITOR';
      },
      {
        persistLocal: true,
        shouldCache: () => USE_SUPABASE || !isQuotaCircuitOpen(),
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return res.data;
  } catch {
    return peekCache<AppUserRole>(cacheKey) || 'VISITOR';
  }
}

export interface DashboardSummaryCounts {
  workers: number;
  records: number;
  permits: number;
  portalEntries: number;
  dailyCounts: number;
  inventoryItems: number;
  migratedTotal?: number;
  source: 'cache' | 'network';
  fetchedAt: number;
}

/**
 * Quota-safe summary counts derived directly from the 30-minute cached
 * `migratedLegacy/{col}/docs` bundle — ZERO extra `getCountFromServer` calls
 * and ZERO reads on empty root collections.
 */
export async function loadDashboardSummaryCounts(
  forceRefresh = false,
): Promise<DashboardSummaryCounts> {
  const result = await cachedFetch(
    'dashboard:summaryCounts:v3',
    CACHE_TTL.DASHBOARD_SUMMARY_MS,
    async () => {
      const migrated = await loadMigratedDashboardBundle({
        includeClinic: true,
        forceRefresh,
      });
      return {
        workers: migrated.workers.length,
        records: migrated.records.length,
        permits: migrated.permits.length,
        portalEntries: migrated.portalEntries.length,
        dailyCounts: 0,
        inventoryItems: 0,
        migratedTotal:
          migrated.workers.length +
          migrated.records.length +
          migrated.permits.length +
          migrated.portalEntries.length,
      };
    },
    {
      forceRefresh,
      persistLocal: true,
      isValidCache: (c) => c.workers > 0 || c.records > 0 || c.permits > 0 || c.portalEntries > 0,
      shouldCache: (c) =>
        !isQuotaCircuitOpen() &&
        (c.workers > 0 || c.records > 0 || c.permits > 0 || c.portalEntries > 0),
    },
  );
  return {
    ...result.data,
    source: result.source,
    fetchedAt: result.fetchedAt,
  };
}

export interface PaginatedResult<T> {
  items: T[];
  hasMore: boolean;
  cursor: QueryDocumentSnapshot | null;
}

/**
 * Primary worker loader reading directly from `migratedLegacy/workers/docs`
 * (bounded to max 25 docs, 30-min localStorage cache — never scans empty Root).
 */
export async function loadWorkersPage(
  pageSize: number = PAGE_SIZES.WORKERS,
  _cursor?: QueryDocumentSnapshot | null,
): Promise<PaginatedResult<Worker>> {
  const safeLimit = USE_SUPABASE
    ? Math.max(1, Math.min(5000, pageSize <= 25 ? 5000 : pageSize))
    : Math.max(1, Math.min(25, pageSize));
  try {
    const res = await cachedFetch<Worker[]>(
      `v3:migPage:workers:${safeLimit}:v1`,
      CACHE_TTL.COLLECTION_PAGE_MS,
      async () => {
        const docs = await fetchMigratedDocsSafe('workers', safeLimit);
        return docs.map((d) => mapMigratedWorker(d.id, d.data));
      },
      {
        persistLocal: true,
        isValidCache: (v) => Array.isArray(v) && (!USE_SUPABASE || v.length > 0),
        shouldCache: (v) => (USE_SUPABASE ? Array.isArray(v) && v.length > 0 : !isQuotaCircuitOpen()),
      },
    );
    return {
      items: res.data.slice(0, safeLimit),
      hasMore: res.data.length >= safeLimit,
      cursor: null,
    };
  } catch (error) {
    if (isQuotaError(error)) tripQuotaCircuit(error instanceof Error ? error.message : String(error));
    handleFirestoreError(error, OperationType.LIST, `${MIGRATED_ROOT}/workers/docs`);
  }
}

/**
 * Targeted worker records loader reading directly from `migratedLegacy/train/docs`
 * and `migratedLegacy/induction/docs` (bounded, 30-min localStorage cache).
 */
export async function loadWorkerRecordsTargeted(
  workerCode: string,
  pageSize: number = PAGE_SIZES.RECORDS,
  _cursor?: QueryDocumentSnapshot | null,
): Promise<PaginatedResult<HseRecord>> {
  const code = normalizeWorkerCode(workerCode);
  if (!code) return { items: [], hasMore: false, cursor: null };
  const safeLimit = USE_SUPABASE
    ? Math.max(1, Math.min(5000, pageSize <= 25 ? 5000 : pageSize))
    : Math.max(1, Math.min(25, pageSize));
  try {
    const res = await cachedFetch<HseRecord[]>(
      `v3:migRecords:${code}:${safeLimit}:v1`,
      CACHE_TTL.COLLECTION_PAGE_MS,
      async () => {
        const [trainDocs, indDocs] = await Promise.all([
          fetchMigratedDocsSafe('train', safeLimit),
          fetchMigratedDocsSafe('induction', safeLimit),
        ]);
        const mapped = [
          ...trainDocs.map((d) => mapMigratedTrainingToRecord('train', d.id, d.data)),
          ...indDocs.map((d) => mapMigratedTrainingToRecord('induction', d.id, d.data)),
        ];
        return mapped.filter((r) => normalizeWorkerCode(r.workerCode) === code);
      },
      {
        persistLocal: true,
        isValidCache: (v) => Array.isArray(v) && (!USE_SUPABASE || v.length > 0),
        shouldCache: (v) => (USE_SUPABASE ? Array.isArray(v) && v.length > 0 : !isQuotaCircuitOpen()),
      },
    );
    return {
      items: res.data.slice(0, safeLimit),
      hasMore: false,
      cursor: null,
    };
  } catch (error) {
    if (isQuotaError(error)) tripQuotaCircuit(error instanceof Error ? error.message : String(error));
    handleFirestoreError(error, OperationType.LIST, `${MIGRATED_ROOT}/train/docs`);
  }
}

/**
 * Targeted module entries loader reading directly from the module's actual
 * `migratedLegacy/{collectionName}/docs` path (bounded, 30-min localStorage cache).
 */
export async function loadPortalModulePage(
  moduleId: PortalModuleId,
  pageSize: number = PAGE_SIZES.PORTAL_ENTRIES,
  _cursor?: QueryDocumentSnapshot | null,
): Promise<PaginatedResult<PortalEntry>> {
  const spec = PORTAL_SOURCE_MAP.find((s) => s.module === moduleId);
  if (!spec) return { items: [], hasMore: false, cursor: null };
  const safeLimit = USE_SUPABASE
    ? Math.max(1, Math.min(5000, pageSize <= 25 ? 5000 : pageSize))
    : Math.max(1, Math.min(25, pageSize));
  try {
    const res = await cachedFetch<PortalEntry[]>(
      `v3:migModule:${spec.col}:${safeLimit}:v1`,
      CACHE_TTL.COLLECTION_PAGE_MS,
      async () => {
        const docs = await fetchMigratedDocsSafe(spec.col, safeLimit);
        return docs.map((d) => mapMigratedPortalDoc(spec.module, spec.col, d.id, d.data));
      },
      {
        persistLocal: true,
        isValidCache: (v) => Array.isArray(v) && (!USE_SUPABASE || v.length > 0),
        shouldCache: (v) => (USE_SUPABASE ? Array.isArray(v) && v.length > 0 : !isQuotaCircuitOpen()),
      },
    );
    return {
      items: res.data.slice(0, safeLimit),
      hasMore: res.data.length >= safeLimit,
      cursor: null,
    };
  } catch (error) {
    if (isQuotaError(error)) tripQuotaCircuit(error instanceof Error ? error.message : String(error));
    handleFirestoreError(error, OperationType.LIST, `${MIGRATED_ROOT}/${spec.col}/docs`);
  }
}

/**
 * Quota-optimized Admin Dashboard loader:
 * - Bounded page sizes (191 max docs vs 1,201 previously = 84.1% lower cold-load ceiling)
 * - Controlled TTL cache (2 min) + in-flight promise deduplication (0 reads on cache hit)
 * - Quota circuit breaker prevents auto-retry loops on HTTP 429
 */
export interface AdminDashboardSnapshot {
  workers: Worker[];
  records: HseRecord[];
  permits: Permit[];
  portalEntries: PortalEntry[];
  dailyCounts: DailyCountRecord[];
  inventoryItems: InventoryItem[];
  qrSettings: QrSettings;
  sourceBackend?: 'supabase' | 'firebase';
}

export interface AdminDashboardResult extends AdminDashboardSnapshot {
  cacheSource: 'cache' | 'network';
  fetchedAt: number;
}

function isValidAdminDashboardSnapshot(v: AdminDashboardSnapshot | null | undefined): v is AdminDashboardSnapshot {
  if (!v) return false;
  const hasData =
    (v.workers?.length || 0) > 0 ||
    (v.records?.length || 0) > 0 ||
    (v.permits?.length || 0) > 0 ||
    (v.portalEntries?.length || 0) > 0;
  if (!USE_SUPABASE) return hasData;
  return v.sourceBackend === 'supabase' && hasData;
}

/**
 * Returns valid cached dashboard snapshot synchronously (0ms) even if TTL expired,
 * enabling immediate Stale-While-Revalidate rendering before background Supabase sync.
 */
export function peekCachedAdminDashboard(): AdminDashboardResult | null {
  const entry = peekCacheStale<AdminDashboardSnapshot>('dashboard:initialSnapshot:v3');
  if (!entry || !isValidAdminDashboardSnapshot(entry.value)) return null;
  return {
    ...entry.value,
    cacheSource: 'cache',
    fetchedAt: entry.fetchedAt,
  };
}

function mergeDashboardPayload(params: {
  rootWorkers: Worker[];
  rootRecords: HseRecord[];
  rootPermits: Permit[];
  rootPortalEntries: PortalEntry[];
  dailyCounts: DailyCountRecord[];
  inventoryItems: InventoryItem[];
  qrSettings: QrSettings;
  migrated: MigratedDashboardBundle;
}): AdminDashboardSnapshot {
  const workers = [...params.rootWorkers];
  const workerCodes = new Set(workers.map((w) => w.code));
  for (const mw of params.migrated.workers) {
    if (!workerCodes.has(mw.code)) {
      workerCodes.add(mw.code);
      workers.push(mw);
    }
  }

  const permits = [...params.rootPermits];
  const permitIds = new Set(permits.map((p) => p.permitNo || p.id));
  for (const mp of params.migrated.permits) {
    if (!permitIds.has(mp.permitNo) && !permitIds.has(mp.id)) {
      permitIds.add(mp.permitNo);
      permits.push(mp);
    }
  }

  const records = [...params.rootRecords];
  const recordIds = new Set(records.map((r) => r.id));
  for (const mr of params.migrated.records) {
    if (!recordIds.has(mr.id)) {
      recordIds.add(mr.id);
      records.push(mr);
    }
  }

  const portalEntries = [...params.rootPortalEntries];
  const portalIds = new Set(portalEntries.map((e) => e.id));
  for (const me of params.migrated.portalEntries) {
    if (!portalIds.has(me.id)) {
      portalIds.add(me.id);
      portalEntries.push(me);
    }
  }

  // Compute worker training/incident/ppe counts honestly when migrated docs don't carry counters
  const trainingByCode = new Map<string, number>();
  for (const r of records) {
    if (r.kind === 'training' && r.workerCode) {
      trainingByCode.set(r.workerCode, (trainingByCode.get(r.workerCode) || 0) + 1);
    }
  }
  const incByCode = new Map<string, number>();
  const ppeByCode = new Map<string, number>();
  for (const e of portalEntries) {
    if (e.workerCode && (e.module === 'employee_violation' || e.module === 'accident')) {
      incByCode.set(e.workerCode, (incByCode.get(e.workerCode) || 0) + 1);
    }
    if (e.workerCode && e.module === 'store_stock') {
      ppeByCode.set(e.workerCode, (ppeByCode.get(e.workerCode) || 0) + Math.max(1, e.quantity || 1));
    }
  }
  const enrichedWorkers = workers.map((w) => ({
    ...w,
    trainingCount: w.trainingCount || trainingByCode.get(w.code) || 0,
    incidentCount: w.incidentCount || incByCode.get(w.code) || 0,
    ppeCount: w.ppeCount || ppeByCode.get(w.code) || 0,
  }));

  return {
    workers: enrichedWorkers,
    records,
    permits,
    portalEntries,
    dailyCounts: params.dailyCounts,
    inventoryItems: params.inventoryItems,
    qrSettings: params.qrSettings,
    sourceBackend: USE_SUPABASE ? ('supabase' as const) : ('firebase' as const),
  };
}

/**
 * Quota-optimized Admin Dashboard loader with Stale-While-Revalidate + two-phase heavy deferral:
 * - Fast path renders light collections immediately while `workers`, `induction`, `powerTools` finish quietly.
 * - Controlled TTL cache (6h) + in-flight promise deduplication.
 */
export async function loadAdminDashboard(options?: {
  forceRefresh?: boolean;
  deferHeavy?: boolean;
  onHeavyReady?: (data: AdminDashboardResult) => void;
  onHeavyError?: (err: unknown) => void;
}): Promise<AdminDashboardResult> {
  const defaultSettings: QrSettings = {
    baseUrl: typeof window !== 'undefined' ? window.location.origin : '',
    companyLabel: 'RMED HSE MANAGEMENT',
    dailyTotalHeadcount: 0,
  };

  console.log('[SB MODE]', USE_SUPABASE);

  const loadSnapshotPayload = async (): Promise<AdminDashboardSnapshot> => {
    const READ_EMPTY_ROOT_COLLECTIONS = false;

    const fetchRootCol = async (colName: string, orderField: string, maxDocs: number) => {
      if (!READ_EMPTY_ROOT_COLLECTIONS) return [];
      try {
        const orderedSnap = await getDocs(
          query(collection(db, colName), orderBy(orderField, 'desc'), limit(maxDocs)),
        );
        if (orderedSnap.size > 0) {
          recordNetworkQuery(orderedSnap.size);
          return orderedSnap.docs;
        }
      } catch (err) {
        if (isQuotaError(err)) {
          tripQuotaCircuit(err instanceof Error ? err.message : String(err));
          return [];
        }
      }
      try {
        const plainSnap = await getDocs(query(collection(db, colName), limit(maxDocs)));
        recordNetworkQuery(Math.max(1, plainSnap.size));
        return plainSnap.docs;
      } catch (err) {
        if (isQuotaError(err)) tripQuotaCircuit(err instanceof Error ? err.message : String(err));
        return [];
      }
    };

    const settingsPromise = (async () => {
      try {
        const settingsRes = await cachedFetch(
          'settings:qr:v1',
          CACHE_TTL.SETTINGS_MS,
          async () => {
            if (USE_SUPABASE) {
              const sbDoc = await sbGetDoc('settings', 'qr', {
                forceRefresh: options?.forceRefresh,
                useCache: false,
              });
              if (!sbDoc) return defaultSettings;
              const data = sbDoc.data as Partial<QrSettings>;
              return {
                baseUrl: data.baseUrl || defaultSettings.baseUrl,
                companyLabel: data.companyLabel || defaultSettings.companyLabel,
                dailyTotalHeadcount: typeof data.dailyTotalHeadcount === 'number' ? data.dailyTotalHeadcount : 0,
                updatedBy: data.updatedBy,
                updatedAt: data.updatedAt,
              };
            }
            const settingsSnap = await getDoc(doc(db, 'settings', 'qr'));
            recordNetworkQuery(1, false, 'settings/qr', 'getDoc');
            if (!settingsSnap.exists()) return defaultSettings;
            const data = settingsSnap.data() as QrSettings;
            return {
              baseUrl: data.baseUrl || defaultSettings.baseUrl,
              companyLabel: data.companyLabel || defaultSettings.companyLabel,
              dailyTotalHeadcount: typeof data.dailyTotalHeadcount === 'number' ? data.dailyTotalHeadcount : 0,
              updatedBy: data.updatedBy,
              updatedAt: data.updatedAt,
            };
          },
          {
            forceRefresh: options?.forceRefresh,
            persistLocal: true,
            sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
          },
        );
        return settingsRes.data;
      } catch (error) {
        if (!USE_SUPABASE && isQuotaError(error)) {
          tripQuotaCircuit(error instanceof Error ? error.message : String(error), 'firebase');
        }
        return peekCache<QrSettings>('settings:qr:v1') || defaultSettings;
      }
    })();

    const dailyCountsPromise = USE_SUPABASE
      ? loadDailyCountsFromSupabase(options?.forceRefresh === true).catch((err) => {
          console.warn('[DAILY COUNTS READ WARN]', err);
          return [] as DailyCountRecord[];
        })
      : Promise.resolve([] as DailyCountRecord[]);

    const [workerDocs, recordDocs, permitDocs, entryDocs, countDocs, invDocs, qrSettings, sbDailyCounts] =
      await Promise.all([
        fetchRootCol('workers', 'updatedAt', PAGE_SIZES.WORKERS),
        fetchRootCol('records', 'createdAt', PAGE_SIZES.RECORDS),
        fetchRootCol('permits', 'createdAt', PAGE_SIZES.PERMITS),
        fetchRootCol('portalEntries', 'createdAt', PAGE_SIZES.PORTAL_ENTRIES),
        fetchRootCol('dailyCounts', 'updatedAt', PAGE_SIZES.DAILY_COUNTS),
        fetchRootCol('inventoryItems', 'updatedAt', PAGE_SIZES.INVENTORY),
        settingsPromise,
        dailyCountsPromise,
      ]);

    const rootWorkers: Worker[] = workerDocs.map((d) => ({
      ...(d.data() as Worker),
      code: d.id,
    }));
    const rootRecords: HseRecord[] = recordDocs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<HseRecord, 'id'>),
    }));
    const rootPermits: Permit[] = permitDocs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<Permit, 'id'>),
    }));
    const rootPortalEntries: PortalEntry[] = entryDocs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PortalEntry, 'id'>),
    }));
    const dailyCounts: DailyCountRecord[] = USE_SUPABASE
      ? sbDailyCounts
      : countDocs.map((d) => mapRawDailyCount(d.id, d.data() as Record<string, unknown>));
    const inventoryItems: InventoryItem[] = invDocs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<InventoryItem, 'id'>),
    }));

    const migrated = await loadMigratedDashboardBundle({
      includeClinic: true,
      forceRefresh: options?.forceRefresh,
      deferHeavy: options?.deferHeavy,
      onHeavyReady: options?.deferHeavy
        ? (fullBundle) => {
            const fullMerged = mergeDashboardPayload({
              rootWorkers,
              rootRecords,
              rootPermits,
              rootPortalEntries,
              dailyCounts,
              inventoryItems,
              qrSettings,
              migrated: fullBundle,
            });
            if (isValidAdminDashboardSnapshot(fullMerged)) {
              setCacheEntry('dashboard:initialSnapshot:v3', fullMerged, CACHE_TTL.COLLECTION_PAGE_MS, true);
            }
            options.onHeavyReady?.({
              ...fullMerged,
              cacheSource: 'network',
              fetchedAt: Date.now(),
            });
          }
        : undefined,
      onHeavyError: options?.onHeavyError,
    });

    return mergeDashboardPayload({
      rootWorkers,
      rootRecords,
      rootPermits,
      rootPortalEntries,
      dailyCounts,
      inventoryItems,
      qrSettings,
      migrated,
    });
  };

  // When deferHeavy is requested on Supabase, bypass cachedFetch so we don't freeze a partial snapshot as full cache.
  if (options?.deferHeavy && USE_SUPABASE) {
    const partial = await loadSnapshotPayload();
    return {
      ...partial,
      cacheSource: 'network',
      fetchedAt: Date.now(),
    };
  }

  const cached = await cachedFetch<AdminDashboardSnapshot>(
    'dashboard:initialSnapshot:v3',
    CACHE_TTL.COLLECTION_PAGE_MS,
    loadSnapshotPayload,
    {
      forceRefresh: options?.forceRefresh,
      persistLocal: true,
      isValidCache: (v) => isValidAdminDashboardSnapshot(v),
      shouldCache: (v) =>
        USE_SUPABASE
          ? isValidAdminDashboardSnapshot(v)
          : !isQuotaCircuitOpen(),
    },
  );

  return {
    ...cached.data,
    cacheSource: cached.source,
    fetchedAt: cached.fetchedAt,
  };
}

export async function loadPermitsForDate(date: string, forceRefresh = false): Promise<Permit[]> {
  try {
    const res = await cachedFetch(
      `permits:date:${date}:v2`,
      CACHE_TTL.PERMITS_BY_DATE_MS,
      async () => {
        const docs = await fetchMigratedDocsSafe('permits', USE_SUPABASE ? 5000 : 25, forceRefresh);
        return docs
          .map((d) => mapMigratedPermit(d.id, d.data))
          .filter((p) => !date || p.date === date);
      },
      {
        forceRefresh,
        persistLocal: true,
        isValidCache: (v) => Array.isArray(v) && (!USE_SUPABASE || v.length > 0),
        shouldCache: (v) => (USE_SUPABASE ? Array.isArray(v) && v.length > 0 : !isQuotaCircuitOpen()),
      },
    );
    return res.data;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `${MIGRATED_ROOT}/permits/docs`);
  }
}

export interface PermitFormInput {
  permitNo: string;
  zone: string;
  contractor: string;
  workerCount: number;
  workType: string;
  supervisor: string;
  engineer?: string;
  safetyOfficer?: string;
  workerCode?: string;
  workerId?: string;
  workerName?: string;
  nationalId?: string;
  legacyId?: string;
  date: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  status: PermitStatus;
  notes: string;
}

export async function savePermit(input: PermitFormInput, editId?: string): Promise<string> {
  assertWritesAllowed(editId ? 'update permit' : 'create permit');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');

  const isMigratedEdit = Boolean(editId && editId.startsWith('mig-permit-'));
  const rawId = isMigratedEdit
    ? editId!.slice('mig-permit-'.length)
    : editId || `prm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const returnId = `mig-permit-${rawId}`;
  const migRef = doc(db, MIGRATED_ROOT, 'permits', 'docs', rawId);
  const now = serverTimestamp();
  const linked = resolveWorkerLinkFields({
    workerCode: input.workerCode,
    workerId: input.workerId,
    nationalId: input.nationalId,
    workerName: input.workerName,
    legacyId: input.legacyId,
  });

  const payload = {
    permitNo: input.permitNo.trim(),
    zone: input.zone.trim(),
    contractor: input.contractor.trim(),
    workerCount: Math.max(0, Math.min(5000, Math.round(Number(input.workerCount) || 0))),
    workType: input.workType.trim(),
    supervisor: input.supervisor.trim(),
    engineer: (input.engineer || '').trim(),
    safetyOfficer: (input.safetyOfficer || '').trim(),
    workerCode: linked.workerCode,
    workerId: linked.workerId,
    workerName: linked.workerName,
    nationalId: linked.nationalId,
    legacyId: linked.legacyId,
    date: input.date.trim() || getTodayIso(),
    endDate: (input.endDate || '').trim(),
    startTime: (input.startTime || '').trim(),
    endTime: (input.endTime || '').trim(),
    status: input.status,
    notes: input.notes.trim(),
    updatedAt: now,
  };

  const creator = creatorIdentityFields();
  try {
    if (USE_SUPABASE) {
      await sbUpsertDoc(
        'permits',
        rawId,
        {
          ...payload,
          ...(editId ? {} : { ...creator, createdAt: new Date().toISOString() }),
          updatedAt: new Date().toISOString(),
        },
        uid,
        { merge: true },
      );
    } else {
      if (editId) {
        const existingSnap = await getDoc(migRef).catch(() => null);
        if (existingSnap?.exists()) {
          await assertCurrentUserCanModify(existingSnap.data() as RecordOwnershipRef);
        }
      }
      await setDoc(
        migRef,
        {
          ...payload,
          ...(editId ? {} : { ...creator, createdAt: now }),
          ...migratedMeta(uid),
        },
        { merge: true },
      );
      console.log(`[SAVE OK] ${MIGRATED_ROOT}/permits/docs/${rawId}`);
    }
    optimisticUpsertPermitInCache({
      id: returnId,
      permitNo: payload.permitNo,
      zone: payload.zone,
      contractor: payload.contractor,
      workerCount: payload.workerCount,
      workType: payload.workType,
      supervisor: payload.supervisor,
      engineer: payload.engineer,
      safetyOfficer: payload.safetyOfficer,
      workerCode: payload.workerCode,
      workerId: payload.workerId,
      workerName: payload.workerName,
      nationalId: payload.nationalId,
      legacyId: payload.legacyId,
      date: payload.date,
      endDate: payload.endDate,
      startTime: payload.startTime,
      endTime: payload.endTime,
      status: payload.status,
      notes: payload.notes,
      ...(editId ? { createdBy: uid } : creator),
    });
    void logActivityEvent({
      action: editId ? 'update' : 'create',
      entityType: 'permit',
      entityId: returnId,
      entityCode: payload.permitNo,
      summary: `${editId ? 'تعديل' : 'إضافة'} تصريح عمل ${payload.permitNo} — ${payload.zone || payload.workType}`,
      count: 1,
      targetView: 'daily_count',
    });
    return returnId;
  } catch (error) {
    console.error('[SAVE ERROR]', 'permits', error);
    throw new Error(formatFirestoreSaveError(error, `${MIGRATED_ROOT}/permits/docs/${rawId}`));
  }
}

export async function updatePermitStatus(id: string, status: PermitStatus): Promise<void> {
  assertWritesAllowed('update permit status');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');
  const rawId = id.startsWith('mig-permit-') ? id.slice('mig-permit-'.length) : id;
  try {
    if (USE_SUPABASE) {
      await sbUpsertDoc(
        'permits',
        rawId,
        { status, updatedAt: new Date().toISOString() },
        uid,
        { merge: true },
      );
    } else {
      const existingSnap = await getDoc(doc(db, MIGRATED_ROOT, 'permits', 'docs', rawId)).catch(() => null);
      if (existingSnap?.exists()) {
        await assertCurrentUserCanModify(existingSnap.data() as RecordOwnershipRef);
      }
      await setDoc(
        doc(db, MIGRATED_ROOT, 'permits', 'docs', rawId),
        {
          status,
          updatedAt: serverTimestamp(),
          ...migratedMeta(uid),
        },
        { merge: true },
      );
      console.log(`[SAVE OK] ${MIGRATED_ROOT}/permits/docs/${rawId} (status=${status})`);
    }
    upsertIntoMigratedColCache('permits', rawId, { status });
    void logActivityEvent({
      action: 'status_change',
      entityType: 'permit',
      entityId: id,
      summary: `تغيير حالة تصريح عمل إلى ${status}`,
      count: 1,
      targetView: 'daily_count',
    });
  } catch (error) {
    console.error('[SAVE ERROR]', 'permits', error);
    throw new Error(formatFirestoreSaveError(error, `${MIGRATED_ROOT}/permits/docs/${rawId}`));
  }
}

export async function deletePermit(id: string): Promise<void> {
  assertWritesAllowed('delete permit');
  const uid = auth.currentUser?.uid;
  try {
    if (USE_SUPABASE) {
      const rawId = id.startsWith('mig-permit-') ? id.slice('mig-permit-'.length) : id;
      await sbDeleteDoc('permits', rawId);
    } else if (id.startsWith('mig-permit-')) {
      if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');
      const rawId = id.slice('mig-permit-'.length);
      // firestore.rules disallows hard deletes under migratedLegacy/{col}/docs — soft-cancel safely.
      await setDoc(
        doc(db, MIGRATED_ROOT, 'permits', 'docs', rawId),
        {
          status: 'Cancelled',
          updatedAt: serverTimestamp(),
          ...migratedMeta(uid),
        },
        { merge: true },
      );
    } else {
      const existingSnap = await getDoc(doc(db, 'permits', id)).catch(() => null);
      if (existingSnap?.exists()) {
        await assertCurrentUserCanModify(existingSnap.data() as RecordOwnershipRef);
      }
      await deleteDoc(doc(db, 'permits', id));
    }
    void logActivityEvent({
      action: 'delete',
      entityType: 'permit',
      entityId: id,
      summary: `حذف تصريح عمل (${id})`,
      count: 1,
      targetView: 'daily_count',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${MIGRATED_ROOT}/permits/docs/${id}`);
  }
}

export interface DailyCountInput {
  date: string;
  company: string;
  safety: number;
  total: number;
  notes?: string;
}

export function parseSafeCount(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/[,،\s]/g, '').trim();
    if (!cleaned) return 0;
    const num = Number(cleaned);
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  }
  return 0;
}

function firstNonEmptyCount(raw: Record<string, unknown>, keys: string[]): number {
  for (const k of keys) {
    if (
      Object.prototype.hasOwnProperty.call(raw, k) &&
      raw[k] !== null &&
      raw[k] !== undefined &&
      String(raw[k]).trim() !== ''
    ) {
      return parseSafeCount(raw[k]);
    }
  }
  return 0;
}

export function mapRawDailyCount(
  id: string,
  raw: Record<string, unknown>,
  rowMeta?: { created_by?: string | null; createdBy?: string | null },
): DailyCountRecord {
  const total = firstNonEmptyCount(raw, [
    'total',
    'count',
    'manpower',
    'workersCount',
    'headcount',
    'workers',
  ]);
  const safety = firstNonEmptyCount(raw, [
    'safety',
    'safetyCount',
    'hseCount',
    'safetyTeam',
  ]);
  const rawDate = String(raw.date ?? raw.reportDate ?? raw.day ?? '').trim();
  const date = rawDate ? rawDate.slice(0, 10) : getTodayIso();
  const company =
    String(raw.company ?? raw.contractor ?? raw.companyName ?? '').trim() || 'غير محدد';
  const createdByUid =
    typeof raw.createdByUid === 'string' && raw.createdByUid.trim()
      ? raw.createdByUid.trim()
      : undefined;
  const createdByEmail =
    typeof raw.createdByEmail === 'string' && raw.createdByEmail.trim()
      ? raw.createdByEmail.trim()
      : undefined;
  const createdByName =
    typeof raw.createdByName === 'string' && raw.createdByName.trim()
      ? raw.createdByName.trim()
      : undefined;
  const createdBy =
    (typeof raw.createdBy === 'string' && raw.createdBy.trim()) ||
    (rowMeta?.created_by ? String(rowMeta.created_by).trim() : '') ||
    (rowMeta?.createdBy ? String(rowMeta.createdBy).trim() : '') ||
    createdByUid ||
    createdByEmail ||
    createdByName ||
    '';

  return {
    id,
    date,
    company,
    safety,
    total,
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    createdBy,
    created_by:
      rowMeta?.created_by ?? (typeof raw.created_by === 'string' ? raw.created_by : null),
    createdByUid,
    createdByEmail,
    createdByName,
    updatedAt: null,
  };
}

export async function loadDailyCountsFromSupabase(
  forceRefresh = false,
): Promise<DailyCountRecord[]> {
  if (!USE_SUPABASE) return [];
  const rows = await sbGetCollection('dailyCounts', {
    forceRefresh,
    useCache: !forceRefresh,
    limit: PAGE_SIZES.DAILY_COUNTS,
  });
  return rows.map((r) =>
    mapRawDailyCount(r.id, (r.data || {}) as Record<string, unknown>, {
      created_by: r.created_by ?? null,
      createdBy: r.createdBy ?? null,
    }),
  );
}

function makeCompanyDateId(company: string, date: string, makeUnique = false): string {
  const ascii = company
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 16);
  // Deterministic hash so Arabic company names remain unique and match ID regex
  let hash = 0;
  for (let i = 0; i < company.trim().length; i++) {
    hash = ((hash << 5) - hash + company.trim().charCodeAt(i)) | 0;
  }
  const h = Math.abs(hash).toString(36).slice(0, 8);
  const safeDate = (date || getTodayIso()).replace(/[^0-9-]/g, '');
  if (makeUnique) {
    const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    return `dc-${ascii || 'co'}-${h}-${safeDate}-${uniq}`.slice(0, 64);
  }
  return `dc-${ascii || 'co'}-${h}-${safeDate}`.slice(0, 64);
}

export async function saveDailyCount(input: DailyCountInput, editId?: string): Promise<string> {
  assertWritesAllowed('save daily count');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول أولاً.');
  const company = input.company.trim();
  if (!company) throw new Error('اسم الشركة مطلوب.');
  const total = Math.max(0, Math.min(50000, parseSafeCount(input.total)));
  const safety = Math.max(0, Math.min(5000, parseSafeCount(input.safety)));
  if (safety > total) {
    throw new Error('عدد أفراد السلامة لا يمكن أن يتجاوز إجمالي العمال.');
  }
  const date = (input.date.trim() || getTodayIso()).slice(0, 10);
  const cleanEditId = editId && editId.trim() && !editId.startsWith('local-dc-') ? editId.trim() : '';
  const id = cleanEditId || makeCompanyDateId(company, date, true);

  if (USE_SUPABASE) {
    const nowIso = new Date().toISOString();
    const basePayload: Record<string, unknown> = {
      date,
      company,
      safety,
      safetyCount: safety,
      total,
      count: total,
      notes: (input.notes || '').trim().slice(0, 500),
      updatedAt: nowIso,
    };
    const fullPayload = cleanEditId
      ? basePayload
      : {
          ...basePayload,
          ...creatorIdentityFields(),
          createdAt: nowIso,
        };
    await sbUpsertDoc('dailyCounts', id, fullPayload, uid, { merge: Boolean(cleanEditId) });
    return id;
  }

  const ref = doc(db, 'dailyCounts', id);
  const payload = {
    date,
    company,
    safety,
    safetyCount: safety,
    total,
    count: total,
    notes: (input.notes || '').trim().slice(0, 500),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await assertCurrentUserCanModify(snap.data() as RecordOwnershipRef);
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ...payload,
        ...creatorIdentityFields(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `dailyCounts/${id}`);
  }
}

export async function deleteDailyCount(id: string): Promise<void> {
  assertWritesAllowed('delete daily count');
  if (USE_SUPABASE) {
    await sbDeleteDoc('dailyCounts', id);
    return;
  }
  try {
    const ref = doc(db, 'dailyCounts', id);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await assertCurrentUserCanModify(snap.data() as RecordOwnershipRef);
    }
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `dailyCounts/${id}`);
  }
}

export interface InventoryInboundInput {
  scope: 'store' | 'clinic';
  existingItemId?: string;
  name: string;
  category: string;
  unit: string;
  qtyAdded: number;
  minStock: number;
  expiryDate?: string;
  supplier?: string;
  date: string;
  notes?: string;
}

export async function saveInventoryInbound(input: InventoryInboundInput): Promise<string> {
  assertWritesAllowed('inventory inbound');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');
  const name = input.name.trim();
  if (!name) throw new Error('اسم الصنف مطلوب.');
  const qtyAdded = Math.max(1, Math.min(100000, Math.round(Number(input.qtyAdded) || 0)));
  const minStock = Math.max(0, Math.min(10000, Math.round(Number(input.minStock) || 10)));
  const safeDate = input.date.trim() || getTodayIso();
  if (input.scope === 'clinic' && !input.expiryDate?.trim()) {
    throw new Error('تاريخ الصلاحية مطلوب عند توريد أدوية للعيادة.');
  }

  const isClinic = input.scope === 'clinic';
  const targetCol = isClinic ? 'clinicTransactions' : 'storeTransactions';
  const moduleId: PortalModuleId = isClinic ? 'clinic' : 'store_stock';
  const itemId =
    input.existingItemId?.trim() ||
    `inv-${input.scope}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const rawDocId = `ent-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const returnId = `mig-${targetCol}-${rawDocId}`;
  const category =
    input.category.trim() || (isClinic ? 'أدوية ومستلزمات' : 'PPE (مهمات وقاية)');
  const unit = input.unit.trim() || (isClinic ? 'علبة' : 'قطعة');
  const expiryDate = (input.expiryDate || '').trim();
  const supplier = (input.supplier || '').trim();
  const notes = (input.notes || '').trim();
  const extraObj = {
    itemId,
    itemName: name,
    category,
    unit,
    minStock,
    expiryDate,
    supplier,
    scope: input.scope,
    txType: 'inbound',
  };
  const extraJson = JSON.stringify(extraObj);
  const nowIso = new Date().toISOString();

  const creator = creatorIdentityFields();
  const docFields = {
    module: moduleId,
    title: `وارد: ${name}`,
    reference: itemId.slice(0, 48),
    location: isClinic ? 'العيادة' : 'المخزن الرئيسي',
    contractor: supplier,
    owner: '',
    workerCode: '',
    workerName: '',
    status: 'Closed' as PortalEntryStatus,
    severity: 'Low' as PortalSeverity,
    quantity: qtyAdded,
    date: safeDate,
    notes,
    txType: 'inbound',
    subType: category,
    calExpiry: expiryDate,
    extraJson,
    ...creator,
    createdAt: nowIso,
    updatedAt: nowIso,
    _migratedAt: nowIso,
  };

  try {
    if (USE_SUPABASE) {
      await sbUpsertDoc(targetCol, rawDocId, docFields, uid, { merge: true });
    } else {
      await setDoc(doc(db, MIGRATED_ROOT, targetCol, 'docs', rawDocId), docFields, { merge: true });
    }
    const savedEntry: PortalEntry = {
      id: returnId,
      module: moduleId,
      title: docFields.title,
      reference: docFields.reference,
      location: docFields.location,
      contractor: docFields.contractor,
      owner: docFields.owner,
      workerCode: docFields.workerCode,
      workerName: docFields.workerName,
      status: docFields.status,
      severity: docFields.severity,
      quantity: docFields.quantity,
      date: docFields.date,
      notes: docFields.notes,
      txType: docFields.txType,
      subType: docFields.subType,
      calExpiry: docFields.calExpiry,
      extraJson: docFields.extraJson,
      createdBy: uid,
    };
    optimisticUpsertPortalEntryInCache(savedEntry);
    optimisticAddMyReportToCache(uid, savedEntry);
    void logActivityEvent({
      action: 'create',
      entityType: mapPortalModuleToActivityType(moduleId),
      entityId: returnId,
      entityCode: itemId,
      summary: `وارد مخزن (${name}): +${qtyAdded} ${unit}`,
      count: qtyAdded,
      targetView: moduleId,
    });
    return itemId;
  } catch (error) {
    if (isQuotaError(error)) tripQuotaCircuit(error instanceof Error ? error.message : String(error));
    console.error('[SAVE ERROR]', targetCol, error);
    throw new Error(formatFirestoreSaveError(error, `${MIGRATED_ROOT}/${targetCol}/docs/${rawDocId}`));
  }
}

export interface InventoryDispenseInput {
  scope: 'store' | 'clinic';
  itemId: string;
  itemName?: string;
  unit?: string;
  currentQty?: number;
  qty: number;
  workerId?: string;
  workerCode?: string;
  workerName?: string;
  nationalId?: string;
  contractor?: string;
  location?: string;
  diagnosis?: string;
  date: string;
  notes?: string;
  dispatchBatchId?: string;
}

export async function dispenseInventoryItem(input: InventoryDispenseInput): Promise<string> {
  assertWritesAllowed('dispense inventory');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');
  const qty = Math.max(1, Math.min(10000, Math.round(Number(input.qty) || 0)));
  if (typeof input.currentQty === 'number' && input.currentQty < qty) {
    throw new Error(`الرصيد المتاح (${input.currentQty}) غير كافٍ لصرف (${qty}).`);
  }

  const isClinic = input.scope === 'clinic';
  const targetCol = isClinic ? 'clinicTransactions' : 'storeTransactions';
  const moduleId: PortalModuleId = isClinic ? 'clinic' : 'store_stock';
  const linkedCode = normalizeWorkerCode(input.workerCode || '');
  const linkedWorkerId = (input.workerId || '').trim();
  const linkedName = (input.workerName || '').trim();
  const linkedNationalId = (input.nationalId || '').replace(/\s+/g, '').trim();
  const batchId = (input.dispatchBatchId || '').trim();
  const safeDate = input.date.trim() || getTodayIso();
  const itemName = (input.itemName || input.itemId).trim();
  const unit = (input.unit || (isClinic ? 'علبة' : 'قطعة')).trim();
  const location = (input.location || (isClinic ? 'العيادة' : 'المخزن الرئيسي')).trim();
  const contractor = (input.contractor || '').trim();
  const rawDocId = `ent-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const returnId = `mig-${targetCol}-${rawDocId}`;
  const notes = [input.diagnosis?.trim(), input.notes?.trim()].filter(Boolean).join(' — ').slice(0, 1500);
  const extraJson = JSON.stringify({
    itemId: input.itemId,
    itemName,
    unit,
    scope: input.scope,
    txType: 'outbound',
    ...(batchId ? { dispatchBatchId: batchId } : {}),
    ...(linkedWorkerId ? { workerId: linkedWorkerId } : {}),
    ...(linkedCode ? { workerCode: linkedCode } : {}),
    ...(linkedNationalId ? { nationalId: linkedNationalId } : {}),
    ...(isClinic && input.diagnosis?.trim() ? { diagnosis: input.diagnosis.trim() } : {}),
  });
  const nowIso = new Date().toISOString();

  const docFields = {
    module: moduleId,
    title: isClinic ? `صرف دواء: ${itemName}` : `صرف PPE: ${itemName}`,
    reference: input.itemId.slice(0, 48),
    location,
    contractor,
    owner: '',
    workerId: linkedWorkerId,
    workerCode: linkedCode,
    workerName: linkedName,
    nationalId: linkedNationalId,
    ...(batchId ? { dispatchBatchId: batchId } : {}),
    status: 'Closed' as PortalEntryStatus,
    severity: 'Low' as PortalSeverity,
    quantity: qty,
    date: safeDate,
    notes,
    txType: 'outbound',
    subType: unit,
    extraJson,
    ...creatorIdentityFields(),
    createdAt: nowIso,
    updatedAt: nowIso,
    _migratedAt: nowIso,
  };

  try {
    if (USE_SUPABASE) {
      await sbUpsertDoc(targetCol, rawDocId, docFields, uid, { merge: true });
    } else {
      // ZERO root inventoryItems reads, ZERO runTransaction reads — write directly to migratedLegacy/{col}/docs
      await setDoc(doc(db, MIGRATED_ROOT, targetCol, 'docs', rawDocId), docFields, { merge: true });
    }
    const savedEntry: PortalEntry = {
      id: returnId,
      module: moduleId,
      title: docFields.title,
      reference: docFields.reference,
      location: docFields.location,
      contractor: docFields.contractor,
      owner: docFields.owner,
      workerId: docFields.workerId || undefined,
      workerCode: docFields.workerCode || undefined,
      workerName: docFields.workerName || undefined,
      nationalId: docFields.nationalId || undefined,
      status: docFields.status,
      severity: docFields.severity,
      quantity: docFields.quantity,
      date: docFields.date,
      notes: docFields.notes,
      txType: docFields.txType,
      subType: docFields.subType,
      extraJson: docFields.extraJson,
      createdBy: docFields.createdBy,
      created_by: docFields.created_by,
      createdByUid: docFields.createdByUid,
      createdByEmail: docFields.createdByEmail,
      createdByName: docFields.createdByName,
    };
    optimisticUpsertPortalEntryInCache(savedEntry);
    optimisticAddMyReportToCache(uid, savedEntry);
    // Invalidate targeted Worker 360 / query caches for the recipient so QR & timeline reflect this transaction immediately
    if (typeof localStorage !== 'undefined' && (linkedCode || linkedWorkerId || linkedNationalId)) {
      const needles = [linkedCode, linkedWorkerId, linkedNationalId]
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      try {
        const toRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (!k) continue;
          const kl = k.toLowerCase();
          if (
            (kl.includes('v3:migworker360:') || kl.includes(`v3:mig360q:${targetCol.toLowerCase()}:`)) &&
            needles.some((n) => kl.includes(n))
          ) {
            toRemove.push(k);
          }
        }
        toRemove.forEach((k) => localStorage.removeItem(k));
      } catch {
        // Ignore storage restrictions
      }
    }
    void logActivityEvent({
      action: 'create',
      entityType: mapPortalModuleToActivityType(moduleId),
      entityId: returnId,
      entityCode: linkedCode || input.itemId,
      summary: `صرف من ${isClinic ? 'العيادة' : 'المخزن'} (${itemName}): -${qty} ${unit}`,
      count: qty,
      targetView: moduleId,
    });
    return returnId;
  } catch (error) {
    if (isQuotaError(error)) tripQuotaCircuit(error instanceof Error ? error.message : String(error));
    console.error('[SAVE ERROR]', targetCol, error);
    throw new Error(formatFirestoreSaveError(error, `${MIGRATED_ROOT}/${targetCol}/docs/${rawDocId}`));
  }
}

export async function deleteInventoryItem(
  id: string,
  meta?: { scope?: 'store' | 'clinic'; name?: string },
): Promise<void> {
  assertWritesAllowed('delete inventory item');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');
  const scope: 'store' | 'clinic' =
    meta?.scope || (id.includes('-clinic-') ? 'clinic' : 'store');
  const isClinic = scope === 'clinic';
  const targetCol = isClinic ? 'clinicTransactions' : 'storeTransactions';
  const moduleId: PortalModuleId = isClinic ? 'clinic' : 'store_stock';
  const rawDocId = `del-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const returnId = `mig-${targetCol}-${rawDocId}`;
  const nowIso = new Date().toISOString();
  const itemName = (meta?.name || id).trim();

  const docFields = {
    module: moduleId,
    title: `حذف صنف: ${itemName}`,
    reference: id.slice(0, 48),
    location: isClinic ? 'العيادة' : 'المخزن الرئيسي',
    contractor: '',
    owner: '',
    workerCode: '',
    workerName: '',
    status: 'Closed' as PortalEntryStatus,
    severity: 'Low' as PortalSeverity,
    quantity: 0,
    date: getTodayIso(),
    notes: 'تم حذف الصنف من قائمة الأرصدة.',
    txType: 'delete',
    subType: '',
    extraJson: JSON.stringify({ itemId: id, itemName, deleted: true, scope }),
    createdBy: uid,
    createdAt: nowIso,
    updatedAt: nowIso,
    _migratedAt: nowIso,
  };

  try {
    if (USE_SUPABASE) {
      await sbUpsertDoc(targetCol, rawDocId, docFields, uid, { merge: true });
    } else {
      await setDoc(doc(db, MIGRATED_ROOT, targetCol, 'docs', rawDocId), docFields, { merge: true });
    }
    optimisticUpsertPortalEntryInCache({
      id: returnId,
      module: moduleId,
      title: docFields.title,
      reference: docFields.reference,
      location: docFields.location,
      contractor: '',
      owner: '',
      status: 'Closed',
      severity: 'Low',
      quantity: 0,
      date: docFields.date,
      notes: docFields.notes,
      txType: 'delete',
      extraJson: docFields.extraJson,
      createdBy: uid,
    });
  } catch (error) {
    if (isQuotaError(error)) tripQuotaCircuit(error instanceof Error ? error.message : String(error));
    throw new Error(formatFirestoreSaveError(error, `${MIGRATED_ROOT}/${targetCol}/docs/${rawDocId}`));
  }
}

export interface PortalEntryInput {
  module: PortalModuleId;
  title: string;
  reference: string;
  location: string;
  contractor: string;
  owner: string;
  workerCode?: string;
  workerId?: string;
  nationalId?: string;
  legacyId?: string;
  workerName?: string;
  status: PortalEntryStatus;
  severity: PortalSeverity;
  quantity: number;
  date: string;
  notes: string;
  // Optional legacy domain fields
  dueDate?: string;
  closeDate?: string;
  closedByCompany?: string;
  colorCode?: SafetyColorCode;
  itemCode?: string;
  serial?: string;
  calExpiry?: string;
  operator?: string;
  directCause?: string;
  rootCause?: string;
  correctiveAction?: string;
  preventiveAction?: string;
  bodyPart?: string;
  injuryNature?: string;
  classification?: string;
  warningNo?: string;
  amount?: number;
  attendance?: number;
  hours?: number;
  txType?: string;
  subType?: string;
  extraJson?: string;
  driverPhoto?: string;
  operatorPhoto?: string;
  photoUrl?: string;
}

function mapPortalModuleToRecordKind(module: PortalModuleId): RecordKind {
  if (
    module === 'induction' ||
    module === 'weekly' ||
    module === 'minutes' ||
    module === 'evaluation' ||
    module === 'contractor_eval'
  ) {
    return 'training';
  }
  if (module === 'store_stock' || module === 'safety_harness') {
    return 'ppe';
  }
  return 'incident';
}

export async function savePortalEntry(input: PortalEntryInput, editId?: string): Promise<string> {
  assertWritesAllowed(editId ? 'update portal entry' : 'create portal entry');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');

  const id = editId || `ent-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ref = doc(db, 'portalEntries', id);
  const linked = resolveWorkerLinkFields({
    workerCode: input.workerCode,
    workerId: input.workerId,
    nationalId: input.nationalId,
    workerName: input.workerName,
    legacyId: input.legacyId,
  });
  const linkedCode = linked.workerCode;
  const linkedName = linked.workerName;
  const safeDate = input.date.trim() || getTodayIso();
  const safeQty = Math.max(0, Math.min(100000, Math.round(Number(input.quantity) || 0)));

  const fields = {
    title: input.title.trim().slice(0, 200),
    reference: (input.reference || '').trim().slice(0, 60),
    location: (input.location || '').trim().slice(0, 140),
    contractor: (input.contractor || '').trim().slice(0, 100),
    owner: (input.owner || '').trim().slice(0, 120),
    workerCode: linkedCode,
    workerId: linked.workerId,
    nationalId: linked.nationalId,
    legacyId: linked.legacyId,
    workerName: linkedName.slice(0, 120),
    status: input.status,
    severity: input.severity,
    quantity: safeQty,
    date: safeDate,
    notes: (input.notes || '').trim().slice(0, 1500),
    dueDate: (input.dueDate || '').trim(),
    closeDate: (input.closeDate || '').trim(),
    closedByCompany: (input.closedByCompany || '').trim().slice(0, 100),
    colorCode: (input.colorCode || '') as SafetyColorCode,
    itemCode: (input.itemCode || '').trim().slice(0, 60),
    serial: (input.serial || '').trim().slice(0, 80),
    calExpiry: (input.calExpiry || '').trim(),
    operator: (input.operator || '').trim().slice(0, 120),
    directCause: (input.directCause || '').trim().slice(0, 500),
    rootCause: (input.rootCause || '').trim().slice(0, 500),
    correctiveAction: (input.correctiveAction || '').trim().slice(0, 500),
    preventiveAction: (input.preventiveAction || '').trim().slice(0, 500),
    bodyPart: (input.bodyPart || '').trim().slice(0, 100),
    injuryNature: (input.injuryNature || '').trim().slice(0, 100),
    classification: (input.classification || '').trim().slice(0, 160),
    warningNo: (input.warningNo || '').trim().slice(0, 40),
    amount: Math.max(0, Math.min(10000000, Number(input.amount) || 0)),
    attendance: Math.max(0, Math.min(50000, Math.round(Number(input.attendance) || 0))),
    hours: Math.max(0, Math.min(100000, Number(input.hours) || 0)),
    txType: (input.txType || '').trim().slice(0, 40),
    subType: (input.subType || '').trim().slice(0, 100),
    extraJson: (input.extraJson || '').trim().slice(0, 4000),
  };

  const migSpec = PORTAL_SOURCE_MAP.find((s) => s.module === input.module);
  const parsedMigEdit = editId ? parseMigratedPortalId(editId) : null;
  const targetMigCol = parsedMigEdit?.col || migSpec?.col || null;

  if (targetMigCol) {
    const rawDocId =
      parsedMigEdit?.rawDocId ||
      (editId && !editId.startsWith('ent-')
        ? editId
        : `ent-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    const returnId = `mig-${targetMigCol}-${rawDocId}`;
    const migRef = doc(db, MIGRATED_ROOT, targetMigCol, 'docs', rawDocId);
    const now = serverTimestamp();

    const cleanPhoto = (val?: string): string => {
      const s = (val || '').trim();
      if (!s || s.length > 200_000) return '';
      if (s.startsWith('[OVERSIZED_BASE64') || s.startsWith('[base64 image')) return '';
      if (/^https?:\/\//i.test(s) || /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(s)) return s;
      return '';
    };
    const topDriverPhoto = cleanPhoto(input.driverPhoto);
    const topOperatorPhoto = cleanPhoto(input.operatorPhoto);
    const topPhotoUrl = cleanPhoto(input.photoUrl) || topDriverPhoto || topOperatorPhoto;
    const photoPatch: Record<string, string> = {};
    if (input.driverPhoto !== undefined) photoPatch.driverPhoto = topDriverPhoto;
    if (input.operatorPhoto !== undefined) photoPatch.operatorPhoto = topOperatorPhoto;
    if (input.photoUrl !== undefined || topPhotoUrl) photoPatch.photoUrl = topPhotoUrl;

    const creator = creatorIdentityFields();
    try {
      if (USE_SUPABASE) {
        const nowIso = new Date().toISOString();
        await sbUpsertDoc(
          targetMigCol,
          rawDocId,
          {
            ...fields,
            ...photoPatch,
            module: input.module,
            ...(editId ? {} : { ...creator, createdAt: nowIso }),
            updatedAt: nowIso,
          },
          uid,
          { merge: true },
        );
      } else {
        if (editId) {
          const existingSnap = await getDoc(migRef).catch(() => null);
          if (existingSnap?.exists()) {
            await assertCurrentUserCanModify(existingSnap.data() as RecordOwnershipRef);
          }
        }
        await setDoc(
          migRef,
          {
            ...fields,
            ...photoPatch,
            module: input.module,
            ...(editId ? {} : { ...creator, createdAt: now }),
            ...migratedMeta(uid),
          },
          { merge: true },
        );
        console.log(`[SAVE OK] ${MIGRATED_ROOT}/${targetMigCol}/docs/${rawDocId}`);
      }
      const savedPortalEntry: PortalEntry = {
        id: returnId,
        module: input.module,
        ...fields,
        ...photoPatch,
        ...(editId ? { createdBy: uid } : creator),
      };
      optimisticUpsertPortalEntryInCache(savedPortalEntry);
      optimisticAddMyReportToCache(uid, savedPortalEntry);
      void logActivityEvent({
        action: editId ? 'update' : 'create',
        entityType: mapPortalModuleToActivityType(input.module),
        entityId: returnId,
        entityCode: input.reference || undefined,
        summary: `${editId ? 'تعديل' : 'إضافة'} سجل (${input.module}): ${input.title}`,
        count: Math.max(1, Math.round(Number(input.quantity) || 1)),
        targetView: input.module,
      });
      return returnId;
    } catch (error) {
      console.error('[SAVE ERROR]', targetMigCol, error);
      throw new Error(formatFirestoreSaveError(error, `${MIGRATED_ROOT}/${targetMigCol}/docs/${rawDocId}`));
    }
  }

  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();

    if (editId) {
      batch.update(ref, fields);
      if (linkedCode) {
        const publicRecRef = doc(db, 'publicCards', linkedCode, 'records', id);
        const existingRec = await getDoc(publicRecRef);
        const safeTitle = input.module === 'clinic' ? 'زيارة عيادة / متابعة طبية' : fields.title;
        const safeNotes = input.module === 'clinic' ? '' : fields.notes;
        if (existingRec.exists()) {
          batch.update(publicRecRef, {
            title: safeTitle,
            subtitle: input.module,
            location: fields.location,
            quantity: Math.min(10000, safeQty),
            date: safeDate,
            notes: safeNotes,
          });
        } else {
          const workerSnap = await getDoc(doc(db, 'workers', linkedCode));
          if (workerSnap.exists()) {
            const kind = mapPortalModuleToRecordKind(input.module);
            const counterKey = counterFieldForKind(kind);
            batch.set(publicRecRef, {
              workerCode: linkedCode,
              kind,
              title: safeTitle,
              subtitle: input.module,
              location: fields.location,
              quantity: Math.min(10000, safeQty),
              date: safeDate,
              notes: safeNotes,
              createdBy: uid,
              createdAt: now,
            });
            batch.update(doc(db, 'workers', linkedCode), {
              [counterKey]: increment(1),
              updatedAt: now,
            });
            batch.update(doc(db, 'publicCards', linkedCode), {
              [counterKey]: increment(1),
              updatedAt: now,
            });
          }
        }
      }
    } else {
      batch.set(ref, {
        ...fields,
        module: input.module,
        createdBy: uid,
        createdAt: now,
      });

      // Mirror public-safe copy directly onto the worker's QR badge profile
      if (linkedCode) {
        const workerSnap = await getDoc(doc(db, 'workers', linkedCode));
        if (workerSnap.exists()) {
          const kind = mapPortalModuleToRecordKind(input.module);
          const counterKey = counterFieldForKind(kind);
          const safeTitle = input.module === 'clinic' ? 'زيارة عيادة / متابعة طبية' : fields.title;
          const safeNotes = input.module === 'clinic' ? '' : fields.notes;
          batch.set(doc(db, 'publicCards', linkedCode, 'records', id), {
            workerCode: linkedCode,
            kind,
            title: safeTitle,
            subtitle: input.module,
            location: fields.location,
            quantity: Math.min(10000, safeQty),
            date: safeDate,
            notes: safeNotes,
            createdBy: uid,
            createdAt: now,
          });
          batch.update(doc(db, 'workers', linkedCode), {
            [counterKey]: increment(1),
            updatedAt: now,
          });
          batch.update(doc(db, 'publicCards', linkedCode), {
            [counterKey]: increment(1),
            updatedAt: now,
          });
        }
      }
    }

    await batch.commit();
    console.log(`[SAVE OK] portalEntries/${id}`);
    optimisticUpsertPortalEntryInCache({
      id,
      module: input.module,
      title: fields.title,
      reference: fields.reference,
      location: fields.location,
      contractor: fields.contractor,
      owner: fields.owner,
      workerCode: fields.workerCode,
      workerName: fields.workerName,
      status: fields.status,
      severity: fields.severity,
      quantity: fields.quantity,
      date: fields.date,
      notes: fields.notes,
      dueDate: fields.dueDate,
      closeDate: fields.closeDate,
      closedByCompany: fields.closedByCompany,
      colorCode: fields.colorCode,
      itemCode: fields.itemCode,
      serial: fields.serial,
      calExpiry: fields.calExpiry,
      operator: fields.operator,
      directCause: fields.directCause,
      rootCause: fields.rootCause,
      correctiveAction: fields.correctiveAction,
      preventiveAction: fields.preventiveAction,
      bodyPart: fields.bodyPart,
      injuryNature: fields.injuryNature,
      classification: fields.classification,
      warningNo: fields.warningNo,
      amount: fields.amount,
      attendance: fields.attendance,
      hours: fields.hours,
      txType: fields.txType,
      subType: fields.subType,
      extraJson: fields.extraJson,
      createdBy: uid,
      createdAt: Timestamp.now(),
    });
    void logActivityEvent({
      action: editId ? 'update' : 'create',
      entityType: mapPortalModuleToActivityType(input.module),
      entityId: id,
      entityCode: input.reference || undefined,
      summary: `${editId ? 'تعديل' : 'إضافة'} سجل (${input.module}): ${input.title}`,
      count: Math.max(1, Math.round(Number(input.quantity) || 1)),
      targetView: input.module,
    });
    return id;
  } catch (error) {
    console.error('[SAVE ERROR]', input.module, error);
    throw new Error(formatFirestoreSaveError(error, `portalEntries/${id}`));
  }
}

export async function deletePortalEntry(id: string): Promise<void> {
  assertWritesAllowed('delete portal entry');
  const parsedMig = parseMigratedPortalId(id);
  if (parsedMig) {
    if (USE_SUPABASE) {
      await sbDeleteDoc(parsedMig.col, parsedMig.rawDocId);
      optimisticRemovePortalEntryInCache(id);
      return;
    }
    throw new Error(
      'السجلات المؤرشفة في migratedLegacy لا تدعم الحذف النهائي حسب قواعد الأمان؛ يمكنك تعديل حالتها إلى «مغلق».',
    );
  }
  try {
    const entryRef = doc(db, 'portalEntries', id);
    const snap = await getDoc(entryRef);
    if (snap.exists()) {
      await assertCurrentUserCanModify(snap.data() as RecordOwnershipRef);
    }
    const batch = writeBatch(db);
    batch.delete(entryRef);
    if (snap.exists()) {
      const data = snap.data() as PortalEntry;
      if (data.workerCode) {
        const linkedCode = normalizeWorkerCode(data.workerCode);
        const pubRecRef = doc(db, 'publicCards', linkedCode, 'records', id);
        const pubSnap = await getDoc(pubRecRef);
        if (pubSnap.exists()) {
          const recKind = (pubSnap.data().kind as RecordKind) || mapPortalModuleToRecordKind(data.module);
          const counterKey = counterFieldForKind(recKind);
          const now = serverTimestamp();
          batch.delete(pubRecRef);
          batch.update(doc(db, 'workers', linkedCode), { [counterKey]: increment(-1), updatedAt: now });
          batch.update(doc(db, 'publicCards', linkedCode), { [counterKey]: increment(-1), updatedAt: now });
        }
      }
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `portalEntries/${id}`);
  }
}

export function workerToPublicCard(w: Worker): PublicCard {
  return {
    docId: w.docId || w.code,
    code: w.code,
    name: w.name,
    nameEn: w.nameEn,
    job: w.job,
    company: w.company,
    hireDate: w.hireDate,
    status: w.status,
    isRehab: w.isRehab,
    photoUrl: w.photoUrl,
    trainingCount: w.trainingCount || 0,
    incidentCount: w.incidentCount || 0,
    ppeCount: w.ppeCount || 0,
    updatedAt: w.updatedAt,
  };
}

/**
 * Low-read public QR lookup with 3-step resolution:
 *   Step 1 (0 Reads): initialWorker / 30-min local cache matching id/docId/workerId/code/qrCode/employeeId/nationalId.
 *   Step 2 (1 Read): direct `getDoc` on `migratedLegacy/workers/docs/{id}`.
 *   Step 3 (Fallback `limit(1)`): `where(field, '==', id)` on `workerId`, `code`, `qrCode`.
 * Never caches `null` misses and never reads empty root `workers/{id}`.
 */
export async function loadPublicQrProfile(
  rawCode: string,
  forceRefresh = false,
  initialWorker?: Worker | null,
  options?: { guestMode?: boolean },
): Promise<{
  card: PublicCard | null;
  records: HseRecord[];
  worker?: Worker | null;
}> {
  const guestMode = options?.guestMode === true;
  const trimmedRaw = extractQrLookupToken(rawCode);
  const candidates = buildCodeCandidates(trimmedRaw || rawCode);
  const primaryKey = trimmedRaw || candidates[0] || '';
  if (!primaryKey) return { card: null, records: [], worker: null };

  // Step 1 (0 Reads): instant match from in-memory passed worker or 6-hour local cache
  if (!forceRefresh) {
    const cachedWorker = initialWorker || findCachedWorkerByAnyId(trimmedRaw) || (() => {
      for (const c of candidates) {
        const hit = findCachedWorkerByAnyId(c);
        if (hit) return hit;
      }
      return null;
    })();
    if (cachedWorker) {
      const card = workerToPublicCard(cachedWorker);
      return { card, records: [], worker: cachedWorker };
    }
  }

  const cacheKey = `qr:${primaryKey}:v2`;
  const res = await cachedFetch<{ card: PublicCard | null; records: HseRecord[]; worker?: Worker | null }>(
    cacheKey,
    CACHE_TTL.WORKER_PROFILE_MS,
    async () => {
      const lookupIds = guestMode
        ? Array.from(new Set([trimmedRaw, candidates[0]].filter(Boolean)))
        : Array.from(new Set([trimmedRaw, ...candidates].filter(Boolean)));
      let lastError: unknown = null;
      for (const code of lookupIds) {
        let migDoc: { id: string; data: Record<string, unknown> } | null = null;
        try {
          // Step 2: Direct id + bounded JSONB field fallback on Supabase / Firestore
          if (USE_SUPABASE) {
            migDoc = await fetchMigratedDocById('workers', code, forceRefresh, [
              'code',
              'qrCode',
              'workerCode',
              'workerId',
              'employeeCode',
              'empCode',
              'nationalId',
            ]);
          } else if (guestMode) {
            const directSnap = await getDoc(doc(db, MIGRATED_ROOT, 'workers', 'docs', code));
            recordNetworkQuery(1, false, `${MIGRATED_ROOT}/workers/docs/${code}`, 'getDoc');
            if (directSnap.exists()) {
              migDoc = { id: directSnap.id, data: directSnap.data() as Record<string, unknown> };
              setCacheEntry(`v3:migDoc:workers:${migDoc.id}:v1`, migDoc, CACHE_TTL.WORKER_PROFILE_MS, true);
            }
          } else {
            migDoc = await fetchMigratedDocById('workers', code, forceRefresh);
          }
        } catch (error) {
          if (error instanceof QuotaExceededError || isQuotaError(error)) {
            console.error('[QR LOAD ERROR]', error);
            tripQuotaCircuit(error instanceof Error ? error.message : String(error));
            throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
          }
          console.error('[QR LOAD ERROR]', `${MIGRATED_ROOT}/workers/docs/${code}`, error);
          lastError = error;
        }

        if (migDoc) {
          const w = mapMigratedWorker(migDoc.id, migDoc.data);
          const card = workerToPublicCard(w);
          const realKey = w.docId || w.code;
          setCacheEntry(`workerPrivate:${realKey}:v2`, w, CACHE_TTL.WORKER_PROFILE_MS, true);
          if (w.code && w.code !== realKey) {
            setCacheEntry(`workerPrivate:${w.code}:v2`, w, CACHE_TTL.WORKER_PROFILE_MS, true);
          }
          return { card, records: [] as HseRecord[], worker: w };
        }

        if (USE_SUPABASE) continue;

        // Secondary fallback strictly for legacy publicCards/{code} (1 getDoc; no records list for guests)
        try {
          if (isQuotaCircuitOpen()) {
            throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
          }
          const cardSnap = await getDoc(doc(db, 'publicCards', code));
          recordNetworkQuery(1, false, `publicCards/${code}`, 'getDoc');
          if (cardSnap.exists()) {
            const card = { ...(cardSnap.data() as PublicCard), docId: cardSnap.id, code: cardSnap.id };
            if (guestMode) {
              return { card, records: [] as HseRecord[], worker: null };
            }
            const recSnap = await getDocs(
              query(collection(db, 'publicCards', code, 'records'), limit(PAGE_SIZES.RECORDS)),
            );
            recordNetworkQuery(Math.max(1, recSnap.docs.length), false, `publicCards/${code}/records`, 'getDocs');
            const records = recSnap.docs
              .map((d) => ({
                id: d.id,
                ...(d.data() as Omit<HseRecord, 'id'>),
              }))
              .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            return { card, records, worker: null };
          }
        } catch (error) {
          if (error instanceof QuotaExceededError || isQuotaError(error)) {
            console.error('[QR LOAD ERROR]', error);
            tripQuotaCircuit(error instanceof Error ? error.message : String(error));
            throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
          }
          console.error('[QR LOAD ERROR]', `publicCards/${code}`, error);
          if (!lastError) lastError = error;
        }
      }
      if (lastError) {
        handleFirestoreError(lastError, OperationType.GET, `${MIGRATED_ROOT}/workers/docs/${primaryKey}`);
      }
      return { card: null, records: [], worker: null };
    },
    {
      forceRefresh,
      persistLocal: true,
      isValidCache: (v) => Boolean(v?.card),
      shouldCache: (v) => Boolean(v?.card) && !isQuotaCircuitOpen(),
    },
  );
  return res.data;
}

/**
 * Single-document QR / deep-link lookup directly in `migratedLegacy/{col}/docs/{docId}`
 * (or fallback `portalEntries/{id}`), 1 read max with 30-min localStorage cache.
 */
export async function loadPortalEntryById(
  entryId: string,
  forceRefresh = false,
): Promise<PortalEntry | null> {
  const cleanId = entryId.trim();
  if (!cleanId) return null;
  try {
    const res = await cachedFetch<PortalEntry | null>(
      `portalEntry:${cleanId}:v2`,
      CACHE_TTL.WORKER_PROFILE_MS,
      async () => {
        if (cleanId.startsWith('mig-')) {
          const rest = cleanId.slice(4);
          const sepIdx = rest.indexOf('-');
          if (sepIdx > 0) {
            const col = rest.slice(0, sepIdx);
            const rawDocId = rest.slice(sepIdx + 1);
            const spec = PORTAL_SOURCE_MAP.find((s) => s.col === col);
            if (spec) {
              const migDoc = await fetchMigratedDocById(col, rawDocId, forceRefresh);
              if (migDoc) return mapMigratedPortalDoc(spec.module, col, migDoc.id, migDoc.data);
            }
          }
        }
        if (USE_SUPABASE) {
          const sbEntry = await sbGetDoc('portalEntries', cleanId, { forceRefresh, useCache: false });
          if (!sbEntry) return null;
          return { id: sbEntry.id, ...(sbEntry.data as Omit<PortalEntry, 'id'>) };
        }
        const snap = await getDoc(doc(db, 'portalEntries', cleanId));
        recordNetworkQuery(1, false, `portalEntries/${cleanId}`, 'getDoc');
        if (!snap.exists()) return null;
        return { id: snap.id, ...(snap.data() as Omit<PortalEntry, 'id'>) };
      },
      {
        forceRefresh,
        persistLocal: true,
        shouldCache: () => USE_SUPABASE || !isQuotaCircuitOpen(),
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return res.data;
  } catch (error) {
    if (!USE_SUPABASE && isQuotaError(error)) {
      tripQuotaCircuit(error instanceof Error ? error.message : String(error), 'firebase');
    }
    return null;
  }
}

export async function loadWorkerPrivateDetails(
  workerCode: string,
  forceRefresh = false,
  initialWorker?: Worker | null,
): Promise<Worker | null> {
  const trimmedRaw = extractQrLookupToken(workerCode);
  const candidates = buildCodeCandidates(trimmedRaw || workerCode);
  const lookupIds = Array.from(new Set([trimmedRaw, ...candidates].filter(Boolean)));
  if (lookupIds.length === 0) return null;

  // Step 1 (0 Reads): instant return from in-memory worker or 30-min local cache
  if (!forceRefresh) {
    if (initialWorker) return initialWorker;
    for (const id of lookupIds) {
      const cached = findCachedWorkerByAnyId(id);
      if (cached) return cached;
    }
  }

  try {
    const res = await cachedFetch<Worker | null>(
      `workerPrivate:${trimmedRaw}:v2`,
      CACHE_TTL.WORKER_PROFILE_MS,
      async () => {
        // Strictly read migratedLegacy/workers/docs (NO reads on empty root workers/{id})
        for (const id of lookupIds) {
          const migDoc = await fetchMigratedDocById('workers', id, forceRefresh);
          if (migDoc) {
            const w = mapMigratedWorker(migDoc.id, migDoc.data);
            const realKey = w.docId || w.code;
            setCacheEntry(`workerPrivate:${realKey}:v2`, w, CACHE_TTL.WORKER_PROFILE_MS, true);
            return w;
          }
        }
        return null;
      },
      {
        forceRefresh,
        persistLocal: true,
        isValidCache: (w) => Boolean(w),
        shouldCache: (w) => Boolean(w) && !isQuotaCircuitOpen(),
      },
    );
    return res.data;
  } catch (error) {
    if (error instanceof QuotaExceededError || isQuotaError(error)) {
      tripQuotaCircuit(error instanceof Error ? error.message : String(error));
      throw new QuotaExceededError(QUOTA_EXCEEDED_MESSAGE_AR);
    }
    handleFirestoreError(error, OperationType.GET, `${MIGRATED_ROOT}/workers/docs/${trimmedRaw}`);
  }
}

/**
 * One-shot 30-min cached single-document lookup (replaces legacy onSnapshot listener).
 * Zero persistent Firestore listeners remain active in the app.
 */
export function subscribePublicCard(
  workerCode: string,
  onCard: (card: PublicCard) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const code = normalizeWorkerCode(workerCode);
  if (!code) return () => {};
  let cancelled = false;
  void loadPublicQrProfile(code, false)
    .then((res) => {
      if (!cancelled && res.card) onCard(res.card);
    })
    .catch((error) => {
      if (cancelled) return;
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.GET, `publicCards/${code}`);
    });
  return () => {
    cancelled = true;
  };
}

export interface SaveWorkerResult {
  status: 'created' | 'updated' | 'renamed' | 'duplicate_rehab';
  docId?: string;
  code: string;
  workerName: string;
  message: string;
  inductionSaved?: boolean;
}

/**
 * Extracts a clear, user-facing Arabic error message from raw Firebase/Firestore errors
 * (including code + raw message) so permission denials, quota exhaustion, and network
 * failures are never masked or silently swallowed.
 */
export function formatFirestoreSaveError(error: unknown, path?: string): string {
  const errObj = error as { code?: string; message?: string } | null;
  let code = typeof errObj?.code === 'string' ? errObj.code : '';
  let rawMsg = error instanceof Error ? error.message : String(error || '');

  // Unwrap JSON produced by handleFirestoreError if present
  if (rawMsg.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMsg) as { error?: string; path?: string };
      if (parsed?.error) rawMsg = parsed.error;
    } catch {
      // Keep rawMsg
    }
  }

  const lower = `${code} ${rawMsg}`.toLowerCase();
  const pathSuffix = path ? ` [المسار: ${path}]` : '';

  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return `رفض صلاحية الحفظ في Firestore (permission-denied): تأكد من أن حسابك موثّق ومفعّل بصلاحية مالك أو مشرف أو موظف.${pathSuffix}`;
  }
  if (
    lower.includes('resource-exhausted') ||
    lower.includes('quota exceeded') ||
    lower.includes('free daily')
  ) {
    return `تم استنفاد حصة الكتابة/القراءة اليومية في Firebase (resource-exhausted / Quota exceeded). لم يتم حفظ العامل في قاعدة البيانات.${pathSuffix}`;
  }
  if (lower.includes('unauthenticated')) {
    return `انتهت جلسة تسجيل الدخول (unauthenticated). يرجى تسجيل الخروج والدخول مرة أخرى ثم إعادة المحاولة.${pathSuffix}`;
  }
  if (lower.includes('unavailable') || lower.includes('network') || lower.includes('offline')) {
    return `تعذّر الاتصال بقاعدة البيانات Firestore (خطأ شبكة / offline). تحقق من الإنترنت وأعد المحاولة.${pathSuffix}`;
  }
  if (lower.includes('invalid-argument') || lower.includes('exceeds the maximum allowed size')) {
    return `بيانات العامل غير صالحة أو حجم الصورة أكبر من الحد المسموح (invalid-argument): ${rawMsg}${pathSuffix}`;
  }
  if (code) {
    return `فشل الحفظ في Firestore (${code}): ${rawMsg}${pathSuffix}`;
  }
  return rawMsg || `تعذّر حفظ بيانات العامل في Firestore.${pathSuffix}`;
}

export async function saveWorkerAtomic(
  input: WorkerFormInput,
  isEdit: boolean,
  originalCode?: string,
  originalDocId?: string,
): Promise<SaveWorkerResult> {
  assertWritesAllowed(isEdit ? 'update worker' : 'create worker');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مالك أو مشرف أو موظف أولاً.');

  const newCode = normalizeWorkerCode(input.code);
  const oldCode = normalizeWorkerCode(originalCode || '');
  const cleanOriginalDocId = String(originalDocId || '').trim();
  const now = serverTimestamp();
  const cleanPhoto = safePhotoSrc(input.photoUrl);
  const cleanIdCardFront =
    input.idCardFrontImage && input.idCardFrontImage.startsWith('data:image/')
      ? input.idCardFrontImage
      : '';
  const cleanIdCardBack =
    input.idCardBackImage && input.idCardBackImage.startsWith('data:image/')
      ? input.idCardBackImage
      : '';
  const cleanMedicalImages = Array.isArray(input.medicalQuestionnaireImages)
    ? input.medicalQuestionnaireImages
        .filter(
          (img): img is string =>
            typeof img === 'string' &&
            (img.startsWith('data:image/') || /^https?:\/\//i.test(img)),
        )
        .slice(0, 2)
    : undefined;

  const isForeign = input.idType === 'foreign';
  let normalizedNid = '';
  let extractedFields: {
    nationalId: string;
    idType: 'egyptian' | 'foreign';
    nationality: string;
    birthDate: string;
    age: number;
    governorate: string;
    gender: string;
  };

  if (isForeign) {
    const fInfo = validateForeignIdNumber(input.nationalId);
    if (!fInfo.valid) {
      throw new Error(fInfo.error || 'رقم الجواز أو الإقامة غير صحيح.');
    }
    normalizedNid = fInfo.idNumber;
    extractedFields = {
      nationalId: normalizedNid,
      idType: 'foreign',
      nationality: (input.nationality || '').trim(),
      birthDate: '',
      age: 0,
      governorate: '',
      gender: '',
    };
  } else {
    const nidInfo = parseEgyptianNationalId(input.nationalId);
    if (!nidInfo.valid) {
      throw new Error(nidInfo.error || 'رقم البطاقة غير صحيح.');
    }
    if (!nidInfo.ageEligible) {
      throw new Error(nidInfo.ageError || 'العمر غير مسموح به (يجب أن يكون بين 18 و60 سنة).');
    }
    normalizedNid = nidInfo.nationalId;
    extractedFields = {
      nationalId: normalizedNid,
      idType: 'egyptian',
      nationality: (input.nationality || 'مصري').trim(),
      birthDate: nidInfo.birthDate || '',
      age: nidInfo.age || 0,
      governorate: nidInfo.governorate || '',
      gender: nidInfo.gender || '',
    };
  }

  const idLabelAr = isForeign ? 'رقم الجواز/الإقامة' : 'الرقم القومي';

  try {
    // 1) Duplicate National ID / Passport / Residency check: local cache FIRST, Supabase/Firestore fallback.
    //    Never blocks worker save or throws Quota exceeded if the remote lookup fails.
    const selfCode = oldCode || newCode;
    const cachedWorkers = getCachedWorkersList();
    let existingCachedForEdit: Worker | null = isEdit
      ? cachedWorkers.find(
          (w) =>
            (cleanOriginalDocId &&
              (w.docId === cleanOriginalDocId || w.workerId === cleanOriginalDocId)) ||
            (oldCode && normalizeWorkerCode(w.code) === oldCode) ||
            normalizeWorkerCode(w.code) === newCode ||
            w.docId === newCode,
        ) || null
      : null;

    if (isEdit && !existingCachedForEdit && USE_SUPABASE) {
      const remoteExisting = await fetchMigratedDocById(
        'workers',
        cleanOriginalDocId || oldCode || newCode,
        false,
      ).catch(() => null);
      if (remoteExisting) {
        existingCachedForEdit = mapMigratedWorker(remoteExisting.id, remoteExisting.data);
      }
    }

    const originalWorkerId = isEdit
      ? String(
          cleanOriginalDocId ||
            existingCachedForEdit?.docId ||
            oldCode ||
            newCode,
        ).trim()
      : newCode;

    const isSelfWorkerRecord = (candidateId: string, candidateData: Record<string, unknown>): boolean => {
      if (!isEdit) return false;
      const cid = String(candidateId || '').trim();
      if (cid && (cid === originalWorkerId || cid === selfCode || cid === oldCode)) return true;
      const cCode = normalizeWorkerCode(String(candidateData.code || ''));
      if (cCode && (cCode === selfCode || cCode === oldCode)) return true;
      return isRecordOwnedByWorker(
        candidateData,
        {
          docId: originalWorkerId,
          code: oldCode || selfCode,
          workerId: existingCachedForEdit?.workerId,
          nationalId: existingCachedForEdit?.nationalId,
        },
        { allowFullNameMatch: false },
      );
    };

    let existingWorker: Worker | null =
      cachedWorkers.find(
        (w) =>
          (w.nationalId || '').replace(/\s+/g, '').trim().toUpperCase() === normalizedNid &&
          (!isEdit ||
            (w.docId !== originalWorkerId &&
              normalizeWorkerCode(w.code) !== selfCode &&
              normalizeWorkerCode(w.code) !== oldCode)),
      ) || null;
    let existingCode = existingWorker ? normalizeWorkerCode(existingWorker.code) : '';

    if (!existingWorker) {
      try {
        if (USE_SUPABASE) {
          const matches = await sbQueryByField('workers', 'nationalId', normalizedNid, 3);
          const conflicting = matches.find((d) => !isSelfWorkerRecord(d.id, d.data));
          if (conflicting) {
            existingWorker = mapMigratedWorker(conflicting.id, conflicting.data);
            existingCode = conflicting.id;
          }
        } else {
          const dupQuery = await getDocs(
            query(
              collection(db, MIGRATED_ROOT, 'workers', 'docs'),
              where('nationalId', '==', normalizedNid),
              limit(3),
            ),
          );
          recordNetworkQuery(Math.max(1, dupQuery.size));
          const conflictingDoc = dupQuery.docs.find(
            (d) => !isSelfWorkerRecord(d.id, d.data() as Record<string, unknown>),
          );
          if (conflictingDoc) {
            existingWorker = conflictingDoc.data() as Worker;
            existingCode = conflictingDoc.id;
          }
        }
      } catch (dupErr) {
        if (isQuotaError(dupErr)) {
          tripQuotaCircuit(dupErr instanceof Error ? dupErr.message : String(dupErr));
        }
        if (typeof console !== 'undefined') {
          console.warn(
            `[RMED V3] Skipping remote National ID duplicate check on ${MIGRATED_ROOT}/workers/docs (non-blocking):`,
            dupErr,
          );
        }
      }
    }

    if (existingWorker && existingCode) {
      const reinductId = `reind-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const today = getTodayIso();
      const mergedNotes = existingWorker.notes?.includes('إعادة توعية')
        ? existingWorker.notes
        : `${existingWorker.notes ? `${existingWorker.notes} | ` : ''}تم تفعيل إعادة التوعية تلقائياً بتاريخ ${today}`;

      const reinductDoc = {
        workerCode: existingCode,
        workerName: existingWorker.name || existingCode,
        kind: 'training' as RecordKind,
        title: `إعادة توعية وتأهيل سلامة (محاولة تسجيل مكرر بـ${idLabelAr})`,
        subtitle: 'إعادة توعية تلقائية',
        location: 'مكتب السلامة / البوابة',
        quantity: 1,
        date: today,
        notes: `تم رصد محاولة تسجيل جديدة بنفس ${idLabelAr} (${normalizedNid}) باسم: ${input.name.trim()}.`,
        createdBy: uid,
      };
      const workerRehabPatch = {
        code: existingCode,
        isRehab: true,
        notes: mergedNotes.slice(0, 1000),
        trainingCount: Math.max(0, Number(existingWorker.trainingCount) || 0) + 1,
      };

      if (USE_SUPABASE) {
        const nowIso = new Date().toISOString();
        await Promise.all([
          sbUpsertDoc('induction', reinductId, { ...reinductDoc, createdAt: nowIso }, uid, { merge: true }),
          sbUpsertDoc('workers', existingCode, { ...workerRehabPatch, updatedAt: nowIso }, uid, { merge: true }),
        ]);
      } else {
        const batch = writeBatch(db);
        batch.set(
          doc(db, MIGRATED_ROOT, 'induction', 'docs', reinductId),
          {
            ...reinductDoc,
            createdAt: now,
            ...migratedMeta(uid),
          },
          { merge: true },
        );
        batch.set(
          doc(db, MIGRATED_ROOT, 'workers', 'docs', existingCode),
          {
            ...workerRehabPatch,
            updatedAt: now,
            ...migratedMeta(uid),
          },
          { merge: true },
        );
        await batch.commit();
        console.log(`[SAVE OK] ${MIGRATED_ROOT}/workers/docs/${existingCode} (duplicate_rehab)`);
        console.log(`[SAVE OK] ${MIGRATED_ROOT}/induction/docs/${reinductId}`);
      }
      optimisticUpsertWorkerInCache({
        ...existingWorker,
        docId: existingWorker.docId || existingCode,
        code: existingCode,
        isRehab: true,
        notes: mergedNotes.slice(0, 1000),
        trainingCount: Math.max(0, Number(existingWorker.trainingCount) || 0) + 1,
      });

      return {
        status: 'duplicate_rehab',
        code: existingCode,
        workerName: existingWorker.name || existingCode,
        message: `${idLabelAr} (${normalizedNid}) مسجل مسبقاً للعامل "${existingWorker.name || existingCode}" بكود (${existingCode}). تم منع التكرار وتسجيل جلسة إعادة توعية وتفعيل شارة إعادة التأهيل تلقائياً.`,
      };
    }

    const commonProfile = {
      name: input.name.trim(),
      nameEn: input.nameEn.trim(),
      job: input.job.trim(),
      company: input.company.trim(),
      hireDate: input.hireDate.trim(),
      status: input.status,
      isRehab: Boolean(input.isRehab),
      photoUrl: cleanPhoto,
      updatedAt: now,
    };

    const syncMatchingInductionDocs = async (params: {
      oldCode?: string;
      newCode: string;
      originalWorkerId: string;
      previousWorker?: Worker | null;
      liveQrUrl: string;
    }): Promise<number> => {
      try {
        const indDocs = await fetchMigratedDocsSafe('induction', USE_SUPABASE ? 5000 : 250, false);
        if (!Array.isArray(indDocs) || indDocs.length === 0) return 0;

        const targetBase = {
          code: params.newCode,
          docId: params.originalWorkerId,
          workerId: params.previousWorker?.workerId || params.newCode,
          employeeId: params.previousWorker?.employeeId || undefined,
          qrCode: params.previousWorker?.qrCode || params.newCode,
          legacyId: params.previousWorker?.legacyId || undefined,
          nationalId: normalizedNid,
        };
        const prevTarget = {
          code: params.oldCode || params.previousWorker?.code || params.newCode,
          docId: params.originalWorkerId,
          workerId: params.previousWorker?.workerId || params.oldCode || params.originalWorkerId,
          employeeId: params.previousWorker?.employeeId || undefined,
          qrCode: params.previousWorker?.qrCode || params.oldCode || params.originalWorkerId,
          legacyId: params.previousWorker?.legacyId || params.oldCode,
          nationalId: params.previousWorker?.nationalId || normalizedNid,
        };
        const candidateIndIds = new Set(
          [
            params.oldCode ? `ind-${params.oldCode}` : '',
            params.originalWorkerId ? `ind-${params.originalWorkerId}` : '',
            params.newCode ? `ind-${params.newCode}` : '',
          ].filter(Boolean),
        );

        const matching = indDocs.filter(
          (d) =>
            candidateIndIds.has(d.id) ||
            isRecordOwnedByWorker(d.data, prevTarget, { allowFullNameMatch: false }) ||
            isRecordOwnedByWorker(d.data, targetBase, { allowFullNameMatch: false }),
        );

        if (matching.length === 0) return 0;

        const nowIso = new Date().toISOString();
        const indPatch: Record<string, unknown> = {
          code: params.newCode,
          workerCode: params.newCode,
          workerId:
            params.previousWorker?.workerId &&
            params.previousWorker.workerId !== params.oldCode
              ? params.previousWorker.workerId
              : params.newCode,
          qrCode: params.newCode,
          qrUrl: params.liveQrUrl,
          name: input.name.trim(),
          workerName: input.name.trim(),
          nameEn: input.nameEn.trim(),
          nationalId: normalizedNid,
          idType: extractedFields.idType,
          nationality: extractedFields.nationality,
          company: input.company.trim(),
          job: input.job.trim(),
          phone: input.phone.trim(),
          emergency: input.emergency.trim(),
          kin: input.kin.trim(),
          health: input.health.trim(),
          status: input.status,
          isRehab: Boolean(input.isRehab),
          notes: input.notes.trim(),
          photoUrl: cleanPhoto,
          ...(input.hireDate.trim()
            ? { date: input.hireDate.trim(), hireDate: input.hireDate.trim() }
            : {}),
          ...(input.idCardFrontImage !== undefined ? { idCardFrontImage: cleanIdCardFront } : {}),
          ...(input.idCardBackImage !== undefined ? { idCardBackImage: cleanIdCardBack } : {}),
          ...(cleanMedicalImages !== undefined
            ? { medicalQuestionnaireImages: cleanMedicalImages }
            : {}),
          updatedAt: nowIso,
        };

        let syncedCount = 0;
        for (const row of matching) {
          const mergedIndRow = { ...row.data, ...indPatch };
          if (USE_SUPABASE) {
            await sbUpsertDoc('induction', row.id, mergedIndRow, uid);
          } else {
            await setDoc(
              doc(db, MIGRATED_ROOT, 'induction', 'docs', row.id),
              {
                ...indPatch,
                ...migratedMeta(uid),
              },
              { merge: true },
            );
          }
          upsertIntoMigratedColCache('induction', row.id, mergedIndRow);
          syncedCount++;
        }

        invalidateCache('v3:migWorker360:');
        invalidateCache('v3:mig360Q:induction:');
        return syncedCount;
      } catch (syncErr) {
        if (typeof console !== 'undefined') {
          console.warn('[RMED V3] Induction sync warning after worker edit:', syncErr);
        }
        return 0;
      }
    };

    const migWorkerRef = doc(db, MIGRATED_ROOT, 'workers', 'docs', originalWorkerId);

    // 2) STRICT EDIT MODE: ALWAYS update the SAME document/row `id = originalWorkerId`
    //    (even when worker code `code` / `workerCode` or `nationalId` changes — NEVER create a new doc!)
    if (isEdit) {
      const isCodeRenamed = Boolean(oldCode && oldCode !== newCode);
      if (isCodeRenamed) {
        const dupOther = cachedWorkers.find(
          (w) =>
            normalizeWorkerCode(w.code) === newCode &&
            w.docId !== originalWorkerId &&
            normalizeWorkerCode(w.code) !== oldCode,
        );
        if (dupOther) {
          throw new Error(`لا يمكن تعديل الكود إلى ${newCode} لأنه مستخدم بالفعل لعامل آخر.`);
        }
        if (USE_SUPABASE) {
          const [sbById, sbByCode] = await Promise.all([
            sbGetDoc('workers', newCode, { forceRefresh: true, useCache: false }).catch(() => null),
            sbQueryByField('workers', 'code', newCode, 2).catch(() => []),
          ]);
          const conflictId = sbById && sbById.id !== originalWorkerId;
          const conflictField = sbByCode.some((r) => r.id !== originalWorkerId);
          if (conflictId || conflictField) {
            throw new Error(`لا يمكن تعديل الكود إلى ${newCode} لأنه مستخدم بالفعل لعامل آخر.`);
          }
        } else {
          const targetExists = await getDoc(doc(db, MIGRATED_ROOT, 'workers', 'docs', newCode)).catch(() => null);
          if (targetExists?.exists() && targetExists.id !== originalWorkerId) {
            throw new Error(`لا يمكن تعديل الكود إلى ${newCode} لأنه مستخدم بالفعل لعامل آخر.`);
          }
        }
      }

      const resolvedWorkerId =
        existingCachedForEdit?.workerId && existingCachedForEdit.workerId !== oldCode
          ? existingCachedForEdit.workerId
          : newCode;
      const workerDetails = {
        ...commonProfile,
        ...extractedFields,
        health: input.health.trim(),
        phone: input.phone.trim(),
        emergency: input.emergency.trim(),
        kin: input.kin.trim(),
        notes: input.notes.trim(),
        ...(input.idCardFrontImage !== undefined ? { idCardFrontImage: cleanIdCardFront } : {}),
        ...(input.idCardBackImage !== undefined ? { idCardBackImage: cleanIdCardBack } : {}),
        ...(cleanMedicalImages !== undefined
          ? { medicalQuestionnaireImages: cleanMedicalImages }
          : {}),
      };
      const liveQrOriginEdit =
        typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
      const qrTokenEdit = resolveWorkerQrId({
        docId: originalWorkerId,
        workerId: resolvedWorkerId,
        code: newCode,
      });
      const liveQrUrlEdit = buildQrUrl(liveQrOriginEdit, qrTokenEdit);

      if (USE_SUPABASE) {
        await sbUpsertDoc(
          'workers',
          originalWorkerId,
          {
            ...workerDetails,
            code: newCode,
            workerId: resolvedWorkerId,
            qrCode: qrTokenEdit,
            qrUrl: liveQrUrlEdit,
            qrBackend: 'supabase',
            updatedAt: new Date().toISOString(),
          },
          uid,
          { merge: true },
        );
      } else {
        await setDoc(
          migWorkerRef,
          {
            ...workerDetails,
            code: newCode,
            workerId: resolvedWorkerId,
            qrCode: qrTokenEdit,
            qrUrl: liveQrUrlEdit,
            ...migratedMeta(uid),
          },
          { merge: true },
        );
        console.log(`[SAVE OK] ${MIGRATED_ROOT}/workers/docs/${originalWorkerId} (updated)`);
      }

      const syncedIndCount = await syncMatchingInductionDocs({
        oldCode: oldCode || existingCachedForEdit?.code,
        newCode,
        originalWorkerId,
        previousWorker: existingCachedForEdit,
        liveQrUrl: liveQrUrlEdit,
      });

      void syncWorkerToHseTeamIfSafety(
        {
          code: newCode,
          name: input.name.trim(),
          job: input.job.trim(),
          company: input.company.trim(),
          phone: input.phone.trim(),
          photoUrl: cleanPhoto,
          nationalId: normalizedNid,
        },
        uid,
      );

      optimisticUpsertWorkerInCache(
        {
          ...commonProfile,
          updatedAt: undefined,
          ...extractedFields,
          gender: extractedFields.gender as Worker['gender'],
          docId: originalWorkerId,
          legacyId: existingCachedForEdit?.legacyId,
          workerId: resolvedWorkerId,
          qrCode: qrTokenEdit,
          code: newCode,
          trainingCount: existingCachedForEdit?.trainingCount || 0,
          incidentCount: existingCachedForEdit?.incidentCount || 0,
          ppeCount: existingCachedForEdit?.ppeCount || 0,
          health: input.health.trim(),
          phone: input.phone.trim(),
          emergency: input.emergency.trim(),
          kin: input.kin.trim(),
          notes: input.notes.trim(),
          idCardFrontImage:
            input.idCardFrontImage !== undefined
              ? cleanIdCardFront || undefined
              : existingCachedForEdit?.idCardFrontImage,
          idCardBackImage:
            input.idCardBackImage !== undefined
              ? cleanIdCardBack || undefined
              : existingCachedForEdit?.idCardBackImage,
          medicalQuestionnaireImages:
            cleanMedicalImages !== undefined
              ? cleanMedicalImages
              : existingCachedForEdit?.medicalQuestionnaireImages,
          createdBy: existingCachedForEdit?.createdBy || uid,
          created_by: existingCachedForEdit?.created_by,
          createdByUid: existingCachedForEdit?.createdByUid,
          createdByEmail: existingCachedForEdit?.createdByEmail,
          createdByName: existingCachedForEdit?.createdByName,
        },
        oldCode,
      );

      return {
        status: isCodeRenamed ? 'renamed' : 'updated',
        docId: originalWorkerId,
        code: newCode,
        workerName: input.name.trim(),
        message: isCodeRenamed
          ? `تم تحديث كود العامل من ${oldCode} إلى ${newCode} على نفس السجل${syncedIndCount > 0 ? ` ومزامنة ${syncedIndCount} سجل محاضرة أولية` : ''}.`
          : `تم تحديث بيانات العامل "${input.name.trim()}" ومزامنة كود الـ QR${syncedIndCount > 0 ? ` و${syncedIndCount} سجل محاضرة أولية` : ''}.`,
      };
    }

    // 3) Create new worker directly in migratedLegacy/workers/docs/{newCode}
    //    (duplicate code check uses 60-min cache first matching id/workerId/code/qrCode, non-blocking remote read fallback)
    const cachedDupCode = findDuplicateWorkerCodeLocal(newCode, cachedWorkers);
    if (cachedDupCode) {
      throw new Error('هذا الكود مستخدم لعامل آخر بالفعل — يرجى اختيار رقم مختلف');
    }
    try {
      if (USE_SUPABASE) {
        const sbExists = await sbGetDoc('workers', newCode, { forceRefresh: true, useCache: false });
        if (sbExists) {
          throw new Error(`كود العامل ${newCode} مستخدم بالفعل. اختر كوداً آخر غير مكرر.`);
        }
      } else {
        const migExistsSnap = await getDoc(migWorkerRef);
        recordNetworkQuery(1);
        if (migExistsSnap.exists()) {
          throw new Error(`كود العامل ${newCode} مستخدم بالفعل. اختر كوداً آخر غير مكرر.`);
        }
      }
    } catch (codeCheckErr) {
      if (codeCheckErr instanceof Error && codeCheckErr.message.includes('مستخدم بالفعل')) {
        throw codeCheckErr;
      }
      if (isQuotaError(codeCheckErr)) {
        tripQuotaCircuit(codeCheckErr instanceof Error ? codeCheckErr.message : String(codeCheckErr));
      }
      if (typeof console !== 'undefined') {
        console.warn(
          `[RMED V3] Skipping remote duplicate code check on ${MIGRATED_ROOT}/workers/docs/${newCode} (non-blocking):`,
          codeCheckErr,
        );
      }
    }

    const liveQrOriginNew =
      typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
    const liveQrUrlNew = buildQrUrl(liveQrOriginNew, newCode);

    const newWorkerDoc = {
      ...commonProfile,
      code: newCode,
      workerId: newCode,
      qrCode: newCode,
      qrUrl: liveQrUrlNew,
      trainingCount: 1,
      incidentCount: 0,
      ppeCount: 0,
      ...extractedFields,
      health: input.health.trim(),
      phone: input.phone.trim(),
      emergency: input.emergency.trim(),
      kin: input.kin.trim(),
      notes: input.notes.trim(),
      ...(cleanIdCardFront ? { idCardFrontImage: cleanIdCardFront } : {}),
      ...(cleanIdCardBack ? { idCardBackImage: cleanIdCardBack } : {}),
      ...(cleanMedicalImages && cleanMedicalImages.length > 0
        ? { medicalQuestionnaireImages: cleanMedicalImages }
        : {}),
      ...creatorIdentityFields(),
      createdAt: now,
      ...migratedMeta(uid),
    };

    if (USE_SUPABASE) {
      const nowIso = new Date().toISOString();
      await sbUpsertDoc(
        'workers',
        newCode,
        {
          ...newWorkerDoc,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        uid,
        { merge: true },
      );
    } else {
      // 1) Primary awaited write directly into migratedLegacy/workers/docs/{newCode}
      await setDoc(migWorkerRef, newWorkerDoc, { merge: true });
      console.log(`[SAVE OK] ${MIGRATED_ROOT}/workers/docs/${newCode}`);
    }

    // 2) Mirror initial Induction lecture doc directly into migratedLegacy/induction/docs/{inductionDocId}
    let inductionSaved = false;
    const inductionDocId = `ind-${newCode}`;
    const inductionRef = doc(db, MIGRATED_ROOT, 'induction', 'docs', inductionDocId);
    try {
      const creator = creatorIdentityFields();
      const inductionDocData = {
        code: newCode,
        workerCode: newCode,
        workerId: newCode,
        qrCode: newCode,
        qrUrl: liveQrUrlNew,
        workerName: input.name.trim(),
        name: input.name.trim(),
        nationalId: normalizedNid,
        company: input.company.trim(),
        job: input.job.trim(),
        kind: 'training' as RecordKind,
        title: 'محاضرة التوعية الأولية (Induction)',
        subtitle: 'توعية أولية لعامل جديد',
        location: 'مكتب السلامة / البوابة',
        quantity: 1,
        durationHours: 0.25,
        date: input.hireDate.trim() || getTodayIso(),
        notes: input.notes.trim(),
        ...creator,
      };
      if (USE_SUPABASE) {
        const nowIso = new Date().toISOString();
        await sbUpsertDoc(
          'induction',
          inductionDocId,
          {
            ...inductionDocData,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          uid,
          { merge: true },
        );
      } else {
        await setDoc(
          inductionRef,
          {
            ...inductionDocData,
            createdAt: now,
            ...migratedMeta(uid),
          },
          { merge: true },
        );
        console.log(`[SAVE OK] ${MIGRATED_ROOT}/induction/docs/${inductionDocId}`);
      }
      inductionSaved = true;
      upsertIntoMigratedColCache('induction', inductionDocId, inductionDocData);
    } catch (indErr) {
      console.error(`[SAVE ERROR] ${MIGRATED_ROOT}/induction/docs/${inductionDocId}`, indErr);
      throw new Error(
        `تم حفظ العامل في workers لكن تعذّر حفظ سجل التوعية الأولية في induction: ${formatFirestoreSaveError(indErr, `${MIGRATED_ROOT}/induction/docs/${inductionDocId}`)}`,
      );
    }

    void logActivityEvent({
      action: 'create',
      entityType: 'worker',
      entityId: newCode,
      entityCode: newCode,
      summary: `تسجيل عامل جديد: ${input.name.trim()} (${newCode})`,
      count: 1,
      targetView: 'workers',
    });

    void syncWorkerToHseTeamIfSafety(
      {
        code: newCode,
        name: input.name.trim(),
        job: input.job.trim(),
        company: input.company.trim(),
        phone: input.phone.trim(),
        photoUrl: cleanPhoto,
        nationalId: normalizedNid,
      },
      uid,
    );

    // 3) Update local cache strictly AFTER Firestore write succeeded
    optimisticUpsertWorkerInCache({
      ...commonProfile,
      updatedAt: undefined,
      docId: newCode,
      workerId: newCode,
      qrCode: newCode,
      code: newCode,
      trainingCount: 1,
      incidentCount: 0,
      ppeCount: 0,
      ...extractedFields,
      gender: extractedFields.gender as Worker['gender'],
      health: input.health.trim(),
      phone: input.phone.trim(),
      emergency: input.emergency.trim(),
      kin: input.kin.trim(),
      notes: input.notes.trim(),
      ...(cleanIdCardFront ? { idCardFrontImage: cleanIdCardFront } : {}),
      ...(cleanMedicalImages !== undefined
        ? { medicalQuestionnaireImages: cleanMedicalImages }
        : {}),
      ...creatorIdentityFields(),
    });

    return {
      status: 'created',
      code: newCode,
      workerName: input.name.trim(),
      inductionSaved,
      message: `تم حفظ العامل "${input.name.trim()}" (${newCode}) بنجاح في Firestore (workers + induction) وتوليد كود الـ QR.`,
    };
  } catch (error) {
    console.error('[SAVE ERROR]', error);
    if (
      error instanceof Error &&
      (error.message.includes('مستخدم بالفعل') ||
        error.message.includes('غير صحيح') ||
        error.message.includes('مسموح به') ||
        error.message.includes('لم يتم العثور') ||
        error.message.includes('تم حفظ العامل في workers لكن تعذّر'))
    ) {
      throw error;
    }
    throw new Error(formatFirestoreSaveError(error, `${MIGRATED_ROOT}/workers/docs/${newCode}`));
  }
}

export type InductionDeleteScope = 'induction_only' | 'full_worker';

export interface InductionDeleteResult {
  scope: InductionDeleteScope;
  deletedInductionIds: string[];
  deletedWorkerIds: string[];
}

/**
 * Deletes either ONLY the worker's Induction records (`induction` collection)
 * OR BOTH the Induction records AND the Worker file (`workers` collection) in Supabase/Firestore,
 * matching strictly via `id` and `isRecordOwnedByWorker(..., { allowFullNameMatch: false })`.
 */
export async function deleteWorkerFromInductionAtomic(
  worker: Worker,
  scope: InductionDeleteScope,
): Promise<InductionDeleteResult> {
  assertWritesAllowed('delete worker from induction');
  await assertCurrentUserCanModify(worker);
  const code = normalizeWorkerCode(worker.code || worker.docId || worker.workerId || '');
  const targetIdentity = {
    code: code || worker.code,
    docId: worker.docId,
    workerId: worker.workerId,
    employeeId: worker.employeeId,
    qrCode: worker.qrCode,
    legacyId: worker.legacyId,
    nationalId: worker.nationalId,
  };

  try {
    // 1) Collect matching induction doc IDs
    const candidateIndIds = new Set<string>(
      [
        code ? `ind-${code}` : '',
        worker.docId && worker.docId !== code ? `ind-${worker.docId}` : '',
      ].filter(Boolean),
    );
    try {
      const indDocs = await fetchMigratedDocsSafe('induction', USE_SUPABASE ? 5000 : 250, false);
      for (const d of indDocs) {
        if (
          candidateIndIds.has(d.id) ||
          d.id === worker.docId ||
          d.id === code ||
          isRecordOwnedByWorker(d.data, targetIdentity, { allowFullNameMatch: false })
        ) {
          candidateIndIds.add(d.id);
        }
      }
    } catch {
      // Non-fatal: still delete explicit deterministic induction IDs below
    }

    const deletedInductionIds = Array.from(candidateIndIds);
    const deletedWorkerIds: string[] = [];

    if (scope === 'full_worker') {
      const candidateWorkerIds = new Set<string>(
        [worker.docId, code, worker.workerId, worker.legacyId]
          .map((v) => String(v || '').trim())
          .filter(Boolean),
      );
      try {
        const workerDocs = await fetchMigratedDocsSafe('workers', USE_SUPABASE ? 5000 : 250, false);
        for (const d of workerDocs) {
          if (
            candidateWorkerIds.has(d.id) ||
            isRecordOwnedByWorker(d.data, targetIdentity, { allowFullNameMatch: false })
          ) {
            candidateWorkerIds.add(d.id);
          }
        }
      } catch {
        // Non-fatal: still delete known worker doc IDs below
      }
      deletedWorkerIds.push(...Array.from(candidateWorkerIds));
    }

    if (USE_SUPABASE) {
      await Promise.all([
        ...deletedInductionIds.map((indId) => sbDeleteDoc('induction', indId)),
        ...(scope === 'full_worker'
          ? deletedWorkerIds.map((wId) => sbDeleteDoc('workers', wId))
          : []),
      ]);
    } else {
      const batch = writeBatch(db);
      for (const indId of deletedInductionIds) {
        batch.delete(doc(db, MIGRATED_ROOT, 'induction', 'docs', indId));
      }
      if (scope === 'full_worker') {
        for (const wId of deletedWorkerIds) {
          batch.delete(doc(db, MIGRATED_ROOT, 'workers', 'docs', wId));
        }
        if (code) {
          const subRecords = await getDocs(
            query(collection(db, 'publicCards', code, 'records'), limit(100)),
          );
          subRecords.docs.forEach((d) => {
            batch.delete(d.ref);
            batch.delete(doc(db, 'records', d.id));
          });
          batch.delete(doc(db, 'publicCards', code));
          batch.delete(doc(db, 'workers', code));
        }
      }
      await batch.commit();
    }

    optimisticRemoveWorkerFromCache({
      worker,
      removeInduction: true,
      removeWorker: scope === 'full_worker',
      deletedInductionIds,
      deletedWorkerIds,
    });

    void logActivityEvent({
      action: 'delete',
      entityType: 'worker',
      entityId: worker.docId || code || worker.name,
      entityCode: code,
      summary:
        scope === 'induction_only'
          ? `حذف سجل المحاضرة الأولية للعامل: ${worker.name} (${code})`
          : `حذف العامل وسجل المحاضرة بالكامل: ${worker.name} (${code})`,
      count: 1,
      targetView: 'induction',
    });

    return {
      scope,
      deletedInductionIds,
      deletedWorkerIds,
    };
  } catch (error) {
    if (USE_SUPABASE) {
      throw error instanceof Error ? error : new Error('تعذّر إتمام الحذف في Supabase.');
    }
    handleFirestoreError(error, OperationType.DELETE, `workers/${code}`);
  }
}

export async function deleteWorkerAtomic(workerCode: string): Promise<void> {
  assertWritesAllowed('delete worker');
  const code = normalizeWorkerCode(workerCode);
  if (USE_SUPABASE) {
    const cached = findCachedWorkerByAnyId(code);
    await deleteWorkerFromInductionAtomic(
      cached || ({ code, docId: code, name: code } as Worker),
      'full_worker',
    );
    return;
  }
  try {
    const subRecords = await getDocs(query(collection(db, 'publicCards', code, 'records'), limit(100)));
    const batch = writeBatch(db);
    subRecords.docs.forEach((d) => {
      batch.delete(d.ref);
      batch.delete(doc(db, 'records', d.id));
    });
    batch.delete(doc(db, 'publicCards', code));
    batch.delete(doc(db, 'workers', code));
    await batch.commit();
    void logActivityEvent({
      action: 'delete',
      entityType: 'worker',
      entityId: code,
      entityCode: code,
      summary: `حذف ملف العامل (${code})`,
      count: 1,
      targetView: 'workers',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `workers/${code}`);
  }
}

function counterFieldForKind(kind: RecordKind): 'trainingCount' | 'incidentCount' | 'ppeCount' {
  if (kind === 'training') return 'trainingCount';
  if (kind === 'incident') return 'incidentCount';
  return 'ppeCount';
}

export async function addRecordAtomic(input: RecordFormInput, workerName: string): Promise<string> {
  assertWritesAllowed('create worker record');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');

  const linked = resolveWorkerLinkFields({
    workerCode: input.workerCode,
    workerId: input.workerId,
    nationalId: input.nationalId,
    workerName,
    legacyId: input.legacyId,
  });
  const code = linked.workerCode || normalizeWorkerCode(input.workerCode);
  const finalWorkerName = linked.workerName || workerName.trim() || code;
  const recordId = `rec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = serverTimestamp();

  const publicRec = {
    workerCode: code,
    workerId: linked.workerId,
    nationalId: linked.nationalId,
    legacyId: linked.legacyId,
    kind: input.kind,
    title: input.title.trim(),
    subtitle: input.subtitle.trim(),
    location: input.location.trim(),
    quantity: Number(input.quantity) || 0,
    date: input.date.trim(),
    notes: input.notes.trim(),
    createdBy: uid,
    createdAt: now,
  };

  // Write directly to the permitted migratedLegacy/{col}/docs collection for every record kind
  const targetMigCol =
    input.kind === 'training'
      ? 'train'
      : input.kind === 'incident'
        ? 'employeeViolations'
        : 'storeTransactions';

  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, MIGRATED_ROOT, targetMigCol, 'docs', recordId),
      {
        ...publicRec,
        workerName: finalWorkerName,
        ...(input.kind === 'incident'
          ? { module: 'employee_violation', status: 'Open', severity: 'Medium' }
          : input.kind === 'ppe'
            ? { module: 'store_stock', status: 'Closed', severity: 'Low', txType: 'outbound' }
            : {}),
        ...migratedMeta(uid),
      },
      { merge: true },
    );

    await batch.commit();
    console.log(`[SAVE OK] ${MIGRATED_ROOT}/${targetMigCol}/docs/${recordId}`);

    const finalId = `mig-${targetMigCol}-${recordId}`;
    optimisticUpsertRecordInCache({
      id: finalId,
      workerCode: code,
      workerId: linked.workerId,
      nationalId: linked.nationalId,
      legacyId: linked.legacyId,
      workerName: finalWorkerName,
      kind: input.kind,
      title: publicRec.title,
      subtitle: publicRec.subtitle,
      location: publicRec.location,
      quantity: publicRec.quantity,
      date: publicRec.date,
      notes: publicRec.notes,
      createdBy: uid,
    });
    if (input.kind === 'incident' || input.kind === 'ppe') {
      optimisticUpsertPortalEntryInCache({
        id: finalId,
        module: input.kind === 'incident' ? 'employee_violation' : 'store_stock',
        title: publicRec.title,
        reference: '',
        location: publicRec.location,
        contractor: '',
        owner: '',
        workerCode: code,
        workerId: linked.workerId,
        nationalId: linked.nationalId,
        legacyId: linked.legacyId,
        workerName: finalWorkerName,
        status: input.kind === 'incident' ? 'Open' : 'Closed',
        severity: input.kind === 'incident' ? 'Medium' : 'Low',
        quantity: publicRec.quantity,
        date: publicRec.date,
        notes: publicRec.notes,
        createdBy: uid,
      });
    }

    void logActivityEvent({
      action: 'create',
      entityType: input.kind === 'training' ? 'training' : input.kind === 'incident' ? 'violation' : 'other',
      entityId: finalId,
      entityCode: code,
      summary: `إضافة ${input.kind === 'training' ? 'تدريب' : input.kind === 'incident' ? 'حادث/مخالفة' : 'مهمات وقاية'}: ${input.title.trim()} (${finalWorkerName})`,
      count: Math.max(1, Math.round(Number(input.quantity) || 1)),
      targetView: input.kind,
    });
    return finalId;
  } catch (error) {
    console.error('[SAVE ERROR]', targetMigCol, error);
    throw new Error(formatFirestoreSaveError(error, `${MIGRATED_ROOT}/${targetMigCol}/docs/${recordId}`));
  }
}

export async function deleteRecordAtomic(record: HseRecord): Promise<void> {
  assertWritesAllowed('delete worker record');
  await assertCurrentUserCanModify(record);
  const code = normalizeWorkerCode(record.workerCode);
  const counterKey = counterFieldForKind(record.kind);
  const now = serverTimestamp();

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'records', record.id));
    batch.delete(doc(db, 'publicCards', code, 'records', record.id));
    batch.update(doc(db, 'workers', code), {
      [counterKey]: increment(-1),
      updatedAt: now,
    });
    batch.update(doc(db, 'publicCards', code), {
      [counterKey]: increment(-1),
      updatedAt: now,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `records/${record.id}`);
  }
}

export async function saveQrSettings(
  baseUrl: string,
  companyLabel: string,
  dailyTotalHeadcount?: number,
): Promise<void> {
  assertWritesAllowed('save qr settings');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');

  const ref = doc(db, 'settings', 'qr');
  try {
    if (USE_SUPABASE) {
      const sbExisting = await sbGetDoc('settings', 'qr', { useCache: false });
      const currentHeadcount =
        typeof sbExisting?.data?.dailyTotalHeadcount === 'number'
          ? sbExisting.data.dailyTotalHeadcount
          : 0;
      const nextPayload: QrSettings = {
        baseUrl: baseUrl.trim(),
        companyLabel: companyLabel.trim(),
        dailyTotalHeadcount:
          typeof dailyTotalHeadcount === 'number'
            ? Math.max(0, Math.min(50000, Math.round(dailyTotalHeadcount)))
            : currentHeadcount,
        updatedBy: uid,
      };
      await sbUpsertDoc(
        'settings',
        'qr',
        { ...nextPayload, updatedAt: new Date().toISOString() },
        uid,
      );
      setCacheEntry('settings:qr:v1', nextPayload, CACHE_TTL.SETTINGS_MS, true);
      return;
    }
    const existing = await getDoc(ref);
    const currentHeadcount = existing.exists() ? (existing.data().dailyTotalHeadcount ?? 0) : 0;
    const payload = {
      baseUrl: baseUrl.trim(),
      companyLabel: companyLabel.trim(),
      dailyTotalHeadcount:
        typeof dailyTotalHeadcount === 'number'
          ? Math.max(0, Math.min(50000, Math.round(dailyTotalHeadcount)))
          : currentHeadcount,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    };
    const batch = writeBatch(db);
    if (existing.exists()) {
      batch.update(ref, payload);
    } else {
      batch.set(ref, payload);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/qr');
  }
}

/**
 * Explicit user-triggered sample data loader (workers + permits + linked records).
 */
export async function seedSampleWorkers(): Promise<void> {
  assertWritesAllowed('seed sample workers');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');

  const now = serverTimestamp();
  const samples = [
    {
      code: 'RM-9751',
      name: 'أحمد محمود حسن',
      nameEn: 'Ahmed Mahmoud Hassan',
      nationalId: '29105141234567',
      job: 'كهربائي',
      company: 'RMED Contracting',
      hireDate: '2025-02-15',
      health: 'سليم',
      phone: '01012345678',
      emergency: '01098765432',
      kin: 'أخ',
      status: 'Active' as const,
      notes: 'مؤهل للعمل على اللوحات الكهربائية ذات الجهد المنخفض.',
      isRehab: false,
      photoUrl: '',
    },
    {
      code: 'RM-9752',
      name: 'محمد سيد إبراهيم',
      nameEn: 'Mohamed Sayed Ibrahim',
      nationalId: '28808221234568',
      job: 'مشرف سلامة',
      company: 'RMED HSE Team',
      hireDate: '2024-11-01',
      health: 'سليم',
      phone: '01122334455',
      emergency: '01155443322',
      kin: 'زوجة',
      status: 'Active' as const,
      notes: '',
      isRehab: false,
      photoUrl: '',
    },
    {
      code: 'RM-9753',
      name: 'خالد عبد الرحمن علي',
      nameEn: 'Khaled Abdelrahman Ali',
      nationalId: '29501101234569',
      job: 'حداد',
      company: 'RMED Contracting',
      hireDate: '2025-04-10',
      health: 'ضغط',
      phone: '01233445566',
      emergency: '01266554433',
      kin: 'أب',
      status: 'Active' as const,
      notes: 'إعادة تأهيل سلامة بعد ملاحظة عدم ارتداء حزام الأمان.',
      isRehab: true,
      photoUrl: '',
    },
  ];

  const batch = writeBatch(db);
  for (const w of samples) {
    const publicPart = {
      code: w.code,
      name: w.name,
      nameEn: w.nameEn,
      job: w.job,
      company: w.company,
      hireDate: w.hireDate,
      status: w.status,
      isRehab: w.isRehab,
      photoUrl: w.photoUrl,
      trainingCount: 0,
      incidentCount: 0,
      ppeCount: 0,
      updatedAt: now,
    };
    batch.set(doc(db, 'workers', w.code), {
      ...publicPart,
      nationalId: w.nationalId,
      health: w.health,
      phone: w.phone,
      emergency: w.emergency,
      kin: w.kin,
      notes: w.notes,
      createdBy: uid,
      createdAt: now,
    });
    batch.set(doc(db, 'publicCards', w.code), publicPart);
  }
  await batch.commit();

  await addRecordAtomic(
    {
      workerCode: 'RM-9751',
      kind: 'training',
      title: 'السلامة الكهربائية وعزل الطاقة (LOTO)',
      subtitle: 'تدريب تعريفي إلزامي',
      location: 'B3',
      quantity: 1,
      date: getTodayIso(),
      notes: 'اجتاز الاختبار العملي بنجاح.',
    },
    'أحمد محمود حسن',
  );
  await addRecordAtomic(
    {
      workerCode: 'RM-9751',
      kind: 'ppe',
      title: 'خوذة أمان + قفازات عازلة للكهرباء',
      subtitle: 'صرف من المخزن',
      location: 'مخزن المهمات A',
      quantity: 2,
      date: getTodayIso(),
      notes: 'تم التوقيع بالاستلام.',
    },
    'أحمد محمود حسن',
  );
  await addRecordAtomic(
    {
      workerCode: 'RM-9753',
      kind: 'incident',
      title: 'ملاحظة سلامة: العمل بدون حزام أمان',
      subtitle: 'مخالفة سلوكية — إعادة تأهيل',
      location: 'Zone 08',
      quantity: 1,
      date: getTodayIso(),
      notes: 'تم إيقاف العمل وإلحاق العامل بجلسة توعية فورية.',
    },
    'خالد عبد الرحمن علي',
  );
}

export async function seedSamplePermits(date: string): Promise<void> {
  assertWritesAllowed('seed sample permits');
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');

  const now = serverTimestamp();
  const samplePermits: Array<Omit<Permit, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>> = [
    { permitNo: 'PRM-2026-0809', zone: 'B3', contractor: 'السلام', workerCount: 12, workType: 'Cold', supervisor: 'محمد صبره', date, status: 'Open', notes: '' },
    { permitNo: 'PRM-2026-0819', zone: 'Zone 08', contractor: 'المغربل', workerCount: 3, workType: 'Lifting Works', supervisor: 'أدهم الشريف', date, status: 'Open', notes: '' },
    { permitNo: 'PRM-2026-0813', zone: 'Zone 02 / 07', contractor: 'المغربل', workerCount: 45, workType: 'Cold', supervisor: 'عبدالجواد رمضان', date, status: 'Open', notes: '' },
    { permitNo: 'PRM-2026-0825', zone: 'B11', contractor: 'السلام', workerCount: 3, workType: 'Lifting Works', supervisor: 'عمرو مجدي', date, status: 'Open', notes: '' },
    { permitNo: 'PRM-2026-0810', zone: 'B3', contractor: 'السلام', workerCount: 12, workType: 'Work at Height', supervisor: 'محمد صبره', date, status: 'Open', notes: '' },
    { permitNo: 'PRM-2026-0827', zone: 'B10', contractor: 'السلام', workerCount: 7, workType: 'Work at Height', supervisor: 'محمد صبره', date, status: 'Open', notes: '' },
    { permitNo: 'PRM-2026-0814', zone: 'Plot 2', contractor: 'ساسكون', workerCount: 18, workType: 'Cold', supervisor: 'عماد سعيد', date, status: 'Open', notes: '' },
    { permitNo: 'PRM-2026-0817', zone: 'Zone 08 / 09', contractor: 'المغربل', workerCount: 26, workType: 'Cold', supervisor: 'عبدالجواد رمضان', date, status: 'Open', notes: '' },
  ];

  const batch = writeBatch(db);
  for (const p of samplePermits) {
    const id = `prm-${p.permitNo.replace(/[^A-Z0-9-]/gi, '')}-${date}`;
    batch.set(doc(db, 'permits', id), {
      ...p,
      createdBy: uid,
      createdAt: now,
      updatedAt: now,
    });
  }
  await batch.commit();
}

const VALID_LEGACY_DOC_ID_RE = /^[a-zA-Z0-9_:\-\.]{1,128}$/;

export interface BatchQrUpdateResult {
  updatedCount: number;
  inductionUpdatedCount: number;
  skippedCount: number;
  origin: string;
  batchesCommitted: number;
}

/**
 * Regenerates QR URLs/tokens for all `workers` and linked `induction` records
 * using their EXISTING official worker codes (`code` / `workerCode` are NEVER modified),
 * clearing any stale Firebase / legacy QR links and pointing to Supabase on the live origin
 * in small batches (`BATCH_SIZE = 10` on Supabase to avoid `57014` timeout).
 */
export async function batchUpdateMigratedWorkerQrUrls(
  workersInput?: Worker[],
  onProgress?: (done: number, total: number) => void,
): Promise<BatchQrUpdateResult> {
  assertWritesAllowed('batch update worker QR URLs');
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    throw new Error('يجب تسجيل الدخول بحساب الأدمن أو المالك لتحديث وتوليد أكواد QR.');
  }
  const adminOk = await checkIsAdmin(currentUser.uid, currentUser.email, currentUser.emailVerified);
  if (!adminOk) {
    throw new Error('تحديث وتوليد أكواد QR الجديدة متاح للأدمن والمالك فقط.');
  }

  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  if (!origin) {
    throw new Error('تعذّر تحديد رابط النطاق الحالي للموقع.');
  }

  const asTrimStr = (val: unknown): string => (typeof val === 'string' ? val.trim() : '');

  if (USE_SUPABASE) {
    const [rawWorkers, rawInduction] = await Promise.all([
      fetchMigratedDocsSafe('workers', 5000, false),
      fetchMigratedDocsSafe('induction', 5000, false),
    ]);

    const workerMap = new Map<
      string,
      { id: string; data: Record<string, unknown>; worker: Worker; hasFullData: boolean }
    >();

    for (const row of rawWorkers) {
      const id = String(row.id || '').trim();
      if (!id) continue;
      workerMap.set(id, {
        id,
        data: row.data || {},
        worker: mapMigratedWorker(id, row.data || {}),
        hasFullData: true,
      });
    }

    const fallbackList = [
      ...(Array.isArray(workersInput) ? workersInput : []),
      ...getCachedWorkersList(),
    ];
    for (const w of fallbackList) {
      const docId = String(w.docId || w.code || w.workerId || '').trim();
      if (!docId || workerMap.has(docId)) continue;
      workerMap.set(docId, {
        id: docId,
        data: {},
        worker: w,
        hasFullData: false,
      });
    }

    const nowIso = new Date().toISOString();
    type SbQrOp = {
      col: 'workers' | 'induction';
      id: string;
      data: Record<string, unknown>;
      createdBy?: string | null;
      hasFullData: boolean;
      qrToken: string;
      qrUrl: string;
      worker?: Worker;
    };

    const workerOps: SbQrOp[] = [];
    const workerTokenIndex = new Map<string, { qrToken: string; qrUrl: string }>();
    let skippedCount = 0;

    for (const entry of workerMap.values()) {
      const { id: docId, data: rawData, worker, hasFullData } = entry;
      if (!docId || !VALID_LEGACY_DOC_ID_RE.test(docId)) {
        skippedCount += 1;
        continue;
      }

      // Preserve existing official worker code 100% unchanged; resolve QR token prioritizing official RM/short code
      const existingCode =
        asTrimStr(rawData.code) ||
        asTrimStr(rawData.empCode) ||
        asTrimStr(rawData.employeeCode) ||
        asTrimStr(rawData.workerCode) ||
        asTrimStr(worker.code) ||
        docId;
      const qrToken = resolveWorkerQrId({
        docId,
        workerId: asTrimStr(rawData.workerId) || worker.workerId,
        qrCode: asTrimStr(rawData.qrCode) || worker.qrCode,
        code: existingCode,
      });
      if (!qrToken) {
        skippedCount += 1;
        continue;
      }

      const qrUrl = buildQrUrl(origin, qrToken);
      const nextWorkerData: Record<string, unknown> = {
        ...rawData,
        qrCode: qrToken,
        qrUrl,
        qrBackend: 'supabase',
        qrRegeneratedAt: nowIso,
        updatedAt: nowIso,
      };
      if ('qrLink' in nextWorkerData) {
        nextWorkerData.qrLink = qrUrl;
      }
      if ('legacyQrUrl' in nextWorkerData) {
        delete nextWorkerData.legacyQrUrl;
      }

      workerOps.push({
        col: 'workers',
        id: docId,
        data: nextWorkerData,
        createdBy: asTrimStr(rawData.createdBy) || worker.createdBy || currentUser.uid,
        hasFullData,
        qrToken,
        qrUrl,
        worker: { ...worker, docId, qrCode: qrToken },
      });

      for (const k of [docId, existingCode, worker.code, worker.workerId, worker.nationalId]) {
        const cleanK = String(k || '').trim().toLowerCase();
        if (cleanK) workerTokenIndex.set(cleanK, { qrToken, qrUrl });
      }
    }

    const inductionOps: SbQrOp[] = [];
    for (const indRow of rawInduction) {
      const indId = String(indRow.id || '').trim();
      if (!indId || !VALID_LEGACY_DOC_ID_RE.test(indId)) continue;
      const rawInd = indRow.data || {};
      const indCodeRaw =
        asTrimStr(rawInd.workerCode) ||
        asTrimStr(rawInd.code) ||
        asTrimStr(rawInd.empCode) ||
        asTrimStr(rawInd.employeeCode) ||
        (indId.startsWith('ind-') ? indId.slice(4) : '');
      const indLookupKeys = [
        indCodeRaw,
        asTrimStr(rawInd.workerId),
        asTrimStr(rawInd.nationalId),
        indId.startsWith('ind-') ? indId.slice(4) : indId,
      ]
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);

      let resolvedPair: { qrToken: string; qrUrl: string } | undefined;
      for (const k of indLookupKeys) {
        const hit = workerTokenIndex.get(k);
        if (hit) {
          resolvedPair = hit;
          break;
        }
      }
      if (!resolvedPair && indCodeRaw) {
        const fallbackToken = resolveWorkerQrId({
          docId: indId,
          workerId: asTrimStr(rawInd.workerId),
          qrCode: asTrimStr(rawInd.qrCode),
          code: indCodeRaw,
        });
        if (fallbackToken) {
          resolvedPair = { qrToken: fallbackToken, qrUrl: buildQrUrl(origin, fallbackToken) };
        }
      }
      if (!resolvedPair) continue;

      const nextIndData: Record<string, unknown> = {
        ...rawInd,
        qrCode: resolvedPair.qrToken,
        qrUrl: resolvedPair.qrUrl,
        qrBackend: 'supabase',
        qrRegeneratedAt: nowIso,
        updatedAt: nowIso,
      };
      if ('qrLink' in nextIndData) {
        nextIndData.qrLink = resolvedPair.qrUrl;
      }
      if ('legacyQrUrl' in nextIndData) {
        delete nextIndData.legacyQrUrl;
      }

      inductionOps.push({
        col: 'induction',
        id: indId,
        data: nextIndData,
        createdBy: asTrimStr(rawInd.createdBy) || currentUser.uid,
        hasFullData: true,
        qrToken: resolvedPair.qrToken,
        qrUrl: resolvedPair.qrUrl,
      });
    }

    const allOps = [...workerOps, ...inductionOps];
    if (allOps.length === 0) {
      return {
        updatedCount: 0,
        inductionUpdatedCount: 0,
        skippedCount,
        origin,
        batchesCommitted: 0,
      };
    }

    const BATCH_SIZE = 10;
    let processedCount = 0;
    let batchesCommitted = 0;

    for (let i = 0; i < allOps.length; i += BATCH_SIZE) {
      const slice = allOps.slice(i, i + BATCH_SIZE);
      await Promise.all(
        slice.map((op) =>
          sbUpsertDoc(
            op.col,
            op.id,
            op.data,
            op.createdBy,
            op.hasFullData ? undefined : { merge: true },
          ),
        ),
      );
      batchesCommitted += 1;
      processedCount += slice.length;
      onProgress?.(processedCount, allOps.length);
    }

    const workerPatchById = new Map<string, { qrUrl: string; qrCode: string; qrBackend: string }>();
    for (const op of workerOps) {
      workerPatchById.set(op.id, {
        qrUrl: op.qrUrl,
        qrCode: op.qrToken,
        qrBackend: 'supabase',
      });
      if (op.worker) {
        optimisticUpsertWorkerInCache(op.worker);
      }
    }
    const indPatchById = new Map<string, { qrUrl: string; qrCode: string; qrBackend: string }>();
    for (const op of inductionOps) {
      indPatchById.set(op.id, {
        qrUrl: op.qrUrl,
        qrCode: op.qrToken,
        qrBackend: 'supabase',
      });
      upsertIntoMigratedColCache('induction', op.id, op.data);
    }

    try {
      if (typeof localStorage !== 'undefined') {
        const prefix = 'rmed_ro_cache_v2:';
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k || !k.startsWith(prefix)) continue;
          const inner = k.slice(prefix.length);
          if (inner.startsWith('v3:migCol:workers:') || inner.startsWith('v3:sbCol:workers:')) {
            const raw = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(inner);
            if (!Array.isArray(raw)) continue;
            const patched = raw.map((row) => {
              const hit = workerPatchById.get(row.id);
              return hit ? { ...row, data: { ...row.data, ...hit } } : row;
            });
            setCacheEntry(inner, patched, CACHE_TTL.COLLECTION_PAGE_MS, true);
          } else if (
            inner.startsWith('v3:migCol:induction:') ||
            inner.startsWith('v3:sbCol:induction:')
          ) {
            const raw = peekCache<Array<{ id: string; data: Record<string, unknown> }>>(inner);
            if (!Array.isArray(raw)) continue;
            const patched = raw.map((row) => {
              const hit = indPatchById.get(row.id);
              return hit ? { ...row, data: { ...row.data, ...hit } } : row;
            });
            setCacheEntry(inner, patched, CACHE_TTL.COLLECTION_PAGE_MS, true);
          }
        }
      }
      invalidateCache('qr:');
    } catch {
      // Ignore restricted localStorage
    }

    return {
      updatedCount: workerOps.length,
      inductionUpdatedCount: inductionOps.length,
      skippedCount,
      origin,
      batchesCommitted,
    };
  }

  // Legacy Firestore fallback when USE_SUPABASE is false
  const seen = new Map<string, Worker>();
  const addWorker = (w: Worker | undefined | null) => {
    if (!w) return;
    const key = String(w.docId || w.code || w.workerId || '').trim();
    if (key && !seen.has(key)) seen.set(key, w);
  };
  if (Array.isArray(workersInput)) {
    for (const w of workersInput) addWorker(w);
  }
  for (const w of getCachedWorkersList()) addWorker(w);

  const validTargets: Array<{ worker: Worker; docId: string; qrToken: string; qrUrl: string }> = [];
  let skippedCount = 0;

  for (const worker of seen.values()) {
    const docId = String(worker.docId || worker.workerId || worker.code || '').trim();
    const qrToken = resolveWorkerQrId(worker);
    if (!docId || !qrToken || !VALID_LEGACY_DOC_ID_RE.test(docId)) {
      skippedCount += 1;
      continue;
    }
    validTargets.push({
      worker,
      docId,
      qrToken,
      qrUrl: buildQrUrl(origin, qrToken),
    });
  }

  if (validTargets.length === 0) {
    return { updatedCount: 0, inductionUpdatedCount: 0, skippedCount, origin, batchesCommitted: 0 };
  }

  const CHUNK_SIZE = 400;
  let updatedCount = 0;
  let batchesCommitted = 0;
  const meta = migratedMeta(currentUser.uid);

  for (let i = 0; i < validTargets.length; i += CHUNK_SIZE) {
    const slice = validTargets.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of slice) {
      const ref = doc(db, MIGRATED_ROOT, 'workers', 'docs', item.docId);
      batch.set(
        ref,
        {
          qrUrl: item.qrUrl,
          qrCode: item.qrToken,
          ...meta,
        },
        { merge: true },
      );
    }
    await batch.commit();
    batchesCommitted += 1;
    updatedCount += slice.length;
    onProgress?.(updatedCount, validTargets.length);
  }

  for (const item of validTargets) {
    optimisticUpsertWorkerInCache({
      ...item.worker,
      docId: item.worker.docId || item.docId,
      qrCode: item.qrToken,
    });
  }

  return { updatedCount, inductionUpdatedCount: 0, skippedCount, origin, batchesCommitted };
}
