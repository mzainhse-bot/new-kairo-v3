import {
  collection,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL, db } from './firebase';
import {
  CACHE_TTL,
  invalidateCache,
  peekCache,
  recordNetworkQuery,
  setCacheEntry,
} from './readOptimizer';
import { getSupabaseClientOrThrow, supabase, USE_SUPABASE } from './supabaseClient';

export const SUPABASE_TABLE = 'hse_records';

export interface SupabaseHseRecordRow {
  collection_name: string;
  id: string;
  data: Record<string, unknown>;
  created_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export const SUPABASE_UNAUTHORIZED_MODIFY_MESSAGE =
  'غير مصرح لك بتعديل أو حذف سجل قام موظف آخر بإنشائه';

export interface SupabaseDocResult {
  id: string;
  data: Record<string, unknown>;
  created_by?: string | null;
  createdBy?: string | null;
  createdByUid?: string | null;
  createdByEmail?: string | null;
  createdByName?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  [key: string]: unknown;
}

export interface SupabaseReadOptions {
  /** Max rows to fetch from `public.hse_records` (default 250). */
  limit?: number;
  /** Skip localStorage cache and force a fresh network query. */
  forceRefresh?: boolean;
  /** Enable optional 6-hour localStorage caching (default true). */
  useCache?: boolean;
}

function assertCleanName(value: string, label: string): string {
  const clean = String(value || '').trim();
  if (!clean) {
    throw new Error(`قيمة ${label} مطلوبة لعملية Supabase.`);
  }
  return clean;
}

/**
 * Recursively converts Firestore sentinels (`serverTimestamp()`), `Timestamp`,
 * `Date`, and `undefined` values into clean PostgreSQL JSONB-safe values.
 */
export function sanitizeForJsonb(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) return value.toISOString();

  if (Array.isArray(value)) {
    return value
      .map((item) => sanitizeForJsonb(item))
      .filter((item) => item !== undefined);
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    // Firestore Timestamp-like object
    if (typeof obj.toDate === 'function') {
      try {
        const d = (obj.toDate as () => Date)();
        if (d instanceof Date && !Number.isNaN(d.getTime())) {
          return d.toISOString();
        }
      } catch {
        return new Date().toISOString();
      }
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return new Date(obj.seconds * 1000).toISOString();
    }
    // Firestore FieldValue sentinel (e.g., serverTimestamp())
    if (typeof obj._methodName === 'string') {
      return new Date().toISOString();
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const sanitized = sanitizeForJsonb(v);
      if (sanitized !== undefined) {
        out[k] = sanitized;
      }
    }
    return out;
  }

  return String(value);
}

function formatSupabaseError(err: unknown, context: string): string {
  if (!err) return `خطأ غير معروف في Supabase (${context})`;
  if (typeof err === 'object') {
    const e = err as { code?: string; message?: string; details?: string; hint?: string };
    const parts = [
      e.code ? `[${e.code}]` : '',
      e.message || '',
      e.details || '',
      e.hint || '',
    ]
      .filter(Boolean)
      .join(' ');
    if (parts) return `${parts} (${context})`;
  }
  return `${err instanceof Error ? err.message : String(err)} (${context})`;
}

