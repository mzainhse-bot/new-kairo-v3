import {
  CACHE_TTL,
  peekCache,
  recordNetworkQuery,
  setCacheEntry,
} from './readOptimizer';
import { getSupabaseClientOrThrow, USE_SUPABASE } from './supabaseClient';

export const SUPABASE_TABLE = 'hse_records';

export interface SupabaseHseRecordRow {
  collection_name: string;
  id: string;
  data: Record<string, unknown>;
  created_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface SupabaseDocResult {
  id: string;
  data: Record<string, unknown>;
  createdBy?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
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
  const rawData =
    row.data && typeof row.data === 'object' ? { ...row.data } : {};
  if (row.created_by && !rawData.createdBy) {
    rawData.createdBy = row.created_by;
  }
  if (row.created_at && !rawData.createdAt) {
    rawData.createdAt = row.created_at;
  }
  if (row.updated_at && !rawData.updatedAt) {
    rawData.updatedAt = row.updated_at;
  }
  return {
    id: row.id,
    data: rawData,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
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

/**
 * Fetches all records for a given `collection_name` ordered newest first (`updated_at desc`),
 * with optional 6-hour localStorage caching.
 */
export async function sbGetCollection(
  collectionName: string,
  options?: SupabaseReadOptions,
): Promise<SupabaseDocResult[]> {
  const cleanCol = assertCleanName(collectionName, 'collectionName');
  const maxRows = Math.max(1, Math.min(5000, Math.round(options?.limit ?? 250)));
  const useCache = options?.useCache !== false;
  const forceRefresh = options?.forceRefresh === true;
  const key = colCacheKey(cleanCol, maxRows);

  if (useCache && !forceRefresh) {
    const cached = peekCache<SupabaseDocResult[]>(key);
    if (Array.isArray(cached)) return cached;
  }

  const client = getSupabaseClientOrThrow();
  const { data, error } = await client
    .from(SUPABASE_TABLE)
    .select('collection_name,id,data,created_by,created_at,updated_at')
    .eq('collection_name', cleanCol)
    .order('updated_at', { ascending: false })
    .limit(maxRows);

  if (error) {
    const msg = formatSupabaseError(error, `supabase/${cleanCol}`);
    console.error('[READ ERROR]', msg);
    throw new Error(msg);
  }

  const rows = ((data || []) as SupabaseHseRecordRow[]).map(mapRow);
  recordNetworkQuery(
    Math.max(1, rows.length),
    false,
    `supabase/${cleanCol}`,
    `select(limit ${maxRows})`,
  );

  if (useCache) {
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
  options?: { merge?: boolean },
): Promise<SupabaseDocResult> {
  const cleanCol = assertCleanName(collectionName, 'collectionName');
  const cleanId = assertCleanName(id, 'id');
  const nowIso = new Date().toISOString();
  const sanitizedPatch = (sanitizeForJsonb(data) || {}) as Record<string, unknown>;

  let finalData: Record<string, unknown> = sanitizedPatch;
  if (options?.merge) {
    try {
      const existing = await sbGetDoc(cleanCol, cleanId, {
        forceRefresh: true,
        useCache: false,
      });
      if (existing?.data) {
        finalData = { ...existing.data, ...sanitizedPatch };
      }
    } catch {
      // Proceed with patch if merge pre-read fails (e.g. strict RLS)
    }
  }

  const payload = {
    collection_name: cleanCol,
    id: cleanId,
    data: {
      ...finalData,
      updatedAt: finalData.updatedAt || nowIso,
    },
    created_by:
      createdBy !== undefined && createdBy !== null && String(createdBy).trim()
        ? String(createdBy).trim()
        : typeof finalData.createdBy === 'string' && finalData.createdBy.trim()
          ? finalData.createdBy.trim()
          : null,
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
 * Deletes a record from `public.hse_records` (Owner-only enforced by Supabase RLS).
 */
export async function sbDeleteDoc(
  collectionName: string,
  id: string,
): Promise<void> {
  const cleanCol = assertCleanName(collectionName, 'collectionName');
  const cleanId = assertCleanName(id, 'id');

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

export { USE_SUPABASE };
