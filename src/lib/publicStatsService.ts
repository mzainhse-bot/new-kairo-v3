import { doc, getDoc, serverTimestamp, setDoc, type Timestamp } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import { isQuotaError, recordNetworkQuery, tripQuotaCircuit } from './readOptimizer';

export type ProjectPortalStatus = 'ACTIVE' | 'PAUSED';

export interface PublicPortalStats {
  workersCount: number;
  permitsCount: number;
  trainingCount: number;
  safeManHours: number;
  projectStatus: ProjectPortalStatus;
  updatedBy: string;
  updatedAt?: Timestamp | null;
}

const PORTAL_STATS_REF = () => doc(db, 'publicStats', 'portal');

/**
 * Single cheap public document read (1 read unit) for the NEWKAIRO landing page.
 * Returns null if not yet published by an Admin so the UI displays honest "—"
 * placeholders instead of fabricated numbers.
 */
export async function loadPublicPortalStats(): Promise<PublicPortalStats | null> {
  try {
    const snap = await getDoc(PORTAL_STATS_REF());
    recordNetworkQuery(1, false);
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<PublicPortalStats>;
    return {
      workersCount: typeof data.workersCount === 'number' && Number.isFinite(data.workersCount) ? Math.max(0, Math.floor(data.workersCount)) : 0,
      permitsCount: typeof data.permitsCount === 'number' && Number.isFinite(data.permitsCount) ? Math.max(0, Math.floor(data.permitsCount)) : 0,
      trainingCount: typeof data.trainingCount === 'number' && Number.isFinite(data.trainingCount) ? Math.max(0, Math.floor(data.trainingCount)) : 0,
      safeManHours: typeof data.safeManHours === 'number' && Number.isFinite(data.safeManHours) ? Math.max(0, Math.floor(data.safeManHours)) : 0,
      projectStatus: data.projectStatus === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
      updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
      updatedAt: data.updatedAt ?? null,
    };
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded');
    }
    return null;
  }
}

export interface SavePublicStatsInput {
  workersCount: number;
  permitsCount: number;
  trainingCount: number;
  safeManHours: number;
  projectStatus: ProjectPortalStatus;
  currentAdmin: User;
}

export async function savePublicPortalStats({
  workersCount,
  permitsCount,
  trainingCount,
  safeManHours,
  projectStatus,
  currentAdmin,
}: SavePublicStatsInput): Promise<PublicPortalStats> {
  const clamp = (n: number, max: number) =>
    Math.min(max, Math.max(0, Math.floor(Number.isFinite(n) ? n : 0)));

  const payload = {
    workersCount: clamp(workersCount, 1_000_000),
    permitsCount: clamp(permitsCount, 1_000_000),
    trainingCount: clamp(trainingCount, 1_000_000),
    safeManHours: clamp(safeManHours, 100_000_000),
    projectStatus: (projectStatus === 'PAUSED' ? 'PAUSED' : 'ACTIVE') as ProjectPortalStatus,
    updatedBy: currentAdmin.uid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(PORTAL_STATS_REF(), payload);
    return {
      workersCount: payload.workersCount,
      permitsCount: payload.permitsCount,
      trainingCount: payload.trainingCount,
      safeManHours: payload.safeManHours,
      projectStatus: payload.projectStatus,
      updatedBy: payload.updatedBy,
    };
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded');
    }
    handleFirestoreError(err, OperationType.WRITE, 'publicStats/portal');
  }
}

export function formatPortalCount(value: number | null | undefined, locale: 'ar' | 'en'): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US').format(value);
}