function mapRow(row: SupabaseHseRecordRow): SupabaseDocResult {
  const baseData =
    row.data && typeof row.data === 'object' ? { ...row.data } : {};
  const unpacked: Record<string, unknown> = {
    ...baseData,
    id: row.id,
    created_by: row.created_by ?? baseData.created_by ?? null,
    createdAt: row.created_at ?? baseData.createdAt,
    updatedAt: row.updated_at ?? baseData.updatedAt,
  };
  if (row.created_by && !unpacked.createdBy) {
    unpacked.createdBy = row.created_by;
  }
  return {
    ...unpacked,
    id: row.id,
    data: unpacked,
    created_by: row.created_by ?? null,
    createdBy: row.created_by ?? (typeof baseData.createdBy === 'string' ? baseData.createdBy : null),
    createdByUid: typeof baseData.createdByUid === 'string' ? baseData.createdByUid : row.created_by ?? null,
    createdByEmail: typeof baseData.createdByEmail === 'string' ? baseData.createdByEmail : null,
    createdByName: typeof baseData.createdByName === 'string' ? baseData.createdByName : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface SupabaseActor {
  uid: string;
  email: string;
  displayName: string;
  isAdmin: boolean;
}

function getCurrentSupabaseActor(): SupabaseActor | null {
  const u = auth.currentUser;
  if (!u) return null;
  const uid = String(u.uid || '').trim();
  const email = String(u.email || '').trim().toLowerCase();
  const displayName = String(u.displayName || '').trim() || (email ? email.split('@')[0] : uid);
  const verifiedOwner =
    Boolean(email) &&
    u.emailVerified === true &&
    email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
  const cachedAdmin = uid ? peekCache<boolean>(`auth:isAdmin:${uid}:v1`) === true : false;
  const cachedRole = uid
    ? String(peekCache<string>(`auth:role:${uid}:${u.emailVerified ? 'v' : 'u'}:v1`) || '')
        .trim()
        .toLowerCase()
    : '';
  const isAdmin = verifiedOwner || cachedAdmin || cachedRole === 'admin' || cachedRole === 'owner';
  return { uid, email, displayName, isAdmin };
}

function matchesSupabaseRecordOwner(
  actor: SupabaseActor,
  existing: SupabaseDocResult,
): boolean {
  const d = existing.data || {};
  const candidates = [
    existing.created_by,
    existing.createdBy,
    existing.createdByUid,
    existing.createdByEmail,
    d.created_by,
    d.createdByUid,
    d.createdByEmail,
    d.createdBy,
    d.userId,
    d.email,
    d.ownerEmail,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);
  if (actor.uid && candidates.includes(actor.uid.toLowerCase())) return true;
  if (actor.email && candidates.includes(actor.email)) return true;
  return false;
}

function colCacheKey(col: string, maxRows: number): string {
  return `v3:sbCol:${col}:${maxRows}:v1`;
}

function docCacheKey(col: string, id: string): string {
  return `v3:sbDoc:${col}:${id}:v1`;
}

function updateCachedCollectionOnUpsert(col: string, item: SupabaseDocResult): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const prefix = `rmed_ro_cache_v2:v3:sbCol:${col}:`;
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const inner = k.slice('rmed_ro_cache_v2:'.length);
      const cached = peekCache<SupabaseDocResult[]>(inner);
      if (!Array.isArray(cached)) continue;
      const filtered = cached.filter((r) => r && r.id !== item.id);
      setCacheEntry(inner, [item, ...filtered], CACHE_TTL.COLLECTION_PAGE_MS, true);
    }
  } catch {
    // Ignore localStorage quota/restrictions safely
  }
}

function removeCachedCollectionOnDelete(col: string, id: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const prefix = `rmed_ro_cache_v2:v3:sbCol:${col}:`;
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const inner = k.slice('rmed_ro_cache_v2:'.length);
      const cached = peekCache<SupabaseDocResult[]>(inner);
      if (!Array.isArray(cached)) continue;
      const next = cached.filter((r) => r && r.id !== id);
      setCacheEntry(inner, next, CACHE_TTL.COLLECTION_PAGE_MS, true);
    }
    localStorage.removeItem(`rmed_ro_cache_v2:${docCacheKey(col, id)}`);
  } catch {
    // Ignore localStorage restrictions safely
  }
}

const CORE_UNBOUNDED_COLLECTIONS = new Set([
  'workers',
  'induction',
  'train',
  'vehicles',
  'heavyEquipment',
  'liftingEquipment',
  'storeTransactions',
  'employeeViolations',
  'violations',
  'permits',
]);

const HEAVY_IMAGE_COLLECTIONS = new Set([
  'workers',
  'induction',
  'powerTools',
]);

/**
 * Fetches all records for a given `collection_name` ordered newest first (`updated_at desc`),
 * with dynamic `.range()` pagination (20 rows/page for heavy image collections, 200 otherwise),
 * automatic retry shrinking pageSize to 5 on 57014/500 timeouts, and optional 6-hour localStorage caching.
 */
