import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  Timestamp,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type { HseRecord, Permit, PortalEntry } from '../types';
import type { AppUserRole } from './authErrors';
import { db } from './firebase';
import {
  CACHE_TTL,
  cachedFetch,
  isQuotaError,
  recordNetworkQuery,
  tripQuotaCircuit,
} from './readOptimizer';
import { ROLE_META, type UserRoleRecord } from './userRolesService';
import type { UserProfileDoc } from './userProfileService';
import { loadMigratedUsersReadOnly } from './v3MigratedAdapter';
import { USE_SUPABASE } from './supabaseClient';
import { sbGetCollection, sbGetDoc } from './supabaseAdapter';

/**
 * V3-only Users & Activity Leaderboard calculation & loader service.
 * Strictly queries V3 Firestore (`gen-lang-client-0048081749`).
 * Zero imports or calls touching legacy `rmed-c2cbd`.
 * Zero mutations — strictly read-only aggregation.
 */

export type LeaderboardCategory =
  | 'permit'
  | 'ncr'
  | 'observation'
  | 'near_miss'
  | 'violation'
  | 'training'
  | 'accident'
  | 'other';

/** Transparent HSE weighted points per real V3 operation. */
export const LEADERBOARD_POINT_WEIGHTS: Record<
  LeaderboardCategory,
  { points: number; labelAr: string; shortAr: string }
> = {
  ncr: { points: 30, labelAr: 'تقرير عدم مطابقة (NCR)', shortAr: 'NCR' },
  permit: { points: 25, labelAr: 'تصريح عمل (PTW)', shortAr: 'تصاريح' },
  near_miss: { points: 20, labelAr: 'حادث وشيك (Near Miss)', shortAr: 'Near Miss' },
  violation: { points: 20, labelAr: 'مخالفة (مقاول/عامل)', shortAr: 'مخالفات' },
  training: { points: 20, labelAr: 'تدريب / توعية', shortAr: 'تدريبات' },
  observation: { points: 15, labelAr: 'ملاحظة سلامة', shortAr: 'ملاحظات' },
  accident: { points: 15, labelAr: 'حادث / إسعاف أولي', shortAr: 'حوادث' },
  other: { points: 10, labelAr: 'فحص / سجل سلامة', shortAr: 'أخرى' },
};

export interface LeaderboardBreakdown {
  permit: number;
  ncr: number;
  observation: number;
  near_miss: number;
  violation: number;
  training: number;
  accident: number;
  other: number;
}

export interface LeaderboardEntry {
  uid: string;
  rank: number;
  displayName: string;
  email: string;
  company: string;
  role: AppUserRole;
  active: boolean;
  photoURL: string;
  points: number;
  totalActions: number;
  recentPoints: number;
  previousPoints: number;
  trendPercent: number | null;
  breakdown: LeaderboardBreakdown;
  lastActivityAt: Date | null;
}

interface InternalAccumulator {
  uid: string;
  displayName: string;
  email: string;
  company: string;
  companyCounts: Map<string, number>;
  role: AppUserRole;
  active: boolean;
  photoURL: string;
  points: number;
  totalActions: number;
  recentPoints: number;
  previousPoints: number;
  breakdown: LeaderboardBreakdown;
  lastActivityAt: Date | null;
  seenEventKeys: Set<string>;
}

function emptyBreakdown(): LeaderboardBreakdown {
  return {
    permit: 0,
    ncr: 0,
    observation: 0,
    near_miss: 0,
    violation: 0,
    training: 0,
    accident: 0,
    other: 0,
  };
}

function toSafeDate(value: Timestamp | Date | string | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value : null;
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    const d = value.toDate();
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof value === 'object' && 'seconds' in value) {
    const secs = Number((value as { seconds?: unknown }).seconds);
    if (Number.isFinite(secs)) {
      const d = new Date(secs * 1000);
      return Number.isFinite(d.getTime()) ? d : null;
    }
  }
  return null;
}

function classifyPortalModule(module: string): LeaderboardCategory {
  if (module === 'ncr') return 'ncr';
  if (module === 'observation') return 'observation';
  if (module === 'near_miss') return 'near_miss';
  if (module === 'contractor_violation' || module === 'employee_violation') return 'violation';
  if (module === 'induction' || module === 'weekly') return 'training';
  if (module === 'accident' || module === 'first_aid') return 'accident';
  return 'other';
}

