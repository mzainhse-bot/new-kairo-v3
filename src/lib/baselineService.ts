import type { User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import type { DailyCountRecord } from '../types';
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
import { MIGRATED_ROOT } from './v3MigratedAdapter';
import { USE_SUPABASE } from './supabaseClient';
import { sbGetDoc, sbUpsertDoc } from './supabaseAdapter';

export const BASELINE_DOC_PATH = `${MIGRATED_ROOT}/settings/docs/baseline`;
export const BASELINE_CACHE_KEY = 'v3:settings:baseline:v1';

export interface ProjectBaselineValues {
  initialSafeManHours: number;
  /** Optional YYYY-MM-DD start date; only records strictly after this date are added on top of the baseline. */
  baselineDate: string;
  /** Optional historical LTI (Lost Time Injury) count prior to baselineDate. */
  previousLtiCount: number;
  /** Optional historical First Aid cases count prior to baselineDate. */
  previousFirstAidCount: number;
  /** Optional total historical incidents/injuries count prior to baselineDate. */
  previousIncidentsCount: number;
  /** Documentation note explaining the reference number / reason for edit. */
  note: string;
  updatedBy?: string;
  updatedByEmail?: string;
  updatedAtIso?: string;
}

export const EMPTY_BASELINE_VALUES: ProjectBaselineValues = {
  initialSafeManHours: 0,
  baselineDate: '',
  previousLtiCount: 0,
  previousFirstAidCount: 0,
  previousIncidentsCount: 0,
  note: '',
};

function clampInt(raw: unknown, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(max, Math.floor(n));
}

function normalizeIsoDate(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function parseBaselineDoc(raw: Record<string, unknown>): ProjectBaselineValues {
  let updatedAtIso = '';
  if (typeof raw.updatedAtIso === 'string') {
    updatedAtIso = raw.updatedAtIso;
  } else if (raw.updatedAt && typeof (raw.updatedAt as { toDate?: () => Date }).toDate === 'function') {
    try {
      updatedAtIso = (raw.updatedAt as { toDate: () => Date }).toDate().toISOString();
    } catch {
      updatedAtIso = '';
    }
  }
  return {
    initialSafeManHours: clampInt(raw.initialSafeManHours, 500_000_000),
    baselineDate: normalizeIsoDate(raw.baselineDate),
    previousLtiCount: clampInt(raw.previousLtiCount, 100_000),
    previousFirstAidCount: clampInt(raw.previousFirstAidCount, 100_000),
    previousIncidentsCount: clampInt(raw.previousIncidentsCount, 100_000),
    note: String(raw.note || '').trim().slice(0, 500),
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
    updatedByEmail: typeof raw.updatedByEmail === 'string' ? raw.updatedByEmail : undefined,
    updatedAtIso: updatedAtIso || undefined,
  };
}

/** Instant synchronous peek from 30-minute local cache (0 network reads). */
export function peekCachedBaselineValues(): ProjectBaselineValues | null {
  return peekCache<ProjectBaselineValues>(BASELINE_CACHE_KEY) || null;
}

/**
 * Low-read loader for `migratedLegacy/settings/docs/baseline`.
 * - 30-min localStorage cache (`CACHE_TTL.SETTINGS_MS`).
 * - 0 `onSnapshot` listeners.
 * - Never touches `rmed-c2cbd`.
 */
export async function loadBaselineValues(
  forceRefresh = false,
): Promise<ProjectBaselineValues | null> {
  try {
    const res = await cachedFetch<ProjectBaselineValues | null>(
      BASELINE_CACHE_KEY,
      CACHE_TTL.SETTINGS_MS,
      async () => {
        if (USE_SUPABASE) {
          const sbDoc = await sbGetDoc('settings', 'baseline', {
            forceRefresh,
            useCache: false,
          });
          if (!sbDoc) return null;
          return parseBaselineDoc(sbDoc.data);
        }
        const snap = await getDoc(doc(db, MIGRATED_ROOT, 'settings', 'docs', 'baseline'));
        recordNetworkQuery(1, false, `${MIGRATED_ROOT}/settings/docs/baseline`, 'getDoc');
        if (!snap.exists()) return null;
        return parseBaselineDoc(snap.data() as Record<string, unknown>);
      },
      {
        forceRefresh,
        persistLocal: true,
        isValidCache: (v) => v !== null && v !== undefined,
        shouldCache: (v) => v !== null && (USE_SUPABASE || !isQuotaCircuitOpen()),
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return res.data;
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err), 'firebase');
    }
    return peekCachedBaselineValues();
  }
}

export interface SaveBaselineInput {
  initialSafeManHours: number;
  baselineDate: string;
  previousLtiCount?: number;
  previousFirstAidCount?: number;
  previousIncidentsCount?: number;
  note?: string;
  currentUser: User;
}

/**
 * Saves Owner-configured baseline values into `migratedLegacy/settings/docs/baseline`
 * and performs an immediate Optimistic Local Update on the 30-min cache (0 extra reads).
 */
export async function saveBaselineValues(
  input: SaveBaselineInput,
): Promise<ProjectBaselineValues> {
  const safeHours = clampInt(input.initialSafeManHours, 500_000_000);
  const baselineDate = normalizeIsoDate(input.baselineDate);
  const previousLtiCount = clampInt(input.previousLtiCount, 100_000);
  const previousFirstAidCount = clampInt(input.previousFirstAidCount, 100_000);
  const previousIncidentsCount = clampInt(input.previousIncidentsCount, 100_000);
  const note = String(input.note || '').trim().slice(0, 500);
  const nowIso = new Date().toISOString();

  const saved: ProjectBaselineValues = {
    initialSafeManHours: safeHours,
    baselineDate,
    previousLtiCount,
    previousFirstAidCount,
    previousIncidentsCount,
    note,
    updatedBy: input.currentUser.uid,
    updatedByEmail: input.currentUser.email || undefined,
    updatedAtIso: nowIso,
  };

  try {
    if (USE_SUPABASE) {
      await sbUpsertDoc(
        'settings',
        'baseline',
        {
          initialSafeManHours: safeHours,
          baselineDate,
          previousLtiCount,
          previousFirstAidCount,
          previousIncidentsCount,
          note,
          updatedBy: input.currentUser.uid,
          updatedByEmail: input.currentUser.email || '',
          updatedAtIso: nowIso,
          updatedAt: nowIso,
        },
        input.currentUser.uid,
      );
      setCacheEntry(BASELINE_CACHE_KEY, saved, CACHE_TTL.SETTINGS_MS, true);
      return saved;
    }
    await setDoc(
      doc(db, MIGRATED_ROOT, 'settings', 'docs', 'baseline'),
      {
        initialSafeManHours: safeHours,
        baselineDate,
        previousLtiCount,
        previousFirstAidCount,
        previousIncidentsCount,
        note,
        updatedBy: input.currentUser.uid,
        updatedByEmail: input.currentUser.email || '',
        updatedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    // Optimistic Local Update — Dashboard & Reports update instantly with 0 extra reads
    setCacheEntry(BASELINE_CACHE_KEY, saved, CACHE_TTL.SETTINGS_MS, true);
    return saved;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, BASELINE_DOC_PATH);
  }
}

export function calcRecordSafeHours(record: DailyCountRecord, ramadanMode = false): number {
  if (!record.date) return 0;
  const dayOfWeek = new Date(`${record.date}T00:00:00`).getDay();
  const mult = ramadanMode ? 6 : dayOfWeek === 5 ? 5 : 12;
  return Math.max(0, Number(record.total) || 0) * mult;
}

export interface SafeManHoursCalculation {
  total: number;
  baselineHours: number;
  addedSinceBaseline: number;
  baselineDate: string;
  source: 'baseline' | 'published' | 'dailyCounts' | 'none';
}

/**
 * Computes total Safe Man-Hours using the official formula:
 *   Total = Initial Safe Man-Hours + Sum(daily records strictly after baselineDate)
 * Deduplicates records by `id` (or `date|company`) so hours are never double-counted.
 * If no new records exist after `baselineDate`, returns `initialSafeManHours` immediately (never 0).
 */
export function computeSafeManHoursWithBaseline(
  dailyCounts: DailyCountRecord[],
  baseline?: ProjectBaselineValues | null,
  publishedSafeManHours?: number | null,
  ramadanMode = false,
): SafeManHoursCalculation {
  const seen = new Set<string>();
  const uniqueCounts: DailyCountRecord[] = [];
  for (const c of dailyCounts) {
    const dedupKey = c.id || `${c.date || ''}|${(c.company || '').trim().toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    uniqueCounts.push(c);
  }

  const hasBaseline = Boolean(
    baseline && (baseline.initialSafeManHours > 0 || baseline.baselineDate),
  );

  if (hasBaseline && baseline) {
    const cutoff = baseline.baselineDate;
    const addedSinceBaseline = uniqueCounts.reduce((sum, c) => {
      if (cutoff && (!c.date || c.date <= cutoff)) return sum;
      return sum + calcRecordSafeHours(c, ramadanMode);
    }, 0);
    return {
      total: baseline.initialSafeManHours + addedSinceBaseline,
      baselineHours: baseline.initialSafeManHours,
      addedSinceBaseline,
      baselineDate: cutoff,
      source: 'baseline',
    };
  }

  const computedTotal = uniqueCounts.reduce(
    (sum, c) => sum + calcRecordSafeHours(c, ramadanMode),
    0,
  );
  if (typeof publishedSafeManHours === 'number' && publishedSafeManHours > 0) {
    return {
      total: publishedSafeManHours,
      baselineHours: 0,
      addedSinceBaseline: computedTotal,
      baselineDate: '',
      source: 'published',
    };
  }
  return {
    total: computedTotal,
    baselineHours: 0,
    addedSinceBaseline: computedTotal,
    baselineDate: '',
    source: computedTotal > 0 ? 'dailyCounts' : 'none',
  };
}