export async function sbGetCollection(
  collectionName: string,
  options?: SupabaseReadOptions,
): Promise<SupabaseDocResult[]> {
  const cleanCol = assertCleanName(collectionName, 'collectionName');
  const requestedLimit = options?.limit;
  const isCore = CORE_UNBOUNDED_COLLECTIONS.has(cleanCol);
  const maxRows = Math.max(
    1,
    Math.min(
      10000,
      Math.round(
        requestedLimit !== undefined
          ? isCore && requestedLimit <= 25
            ? 5000
            : requestedLimit
          : isCore
            ? 5000
            : 1000,
      ),
    ),
  );
  const useCache = options?.useCache !== false;
  const forceRefresh = options?.forceRefresh === true;
  const key = colCacheKey(cleanCol, maxRows);

  if (useCache && !forceRefresh) {
    const cached = peekCache<SupabaseDocResult[]>(key);
    if (Array.isArray(cached) && (!USE_SUPABASE || cached.length > 0)) return cached;
  }

  const client = getSupabaseClientOrThrow();
  const isHeavy = HEAVY_IMAGE_COLLECTIONS.has(cleanCol);
  let pageSize = isHeavy ? 20 : 200;
  let hitTimeout = false;
  const maxRetries = 2;
  const allRawRows: SupabaseHseRecordRow[] = [];
  const seenIds = new Set<string>();
  let offset = 0;

  while (offset < maxRows) {
    let batch: SupabaseHseRecordRow[] = [];
    let attemptLimit = Math.min(pageSize, maxRows - offset);
    let lastError: unknown = null;
    let pageSucceeded = false;
    let pageElapsedMs = 0;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      attemptLimit = Math.min(pageSize, maxRows - offset);
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        const { data, error } = await client
          .from(SUPABASE_TABLE)
          .select('collection_name,id,data,created_by,created_at,updated_at')
          .eq('collection_name', cleanCol)
          .order('updated_at', { ascending: false })
          .order('id', { ascending: true })
          .range(offset, offset + attemptLimit - 1);

        if (error) {
          throw error;
        }

        pageElapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
        batch = (data || []) as SupabaseHseRecordRow[];
        pageSucceeded = true;
        break;
      } catch (err) {
        lastError = err;
        if (isRetryableMigrationError(err) && attempt < maxRetries) {
          hitTimeout = true;
          if (pageSize > 5) {
            pageSize = 5;
          }
          console.warn(
            `[SB READ RETRY] ${cleanCol} offset=${offset} attempt=${attempt + 1}/${maxRetries} nextPageSize=${pageSize}`,
          );
          await sleepMs(450 * (attempt + 1));
          continue;
        }
        break;
      }
    }

    if (!pageSucceeded) {
      const msg = formatSupabaseError(lastError, `supabase/${cleanCol}`);
      console.error('[READ ERROR]', msg);
      throw new Error(msg);
    }

    for (const row of batch) {
      if (!seenIds.has(row.id)) {
        seenIds.add(row.id);
        allRawRows.push(row);
      }
    }
    if (batch.length < attemptLimit) break;
    offset += batch.length;

    // Safe gradual ramp-up for heavy collections only when Supabase responds quickly and without prior timeout
    if (isHeavy && !hitTimeout && pageElapsedMs > 0 && pageElapsedMs < 1200 && pageSize < 40) {
      pageSize = Math.min(40, pageSize + 10);
    }
  }

  const rows = allRawRows.map(mapRow);
  console.log('[SB READ]', cleanCol, rows.length);
  recordNetworkQuery(
    Math.max(1, rows.length),
    false,
    `supabase/${cleanCol}`,
    `select(limit ${maxRows})`,
  );

  if (useCache && (!USE_SUPABASE || rows.length > 0)) {
    setCacheEntry(key, rows, CACHE_TTL.COLLECTION_PAGE_MS, true);
  }
  return rows;
}

/**
 * Fetches a single document from `public.hse_records` by `(collection_name, id)`.
 * Ideal for public read-only QR scans without authentication.
 */
export async function sbGetDoc(
  collectionName: string,
  id: string,
  options?: Pick<SupabaseReadOptions, 'forceRefresh' | 'useCache'>,
): Promise<SupabaseDocResult | null> {
  const cleanCol = assertCleanName(collectionName, 'collectionName');
  const cleanId = assertCleanName(id, 'id');
  const useCache = options?.useCache !== false;
  const forceRefresh = options?.forceRefresh === true;
  const key = docCacheKey(cleanCol, cleanId);

  if (useCache && !forceRefresh) {
    const cached = peekCache<SupabaseDocResult>(key);
    if (cached && cached.id) return cached;
  }

  const client = getSupabaseClientOrThrow();
  const { data, error } = await client
    .from(SUPABASE_TABLE)
    .select('collection_name,id,data,created_by,created_at,updated_at')
    .eq('collection_name', cleanCol)
    .eq('id', cleanId)
    .maybeSingle();

  if (error) {
    const msg = formatSupabaseError(error, `supabase/${cleanCol}/${cleanId}`);
    console.error('[READ ERROR]', msg);
    throw new Error(msg);
  }

  recordNetworkQuery(1, false, `supabase/${cleanCol}/${cleanId}`, 'maybeSingle');
  if (!data) return null;

  const mapped = mapRow(data as SupabaseHseRecordRow);
  if (useCache) {
    setCacheEntry(key, mapped, CACHE_TTL.WORKER_PROFILE_MS, true);
  }
  return mapped;
}

/**
 * Bounded JSONB equality query (`data->>field = value`) for QR fallback lookups,
 * Worker 360 aggregation, duplicate National ID checks, and "My Reports".
 */
