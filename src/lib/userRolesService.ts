import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type { AppUserRole } from './authErrors';
import { BOOTSTRAPPED_ADMIN_EMAIL, db, handleFirestoreError, OperationType } from './firebase';
import {
  CACHE_TTL,
  cachedFetch,
  invalidateCache,
  isQuotaError,
  recordNetworkQuery,
  tripQuotaCircuit,
} from './readOptimizer';
import { loadMigratedUsersReadOnly } from './v3MigratedAdapter';
import { USE_SUPABASE } from './supabaseClient';
import { sbDeleteDoc, sbGetCollection, sbGetDoc, sbUpsertDoc } from './supabaseAdapter';

/**
 * V3-only Users & Roles RBAC service.
 * Strictly operates against V3 Firestore (`gen-lang-client-0048081749`).
 * Zero queries or imports touching legacy `rmed-c2cbd`.
 */

export type ManagedRole = 'ADMIN' | 'SUPERVISOR' | 'EMPLOYEE' | 'MEDICAL' | 'VISITOR';

export const MANAGED_ROLES: ManagedRole[] = ['ADMIN', 'SUPERVISOR', 'EMPLOYEE', 'MEDICAL', 'VISITOR'];

export interface UserRoleRecord {
  uid: string;
  email: string;
  displayName: string;
  company?: string;
  notes?: string;
  role: AppUserRole;
  active: boolean;
  updatedBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface RoleMeta {
  labelAr: string;
  shortAr: string;
  descAr: string;
  badgeCls: string;
  activeBtnCls: string;
}

export const ROLE_META: Record<AppUserRole, RoleMeta> = {
  ADMIN: {
    labelAr: 'مدير نظام (ADMIN)',
    shortAr: 'ADMIN',
    descAr: 'صلاحيات كاملة لإدارة النظام والمستخدمين والبيانات.',
    badgeCls: 'bg-purple-50 text-purple-900 border-purple-200',
    activeBtnCls: 'bg-purple-700 text-white border-purple-700',
  },
  SUPERVISOR: {
    labelAr: 'مشرف (SUPERVISOR)',
    shortAr: 'SUPERVISOR',
    descAr: 'صلاحيات إشرافية لمتابعة العمال والتصاريح والتقارير.',
    badgeCls: 'bg-blue-50 text-blue-900 border-blue-200',
    activeBtnCls: 'bg-blue-700 text-white border-blue-700',
  },
  MEDICAL: {
    labelAr: 'مسؤول طبي (MEDICAL)',
    shortAr: 'MEDICAL',
    descAr: 'صلاحيات العيادة والإسعافات الأولية والبيانات الطبية.',
    badgeCls: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    activeBtnCls: 'bg-emerald-700 text-white border-emerald-700',
  },
  EMPLOYEE: {
    labelAr: 'موظف (EMPLOYEE)',
    shortAr: 'EMPLOYEE',
    descAr: 'دور موظف معتمد.',
    badgeCls: 'bg-sky-50 text-sky-900 border-sky-200',
    activeBtnCls: 'bg-sky-700 text-white border-sky-700',
  },
  VISITOR: {
    labelAr: 'قيد المراجعة / موقوف (VISITOR)',
    shortAr: 'VISITOR',
    descAr: 'بانتظار اعتماد المدير أو موقوف مؤقتاً — فحص QR العام فقط.',
    badgeCls: 'bg-amber-50 text-amber-900 border-amber-200',
    activeBtnCls: 'bg-amber-600 text-white border-amber-600',
  },
};

const UID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export function isValidUid(uid: string): boolean {
  return UID_PATTERN.test(uid.trim());
}

export function formatShortUid(uid: string): string {
  const clean = uid.trim();
  if (clean.length <= 12) return clean || '—';
  return `${clean.slice(0, 6)}…${clean.slice(-4)}`;
}

export interface UserRoleSummary {
  total: number;
  pendingVisitor: number;
  admin: number;
  supervisor: number;
  medical: number;
}

export function summarizeUserRoles(users: UserRoleRecord[]): UserRoleSummary {
  const summary: UserRoleSummary = {
    total: users.length,
    pendingVisitor: 0,
    admin: 0,
    supervisor: 0,
    medical: 0,
  };
  for (const u of users) {
    if (u.role === 'VISITOR' || !u.active) summary.pendingVisitor += 1;
    else if (u.role === 'ADMIN') summary.admin += 1;
    else if (u.role === 'SUPERVISOR') summary.supervisor += 1;
    else if (u.role === 'MEDICAL') summary.medical += 1;
  }
  return summary;
}

export function filterUserRoles(
  users: UserRoleRecord[],
  searchText: string,
  roleFilter: 'ALL' | ManagedRole,
): UserRoleRecord[] {
  const q = searchText.trim().toLowerCase();
  return users.filter((u) => {
    if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
    if (!q) return true;
    const roleLabel = ROLE_META[u.role]?.labelAr?.toLowerCase() || '';
    return (
      u.displayName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.uid.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q) ||
      roleLabel.includes(q) ||
      (u.company || '').toLowerCase().includes(q)
    );
  });
}

