/**
 * Firestore Read Optimizer & Quota Safety Layer (New Kairo V3)
 * - Controlled TTL memory + sessionStorage caching with in-flight deduplication
 * - Quota circuit breaker (stops immediately on HTTP 429 / resource-exhausted; ZERO auto-retries)
 * - Ref-counted onSnapshot listener registry (prevents duplicate listeners & leaks)
 * - Lightweight read telemetry counters for controlled before/after testing
 */

import { USE_SUPABASE } from './supabaseClient';

const SIXTY_MIN_MS = 60 * 60 * 1000;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

export const CACHE_TTL = {
  DASHBOARD_SUMMARY_MS: SIX_HOURS_MS, // 6 hours for aggregated counts
  COLLECTION_PAGE_MS: SIX_HOURS_MS, // 6 hours for dashboard/collection snapshots
  WORKER_PROFILE_MS: SIX_HOURS_MS, // 6 hours for individual QR/worker profile
  SETTINGS_MS: SIX_HOURS_MS, // 6 hours for static QR/public/baseline settings
  SNAPSHOT_MS: SIX_HOURS_MS, // 6 hours for compact single-document Snapshot
  PERMITS_BY_DATE_MS: SIX_HOURS_MS, // 6 hours for date-scoped permits
  USERS_ROLES_MS: SIX_HOURS_MS, // 6 hours for Users & Roles list
  LEADERBOARD_MS: SIX_HOURS_MS, // 6 hours for Users Leaderboard
  ACTIVITY_TODAY_MS: SIX_HOURS_MS, // 6 hours for Supervisors Today Activity Log
} as const;

export const QUOTA_EXCEEDED_MESSAGE_AR =
  'تم استهلاك حصة القراءة اليومية لـ Firebase — حاول بعد تجدد الحصة';

export class QuotaExceededError extends Error {
  readonly isQuotaExceeded = true;
  constructor(message?: string) {
    super(message || QUOTA_EXCEEDED_MESSAGE_AR);
    this.name = 'QuotaExceededError';
  }
}

export const DEFAULT_TABLE_PAGE_SIZE = 15;

export const PAGE_SIZES = {
  WORKERS: 15,
  RECORDS: 15,
  PERMITS: 15,
  PORTAL_ENTRIES: 15,
  DAILY_COUNTS: 15,
  INVENTORY: 15,
  LEGACY_PROBE: 3,
} as const;

interface CacheEntry<T> {
  value: T;
  fetchedAt: number;
  expiresAt: number;
}

export interface CachedResult<T> {
  data: T;
  source: 'cache' | 'network';
  fetchedAt: number;
  expiresAt: number;
}