export async function sbQueryByField(
  collectionName: string,
  field: string,
  value: string,
  maxRows = 15,
): Promise<SupabaseDocResult[]> {
  const cleanCol = assertCleanName(collectionName, 'collectionName');
  const cleanField = assertCleanName(field, 'field');
  const cleanVal = String(value ?? '').trim();
  if (!cleanVal) return [];
  const safeLimit = Math.max(1, Math.min(250, Math.round(maxRows)));

  const client = getSupabaseClientOrThrow();
  const { data, error } = await client
    .from(SUPABASE_TABLE)
    .select('collection_name,id,data,created_by,created_at,updated_at')
    .eq('collection_name', cleanCol)
    .filter(`data->>${cleanField}`, 'eq', cleanVal)
    .order('updated_at', { ascending: false })
    .limit(safeLimit);

  if (error) {
    const msg = formatSupabaseError(
      error,
      `supabase/${cleanCol} where ${cleanField}=${cleanVal}`,
    );
    console.error('[READ ERROR]', msg);
    throw new Error(msg);
  }

  const rows = ((data || []) as SupabaseHseRecordRow[]).map(mapRow);
  recordNetworkQuery(
    Math.max(1, rows.length),
    false,
    `supabase/${cleanCol}`,
    `filter(${cleanField}, limit ${safeLimit})`,
  );
  return rows;
}

/**
 * Inserts or updates a record in `public.hse_records`.
 * Never fails silently: logs `[SAVE OK] supabase/{col}/{id}` on success,
 * or `[SAVE ERROR] supabase/{col}/{id}` and throws a descriptive Error on failure.
 */
