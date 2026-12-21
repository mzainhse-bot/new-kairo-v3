/**
 * Firestore Read Optimizer & Quota Safety Layer (New Kairo V3)
 * - Controlled TTL memory + sessionStorage caching with in-flight deduplication
 * - Quota circuit breaker (stops immediately on HTTP 429 / resource-exhausted; ZERO auto-retries)
 * - Ref-counted onSnapshot listener registry (prevents duplicate listeners & leaks)
 * - Lightweight read telemetry counters for controlled before/after testing
 */

const THIRTY_MIN_MS = 30 * 60 * 1000;

export const CACHE_TTL = {
  DASHBOARD_SUMMARY_MS: THIRTY_MIN_MS, // 30 min for aggregated counts
  COLLECTION_PAGE_MS: THIRTY_MIN_MS, // 30 min for dashboard/collection snapshots
  WORKER_PROFILE_MS: 5 * 60 * 1000, // 5 min for individual QR/worker profile
  SETTINGS_MS: THIRTY_MIN_MS, // 30 min for static QR settings
  PERMITS_BY_DATE_MS: THIRTY_MIN_MS, // 30 min for date-scoped permits
  USERS_ROLES_MS: THIRTY_MIN_MS, // 30 min for Users & Roles list
  LEADERBOARD_MS: THIRTY_MIN_MS, // 30 min for Users Leaderboard
  ACTIVITY_TODAY_MS: THIRTY_MIN_MS, // 30 min for Supervisors Today Activity Log
} as const;

export const PAGE_SIZES = {
  WORKERS: 25,
  RECORDS: 25,
  PERMITS: 40,
  PORTAL_ENTRIES: 30,
  DAILY_COUNTS: 30,
  INVENTORY: 40,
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
const QUOTA_BREAKER_TTL_MS = 30 * 60 * 1000;

// Restore quota breaker flag (sessionStorage or localStorage, auto-expiring after 30 min)
// so page refreshes do not immediately re-hammer a quota-exhausted database.
try {
  const raw =
    (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(QUOTA_FLAG_KEY) : null) ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem(QUOTA_FLAG_KEY) : null);
  if (raw) {
    const parsed = JSON.parse(raw) as { reason?: string; at?: number };
    const at = typeof parsed.at === 'number' ? parsed.at : 0;
    if (at && Date.now() - at < QUOTA_BREAKER_TTL_MS) {
      quotaTripped = true;
      quotaReason = parsed.reason || 'Quota exceeded (HTTP 429)';
      quotaTrippedAt = at;
    } else {
      if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(QUOTA_FLAG_KEY);
      if (typeof localStorage !== 'undefined') localStorage.removeItem(QUOTA_FLAG_KEY);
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

export function isQuotaCircuitOpen(): boolean {
  return quotaTripped;
}

export function getQuotaTripInfo(): { tripped: boolean; reason: string | null; at: number | null } {
  return { tripped: quotaTripped, reason: quotaReason, at: quotaTrippedAt };
}

export function tripQuotaCircuit(reason: string): void {
  quotaTripped = true;
  quotaReason = reason.slice(0, 200);
  quotaTrippedAt = Date.now();
  const payload = JSON.stringify({ reason: quotaReason, at: quotaTrippedAt });
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(QUOTA_FLAG_KEY, payload);
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(QUOTA_FLAG_KEY, payload);
    }
  } catch {
    // Ignore storage error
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
    throw new Error(
      `تم إيقاف القراءة مؤقتاً لحماية الحصة (${contextLabel}): ${quotaReason || 'Quota exceeded (HTTP 429)'}. لا يوجد إعادة محاولة تلقائية.`,
    );
  }
}

export function recordNetworkQuery(docCount: number, isAggregation = false): void {
  metrics.networkQueries += 1;
  metrics.documentsRead += Math.max(0, docCount);
  if (isAggregation) metrics.aggregationQueries += 1;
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
 * Controlled TTL cache (memory + optional localStorage / sessionStorage)
 * with in-flight deduplication and quota breaker protection.
 */
export async function cachedFetch<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  options?: { forceRefresh?: boolean; persistSession?: boolean; persistLocal?: boolean },
): Promise<CachedResult<T>> {
  const now = Date.now();
  const sStore = typeof sessionStorage !== 'undefined' ? sessionStorage : undefined;
  const lStore = typeof localStorage !== 'undefined' ? localStorage : undefined;

  if (!options?.forceRefresh) {
    const mem = memoryCache.get(key) as CacheEntry<T> | undefined;
    if (mem && now < mem.expiresAt) {
      metrics.cacheHits += 1;
      return { data: mem.value, source: 'cache', fetchedAt: mem.fetchedAt, expiresAt: mem.expiresAt };
    }
    if (options?.persistLocal) {
      const storedLocal = readFromStorage<T>(lStore, key);
      if (storedLocal) {
        memoryCache.set(key, storedLocal);
        metrics.cacheHits += 1;
        return { data: storedLocal.value, source: 'cache', fetchedAt: storedLocal.fetchedAt, expiresAt: storedLocal.expiresAt };
      }
    }
    if (options?.persistSession) {
      const storedSession = readFromStorage<T>(sStore, key);
      if (storedSession) {
        memoryCache.set(key, storedSession);
        metrics.cacheHits += 1;
        return { data: storedSession.value, source: 'cache', fetchedAt: storedSession.fetchedAt, expiresAt: storedSession.expiresAt };
      }
    }
  }

  // Deduplicate concurrent identical network calls
  const existing = inFlightRequests.get(key) as Promise<CachedResult<T>> | undefined;
  if (existing) {
    metrics.inFlightDeduped += 1;
    return existing;
  }

  // On quota circuit open: fall back to stale local/memory cache if available before failing
  if (quotaTripped) {
    const staleMem = memoryCache.get(key) as CacheEntry<T> | undefined;
    if (staleMem) {
      metrics.cacheHits += 1;
      return { data: staleMem.value, source: 'cache', fetchedAt: staleMem.fetchedAt, expiresAt: staleMem.expiresAt };
    }
  }
  assertQuotaAvailable(key);

  const promise = (async (): Promise<CachedResult<T>> => {
    try {
      const data = await fetcher();
      const entry: CacheEntry<T> = {
        value: data,
        fetchedAt: Date.now(),
        expiresAt: Date.now() + ttlMs,
      };
      memoryCache.set(key, entry);
      if (options?.persistLocal) {
        writeToStorage(lStore, key, entry);
      } else if (options?.persistSession) {
        writeToStorage(sStore, key, entry);
      }
      return { data, source: 'network', fetchedAt: entry.fetchedAt, expiresAt: entry.expiresAt };
    } catch (error) {
      if (isQuotaError(error)) {
        tripQuotaCircuit(error instanceof Error ? error.message : String(error));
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
        tripQuotaCircuit(err instanceof Error ? err.message : String(err));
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