function classifyActivityEntityType(entityType: string): LeaderboardCategory {
  if (entityType === 'permit') return 'permit';
  if (entityType === 'ncr') return 'ncr';
  if (entityType === 'observation') return 'observation';
  if (entityType === 'near_miss') return 'near_miss';
  if (entityType === 'violation') return 'violation';
  if (entityType === 'training') return 'training';
  return 'other';
}

function normalizeRole(raw: unknown): AppUserRole {
  const upper = String(raw || 'VISITOR').trim().toUpperCase() as AppUserRole;
  return upper in ROLE_META ? upper : 'VISITOR';
}

export interface LeaderboardActivityRecord {
  id: string;
  actorUid: string;
  actorName: string;
  actorEmail?: string;
  actorRole: string;
  entityType: string;
  entityId: string;
  count: number;
  createdAt?: Timestamp | Date | string | null;
}

export interface ComputeLeaderboardSources {
  userRoles: UserRoleRecord[];
  userProfiles: UserProfileDoc[];
  permits: Permit[];
  records: HseRecord[];
  portalEntries: PortalEntry[];
  activityLogs: LeaderboardActivityRecord[];
}

/**
 * Pure, deterministic leaderboard builder.
 * Deduplicates by entity key so an action present in both `activityLogs` and
 * primary collections (`permits`, `records`, `portalEntries`) is never double-counted.
 */