export async function sbUpsertDoc(
  collectionName: string,
  id: string,
  data: Record<string, unknown>,
  createdBy?: string | null,
  options?: { merge?: boolean; skipOwnershipCheck?: boolean },
): Promise<SupabaseDocResult> {
  const cleanCol = assertCleanName(collectionName, 'collectionName');
  const cleanId = assertCleanName(id, 'id');
  const nowIso = new Date().toISOString();
  const sanitizedPatch = (sanitizeForJsonb(data) || {}) as Record<string, unknown>;
  const actor = getCurrentSupabaseActor();

  let existing: SupabaseDocResult | null = null;
  if (cleanCol !== 'activityLog') {
    try {
      existing = await sbGetDoc(cleanCol, cleanId, {
        forceRefresh: true,
        useCache: false,
      });
    } catch {
      // Proceed if pre-read fails (e.g. network blip or strict RLS)
    }
  }

  // Enforce ownership on updates to existing records
  if (existing && !options?.skipOwnershipCheck && cleanCol !== 'activityLog') {
    const isOwnProfile = cleanCol === 'userProfiles' && actor && cleanId === actor.uid;
    if (!actor || (!actor.isAdmin && !isOwnProfile && !matchesSupabaseRecordOwner(actor, existing))) {
      throw new Error(SUPABASE_UNAUTHORIZED_MODIFY_MESSAGE);
    }
  }

  let finalData: Record<string, unknown> = options?.merge && existing?.data
    ? { ...existing.data, ...sanitizedPatch }
    : sanitizedPatch;

  let resolvedCreatedBy: string | null = null;
  if (existing) {
    // Preserve original creator attribution on update so ownership cannot be hijacked
    const origData = existing.data || {};
    resolvedCreatedBy =
      (typeof existing.created_by === 'string' && existing.created_by.trim()
        ? existing.created_by.trim()
        : null) ||
      (typeof origData.createdByUid === 'string' && origData.createdByUid.trim()
        ? origData.createdByUid.trim()
        : null) ||
      (typeof origData.createdBy === 'string' && origData.createdBy.trim()
        ? origData.createdBy.trim()
        : null) ||
      (actor?.uid || null);
    finalData = {
      ...finalData,
      createdBy: origData.createdBy ?? finalData.createdBy ?? resolvedCreatedBy,
      createdByUid: origData.createdByUid ?? finalData.createdByUid ?? resolvedCreatedBy,
      createdByEmail: origData.createdByEmail ?? finalData.createdByEmail ?? undefined,
      createdByName: origData.createdByName ?? finalData.createdByName ?? undefined,
      createdAt: origData.createdAt ?? existing.createdAt ?? finalData.createdAt ?? nowIso,
    };
  } else {
    // Stamp creator identity on every newly created record
    const explicitCreatedBy =
      createdBy !== undefined && createdBy !== null && String(createdBy).trim()
        ? String(createdBy).trim()
        : typeof finalData.createdBy === 'string' && finalData.createdBy.trim()
          ? finalData.createdBy.trim()
          : '';
    resolvedCreatedBy =
      actor?.uid || explicitCreatedBy || null;
    finalData = {
      ...finalData,
      createdBy: explicitCreatedBy || actor?.email || actor?.displayName || actor?.uid || 'system',
      createdByUid:
        typeof finalData.createdByUid === 'string' && finalData.createdByUid.trim()
          ? finalData.createdByUid.trim()
          : actor?.uid || explicitCreatedBy || undefined,
      createdByEmail:
        typeof finalData.createdByEmail === 'string' && finalData.createdByEmail.trim()
          ? finalData.createdByEmail.trim()
          : actor?.email || undefined,
      createdByName:
        typeof finalData.createdByName === 'string' && finalData.createdByName.trim()
          ? finalData.createdByName.trim()
          : actor?.displayName || undefined,
    };
  }

  const payload = {
    collection_name: cleanCol,
    id: cleanId,
    data: {
      ...finalData,
      updatedAt: finalData.updatedAt || nowIso,
    },
    created_by: resolvedCreatedBy,
    updated_at: nowIso,
  };

  try {
    const client = getSupabaseClientOrThrow();
    const { data: savedRow, error } = await client
      .from(SUPABASE_TABLE)
      .upsert(payload, { onConflict: 'collection_name,id' })
      .select('collection_name,id,data,created_by,created_at,updated_at')
      .maybeSingle();

    if (error) {
      throw error;
    }

    console.log(`[SAVE OK] supabase/${cleanCol}/${cleanId}`);
    const mapped = savedRow
      ? mapRow(savedRow as SupabaseHseRecordRow)
      : {
          id: cleanId,
          data: payload.data,
          created_by: payload.created_by,
          createdBy: payload.created_by,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

    setCacheEntry(docCacheKey(cleanCol, cleanId), mapped, CACHE_TTL.WORKER_PROFILE_MS, true);
    updateCachedCollectionOnUpsert(cleanCol, mapped);
    return mapped;
  } catch (err) {
    const msg = formatSupabaseError(err, `supabase/${cleanCol}/${cleanId}`);
    console.error(`[SAVE ERROR] supabase/${cleanCol}/${cleanId}`, err);
    throw new Error(msg);
  }
}

/**
 * Deletes a record from `public.hse_records`.
 * Admins/owners can delete any record; regular employees can only delete their own.
 */
export async function sbDeleteDoc(
  collectionName: string,
  id: string,
  options?: { skipOwnershipCheck?: boolean },
): Promise<void> {
  const cleanCol = assertCleanName(collectionName, 'collectionName');
  const cleanId = assertCleanName(id, 'id');

  if (!options?.skipOwnershipCheck && cleanCol !== 'activityLog') {
    const actor = getCurrentSupabaseActor();
    let existing: SupabaseDocResult | null = null;
    try {
      existing = await sbGetDoc(cleanCol, cleanId, {
        forceRefresh: true,
        useCache: false,
      });
    } catch {
      // If pre-read fails, let server RLS decide
    }
    if (existing && (!actor || (!actor.isAdmin && !matchesSupabaseRecordOwner(actor, existing)))) {
      throw new Error(SUPABASE_UNAUTHORIZED_MODIFY_MESSAGE);
    }
  }

  try {
    const client = getSupabaseClientOrThrow();
    const { error } = await client
      .from(SUPABASE_TABLE)
      .delete()
      .eq('collection_name', cleanCol)
      .eq('id', cleanId);

    if (error) {
      throw error;
    }

    console.log(`[DELETE OK] supabase/${cleanCol}/${cleanId}`);
    removeCachedCollectionOnDelete(cleanCol, cleanId);
  } catch (err) {
    const msg = formatSupabaseError(err, `supabase/${cleanCol}/${cleanId}`);
    console.error(`[DELETE ERROR] supabase/${cleanCol}/${cleanId}`, err);
    throw new Error(msg);
  }
}

/**
 * Exact 20 Firestore collections under `migratedLegacy/{collection}/docs`
 * migrated to `public.hse_records` by the Owner-only one-time tool.
 */
export const MIGRATION_COLLECTIONS = [
  'workers',
  'employeeFileExtras',
  'induction',
  'train',
  'employeeViolations',
  'violations',
  'permits',
  'ncr',
  'observations',
  'nearMiss',
  'storeTransactions',
  'clinicTransactions',
  'powerTools',
  'electricPanels',
  'fireExtinguishers',
  'liftingEquipment',
  'heavyEquipment',
  'vehicles',
  'scaffolds',
  'hseTeams',
] as const;

export type MigrationCollectionName = (typeof MIGRATION_COLLECTIONS)[number];

export type MigrationCollectionStatus = 'reading' | 'uploading' | 'done' | 'error';

export interface MigrationProgressReport {
  collection: string;
  index: number;
  totalCollections: number;
  docsRead: number;
  docsUploaded: number;
  status: MigrationCollectionStatus;
  error?: string;
  totalDocsReadSoFar: number;
  totalDocsUploadedSoFar: number;
  perCollectionCounts: Record<string, number>;
}

export interface MigrationSummary {
  totalDocsRead: number;
  totalDocsUploaded: number;
  perCollectionCounts: Record<string, number>;
  errors: Array<{ collection: string; message: string }>;
  durationMs: number;
}

function toValidIsoTimestamp(value: unknown, fallbackIso: string): string {
  if (!value) return fallbackIso;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.toDate === 'function') {
      try {
        const d = (obj.toDate as () => Date)();
        if (d instanceof Date && !Number.isNaN(d.getTime())) {
          return d.toISOString();
        }
      } catch {
        return fallbackIso;
      }
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return new Date(obj.seconds * 1000).toISOString();
    }
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallbackIso;
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return fallbackIso;
}