export interface ReadMetricsSnapshot {
  networkQueries: number;
  documentsRead: number;
  cacheHits: number;
  inFlightDeduped: number;
  aggregationQueries: number;
  activeListeners: number;
  peakListeners: number;
  duplicateListenersPrevented: number;
  listenerUnsubscribes: number;
  quotaBlockedCalls: number;
  quotaTripped: boolean;
  quotaReason: string | null;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();

const metrics = {
  networkQueries: 0,
  documentsRead: 0,
  cacheHits: 0,
  inFlightDeduped: 0,
  aggregationQueries: 0,
  activeListeners: 0,
  peakListeners: 0,
  duplicateListenersPrevented: 0,
  listenerUnsubscribes: 0,
  quotaBlockedCalls: 0,
};

let quotaTripped = false;
let quotaReason: string | null = null;
let quotaTrippedAt: number | null = null;

const STORAGE_PREFIX = 'rmed_ro_cache_v2:';
const QUOTA_FLAG_KEY = 'rmed_ro_quota_tripped_v1';
const CACHE_RESET_MARKER_KEY = 'rmed_cache_reset_v3_done';

const QUOTA_COOLDOWN_MS = 30 * 60 * 1000; // 30-min cooldown after real HTTP 429

// Restore recent real 429 cooldown across refreshes so F5 cannot re-hammer an exhausted DB.
// Automatically expires after 30 minutes (never freezes reads permanently).
try {
  if (typeof localStorage !== 'undefined') {
    const rawQuota = localStorage.getItem(QUOTA_FLAG_KEY);
    if (rawQuota) {
      if (USE_SUPABASE) {
        localStorage.removeItem(QUOTA_FLAG_KEY);
      } else {
        const parsed = JSON.parse(rawQuota) as { at?: number; reason?: string };
        if (parsed?.at && Date.now() - parsed.at < QUOTA_COOLDOWN_MS) {
          quotaTripped = true;
          quotaTrippedAt = parsed.at;
          quotaReason = typeof parsed.reason === 'string' ? parsed.reason : 'Quota exceeded';
        } else {
          localStorage.removeItem(QUOTA_FLAG_KEY);
        }
      }
    }
    if (!localStorage.getItem(CACHE_RESET_MARKER_KEY)) {
      const stalePrefixes = [
        'dashboard:initialSnapshot:v3',
        'dashboard:summaryCounts:v3',
        'v3:migratedBundle:',
        'v3:migPage:',
        'v3:migModule:',
        'v3:migRecords:',
        'v3:migratedUsers:',
        'permits:date:',
        'qr:',
        'portalEntry:',
      ];
      const purgeStore = (store: Storage | undefined) => {
        if (!store) return;
        for (let i = store.length - 1; i >= 0; i--) {
          const k = store.key(i);
          if (!k || !k.startsWith(STORAGE_PREFIX)) continue;
          const inner = k.slice(STORAGE_PREFIX.length);
          if (stalePrefixes.some((p) => inner.startsWith(p))) {
            store.removeItem(k);
          }
        }
      };
      purgeStore(localStorage);
      purgeStore(typeof sessionStorage !== 'undefined' ? sessionStorage : undefined);
      localStorage.setItem(CACHE_RESET_MARKER_KEY, String(Date.now()));
    }
  }
} catch {
  // Ignore storage restrictions
}

export function isQuotaError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error || '');
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const combined = `${code} ${raw}`.toLowerCase();
  return (
    combined.includes('resource-exhausted') ||
    combined.includes('quota exceeded') ||
    combined.includes('free daily') ||
    combined.includes('429')
  );
}

export function isSessionQuotaExceeded(): boolean {
  return quotaTripped;
}

export function isQuotaCircuitOpen(): boolean {
  if (quotaTripped && quotaTrippedAt && Date.now() - quotaTrippedAt >= QUOTA_COOLDOWN_MS) {
    quotaTripped = false;
    quotaReason = null;
    quotaTrippedAt = null;
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(QUOTA_FLAG_KEY);
    } catch {
      // Ignore storage error
    }
  }
  return quotaTripped;
}

export function getQuotaTripInfo(): { tripped: boolean; reason: string | null; at: number | null } {
  return { tripped: isQuotaCircuitOpen(), reason: quotaReason, at: quotaTrippedAt };
}

export function tripQuotaCircuit(
  reason: string,
  sourceBackend?: 'firebase' | 'supabase',
): void {
  const effectiveBackend = sourceBackend ?? (USE_SUPABASE ? 'supabase' : 'firebase');
  if (effectiveBackend !== 'firebase') {
    return;
  }
  quotaTripped = true;
  quotaReason = reason.slice(0, 200);
  quotaTrippedAt = Date.now();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        QUOTA_FLAG_KEY,
        JSON.stringify({ at: quotaTrippedAt, reason: quotaReason }),
      );
    }
  } catch {
    // Ignore storage restriction
  }
  if (typeof console !== 'undefined') {
    console.warn('[RMED V3] Quota cooldown activated for 30 min after HTTP 429:', quotaReason);
  }
}

export function resetQuotaCircuitManually(): void {
  quotaTripped = false;
  quotaReason = null;
  quotaTrippedAt = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(QUOTA_FLAG_KEY);
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(QUOTA_FLAG_KEY);
    }
  } catch {
    // Ignore storage error
  }
}