export function computeLeaderboard(
  sources: ComputeLeaderboardSources,
  now: Date = new Date(),
): LeaderboardEntry[] {
  const map = new Map<string, InternalAccumulator>();
  const nowMs = now.getTime();
  const ms30d = 30 * 24 * 60 * 60 * 1000;
  const recentCutoff = nowMs - ms30d;
  const prevCutoff = nowMs - ms30d * 2;

  const ensure = (uid: string, fallbackName = '', fallbackRole: AppUserRole = 'VISITOR') => {
    const cleanUid = uid.trim();
    let acc = map.get(cleanUid);
    if (!acc) {
      acc = {
        uid: cleanUid,
        displayName: fallbackName.trim() || 'مستخدم النظام',
        email: '',
        company: '',
        companyCounts: new Map<string, number>(),
        role: fallbackRole,
        active: fallbackRole !== 'VISITOR',
        photoURL: '',
        points: 0,
        totalActions: 0,
        recentPoints: 0,
        previousPoints: 0,
        breakdown: emptyBreakdown(),
        lastActivityAt: null,
        seenEventKeys: new Set<string>(),
      };
      map.set(cleanUid, acc);
    } else if (fallbackName.trim() && acc.displayName === 'مستخدم النظام') {
      acc.displayName = fallbackName.trim();
    }
    return acc;
  };

  const addAction = (
    uid: string,
    eventKey: string,
    category: LeaderboardCategory,
    date: Date | null,
    multiplier = 1,
    companyHint?: string,
    fallbackName?: string,
    fallbackRole?: AppUserRole,
    fallbackEmail?: string,
  ) => {
    if (!uid || !uid.trim()) return;
    const acc = ensure(uid, fallbackName, fallbackRole);
    if (fallbackEmail && !acc.email) acc.email = fallbackEmail;
    if (acc.seenEventKeys.has(eventKey)) return;
    acc.seenEventKeys.add(eventKey);

    const safeMult = Math.max(1, Math.min(100, Math.round(multiplier)));
    const pts = LEADERBOARD_POINT_WEIGHTS[category].points * safeMult;
    acc.points += pts;
    acc.totalActions += safeMult;
    acc.breakdown[category] += safeMult;

    if (companyHint && companyHint.trim()) {
      const cleanComp = companyHint.trim();
      acc.companyCounts.set(cleanComp, (acc.companyCounts.get(cleanComp) || 0) + 1);
    }

    if (date) {
      const ts = date.getTime();
      if (!acc.lastActivityAt || ts > acc.lastActivityAt.getTime()) {
        acc.lastActivityAt = date;
      }
      if (ts >= recentCutoff) {
        acc.recentPoints += pts;
      } else if (ts >= prevCutoff && ts < recentCutoff) {
        acc.previousPoints += pts;
      }
    }
  };

  // 1) Seed directory metadata from userRoles
  for (const r of sources.userRoles) {
    const acc = ensure(r.uid, r.displayName || r.email.split('@')[0], r.role);
    if (r.displayName?.trim()) acc.displayName = r.displayName.trim();
    if (r.email?.trim()) acc.email = r.email.trim();
    if (r.company?.trim()) acc.company = r.company.trim();
    acc.role = r.role;
    acc.active = r.active;
  }

  // 2) Enrich displayName / photoURL / email from self-service userProfiles
  for (const p of sources.userProfiles) {
    const acc = ensure(p.uid, p.displayName);
    if (p.displayName?.trim()) acc.displayName = p.displayName.trim();
    if (p.photoURL?.trim()) acc.photoURL = p.photoURL.trim();
    if (p.email?.trim() && !acc.email) acc.email = p.email.trim();
  }

  // 3) Count real V3 primary + migrated collection records (skip placeholder 'migrated' key when no actor name exists)
  for (const permit of sources.permits) {
    const actorName = permit.safetyOfficer || permit.supervisor || permit.engineer || '';
    const actorKey =
      permit.createdBy && permit.createdBy !== 'migrated'
        ? permit.createdBy
        : actorName
          ? `name:${actorName.trim().toLowerCase()}`
          : '';
    if (!actorKey) continue;
    addAction(
      actorKey,
      `permit:${permit.id}`,
      'permit',
      toSafeDate(permit.createdAt) || toSafeDate(permit.date),
      1,
      permit.contractor,
      actorName,
      'SUPERVISOR',
    );
  }

  for (const rec of sources.records) {
    if (!rec.createdBy || rec.createdBy === 'migrated') continue;
    const category: LeaderboardCategory =
      rec.kind === 'training' ? 'training' : rec.kind === 'incident' ? 'accident' : 'other';
    addAction(
      rec.createdBy,
      `record:${rec.id}`,
      category,
      toSafeDate(rec.createdAt) || toSafeDate(rec.date),
      1,
    );
  }

  for (const entry of sources.portalEntries) {
    const actorName = entry.owner || '';
    const actorKey =
      entry.createdBy && entry.createdBy !== 'migrated'
        ? entry.createdBy
        : actorName
          ? `name:${actorName.trim().toLowerCase()}`
          : '';
    if (!actorKey) continue;
    const category = classifyPortalModule(entry.module);
    addAction(
      actorKey,
      `portal:${entry.id}`,
      category,
      toSafeDate(entry.createdAt) || toSafeDate(entry.date),
      1,
      entry.contractor,
      actorName,
    );
  }

  // 4) Count real V3 activityLogs (deduplicated against primary collections above)
  for (const log of sources.activityLogs) {
    const category = classifyActivityEntityType(log.entityType);
    const dedupKey =
      log.entityType === 'permit'
        ? `permit:${log.entityId}`
        : log.entityType === 'other' || log.entityType === 'worker'
          ? `act:${log.entityType}:${log.entityId}`
          : `portal:${log.entityId}`;
    addAction(
      log.actorUid,
      dedupKey,
      category,
      toSafeDate(log.createdAt),
      Math.max(1, Math.min(20, log.count || 1)),
      undefined,
      log.actorName,
      normalizeRole(log.actorRole),
      log.actorEmail,
    );
  }

  // 5) Finalize company fallback, trend percentage, and ranking
  const entries: LeaderboardEntry[] = Array.from(map.values()).map((acc) => {
    let company = acc.company;
    if (!company && acc.companyCounts.size > 0) {
      let topName = '';
      let topCount = 0;
      for (const [name, cnt] of acc.companyCounts.entries()) {
        if (cnt > topCount) {
          topCount = cnt;
          topName = name;
        }
      }
      company = topName;
    }
    if (!company) {
      company = acc.role === 'ADMIN' ? 'G Developments' : 'غير محددة';
    }

    let trendPercent: number | null = null;
    if (acc.previousPoints > 0) {
      trendPercent = Math.round(
        ((acc.recentPoints - acc.previousPoints) / acc.previousPoints) * 100,
      );
    }

    return {
      uid: acc.uid,
      rank: 0,
      displayName: acc.displayName,
      email: acc.email,
      company,
      role: acc.role,
      active: acc.active,
      photoURL: acc.photoURL,
      points: acc.points,
      totalActions: acc.totalActions,
      recentPoints: acc.recentPoints,
      previousPoints: acc.previousPoints,
      trendPercent,
      breakdown: acc.breakdown,
      lastActivityAt: acc.lastActivityAt,
    };
  });

  // Prioritize active/contributing users first, sorted by points desc -> actions desc -> Arabic name
  entries.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.totalActions !== a.totalActions) return b.totalActions - a.totalActions;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.displayName.localeCompare(b.displayName, 'ar');
  });

  return entries.map((e, idx) => ({ ...e, rank: idx + 1 }));
}