function extractCreatedBy(data: Record<string, unknown>, fallback: string | null): string | null {
  const candidates = [data.createdBy, data._migratedBy, data.updatedBy, fallback];
  for (const c of candidates) {
    if (typeof c === 'string') {
      const clean = c.trim();
      if (clean) return clean.slice(0, 200);
    }
  }
  return null;
}

function isRetryableMigrationError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { code?: string; status?: number; message?: string; details?: string };
  const code = String(e.code || '').trim();
  const status = Number(e.status || 0);
  const combined = `${code} ${status} ${e.message || ''} ${e.details || ''} ${String(err)}`.toLowerCase();
  return (
    code === '57014' ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    combined.includes('57014') ||
    combined.includes('statement timeout') ||
    combined.includes('canceling statement') ||
    combined.includes('internal server error') ||
    combined.includes('500') ||
    combined.includes('timeout') ||
    combined.includes('fetch failed')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function upsertSingleBatchWithRetry(
  client: ReturnType<typeof getSupabaseClientOrThrow>,
  colName: string,
  batch: SupabaseHseRecordRow[],
  maxRetries = 2,
): Promise<void> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const { error } = await client
        .from(SUPABASE_TABLE)
        .upsert(batch, { onConflict: 'collection_name,id' });
      if (!error) return;
      lastError = error;
      if (!isRetryableMigrationError(error) || attempt >= maxRetries) {
        throw error;
      }
    } catch (err) {
      lastError = err;
      if (!isRetryableMigrationError(err) || attempt >= maxRetries) {
        throw err;
      }
    }
    const waitMs = 600 * (attempt + 1);
    console.warn(
      `[MIGRATE RETRY] ${colName} (${batch.length} doc${batch.length === 1 ? '' : 's'}) attempt ${attempt + 1}/${maxRetries} after ${waitMs}ms`,
    );
    await sleepMs(waitMs);
  }
  throw lastError;
}

async function upsertMigrationChunkWithFallback(
  client: ReturnType<typeof getSupabaseClientOrThrow>,
  colName: string,
  chunk: SupabaseHseRecordRow[],
  maxRetries = 2,
  onUploaded?: (count: number) => void,
): Promise<number> {
  try {
    await upsertSingleBatchWithRetry(client, colName, chunk, maxRetries);
    onUploaded?.(chunk.length);
    return chunk.length;
  } catch (err) {
    if (chunk.length <= 1 || !isRetryableMigrationError(err)) {
      throw err;
    }
    console.warn(
      `[MIGRATE FALLBACK] ${colName}: batch of ${chunk.length} failed (${formatSupabaseError(err, colName)}), retrying 1 doc at a time`,
    );
    let uploaded = 0;
    for (const singleRow of chunk) {
      await upsertSingleBatchWithRetry(client, colName, [singleRow], maxRetries);
      uploaded += 1;
      onUploaded?.(1);
    }
    return uploaded;
  }
}

/**
 * One-time Owner-only migration tool:
 * Reads all 20 collections from Firebase Firestore (`migratedLegacy/{col}/docs`)
 * in bounded pages, then batch-upserts (5 docs/chunk, falling back to 1 doc/request
 * with 2 retries on 57014/500 errors) into Supabase `public.hse_records`
 * preserving exact original document IDs (idempotent on re-run).
 * Never touches `rmed-c2cbd`. Clears stale local caches after completion.
 */