export function sortUserRolesForAdmin(users: UserRoleRecord[]): UserRoleRecord[] {
  const priority: Record<AppUserRole, number> = {
    VISITOR: 0,
    ADMIN: 1,
    SUPERVISOR: 2,
    MEDICAL: 3,
    EMPLOYEE: 4,
  };
  return [...users].sort((a, b) => {
    const pDiff = (priority[a.role] ?? 9) - (priority[b.role] ?? 9);
    if (pDiff !== 0) return pDiff;
    return (a.displayName || a.email).localeCompare(b.displayName || b.email, 'ar');
  });
}

/**
 * Registers a newly signed-in user in V3 `/userRoles/{uid}` strictly as pending
 * `VISITOR` (`active: false`) if no document exists yet, so they appear in the
 * admin's approval queue. Never updates an existing doc or escalates privileges.
 */
export async function registerPendingVisitorIfMissing(user: User): Promise<void> {
  if (!user.uid || !user.email || !isValidUid(user.uid)) return;
  const flagKey = `rmed_visitor_reg_v1:${user.uid}`;
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(flagKey) === '1') {
      return;
    }
    if (USE_SUPABASE) {
      const sbExisting = await sbGetDoc('userRoles', user.uid, { useCache: false });
      if (sbExisting) {
        if (typeof localStorage !== 'undefined') localStorage.setItem(flagKey, '1');
        return;
      }
      const nowIso = new Date().toISOString();
      await sbUpsertDoc(
        'userRoles',
        user.uid,
        {
          uid: user.uid,
          email: user.email.trim().slice(0, 160),
          displayName: (user.displayName || user.email.split('@')[0] || 'مستخدم جديد').trim().slice(0, 120),
          role: 'VISITOR',
          active: false,
          updatedBy: user.uid,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        user.uid,
      );
      if (typeof localStorage !== 'undefined') localStorage.setItem(flagKey, '1');
      return;
    }
    const ref = doc(db, 'userRoles', user.uid);
    const snap = await getDoc(ref);
    recordNetworkQuery(1, false, `userRoles/${user.uid}`, 'getDoc');
    if (snap.exists()) {
      if (typeof localStorage !== 'undefined') localStorage.setItem(flagKey, '1');
      return;
    }
    await setDoc(ref, {
      uid: user.uid,
      email: user.email.trim().slice(0, 160),
      displayName: (user.displayName || user.email.split('@')[0] || 'مستخدم جديد').trim().slice(0, 120),
      role: 'VISITOR',
      active: false,
      updatedBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (typeof localStorage !== 'undefined') localStorage.setItem(flagKey, '1');
  } catch {
    // Non-fatal: user remains safely restricted to VISITOR by resolveUserRole().
  }
}

export async function listUserRolesForAdmin(
  maxDocs = 25,
  forceRefresh = false,
): Promise<UserRoleRecord[]> {
  try {
    const safeLimit = Math.max(1, Math.min(25, maxDocs));
    const result = await cachedFetch<UserRoleRecord[]>(
      `users:rolesList:${safeLimit}:v2`,
      CACHE_TTL.USERS_ROLES_MS,
      async () => {
        const [rawDocs, migratedUsers] = await Promise.all([
          USE_SUPABASE
            ? sbGetCollection('userRoles', {
                limit: 1000,
                forceRefresh,
                useCache: false,
              }).then((rows) => rows.map((r) => ({ id: r.id, data: r.data })))
            : getDocs(query(collection(db, 'userRoles'), limit(safeLimit))).then((snap) => {
                recordNetworkQuery(Math.max(1, snap.size), false, 'userRoles', 'getDocs');
                return snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
              }),
          loadMigratedUsersReadOnly(safeLimit, forceRefresh),
        ]);
        const items: UserRoleRecord[] = rawDocs.map((d) => {
          const data = d.data as Partial<UserRoleRecord>;
          const rawRole = String(data.role || 'VISITOR').trim().toUpperCase() as AppUserRole;
          const role: AppUserRole = rawRole in ROLE_META ? rawRole : 'VISITOR';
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
          };
        });

        const seenEmails = new Set(items.map((u) => u.email.trim().toLowerCase()).filter(Boolean));
        for (const mu of migratedUsers) {
          const emailKey = mu.email.trim().toLowerCase();
          if (emailKey && seenEmails.has(emailKey)) continue;
          if (emailKey) seenEmails.add(emailKey);
          items.push(mu);
        }

        return sortUserRolesForAdmin(items);
      },
      {
        forceRefresh,
        persistLocal: true,
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return result.data;
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
    }
    if (USE_SUPABASE) return [];
    handleFirestoreError(err, OperationType.LIST, 'userRoles');
  }
}

export interface UpdateUserRoleParams {
  target: UserRoleRecord;
  nextRole: ManagedRole;
  currentAdmin: User;
}

/**
 * Updates a user's RBAC role atomically in V3 `/userRoles/{uid}` and synchronizes
 * `/admins/{uid}` (creates/updates on ADMIN grant, deletes on ADMIN revoke).
 * Protects against accidentally demoting the bootstrapped admin or self-lockout.
 */
export async function setUserRoleAsAdmin({
  target,
  nextRole,
  currentAdmin,
}: UpdateUserRoleParams): Promise<UserRoleRecord> {
  if (!isValidUid(target.uid)) {
    throw new Error('معرّف المستخدم (UID) غير صالح.');
  }
  const isBootstrappedTarget =
    target.email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
  if (isBootstrappedTarget && nextRole !== 'ADMIN') {
    throw new Error('لا يمكن سحب صلاحية ADMIN من المدير الأساسي للنظام.');
  }
  if (target.uid === currentAdmin.uid && nextRole !== 'ADMIN') {
    throw new Error('لا يمكنك تخفيض صلاحية حسابك الحالي لتجنب قفل لوحة الإدارة.');
  }

  const nextActive = nextRole !== 'VISITOR';
  const roleRef = doc(db, 'userRoles', target.uid);
  const adminRef = doc(db, 'admins', target.uid);

  try {
    if (USE_SUPABASE) {
      const nowIso = new Date().toISOString();
      const sbPayload: Record<string, unknown> = {
        uid: target.uid,
        email: target.email.trim().slice(0, 160),
        displayName: target.displayName.trim().slice(0, 120),
        role: nextRole,
        active: nextActive,
        updatedBy: currentAdmin.uid,
        updatedAt: nowIso,
      };
      if (target.company !== undefined) sbPayload.company = target.company.trim().slice(0, 100);
      if (target.notes !== undefined) sbPayload.notes = target.notes.trim().slice(0, 300);
      await sbUpsertDoc('userRoles', target.uid, sbPayload, currentAdmin.uid);
      if (nextRole === 'ADMIN') {
        await sbUpsertDoc(
          'admins',
          target.uid,
          {
            email: target.email.trim().slice(0, 160),
            displayName: target.displayName.trim().slice(0, 120),
            createdAt: nowIso,
          },
          currentAdmin.uid,
        );
      } else {
        await sbDeleteDoc('admins', target.uid).catch(() => {});
      }
      invalidateCache('users:rolesList');
      invalidateCache('users:leaderboardAux');
      return {
        ...target,
        role: nextRole,
        active: nextActive,
        updatedBy: currentAdmin.uid,
      };
    }

    const existingAdminSnap = await getDoc(adminRef);
    const batch = writeBatch(db);

    const payload: Record<string, unknown> = {
      uid: target.uid,
      email: target.email.trim().slice(0, 160),
      displayName: target.displayName.trim().slice(0, 120),
      role: nextRole,
      active: nextActive,
      updatedBy: currentAdmin.uid,
      updatedAt: serverTimestamp(),
    };
    if (target.company !== undefined) payload.company = target.company.trim().slice(0, 100);
    if (target.notes !== undefined) payload.notes = target.notes.trim().slice(0, 300);

    batch.update(roleRef, payload);

    if (nextRole === 'ADMIN') {
      if (existingAdminSnap.exists()) {
        batch.update(adminRef, {
          email: target.email.trim().slice(0, 160),
          displayName: target.displayName.trim().slice(0, 120),
        });
      } else {
        batch.set(adminRef, {
          email: target.email.trim().slice(0, 160),
          displayName: target.displayName.trim().slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }
    } else if (existingAdminSnap.exists()) {
      batch.delete(adminRef);
    }

    await batch.commit();
    invalidateCache('users:rolesList');
    invalidateCache('users:leaderboardAux');
    return {
      ...target,
      role: nextRole,
      active: nextActive,
      updatedBy: currentAdmin.uid,
    };
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
    }
    handleFirestoreError(err, OperationType.WRITE, `userRoles/${target.uid}`);
  }
}

export interface CreateUserRoleParams {
  uid: string;
  email: string;
  displayName: string;
  company?: string;
  notes?: string;
  role: ManagedRole;
  currentAdmin: User;
}

export async function createOrAssignUserRoleAsAdmin({
  uid,
  email,
  displayName,
  company,
  notes,
  role,
  currentAdmin,
}: CreateUserRoleParams): Promise<UserRoleRecord> {
  const cleanUid = uid.trim();
  const cleanEmail = email.trim();
  const cleanName = displayName.trim() || cleanEmail.split('@')[0] || 'مستخدم';
  if (!isValidUid(cleanUid)) {
    throw new Error('معرّف المستخدم (UID) غير صالح. يجب أن يتكون من أحرف إنجليزية وأرقام فقط (1 إلى 64 حرفاً).');
  }
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    throw new Error('يرجى إدخال بريد إلكتروني صحيح.');
  }

  const active = role !== 'VISITOR';
  const roleRef = doc(db, 'userRoles', cleanUid);
  const adminRef = doc(db, 'admins', cleanUid);

  try {
    if (USE_SUPABASE) {
      const nowIso = new Date().toISOString();
      const sbFields: Record<string, unknown> = {
        uid: cleanUid,
        email: cleanEmail.slice(0, 160),
        displayName: cleanName.slice(0, 120),
        role,
        active,
        updatedBy: currentAdmin.uid,
        updatedAt: nowIso,
      };
      if (company?.trim()) sbFields.company = company.trim().slice(0, 100);
      if (notes?.trim()) sbFields.notes = notes.trim().slice(0, 300);
      await sbUpsertDoc('userRoles', cleanUid, sbFields, currentAdmin.uid);
      if (role === 'ADMIN') {
        await sbUpsertDoc(
          'admins',
          cleanUid,
          {
            email: cleanEmail.slice(0, 160),
            displayName: cleanName.slice(0, 120),
            createdAt: nowIso,
          },
          currentAdmin.uid,
        );
      } else {
        await sbDeleteDoc('admins', cleanUid).catch(() => {});
      }
      invalidateCache('users:rolesList');
      invalidateCache('users:leaderboardAux');
      return {
        uid: cleanUid,
        email: cleanEmail,
        displayName: cleanName,
        company: company?.trim() || undefined,
        notes: notes?.trim() || undefined,
        role,
        active,
        updatedBy: currentAdmin.uid,
      };
    }

    const [existingRoleSnap, existingAdminSnap] = await Promise.all([
      getDoc(roleRef),
      getDoc(adminRef),
    ]);

    const batch = writeBatch(db);
    const baseFields: Record<string, unknown> = {
      uid: cleanUid,
      email: cleanEmail.slice(0, 160),
      displayName: cleanName.slice(0, 120),
      role,
      active,
      updatedBy: currentAdmin.uid,
      updatedAt: serverTimestamp(),
    };
    if (company?.trim()) baseFields.company = company.trim().slice(0, 100);
    if (notes?.trim()) baseFields.notes = notes.trim().slice(0, 300);

    if (existingRoleSnap.exists()) {
      batch.update(roleRef, baseFields);
    } else {
      batch.set(roleRef, {
        ...baseFields,
        createdAt: serverTimestamp(),
      });
    }

    if (role === 'ADMIN') {
      if (existingAdminSnap.exists()) {
        batch.update(adminRef, {
          email: cleanEmail.slice(0, 160),
          displayName: cleanName.slice(0, 120),
        });
      } else {
        batch.set(adminRef, {
          email: cleanEmail.slice(0, 160),
          displayName: cleanName.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }
    } else if (existingAdminSnap.exists()) {
      batch.delete(adminRef);
    }

    await batch.commit();
    invalidateCache('users:rolesList');
    invalidateCache('users:leaderboardAux');
    return {
      uid: cleanUid,
      email: cleanEmail,
      displayName: cleanName,
      company: company?.trim() || undefined,
      notes: notes?.trim() || undefined,
      role,
      active,
      updatedBy: currentAdmin.uid,
    };
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : 'Quota exceeded', 'firebase');
    }
    handleFirestoreError(err, OperationType.WRITE, `userRoles/${cleanUid}`);
  }
}