export function assertQuotaAvailable(contextLabel: string): void {
  if (quotaTripped) {
    metrics.quotaBlockedCalls += 1;
    throw new QuotaExceededError(`${QUOTA_EXCEEDED_MESSAGE_AR} (${contextLabel})`);
  }
}

export function logReadCount(collectionLabel: string, docCount: number, op?: string): void {
  if (typeof console !== 'undefined' && typeof console.log === 'function') {
    const suffix = op ? ` | Op: ${op}` : '';
    console.log(`[READ COUNT] Collection: ${collectionLabel} | Docs: ${Math.max(0, docCount)}${suffix}`);
  }
}

export function recordNetworkQuery(
  docCount: number,
  isAggregation = false,
  collectionLabel?: string,
  op?: string,
): void {
  metrics.networkQueries += 1;
  metrics.documentsRead += Math.max(0, docCount);
  if (isAggregation) metrics.aggregationQueries += 1;
  if (collectionLabel) {
    logReadCount(collectionLabel, docCount, op || (isAggregation ? 'getCountFromServer' : 'read'));
  }
}

export function getReadMetrics(): ReadMetricsSnapshot {
  return {
    ...metrics,
    quotaTripped,
    quotaReason,
  };
}

export function resetReadMetrics(): void {
  metrics.networkQueries = 0;
  metrics.documentsRead = 0;
  metrics.cacheHits = 0;
  metrics.inFlightDeduped = 0;
  metrics.aggregationQueries = 0;
  metrics.duplicateListenersPrevented = 0;
  metrics.listenerUnsubscribes = 0;
  metrics.quotaBlockedCalls = 0;
}