export async function migrateAllFirestoreToSupabase(
  onProgress?: (report: MigrationProgressReport) => void,
  options?: { batchSize?: number; pageSize?: number },
): Promise<MigrationSummary> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) {
    throw new Error('يجب تسجيل الدخول بحساب المالك (Owner) الموثّق قبل تشغيل الترحيل.');
  }

  const client = getSupabaseClientOrThrow();
  const batchSize = Math.max(1, Math.min(100, Math.round(options?.batchSize ?? 5)));
  const pageSize = Math.max(100, Math.min(500, Math.round(options?.pageSize ?? 500)));
  const startedAt = Date.now();
  const nowIso = new Date().toISOString();
  const fallbackActor =
    currentUser.email?.trim() || currentUser.uid || BOOTSTRAPPED_ADMIN_EMAIL;

  let totalDocsRead = 0;
  let totalDocsUploaded = 0;
  const perCollectionCounts: Record<string, number> = {};
  const errors: Array<{ collection: string; message: string }> = [];

  const totalCollections = MIGRATION_COLLECTIONS.length;

  for (let i = 0; i < totalCollections; i += 1) {
    const colName = MIGRATION_COLLECTIONS[i];
    const index = i + 1;
    let colRead = 0;
    let colUploaded = 0;

    onProgress?.({
      collection: colName,
      index,
      totalCollections,
      docsRead: 0,
      docsUploaded: 0,
      status: 'reading',
      totalDocsReadSoFar: totalDocsRead,
      totalDocsUploadedSoFar: totalDocsUploaded,
      perCollectionCounts: { ...perCollectionCounts },
    });

    try {
      const colRef = collection(db, 'migratedLegacy', colName, 'docs');
      const rows: SupabaseHseRecordRow[] = [];
      let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;

      while (true) {
        const q: Query<DocumentData> = lastDoc
          ? query(colRef, orderBy(documentId()), startAfter(lastDoc), limit(pageSize))
          : query(colRef, orderBy(documentId()), limit(pageSize));
        const snap: QuerySnapshot<DocumentData> = await getDocs(q);
        recordNetworkQuery(
          Math.max(1, snap.size),
          false,
          `migratedLegacy/${colName}/docs`,
          'migrate:getDocs',
        );

        if (snap.empty) break;

        for (const docSnap of snap.docs) {
          const raw = docSnap.data() as Record<string, unknown>;
          const cleanData = (sanitizeForJsonb(raw) || {}) as Record<string, unknown>;
          const createdAt = toValidIsoTimestamp(
            raw.createdAt ?? raw._migratedAt ?? cleanData.createdAt,
            nowIso,
          );
          const updatedAt = toValidIsoTimestamp(
            raw.updatedAt ?? raw._migratedAt ?? cleanData.updatedAt ?? createdAt,
            createdAt,
          );
          rows.push({
            collection_name: colName,
            id: docSnap.id,
            data: cleanData,
            created_by: extractCreatedBy(cleanData, fallbackActor),
            created_at: createdAt,
            updated_at: updatedAt,
          });
        }

        colRead += snap.docs.length;
        totalDocsRead += snap.docs.length;

        if (snap.docs.length < pageSize) break;
        lastDoc = snap.docs[snap.docs.length - 1];
      }

      onProgress?.({
        collection: colName,
        index,
        totalCollections,
        docsRead: colRead,
        docsUploaded: 0,
        status: 'uploading',
        totalDocsReadSoFar: totalDocsRead,
        totalDocsUploadedSoFar: totalDocsUploaded,
        perCollectionCounts: { ...perCollectionCounts },
      });

      for (let start = 0; start < rows.length; start += batchSize) {
        const chunk = rows.slice(start, start + batchSize);
        await upsertMigrationChunkWithFallback(client, colName, chunk, 2, (uploadedCount) => {
          colUploaded += uploadedCount;
          totalDocsUploaded += uploadedCount;

          onProgress?.({
            collection: colName,
            index,
            totalCollections,
            docsRead: colRead,
            docsUploaded: colUploaded,
            status: 'uploading',
            totalDocsReadSoFar: totalDocsRead,
            totalDocsUploadedSoFar: totalDocsUploaded,
            perCollectionCounts: { ...perCollectionCounts },
          });
        });
      }

      perCollectionCounts[colName] = colUploaded;
      console.log(`[MIGRATE OK] ${colName}: ${colUploaded} docs`);

      onProgress?.({
        collection: colName,
        index,
        totalCollections,
        docsRead: colRead,
        docsUploaded: colUploaded,
        status: 'done',
        totalDocsReadSoFar: totalDocsRead,
        totalDocsUploadedSoFar: totalDocsUploaded,
        perCollectionCounts: { ...perCollectionCounts },
      });
    } catch (err) {
      const msg = formatSupabaseError(err, `migrate/${colName}`);
      console.error(`[MIGRATE ERROR] ${colName}:`, err);
      errors.push({ collection: colName, message: msg });
      perCollectionCounts[colName] = colUploaded;

      onProgress?.({
        collection: colName,
        index,
        totalCollections,
        docsRead: colRead,
        docsUploaded: colUploaded,
        status: 'error',
        error: msg,
        totalDocsReadSoFar: totalDocsRead,
        totalDocsUploadedSoFar: totalDocsUploaded,
        perCollectionCounts: { ...perCollectionCounts },
      });
    }
  }

  // Clear stale cached snapshots/collections so the app immediately reads fresh Supabase data.
  invalidateCache();

  return {
    totalDocsRead,
    totalDocsUploaded,
    perCollectionCounts,
    errors,
    durationMs: Date.now() - startedAt,
  };
}

export interface RealtimeNotificationMeta {
  labelAr: string;
  targetView: string;
  isCritical: boolean;
}