export interface LoadLeaderboardOptions {
  currentUser: User;
  currentRole: AppUserRole;
  permits?: Permit[];
  records?: HseRecord[];
  portalEntries?: PortalEntry[];
}

export interface LoadedLeaderboardData {
  entries: LeaderboardEntry[];
  loadedActivityLogsCount: number;
  isPartialDirectory: boolean;
}

/**
 * Loads leaderboard sources strictly from V3 Firestore honoring current RBAC rules.
 * - ADMIN: reads `userRoles`, `userProfiles`, `activityLogs` + uses supplied `permits`/`records`/`portalEntries`.
 * - SUPERVISOR: reads `activityLogs` + own `userRoles/{uid}` & `userProfiles/{uid}` (zero rule relaxation needed).
 */
export async function loadLeaderboardData({
  currentUser,
  currentRole,
  permits = [],
  records = [],
  portalEntries = [],
  forceRefresh = false,
}: LoadLeaderboardOptions & { forceRefresh?: boolean }): Promise<LoadedLeaderboardData> {
  const isAdmin = currentRole === 'ADMIN';
  let userRoles: UserRoleRecord[] = [];
  let userProfiles: UserProfileDoc[] = [];
  let activityLogs: LeaderboardActivityRecord[] = [];
  let isPartialDirectory = !isAdmin;

  const auxCacheKey = `users:leaderboardAux:${isAdmin ? 'admin' : currentUser.uid}:v1`;
  const auxResult = await cachedFetch(
    auxCacheKey,
    CACHE_TTL.LEADERBOARD_MS,
    async () => {
      let cachedRoles: UserRoleRecord[] = [];
      let cachedProfiles: UserProfileDoc[] = [];
      let cachedLogs: LeaderboardActivityRecord[] = [];
      let cachedPartial = !isAdmin;

      const safeActivityPromise = (async () => {
        try {
          if (USE_SUPABASE) {
            const sbRows = await sbGetCollection('activityLogs', {
              limit: 200,
              forceRefresh,
              useCache: false,
            });
            return sbRows.slice(0, 50).map((d) => {
              const raw = d.data;
              return {
                id: d.id,
                actorUid: typeof raw.actorUid === 'string' ? raw.actorUid : '',
                actorName: typeof raw.actorName === 'string' ? raw.actorName : 'مستخدم',
                actorEmail: typeof raw.actorEmail === 'string' ? raw.actorEmail : undefined,
                actorRole: typeof raw.actorRole === 'string' ? raw.actorRole : 'SUPERVISOR',
                entityType: typeof raw.entityType === 'string' ? raw.entityType : 'other',
                entityId: typeof raw.entityId === 'string' ? raw.entityId : d.id,
                count: typeof raw.count === 'number' && Number.isFinite(raw.count) ? raw.count : 1,
                createdAt: (raw.createdAt as Timestamp | Date | string | null | undefined) ?? null,
              } satisfies LeaderboardActivityRecord;
            });
          }
          const q = query(
            collection(db, 'activityLogs'),
            orderBy('createdAt', 'desc'),
            limit(25),
          );
          const snap = await getDocs(q);
          recordNetworkQuery(Math.max(1, snap.size), false, 'activityLogs', 'getDocs');
          return snap.docs.map((d) => {
            const raw = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              actorUid: typeof raw.actorUid === 'string' ? raw.actorUid : '',
              actorName: typeof raw.actorName === 'string' ? raw.actorName : 'مستخدم',
              actorEmail: typeof raw.actorEmail === 'string' ? raw.actorEmail : undefined,
              actorRole: typeof raw.actorRole === 'string' ? raw.actorRole : 'SUPERVISOR',
              entityType: typeof raw.entityType === 'string' ? raw.entityType : 'other',
              entityId: typeof raw.entityId === 'string' ? raw.entityId : d.id,
              count: typeof raw.count === 'number' && Number.isFinite(raw.count) ? raw.count : 1,
              createdAt: raw.createdAt instanceof Timestamp ? raw.createdAt : null,
            } satisfies LeaderboardActivityRecord;
          });
        } catch (err) {
          if (!USE_SUPABASE && isQuotaError(err)) {
            tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
          }
          return [] as LeaderboardActivityRecord[];
        }
      })();

      if (isAdmin) {
        const safeRolesPromise = (async () => {
          try {
            const rawDocs = USE_SUPABASE
              ? (await sbGetCollection('userRoles', { limit: 500, forceRefresh, useCache: false })).map((r) => ({ id: r.id, data: r.data }))
              : await (async () => {
                  const snap = await getDocs(query(collection(db, 'userRoles'), limit(25)));
                  recordNetworkQuery(Math.max(1, snap.size), false, 'userRoles', 'getDocs');
                  return snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
                })();
            return rawDocs.map((d) => {
              const data = d.data as Partial<UserRoleRecord>;
              const role = normalizeRole(data.role);
              return {
                uid: d.id,
                email: typeof data.email === 'string' ? data.email : '',
                displayName:
                  typeof data.displayName === 'string' && data.displayName.trim()
                    ? data.displayName
                    : typeof data.email === 'string'
                      ? data.email.split('@')[0]
                      : 'مستخدم',
                company: typeof data.company === 'string' ? data.company : undefined,
                notes: typeof data.notes === 'string' ? data.notes : undefined,
                role,
                active: data.active === true && role !== 'VISITOR',
                updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
                createdAt: data.createdAt ?? null,
                updatedAt: data.updatedAt ?? null,
              } satisfies UserRoleRecord;
            });
          } catch (err) {
            if (!USE_SUPABASE && isQuotaError(err)) {
              tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
            }
            isPartialDirectory = true;
            return [] as UserRoleRecord[];
          }
        })();

        const safeProfilesPromise = (async () => {
          try {
            const rawDocs = USE_SUPABASE
              ? (await sbGetCollection('userProfiles', { limit: 500, forceRefresh, useCache: false })).map((r) => ({ id: r.id, data: r.data }))
              : await (async () => {
                  const snap = await getDocs(query(collection(db, 'userProfiles'), limit(25)));
                  recordNetworkQuery(Math.max(1, snap.size), false, 'userProfiles', 'getDocs');
                  return snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
                })();
            return rawDocs.map((d) => {
              const data = d.data as Partial<UserProfileDoc>;
              return {
                uid: d.id,
                displayName: typeof data.displayName === 'string' ? data.displayName : '',
                email: typeof data.email === 'string' ? data.email : '',
                phone: typeof data.phone === 'string' ? data.phone : '',
                photoURL: typeof data.photoURL === 'string' ? data.photoURL : '',
                createdAt: data.createdAt ?? null,
                updatedAt: data.updatedAt ?? null,
              } satisfies UserProfileDoc;
            });
          } catch (err) {
            if (!USE_SUPABASE && isQuotaError(err)) {
              tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
            }
            return [] as UserProfileDoc[];
          }
        })();

        const [liveRoles, migratedUsers, loadedProfiles, loadedLogs] = await Promise.all([
          safeRolesPromise,
          loadMigratedUsersReadOnly(250, forceRefresh),
          safeProfilesPromise,
          safeActivityPromise,
        ]);
        const seenEmails = new Set(liveRoles.map((r) => r.email.trim().toLowerCase()).filter(Boolean));
        cachedRoles = [...liveRoles];
        for (const mu of migratedUsers) {
          const ek = mu.email.trim().toLowerCase();
          if (ek && seenEmails.has(ek)) continue;
          if (ek) seenEmails.add(ek);
          cachedRoles.push(mu);
        }
        cachedProfiles = loadedProfiles;
        cachedLogs = loadedLogs;
        return {
          userRoles: cachedRoles,
          userProfiles: cachedProfiles,
          activityLogs: cachedLogs,
          isPartialDirectory: cachedPartial,
        };
      } else {
        // Non-admin Supervisor: read activityLogs + strictly their own profile/role doc
        const safeOwnRolePromise = (async () => {
          try {
            let roleData: Partial<UserRoleRecord> | null = null;
            let roleId = currentUser.uid;
            if (USE_SUPABASE) {
              const sbRole = await sbGetDoc('userRoles', currentUser.uid, { forceRefresh, useCache: false });
              if (!sbRole) return [] as UserRoleRecord[];
              roleId = sbRole.id;
              roleData = sbRole.data as Partial<UserRoleRecord>;
            } else {
              const snap = await getDoc(doc(db, 'userRoles', currentUser.uid));
              recordNetworkQuery(1, false, 'userRoles', 'getDoc');
              if (!snap.exists()) return [] as UserRoleRecord[];
              roleId = snap.id;
              roleData = snap.data() as Partial<UserRoleRecord>;
            }
            const data = roleData;
            const role = normalizeRole(data.role);
            return [
              {
                uid: roleId,
                email: typeof data.email === 'string' ? data.email : currentUser.email || '',
                displayName:
                  typeof data.displayName === 'string' && data.displayName.trim()
                    ? data.displayName
                    : currentUser.displayName || 'مشرف',
                company: typeof data.company === 'string' ? data.company : undefined,
                role,
                active: data.active === true && role !== 'VISITOR',
                updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
              } satisfies UserRoleRecord,
            ];
          } catch {
            return [] as UserRoleRecord[];
          }
        })();

        const safeOwnProfilePromise = (async () => {
          try {
            let profileData: Partial<UserProfileDoc> | null = null;
            let profileId = currentUser.uid;
            if (USE_SUPABASE) {
              const sbProfile = await sbGetDoc('userProfiles', currentUser.uid, { forceRefresh, useCache: false });
              if (!sbProfile) return [] as UserProfileDoc[];
              profileId = sbProfile.id;
              profileData = sbProfile.data as Partial<UserProfileDoc>;
            } else {
              const snap = await getDoc(doc(db, 'userProfiles', currentUser.uid));
              recordNetworkQuery(1, false, 'userProfiles', 'getDoc');
              if (!snap.exists()) return [] as UserProfileDoc[];
              profileId = snap.id;
              profileData = snap.data() as Partial<UserProfileDoc>;
            }
            const data = profileData;
            return [
              {
                uid: profileId,
                displayName: typeof data.displayName === 'string' ? data.displayName : '',
                email: typeof data.email === 'string' ? data.email : '',
                phone: typeof data.phone === 'string' ? data.phone : '',
                photoURL: typeof data.photoURL === 'string' ? data.photoURL : '',
              } satisfies UserProfileDoc,
            ];
          } catch {
            return [] as UserProfileDoc[];
          }
        })();

        [cachedRoles, cachedProfiles, cachedLogs] = await Promise.all([
          safeOwnRolePromise,
          safeOwnProfilePromise,
          safeActivityPromise,
        ]);
        return {
          userRoles: cachedRoles,
          userProfiles: cachedProfiles,
          activityLogs: cachedLogs,
          isPartialDirectory: cachedPartial,
        };
      }
    },
    {
      forceRefresh,
      persistLocal: true,
      sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
    },
  );

  userRoles = [...auxResult.data.userRoles];
  userProfiles = auxResult.data.userProfiles;
  activityLogs = auxResult.data.activityLogs;
  isPartialDirectory = auxResult.data.isPartialDirectory;

  // Always ensure signed-in user appears cleanly even if their role doc wasn't created yet
  if (
    currentUser.uid &&
    !userRoles.some((r) => r.uid === currentUser.uid) &&
    !activityLogs.some((l) => l.actorUid === currentUser.uid)
  ) {
    userRoles.push({
      uid: currentUser.uid,
      email: currentUser.email || '',
      displayName: currentUser.displayName || currentUser.email?.split('@')[0] || 'مستخدم النظام',
      company: currentRole === 'ADMIN' ? 'G Developments' : undefined,
      role: currentRole,
      active: currentRole !== 'VISITOR',
      updatedBy: '',
    });
  }

  const entries = computeLeaderboard({
    userRoles,
    userProfiles,
    permits,
    records,
    portalEntries,
    activityLogs,
  });

  return {
    entries,
    loadedActivityLogsCount: activityLogs.length,
    isPartialDirectory,
  };
}