function readFromStorage<T>(storage: Storage | undefined, key: string): CacheEntry<T> | null {
  try {
    if (!storage) return null;
    const raw = storage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (!parsed || typeof parsed.expiresAt !== 'number') return null;
    if (Date.now() > parsed.expiresAt) {
      storage.removeItem(STORAGE_PREFIX + key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeToStorage<T>(storage: Storage | undefined, key: string, entry: CacheEntry<T>): void {
  try {
    if (!storage) return;
    storage.setItem(STORAGE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // Ignore quota/storage errors on large payloads
  }
}

function clearStorageByPrefix(storage: Storage | undefined, keyPrefix?: string): void {
  try {
    if (!storage) return;
    const targetPrefix = keyPrefix ? STORAGE_PREFIX + keyPrefix : STORAGE_PREFIX;
    for (let i = storage.length - 1; i >= 0; i--) {
      const k = storage.key(i);
      if (k && k.startsWith(targetPrefix)) storage.removeItem(k);
    }
  } catch {
    // Ignore
  }
}

export function invalidateCache(keyPrefix?: string): void {
  if (!keyPrefix) {
    memoryCache.clear();
  } else {
    for (const k of memoryCache.keys()) {
      if (k.startsWith(keyPrefix)) memoryCache.delete(k);
    }
  }
  clearStorageByPrefix(typeof sessionStorage !== 'undefined' ? sessionStorage : undefined, keyPrefix);
  clearStorageByPrefix(typeof localStorage !== 'undefined' ? localStorage : undefined, keyPrefix);
}

/**
 * Optimistic Local Update helper: mutates an existing memory + localStorage
 * cache entry immediately after a successful C/U/D operation without triggering
 * a full collection re-read.
 */
export function updateCacheEntry<T>(
  key: string,
  updater: (current: T) => T,
  ttlMs: number = SIX_HOURS_MS,
  persistLocal = true,
): boolean {
  const lStore = typeof localStorage !== 'undefined' ? localStorage : undefined;
  let existing = memoryCache.get(key) as CacheEntry<T> | undefined;
  if (!existing && persistLocal) {
    const stored = readFromStorage<T>(lStore, key);
    if (stored) existing = stored;
  }
  if (!existing) return false;
  const nextValue = updater(existing.value);
  const nextEntry: CacheEntry<T> = {
    value: nextValue,
    fetchedAt: Date.now(),
    expiresAt: Date.now() + ttlMs,
  };
  memoryCache.set(key, nextEntry);
  if (persistLocal) {
    writeToStorage(lStore, key, nextEntry);
  }
  return true;
}

/**
 * Directly writes a value into memory + optional localStorage cache with TTL.
 */
export function setCacheEntry<T>(
  key: string,
  value: T,
  ttlMs: number = SIX_HOURS_MS,
  persistLocal = true,
): void {
  const now = Date.now();
  const entry: CacheEntry<T> = {
    value,
    fetchedAt: now,
    expiresAt: now + ttlMs,
  };
  memoryCache.set(key, entry);
  if (persistLocal && typeof localStorage !== 'undefined') {
    writeToStorage(localStorage, key, entry);
  }
}

/**
 * Reads a cached value from memory or localStorage without hitting the network.
 */
export function peekCache<T>(key: string): T | null {
  const mem = memoryCache.get(key) as CacheEntry<T> | undefined;
  if (mem && Date.now() < mem.expiresAt) return mem.value;
  if (typeof localStorage !== 'undefined') {
    const stored = readFromStorage<T>(localStorage, key);
    if (stored) {
      memoryCache.set(key, stored);
      return stored.value;
    }
  }
  return null;
}

/**
 * Returns cached entry from memory or localStorage even if TTL expired,
 * enabling 0ms Stale-While-Revalidate rendering while refreshing in the background.
 */
export function peekCacheStale<T>(key: string): { value: T; fetchedAt: number; isStale: boolean } | null {
  const mem = memoryCache.get(key) as CacheEntry<T> | undefined;
  if (mem && mem.value !== undefined) {
    return {
      value: mem.value,
      fetchedAt: mem.fetchedAt,
      isStale: Date.now() >= mem.expiresAt,
    };
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CacheEntry<T>;
      if (!parsed || parsed.value === undefined) return null;
      return {
        value: parsed.value,
        fetchedAt: typeof parsed.fetchedAt === 'number' ? parsed.fetchedAt : Date.now(),
        isStale: typeof parsed.expiresAt !== 'number' || Date.now() >= parsed.expiresAt,
      };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Controlled TTL cache (memory + optional localStorage / sessionStorage)
 * with in-flight deduplication and quota breaker protection.
 */
export async function cachedFetch<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  options?: {
    forceRefresh?: boolean;
    persistSession?: boolean;
    persistLocal?: boolean;
    isValidCache?: (value: T) => boolean;
    shouldCache?: (value: T) => boolean;
    sourceBackend?: 'firebase' | 'supabase';
  },
): Promise<CachedResult<T>> {
  const now = Date.now();
  const sStore = typeof sessionStorage !== 'undefined' ? sessionStorage : undefined;
  const lStore = typeof localStorage !== 'undefined' ? localStorage : undefined;

  const isEntryValid = (value: T): boolean => {
    if (!options?.isValidCache) return true;
    try {
      return options.isValidCache(value);
    } catch {
      return false;
    }
  };

  if (!options?.forceRefresh) {
    const mem = memoryCache.get(key) as CacheEntry<T> | undefined;
    if (mem && now < mem.expiresAt) {
      if (isEntryValid(mem.value)) {
        metrics.cacheHits += 1;
        return { data: mem.value, source: 'cache', fetchedAt: mem.fetchedAt, expiresAt: mem.expiresAt };
      }
      memoryCache.delete(key);
    }
    if (options?.persistLocal) {
      const storedLocal = readFromStorage<T>(lStore, key);
      if (storedLocal) {
        if (isEntryValid(storedLocal.value)) {
          memoryCache.set(key, storedLocal);
          metrics.cacheHits += 1;
          return { data: storedLocal.value, source: 'cache', fetchedAt: storedLocal.fetchedAt, expiresAt: storedLocal.expiresAt };
        }
        try {
          lStore?.removeItem(STORAGE_PREFIX + key);
        } catch {
          // Ignore storage restrictions
        }
      }
    }
    if (options?.persistSession) {
      const storedSession = readFromStorage<T>(sStore, key);
      if (storedSession) {
        if (isEntryValid(storedSession.value)) {
          memoryCache.set(key, storedSession);
          metrics.cacheHits += 1;
          return { data: storedSession.value, source: 'cache', fetchedAt: storedSession.fetchedAt, expiresAt: storedSession.expiresAt };
        }
        try {
          sStore?.removeItem(STORAGE_PREFIX + key);
        } catch {
          // Ignore storage restrictions
        }
      }
    }
  }

  // Deduplicate concurrent identical network calls
  const existing = inFlightRequests.get(key) as Promise<CachedResult<T>> | undefined;
  if (existing) {
    metrics.inFlightDeduped += 1;
    return existing;
  }

  const promise = (async (): Promise<CachedResult<T>> => {
    try {
      const data = await fetcher();
      const fetchedAt = Date.now();
      const expiresAt = fetchedAt + ttlMs;
      const allowCache = options?.shouldCache ? options.shouldCache(data) : true;
      if (allowCache) {
        const entry: CacheEntry<T> = { value: data, fetchedAt, expiresAt };
        memoryCache.set(key, entry);
        if (options?.persistLocal) {
          writeToStorage(lStore, key, entry);
        } else if (options?.persistSession) {
          writeToStorage(sStore, key, entry);
        }
      }
      return { data, source: 'network', fetchedAt, expiresAt };
    } catch (error) {
      if (isQuotaError(error) && (!USE_SUPABASE || options?.sourceBackend === 'firebase')) {
        tripQuotaCircuit(
          error instanceof Error ? error.message : String(error),
          options?.sourceBackend || 'firebase',
        );
      }
      throw error;
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
}

interface ManagedListener<T> {
  key: string;
  stopRaw: () => void;
  callbacks: Set<{ onData: (data: T) => void; onError?: (err: unknown) => void }>;
  lastValue?: T;
  hasValue: boolean;
}

const activeListenerRegistry = new Map<string, ManagedListener<unknown>>();

export function getActiveListenerKeys(): string[] {
  return Array.from(activeListenerRegistry.keys());
}

/**
 * Ref-counted deduplicated onSnapshot registry.
 * - Guarantees at most ONE live Firestore listener per logical key.
 * - Delivers cached lastValue immediately to late subscribers (0 extra reads).
 * - Automatically unsubscribes the underlying Firestore listener when refCount reaches 0.
 * - Immediately tears down and trips the quota circuit on HTTP 429 / resource-exhausted.
 */
export function acquireDedupedListener<T>(
  key: string,
  startFirestoreListener: (
    emitData: (data: T) => void,
    emitError: (err: unknown) => void,
  ) => () => void,
  onData: (data: T) => void,
  onError?: (err: unknown) => void,
): () => void {
  if (quotaTripped) {
    metrics.quotaBlockedCalls += 1;
    onError?.(new Error(`Quota circuit open for ${key}: ${quotaReason || 'Quota exceeded'}`));
    return () => {};
  }

  const consumer = { onData, onError };
  const existing = activeListenerRegistry.get(key) as ManagedListener<T> | undefined;

  if (existing) {
    metrics.duplicateListenersPrevented += 1;
    existing.callbacks.add(consumer);
    if (existing.hasValue && existing.lastValue !== undefined) {
      onData(existing.lastValue);
    }
    return () => releaseConsumer(key, consumer);
  }

  const entry: ManagedListener<T> = {
    key,
    stopRaw: () => {},
    callbacks: new Set([consumer]),
    hasValue: false,
  };
  activeListenerRegistry.set(key, entry as ManagedListener<unknown>);
  metrics.activeListeners = activeListenerRegistry.size;
  if (metrics.activeListeners > metrics.peakListeners) {
    metrics.peakListeners = metrics.activeListeners;
  }

  const stopRaw = startFirestoreListener(
    (data: T) => {
      entry.lastValue = data;
      entry.hasValue = true;
      metrics.documentsRead += 1;
      for (const cb of entry.callbacks) {
        cb.onData(data);
      }
    },
    (err: unknown) => {
      if (isQuotaError(err)) {
        if (!USE_SUPABASE) {
          tripQuotaCircuit(err instanceof Error ? err.message : String(err), 'firebase');
        }
        // Tear down immediately so Firebase SDK stops retrying on quota exhaustion
        teardownListener(key);
      }
      for (const cb of entry.callbacks) {
        cb.onError?.(err);
      }
    },
  );
  entry.stopRaw = stopRaw;

  return () => releaseConsumer(key, consumer);
}

function releaseConsumer<T>(
  key: string,
  consumer: { onData: (data: T) => void; onError?: (err: unknown) => void },
): void {
  const entry = activeListenerRegistry.get(key) as ManagedListener<T> | undefined;
  if (!entry) return;
  entry.callbacks.delete(consumer);
  if (entry.callbacks.size === 0) {
    teardownListener(key);
  }
}

function teardownListener(key: string): void {
  const entry = activeListenerRegistry.get(key);
  if (!entry) return;
  activeListenerRegistry.delete(key);
  try {
    entry.stopRaw();
  } catch {
    // Ignore teardown errors
  }
  metrics.listenerUnsubscribes += 1;
  metrics.activeListeners = activeListenerRegistry.size;
}

// ============================================================================
// Unified Legacy & Migrated Data Normalizer (Safe Defaults + Auto Hours)
// ============================================================================

export type UnifiedArabicStatus = 'مفتوح' | 'مغلق';

const CLOSED_STATUS_TOKENS = [
  'closed',
  'close',
  'done',
  'completed',
  'complete',
  'resolved',
  'finished',
  'dismantled',
  'cancelled',
  'canceled',
  'archived',
  'مغلق',
  'مغلقة',
  'تم الإغلاق',
  'تم الاغلاق',
  'مكتمل',
  'مكتملة',
  'منتهي',
  'منتهية',
  'تم الحل',
  'مسدود',
  'ملغي',
  'تم الفك',
];

/**
 * Unifies any legacy/migrated status string into Arabic 'مفتوح' or 'مغلق'.
 */
export function normalizeLegacyStatus(rawStatus: unknown): UnifiedArabicStatus {
  const s = String(rawStatus ?? '').trim().toLowerCase();
  if (!s) return 'مفتوح';
  for (const token of CLOSED_STATUS_TOKENS) {
    if (s === token || s.includes(token)) return 'مغلق';
  }
  return 'مفتوح';
}

function toSafeFiniteNumber(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(String(val ?? '').trim());
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * Computes Weekly Lecture total hours safely: attendeesCount * 0.5
 * whenever `totalHours` is missing or invalid in legacy records.
 */
export function computeWeeklyTotalHours(raw: {
  totalHours?: unknown;
  attendeesCount?: unknown;
  attendance?: unknown;
  quantity?: unknown;
  attendees?: unknown;
}): number {
  const explicit = toSafeFiniteNumber(raw.totalHours, 0);
  if (explicit > 0) return Number(explicit.toFixed(2));
  const listCount = Array.isArray(raw.attendees) ? raw.attendees.length : 0;
  const count =
    listCount ||
    toSafeFiniteNumber(raw.attendeesCount, 0) ||
    toSafeFiniteNumber(raw.attendance, 0) ||
    toSafeFiniteNumber(raw.quantity, 0);
  return Number((count * 0.5).toFixed(2));
}

/**
 * Computes Training total hours safely: traineesCount * durationHours
 * whenever `totalTrainingHours` / `totalHours` is missing or invalid in legacy records.
 */
export function computeTrainingTotalHours(raw: {
  totalHours?: unknown;
  totalTrainingHours?: unknown;
  traineesCount?: unknown;
  trainees?: unknown;
  quantity?: unknown;
  durationHours?: unknown;
}): number {
  const explicit =
    toSafeFiniteNumber(raw.totalTrainingHours, 0) ||
    toSafeFiniteNumber(raw.totalHours, 0);
  if (explicit > 0) return Number(explicit.toFixed(2));
  const listCount = Array.isArray(raw.trainees) ? raw.trainees.length : 0;
  const count =
    listCount ||
    toSafeFiniteNumber(raw.traineesCount, 0) ||
    toSafeFiniteNumber(raw.quantity, 0);
  const duration = toSafeFiniteNumber(raw.durationHours, 1) || 1;
  return Number((count * duration).toFixed(2));
}

export interface NormalizedLegacyMeta {
  unifiedStatus: UnifiedArabicStatus;
  totalHours: number;
  totalTrainingHours: number;
  beforeImages: string[];
  afterImages: string[];
  injuryImages: string[];
  accidentImages: string[];
  idCardFrontImage: string;
  closeDate: string;
  isFatality: boolean;
}

function toSafeImageArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .filter((s) => /^https?:\/\//i.test(s) || /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(s));
}

/**
 * Applies safe optional defaults, unified Arabic status, and automatic hours calculations
 * to any legacy or migrated record so missing new fields can never crash the UI.
 */
export function normalizeLegacyRecord<T extends Record<string, unknown>>(
  raw: T,
  moduleHint?: string,
): T & { _normalized: NormalizedLegacyMeta } {
  const unifiedStatus = normalizeLegacyStatus(raw?.status ?? raw?.state ?? raw?.condition);
  const mod = String(moduleHint || raw?.module || '').toLowerCase();
  const classificationStr = String(raw?.classification ?? raw?.severity ?? raw?.class ?? '').toLowerCase();
  const isFatality =
    Boolean(raw?.isFatality || raw?.fatality) ||
    classificationStr.includes('fatality') ||
    classificationStr.includes('وفاة');

  const idCardRaw = typeof raw?.idCardFrontImage === 'string' ? raw.idCardFrontImage.trim() : '';
  const idCardFrontImage =
    idCardRaw && (/^https?:\/\//i.test(idCardRaw) || /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(idCardRaw))
      ? idCardRaw
      : '';

  const closeDateRaw = raw?.closeDate ?? raw?.closedDate ?? raw?.closedAt ?? raw?.actualClosureDate;
  const closeDate = typeof closeDateRaw === 'string' ? closeDateRaw.trim().slice(0, 10) : '';

  const totalHours = mod.includes('weekly') || mod.includes('lecture')
    ? computeWeeklyTotalHours(raw)
    : toSafeFiniteNumber(raw?.totalHours, 0);

  const totalTrainingHours = mod.includes('train') || mod.includes('induction')
    ? computeTrainingTotalHours(raw)
    : toSafeFiniteNumber(raw?.totalTrainingHours ?? raw?.totalHours, 0);

  return {
    ...raw,
    _normalized: {
      unifiedStatus,
      totalHours,
      totalTrainingHours,
      beforeImages: toSafeImageArray(raw?.beforeImages),
      afterImages: toSafeImageArray(raw?.afterImages),
      injuryImages: toSafeImageArray(raw?.injuryImages),
      accidentImages: toSafeImageArray(raw?.accidentImages),
      idCardFrontImage,
      closeDate,
      isFatality,
    },
  };
}

/**
 * Shared Canvas image compressor (strict cap: maxWidth <= 1200px, quality <= 0.7).
 */
export async function compressImageCanvas(
  file: File,
  maxWidth = 1200,
  quality = 0.7,
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('الملف المختار ليس صورة صالحة.');
  }
  const safeMaxWidth = Math.min(1200, Math.max(120, maxWidth));
  const safeQuality = Math.min(0.7, Math.max(0.2, quality));
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذّر قراءة ملف الصورة.'));
      el.src = objectUrl;
    });
    const srcW = img.naturalWidth || img.width || 1;
    const srcH = img.naturalHeight || img.height || 1;
    const scale = Math.min(1, safeMaxWidth / srcW);
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('المتصفح لا يدعم ضغط الصور.');
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', safeQuality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