export const REALTIME_NOTIFICATION_META: Record<string, RealtimeNotificationMeta> = {
  violations: { labelAr: 'مخالفة مقاول جديدة', targetView: 'contractor_violation', isCritical: true },
  employeeViolations: { labelAr: 'مخالفة عامل جديدة', targetView: 'employee_violation', isCritical: false },
  ncr: { labelAr: 'تقرير عدم مطابقة (NCR) جديد', targetView: 'ncr', isCritical: true },
  nearMiss: { labelAr: 'حادث وشيك (Near Miss) جديد', targetView: 'near_miss', isCritical: true },
  observations: { labelAr: 'ملاحظة سلامة جديدة', targetView: 'observation', isCritical: true },
  permits: { labelAr: 'تصريح عمل جديد', targetView: 'permits', isCritical: false },
  storeTransactions: { labelAr: 'حركة مخزن جديدة', targetView: 'store_stock', isCritical: false },
  induction: { labelAr: 'محاضرة أولية جديدة', targetView: 'induction', isCritical: false },
  workers: { labelAr: 'تسجيل عامل جديد', targetView: 'workers', isCritical: false },
  clinicTransactions: { labelAr: 'حركة عيادة جديدة', targetView: 'clinic', isCritical: false },
};

export interface RealtimeHseNotification {
  key: string;
  collectionName: string;
  recordId: string;
  labelAr: string;
  title: string;
  actorName: string;
  targetView: string;
  isCritical: boolean;
  createdAt: string;
  read: boolean;
}

function safeNotifyText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  const cleaned = val.replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.startsWith('data:image/')) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

/**
 * Single lightweight Supabase Realtime channel listening ONLY to INSERT events
 * on `public.hse_records` for key HSE collections. Zero polling, zero refetching.
 * Returns a cleanup function that calls `supabase.removeChannel(channel)`.
 */
export function subscribeRealtimeHseNotifications(params: {
  currentUserId: string;
  currentUserEmail?: string | null;
  onNotification: (item: RealtimeHseNotification) => void;
}): () => void {
  if (!USE_SUPABASE || !supabase) {
    return () => {};
  }

  const client = supabase;
  const uidNorm = String(params.currentUserId || '').trim().toLowerCase();
  const emailNorm = String(params.currentUserEmail || '').trim().toLowerCase();

  const channel = client
    .channel('hse-realtime-notifications')
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: SUPABASE_TABLE,
      },
      (payload) => {
        try {
          const row = (payload?.new || {}) as SupabaseHseRecordRow;
          const col = String(row.collection_name || '').trim();
          const meta = REALTIME_NOTIFICATION_META[col];
          if (!meta) return;

          const recordId = String(row.id || '').trim();
          if (!recordId) return;

          const data = row.data && typeof row.data === 'object' ? row.data : {};

          // Ignore records created by the currently logged-in user
          const ownerCandidates = [
            row.created_by,
            data.created_by,
            data.createdByUid,
            data.createdByEmail,
            data.createdBy,
            data.userId,
            data.email,
            data.ownerEmail,
          ]
            .map((v) => String(v || '').trim().toLowerCase())
            .filter(Boolean);

          if (uidNorm && ownerCandidates.includes(uidNorm)) return;
          if (emailNorm && ownerCandidates.includes(emailNorm)) return;

          const actorRaw =
            safeNotifyText(data.createdByName, 60) ||
            safeNotifyText(data.reporter, 60) ||
            safeNotifyText(data.safetyOfficer, 60) ||
            safeNotifyText(data.supervisor, 60) ||
            safeNotifyText(data.owner, 60) ||
            (typeof data.createdByEmail === 'string' && data.createdByEmail.includes('@')
              ? safeNotifyText(data.createdByEmail.split('@')[0], 60)
              : '') ||
            'موظف';

          const titleRaw =
            safeNotifyText(data.title, 90) ||
            safeNotifyText(data.workerName, 90) ||
            safeNotifyText(data.name, 90) ||
            safeNotifyText(data.permitNo, 90) ||
            safeNotifyText(data.description, 90) ||
            safeNotifyText(data.workType, 90) ||
            safeNotifyText(data.location, 90) ||
            recordId;

          const createdAt =
            typeof row.created_at === 'string' && row.created_at
              ? row.created_at
              : new Date().toISOString();

          params.onNotification({
            key: `${col}:${recordId}`,
            collectionName: col,
            recordId,
            labelAr: meta.labelAr,
            title: titleRaw,
            actorName: actorRaw,
            targetView: meta.targetView,
            isCritical: meta.isCritical,
            createdAt,
            read: false,
          });
        } catch {
          // Never crash the UI on malformed realtime payloads
        }
      },
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

export { USE_SUPABASE };
