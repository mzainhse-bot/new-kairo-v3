/**
 * Firestore Read Optimizer & Quota Safety Layer (New Kairo V3)
 * - Controlled TTL memory + sessionStorage caching with in-flight deduplication
 * - Quota circuit breaker (stops immediately on HTTP 429 / resource-exhausted; ZERO auto-retries)
 * - Ref-counted onSnapshot listener registry (prevents duplicate listeners & leaks)
 * - Lightweight read telemetry counters for controlled before/after testing
 */

export const CACHE_TTL = {
  DASHBOARD_SUMMARY_MS: 5 * 60 * 1000, // 5 min for aggregated counts
  COLLECTION_PAGE_MS: 2 * 60 * 1000, // 2 min for paginated list pages
  WORKER_PROFILE_MS: 60 * 1000, // 1 min for individual QR/worker profile
  SETTINGS_MS: 10 * 60 * 1000, // 10 min for static QR settings
  PERMITS_BY_DATE_MS: 2 * 60 * 1000, // 2 min for date-scoped permits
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

const STORAGE_PREFIX = 'rmed_ro_cache_v1:';
const QUOTA_FLAG_KEY = 'rmed_ro_quota_tripped_v1';

// Restore session-level quota breaker flag so page refreshes inside the same tab
// do not immediately re-hit a quota-exhausted database.
try {
  if (typeof sessionStorage !== 'undefined') {
    const raw = sessionStorage.getItem(QUOTA_FLAG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { reason?: string; at?: number };
      quotaTripped = true;
      quotaReason = parsed.reason || 'Quota exceeded (HTTP 429)';
      quotaTrippedAt = parsed.at || Date.now();
    }
  }
} catch {
  // Ignore sessionStorage restrictions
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
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(QUOTA_FLAG_KEY, JSON.stringify({ reason: quotaReason, at: quotaTrippedAt }));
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

function readFromSession<T>(key: string): CacheEntry<T> | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (!parsed || typeof parsed.expiresAt !== 'number') return null;
    if (Date.now() > parsed.expiresAt) {
      sessionStorage.removeItem(STORAGE_PREFIX + key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeToSession<T>(key: string, entry: CacheEntry<T>): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // Ignore quota/storage errors on large payloads
  }
}

export function invalidateCache(keyPrefix?: string): void {
  if (!keyPrefix) {
    memoryCache.clear();
    try {
      if (typeof sessionStorage !== 'undefined') {
        for (let i = sessionStorage.length - 1; i >= 0; i--) {
          const k = sessionStorage.key(i);
          if (k && k.startsWith(STORAGE_PREFIX)) sessionStorage.removeItem(k);
        }
      }
    } catch {
      // Ignore
    }
    return;
  }

  for (const k of memoryCache.keys()) {
    if (k.startsWith(keyPrefix)) memoryCache.delete(k);
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(STORAGE_PREFIX + keyPrefix)) sessionStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore
  }
}

/**
 * Controlled TTL cache with in-flight deduplication and quota breaker protection.
 * Note: does NOT persist objects containing non-serializable Firestore DocumentSnapshots
 * unless `persistSession: true` is explicitly passed.
 */
export async function cachedFetch<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  options?: { forceRefresh?: boolean; persistSession?: boolean },
): Promise<CachedResult<T>> {
  const now = Date.now();

  if (!options?.forceRefresh) {
    const mem = memoryCache.get(key) as CacheEntry<T> | undefined;
    if (mem && now < mem.expiresAt) {
      metrics.cacheHits += 1;
      return { data: mem.value, source: 'cache', fetchedAt: mem.fetchedAt, expiresAt: mem.expiresAt };
    }
    if (options?.persistSession) {
      const stored = readFromSession<T>(key);
      if (stored) {
        memoryCache.set(key, stored);
        metrics.cacheHits += 1;
        return { data: stored.value, source: 'cache', fetchedAt: stored.fetchedAt, expiresAt: stored.expiresAt };
      }
    }
  }

  // Deduplicate concurrent identical network calls
  const existing = inFlightRequests.get(key) as Promise<CachedResult<T>> | undefined;
  if (existing) {
    metrics.inFlightDeduped += 1;
    return existing;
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
      if (options?.persistSession) {
        writeToSession(key, entry);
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
