import { createContext, useContext } from 'react';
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
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type { AppUserRole } from './authErrors';
import { BOOTSTRAPPED_ADMIN_EMAIL, db } from './firebase';
import {
  CACHE_TTL,
  cachedFetch,
  isQuotaError,
  peekCache,
  recordNetworkQuery,
  setCacheEntry,
  tripQuotaCircuit,
} from './readOptimizer';
import { MIGRATED_ROOT } from './v3MigratedAdapter';
import { USE_SUPABASE } from './supabaseClient';
import { sbDeleteDoc, sbGetCollection, sbGetDoc, sbUpsertDoc } from './supabaseAdapter';
import {
  listUserRolesForAdmin,
  type ManagedRole,
  type UserRoleRecord,
} from './userRolesService';

export type CanonicalRole = 'owner' | 'supervisor' | 'employee' | 'visitor';

export const CANONICAL_ROLES: CanonicalRole[] = [
  'owner',
  'supervisor',
  'employee',
  'visitor',
];

export type PermissionKey =
  | 'viewBasic'
  | 'searchQr'
  | 'createReports'
  | 'editOwnRecords'
  | 'downloadReports'
  | 'manageOthersRecords'
  | 'manageRolesAndDelete';

export type RolePermissionsSet = Record<PermissionKey, boolean>;
export type PermissionsMatrix = Record<CanonicalRole, RolePermissionsSet>;

export interface PermissionDefinition {
  key: PermissionKey;
  labelAr: string;
  descAr: string;
}

export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  {
    key: 'viewBasic',
    labelAr: 'عرض الموقع والبيانات الأساسية',
    descAr: 'تصفح الصفحات العامة ومؤشرات المشروع الأساسية.',
  },
  {
    key: 'searchQr',
    labelAr: 'البحث عن عامل بالكود / مسح QR Code',
    descAr: 'البحث السريع عن العامل بالكود وعرض بطاقة QR العامة.',
  },
  {
    key: 'createReports',
    labelAr: 'رفع تقارير وملاحظات جديدة',
    descAr: 'إنشاء تقارير وملاحظات سلامة وسجلات جديدة.',
  },
  {
    key: 'editOwnRecords',
    labelAr: 'تعديل تقاريره وسجلاته الخاصة فقط',
    descAr: 'يُفحص بمطابقة createdBy / userId / email لتصحيح أخطاء الإدخال.',
  },
  {
    key: 'downloadReports',
    labelAr: 'تحميل المستندات والتقارير (Excel / PDF)',
    descAr: 'تصدير وتحميل الجداول والتقارير وملفات CSV / Excel / PDF.',
  },
  {
    key: 'manageOthersRecords',
    labelAr: 'إدارة وتعديل بيانات وسجلات الآخرين',
    descAr: 'مراجعة وتعديل تقارير وسجلات بقية المستخدمين في الموقع.',
  },
  {
    key: 'manageRolesAndDelete',
    labelAr: 'إدارة الأدوار والصلاحيات وحذف السجلات',
    descAr: 'تغيير صلاحيات الحسابات وحذف السجلات نهائياً.',
  },
];

export const CANONICAL_ROLE_META: Record<
  CanonicalRole,
  {
    key: CanonicalRole;
    titleAr: string;
    titleEn: string;
    summaryAr: string;
    accentBorder: string;
    accentBadge: string;
    accentBg: string;
    accentText: string;
  }
> = {
  owner: {
    key: 'owner',
    titleAr: 'مالك',
    titleEn: 'Owner',
    summaryAr: 'كامل الصلاحيات وإدارة النظام والأدوار وحذف السجلات.',
    accentBorder: 'border-amber-400/45',
    accentBadge: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
    accentBg: 'from-amber-500/20 to-orange-600/10',
    accentText: 'text-amber-300',
  },
  supervisor: {
    key: 'supervisor',
    titleAr: 'مشرف',
    titleEn: 'Supervisor',
    summaryAr: 'عرض، رفع تقارير، تعديل ومراجعة بيانات الآخرين دون تغيير الأدوار أو الحذف النهائي.',
    accentBorder: 'border-sky-400/40',
    accentBadge: 'bg-sky-500/20 text-sky-200 border-sky-400/35',
    accentBg: 'from-sky-500/20 to-indigo-600/10',
    accentText: 'text-sky-300',
  },
  employee: {
    key: 'employee',
    titleAr: 'موظف',
    titleEn: 'Employee',
    summaryAr: 'رفع تقارير وملاحظات جديدة + تعديل تقاريره الخاصة فقط + تحميل الملفات والتقارير (Excel / PDF).',
    accentBorder: 'border-emerald-400/40',
    accentBadge: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35',
    accentBg: 'from-emerald-500/20 to-teal-600/10',
    accentText: 'text-emerald-300',
  },
  visitor: {
    key: 'visitor',
    titleAr: 'زائر / مشاهد',
    titleEn: 'Visitor',
    summaryAr: 'عرض الموقع والبيانات الأساسية فقط + مسح QR Code والبحث عن عامل بالكود.',
    accentBorder: 'border-slate-400/30',
    accentBadge: 'bg-white/10 text-slate-200 border-white/20',
    accentBg: 'from-slate-500/15 to-slate-700/10',
    accentText: 'text-slate-300',
  },
};

export const DEFAULT_PERMISSIONS_MATRIX: PermissionsMatrix = {
  owner: {
    viewBasic: true,
    searchQr: true,
    createReports: true,
    editOwnRecords: true,
    downloadReports: true,
    manageOthersRecords: true,
    manageRolesAndDelete: true,
  },
  supervisor: {
    viewBasic: true,
    searchQr: true,
    createReports: true,
    editOwnRecords: true,
    downloadReports: true,
    manageOthersRecords: true,
    manageRolesAndDelete: false,
  },
  employee: {
    viewBasic: true,
    searchQr: true,
    createReports: true,
    editOwnRecords: true,
    downloadReports: true,
    manageOthersRecords: false,
    manageRolesAndDelete: false,
  },
  visitor: {
    viewBasic: true,
    searchQr: true,
    createReports: false,
    editOwnRecords: false,
    downloadReports: false,
    manageOthersRecords: false,
    manageRolesAndDelete: false,
  },
};

export const USER_ROLES_MIGRATED_COL = 'userRoles';
export const PERMISSIONS_MATRIX_DOC_ID = 'permissions-matrix';
export const PERMISSIONS_MATRIX_CACHE_KEY = 'v3:permissionsMatrix:v1';
export const MANAGED_USERS_CACHE_KEY = 'v3:managedUsersRoles:v1';

export interface ManagedUserAccount {
  uid: string;
  docId: string;
  email: string;
  displayName: string;
  photoUrl?: string;
  company?: string;
  canonicalRole: CanonicalRole;
  active: boolean;
  registeredAt: string;
  isPrimaryOwner: boolean;
  isAuthUid: boolean;
  updatedAt?: string;
}

export const UNAUTHORIZED_MODIFY_MESSAGE =
  'غير مصرح لك بتعديل أو حذف سجل قام موظف آخر بإنشائه';

export interface RecordOwnershipRef {
  created_by?: string | null;
  createdBy?: string | null;
  createdByUid?: string | null;
  createdByEmail?: string | null;
  createdByName?: string | null;
  userId?: string | null;
  email?: string | null;
  ownerEmail?: string | null;
  owner?: string | null;
}

export interface AuthUserIdentity {
  id?: string | null;
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean | null;
  role?: CanonicalRole | AppUserRole | string | null;
  isAdmin?: boolean;
  isOwner?: boolean;
}

/**
 * Central RBAC helper:
 * - Admin / owner / verified primary owner -> always true.
 * - Regular authenticated employee/user -> true ONLY if they created the record.
 */
export function canModifyRecord(
  currentUser: AuthUserIdentity | null | undefined,
  record: RecordOwnershipRef | null | undefined,
): boolean {
  if (!currentUser || !record) return false;
  const userEmail = String(currentUser.email || '').trim().toLowerCase();
  const userUid = String(currentUser.uid || currentUser.id || '').trim().toLowerCase();
  const roleNorm = String(currentUser.role || '').trim().toLowerCase();
  const isVerifiedOwnerEmail =
    Boolean(userEmail) &&
    currentUser.emailVerified === true &&
    userEmail === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

  if (
    currentUser.isOwner ||
    currentUser.isAdmin ||
    isVerifiedOwnerEmail ||
    roleNorm === 'owner' ||
    roleNorm === 'admin'
  ) {
    return true;
  }

  if (!userUid && !userEmail) return false;

  const candidates = [
    record.created_by,
    record.createdByUid,
    record.createdByEmail,
    record.createdBy,
    record.userId,
    record.email,
    record.ownerEmail,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  if (userUid && candidates.includes(userUid)) return true;
  if (userEmail && candidates.includes(userEmail)) return true;
  return false;
}

export interface ActivePermissionsContextValue {
  role: CanonicalRole;
  isOwner: boolean;
  isActiveAccount: boolean;
  userUid: string;
  userEmail: string;
  matrix: PermissionsMatrix;
  canViewBasic: boolean;
  canSearchQr: boolean;
  canCreateReports: boolean;
  canEditOwnRecords: boolean;
  canDownloadReports: boolean;
  canManageOthersRecords: boolean;
  canManageRolesAndDelete: boolean;
  canEditRecord: (owner: RecordOwnershipRef) => boolean;
}

export function appRoleToCanonicalRole(
  role: AppUserRole | string | undefined,
  email?: string | null,
  emailVerified?: boolean | null,
): CanonicalRole {
  if (
    email &&
    emailVerified === true &&
    email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
  ) {
    return 'owner';
  }
  const r = String(role || '').trim().toLowerCase();
  if (r === 'owner' || r === 'admin') return 'owner';
  if (r === 'supervisor') return 'supervisor';
  if (r === 'employee' || r === 'medical') return 'employee';
  return 'visitor';
}

export function canonicalRoleToManagedRole(role: CanonicalRole): ManagedRole {
  switch (role) {
    case 'owner':
      return 'ADMIN';
    case 'supervisor':
      return 'SUPERVISOR';
    case 'employee':
      return 'EMPLOYEE';
    default:
      return 'VISITOR';
  }
}

export function isPrimaryOwnerEmail(email?: string | null): boolean {
  return Boolean(
    email && email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase(),
  );
}

/**
 * Normalizes any matrix fetched from Firestore and strictly locks Owner's permissions ON
 * so the primary Owner can never lock themselves out of the platform.
 */
export function sanitizePermissionsMatrix(raw: unknown): PermissionsMatrix {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<
    Record<CanonicalRole, Partial<RolePermissionsSet>>
  >;
  const buildRow = (role: CanonicalRole): RolePermissionsSet => {
    const def = DEFAULT_PERMISSIONS_MATRIX[role];
    const row = source[role] || {};
    if (role === 'owner') {
      return { ...DEFAULT_PERMISSIONS_MATRIX.owner };
    }
    return {
      viewBasic: typeof row.viewBasic === 'boolean' ? row.viewBasic : def.viewBasic,
      searchQr: typeof row.searchQr === 'boolean' ? row.searchQr : def.searchQr,
      createReports: typeof row.createReports === 'boolean' ? row.createReports : def.createReports,
      editOwnRecords: typeof row.editOwnRecords === 'boolean' ? row.editOwnRecords : def.editOwnRecords,
      downloadReports: typeof row.downloadReports === 'boolean' ? row.downloadReports : def.downloadReports,
      manageOthersRecords:
        typeof row.manageOthersRecords === 'boolean' ? row.manageOthersRecords : def.manageOthersRecords,
      manageRolesAndDelete:
        typeof row.manageRolesAndDelete === 'boolean' ? row.manageRolesAndDelete : def.manageRolesAndDelete,
    };
  };
  return {
    owner: buildRow('owner'),
    supervisor: buildRow('supervisor'),
    employee: buildRow('employee'),
    visitor: buildRow('visitor'),
  };
}

export function buildActivePermissions(
  role: CanonicalRole,
  matrix: PermissionsMatrix,
  user: { uid?: string | null; email?: string | null; emailVerified?: boolean | null } | null,
  activeAccount = true,
): ActivePermissionsContextValue {
  const isOwner = role === 'owner' || isPrimaryOwnerEmail(user?.email && user?.emailVerified ? user.email : null);
  const effectiveRole: CanonicalRole = isOwner ? 'owner' : activeAccount ? role : 'visitor';
  const row = effectiveRole === 'owner' ? DEFAULT_PERMISSIONS_MATRIX.owner : matrix[effectiveRole] || DEFAULT_PERMISSIONS_MATRIX.visitor;
  const userUid = (user?.uid || '').trim();
  const userEmail = (user?.email || '').trim().toLowerCase();

  const canEditRecord = (owner: RecordOwnershipRef): boolean => {
    if (isOwner || row.manageRolesAndDelete) return true;
    if (!effectiveRole || effectiveRole === 'visitor') return false;
    return canModifyRecord(
      {
        uid: userUid,
        email: userEmail,
        emailVerified: user?.emailVerified,
        role: effectiveRole,
        isOwner,
        isAdmin: isOwner || row.manageRolesAndDelete,
      },
      owner,
    );
  };

  return {
    role: effectiveRole,
    isOwner,
    isActiveAccount: isOwner ? true : activeAccount,
    userUid,
    userEmail,
    matrix,
    canViewBasic: isOwner ? true : row.viewBasic,
    canSearchQr: isOwner ? true : row.searchQr,
    canCreateReports: isOwner ? true : row.createReports,
    canEditOwnRecords: isOwner ? true : row.editOwnRecords,
    canDownloadReports: isOwner ? true : row.downloadReports,
    canManageOthersRecords: isOwner ? true : row.manageOthersRecords,
    canManageRolesAndDelete: isOwner ? true : row.manageRolesAndDelete,
    canEditRecord,
  };
}

const DEFAULT_CONTEXT_VALUE = buildActivePermissions(
  'visitor',
  DEFAULT_PERMISSIONS_MATRIX,
  null,
  true,
);

export const PermissionsContext = createContext<ActivePermissionsContextValue>(DEFAULT_CONTEXT_VALUE);

export function usePermissions(): ActivePermissionsContextValue {
  return useContext(PermissionsContext);
}

/**
 * Instant 0-read getter for cached permissions matrix.
 */
export function getCachedPermissionsMatrix(): PermissionsMatrix {
  const cached = peekCache<PermissionsMatrix>(PERMISSIONS_MATRIX_CACHE_KEY);
  return cached ? sanitizePermissionsMatrix(cached) : DEFAULT_PERMISSIONS_MATRIX;
}

/**
 * Loads the permissions matrix from `migratedLegacy/userRoles/docs/permissions-matrix`
 * with 30-min localStorage cache and 0 onSnapshot calls.
 */
export async function loadPermissionsMatrix(forceRefresh = false): Promise<PermissionsMatrix> {
  try {
    const res = await cachedFetch<PermissionsMatrix>(
      PERMISSIONS_MATRIX_CACHE_KEY,
      CACHE_TTL.USERS_ROLES_MS,
      async () => {
        if (USE_SUPABASE) {
          const sbDoc = await sbGetDoc(USER_ROLES_MIGRATED_COL, PERMISSIONS_MATRIX_DOC_ID, {
            forceRefresh,
            useCache: false,
          });
          if (!sbDoc) return DEFAULT_PERMISSIONS_MATRIX;
          const data = sbDoc.data as { matrix?: unknown };
          return sanitizePermissionsMatrix(data?.matrix ?? data);
        }
        const snap = await getDoc(
          doc(db, MIGRATED_ROOT, USER_ROLES_MIGRATED_COL, 'docs', PERMISSIONS_MATRIX_DOC_ID),
        );
        recordNetworkQuery(1, false, `${MIGRATED_ROOT}/${USER_ROLES_MIGRATED_COL}/docs/${PERMISSIONS_MATRIX_DOC_ID}`, 'getDoc');
        if (!snap.exists()) return DEFAULT_PERMISSIONS_MATRIX;
        const data = snap.data() as { matrix?: unknown };
        return sanitizePermissionsMatrix(data?.matrix ?? data);
      },
      {
        forceRefresh,
        persistLocal: true,
        isValidCache: (m) => Boolean(m && typeof m === 'object' && m.owner),
        shouldCache: () => true,
        sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
      },
    );
    return sanitizePermissionsMatrix(res.data);
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err), 'firebase');
    }
    return getCachedPermissionsMatrix();
  }
}

/**
 * Saves the updated permissions matrix to `migratedLegacy/userRoles/docs/permissions-matrix`
 * and updates the 30-min local cache optimistically (zero re-reads).
 */
export async function savePermissionsMatrix(
  nextMatrix: PermissionsMatrix,
  adminUid: string,
): Promise<PermissionsMatrix> {
  const sanitized = sanitizePermissionsMatrix(nextMatrix);
  // Optimistic local update immediately
  setCacheEntry(PERMISSIONS_MATRIX_CACHE_KEY, sanitized, CACHE_TTL.USERS_ROLES_MS, true);

  try {
    if (USE_SUPABASE) {
      await sbUpsertDoc(
        USER_ROLES_MIGRATED_COL,
        PERMISSIONS_MATRIX_DOC_ID,
        {
          docType: 'permissionsMatrix',
          matrix: sanitized,
          updatedBy: adminUid,
          updatedAt: new Date().toISOString(),
        },
        adminUid,
      );
      return sanitized;
    }
    await setDoc(
      doc(db, MIGRATED_ROOT, USER_ROLES_MIGRATED_COL, 'docs', PERMISSIONS_MATRIX_DOC_ID),
      {
        docType: 'permissionsMatrix',
        matrix: sanitized,
        updatedBy: adminUid,
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
  } catch (err) {
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err), 'firebase');
    }
    throw err;
  }

  return sanitized;
}

function safeRoleDocId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_:\-\.]/g, '_').slice(0, 96);
  return cleaned && cleaned !== PERMISSIONS_MATRIX_DOC_ID ? cleaned : `u-${Date.now()}`;
}

function formatRegistrationDate(val: unknown): string {
  if (!val) return '—';
  try {
    if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
      return (val as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
    }
    if (typeof val === 'string' && val.trim()) return val.trim().slice(0, 10);
  } catch {
    // Ignore date formatting failure
  }
  return '—';
}

function isValidAuthUidFormat(uid: string): boolean {
  return /^[a-zA-Z0-9_-]{1,64}$/.test(uid.trim()) && !uid.startsWith('mig-user-');
}

/**
 * Loads all managed user accounts by merging:
 * - Existing `/userRoles` & migrated users (cached 30 min via `listUserRolesForAdmin`)
 * - Overrides persisted in `migratedLegacy/userRoles/docs` (cached 30 min)
 * 0 `onSnapshot` calls.
 */
export async function loadManagedUsersWithRoles(forceRefresh = false): Promise<{
  users: ManagedUserAccount[];
  source: 'cache' | 'network';
}> {
  const res = await cachedFetch<ManagedUserAccount[]>(
    MANAGED_USERS_CACHE_KEY,
    CACHE_TTL.USERS_ROLES_MS,
    async () => {
      const [baseUsers, overrideDocs] = await Promise.all([
        listUserRolesForAdmin(25, forceRefresh).catch(() => [] as UserRoleRecord[]),
        USE_SUPABASE
          ? sbGetCollection(USER_ROLES_MIGRATED_COL, {
              limit: 250,
              forceRefresh,
              useCache: false,
            })
              .then((rows) => rows.map((r) => ({ id: r.id, data: r.data })))
              .catch(() => [] as Array<{ id: string; data: Record<string, unknown> }>)
          : getDocs(query(collection(db, MIGRATED_ROOT, USER_ROLES_MIGRATED_COL, 'docs'), limit(100)))
              .then((snap) => {
                recordNetworkQuery(Math.max(1, snap.size), false, `${MIGRATED_ROOT}/${USER_ROLES_MIGRATED_COL}/docs`, 'getDocs');
                return snap.docs.map((d) => ({
                  id: d.id,
                  data: (d.data() || {}) as Record<string, unknown>,
                }));
              })
              .catch(() => [] as Array<{ id: string; data: Record<string, unknown> }>),
      ]);

      const overridesByKey = new Map<string, Record<string, unknown>>();
      overrideDocs.forEach((d) => {
        if (d.id === PERMISSIONS_MATRIX_DOC_ID) return;
        const data = d.data || {};
        if (data.docType !== 'userRole') return;
        overridesByKey.set(d.id, data);
        if (typeof data.email === 'string' && data.email.trim()) {
          overridesByKey.set(data.email.trim().toLowerCase(), data);
        }
      });

      const merged = new Map<string, ManagedUserAccount>();

      const addAccount = (acc: ManagedUserAccount) => {
        const key = acc.email ? acc.email.trim().toLowerCase() : acc.uid;
        if (!merged.has(key)) merged.set(key, acc);
      };

      for (const u of baseUsers) {
        const emailLower = (u.email || '').trim().toLowerCase();
        const ov = overridesByKey.get(u.uid) || overridesByKey.get(safeRoleDocId(u.uid)) || (emailLower ? overridesByKey.get(emailLower) : undefined);
        const primaryOwner = isPrimaryOwnerEmail(u.email);
        const ovRole = typeof ov?.canonicalRole === 'string' ? (ov.canonicalRole as CanonicalRole) : null;
        const canonicalRole: CanonicalRole = primaryOwner
          ? 'owner'
          : ovRole && CANONICAL_ROLES.includes(ovRole)
            ? ovRole
            : appRoleToCanonicalRole(u.role, u.email, true);
        const active = primaryOwner
          ? true
          : typeof ov?.active === 'boolean'
            ? ov.active
            : u.active;

        addAccount({
          uid: u.uid,
          docId: safeRoleDocId(u.uid),
          email: u.email,
          displayName: (typeof ov?.displayName === 'string' && ov.displayName.trim()) ? ov.displayName.trim() : u.displayName,
          photoUrl: typeof ov?.photoUrl === 'string' ? ov.photoUrl : undefined,
          company: u.company,
          canonicalRole,
          active,
          registeredAt:
            (typeof ov?.registeredAt === 'string' && ov.registeredAt) ||
            formatRegistrationDate(u.createdAt),
          isPrimaryOwner: primaryOwner,
          isAuthUid: isValidAuthUidFormat(u.uid),
          updatedAt: typeof ov?.updatedAt === 'string' ? ov.updatedAt : undefined,
        });
      }

      // Include any override-only user docs not yet present in baseUsers
      overrideDocs.forEach((d) => {
        if (d.id === PERMISSIONS_MATRIX_DOC_ID) return;
        const ov = d.data || {};
        if (ov.docType !== 'userRole') return;
        const email = typeof ov.email === 'string' ? ov.email.trim() : '';
        const key = email ? email.toLowerCase() : d.id;
        if (merged.has(key)) return;
        const primaryOwner = isPrimaryOwnerEmail(email);
        const ovRole = typeof ov.canonicalRole === 'string' ? (ov.canonicalRole as CanonicalRole) : 'visitor';
        const canonicalRole: CanonicalRole = primaryOwner
          ? 'owner'
          : CANONICAL_ROLES.includes(ovRole)
            ? ovRole
            : 'visitor';
        addAccount({
          uid: typeof ov.uid === 'string' && ov.uid ? ov.uid : d.id,
          docId: d.id,
          email,
          displayName: typeof ov.displayName === 'string' && ov.displayName ? ov.displayName : email.split('@')[0] || 'مستخدم',
          photoUrl: typeof ov.photoUrl === 'string' ? ov.photoUrl : undefined,
          company: typeof ov.company === 'string' ? ov.company : undefined,
          canonicalRole,
          active: primaryOwner ? true : typeof ov.active === 'boolean' ? ov.active : canonicalRole !== 'visitor',
          registeredAt: typeof ov.registeredAt === 'string' ? ov.registeredAt : '—',
          isPrimaryOwner: primaryOwner,
          isAuthUid: isValidAuthUidFormat(typeof ov.uid === 'string' ? ov.uid : d.id),
          updatedAt: typeof ov.updatedAt === 'string' ? ov.updatedAt : undefined,
        });
      });

      const order: Record<CanonicalRole, number> = {
        owner: 0,
        supervisor: 1,
        employee: 2,
        visitor: 3,
      };
      return Array.from(merged.values()).sort((a, b) => {
        if (a.isPrimaryOwner && !b.isPrimaryOwner) return -1;
        if (!a.isPrimaryOwner && b.isPrimaryOwner) return 1;
        const diff = order[a.canonicalRole] - order[b.canonicalRole];
        if (diff !== 0) return diff;
        return a.displayName.localeCompare(b.displayName, 'ar');
      });
    },
    {
      forceRefresh,
      persistLocal: true,
      isValidCache: (arr) => Array.isArray(arr),
      shouldCache: () => true,
      sourceBackend: USE_SUPABASE ? 'supabase' : 'firebase',
    },
  );

  return { users: res.data, source: res.source };
}

/**
 * Updates a user's canonical role (`owner`/`supervisor`/`employee`/`visitor`) and/or
 * account status (`active`/`suspended`) in `migratedLegacy/userRoles/docs/{docId}`,
 * keeps V3 `/userRoles/{uid}` + `/admins/{uid}` aligned when target has a V3 Auth UID,
 * and applies an Optimistic Local Update without re-reading the entire table.
 */
export async function updateManagedUserRoleOrStatus(params: {
  target: ManagedUserAccount;
  nextRole?: CanonicalRole;
  nextActive?: boolean;
  currentAdmin: User;
  currentList: ManagedUserAccount[];
}): Promise<ManagedUserAccount[]> {
  const { target, currentAdmin, currentList } = params;
  const nextRole = params.nextRole ?? target.canonicalRole;
  const nextActive = params.nextActive ?? target.active;

  if (target.isPrimaryOwner) {
    if (nextRole !== 'owner') {
      throw new Error('لا يمكن تغيير دور المالك الأساسي للنظام.');
    }
    if (!nextActive) {
      throw new Error('لا يمكن تعطيل حساب المالك الأساسي للنظام.');
    }
  }
  if (target.uid === currentAdmin.uid && (nextRole !== 'owner' || !nextActive)) {
    throw new Error('لا يمكنك تخفيض صلاحية حسابك الحالي أو تعطيله لتجنب قفل النظام.');
  }

  const nowIso = new Date().toISOString();
  const updatedAccount: ManagedUserAccount = {
    ...target,
    canonicalRole: nextRole,
    active: nextActive,
    updatedAt: nowIso,
  };

  const nextList = currentList.map((u) => (u.docId === target.docId && u.uid === target.uid ? updatedAccount : u));
  // Optimistic local update (0 extra table re-reads)
  setCacheEntry(MANAGED_USERS_CACHE_KEY, nextList, CACHE_TTL.USERS_ROLES_MS, true);

  try {
    if (USE_SUPABASE) {
      const ovDocId = safeRoleDocId(target.docId || target.uid);
      await sbUpsertDoc(
        USER_ROLES_MIGRATED_COL,
        ovDocId,
        {
          docType: 'userRole',
          uid: target.uid,
          email: target.email,
          displayName: target.displayName,
          photoUrl: target.photoUrl || '',
          company: target.company || '',
          canonicalRole: nextRole,
          active: nextActive,
          registeredAt: target.registeredAt || '—',
          updatedBy: currentAdmin.uid,
          updatedAt: nowIso,
        },
        currentAdmin.uid,
      );
      if (target.isAuthUid && isValidAuthUidFormat(target.uid)) {
        const rootRole: ManagedRole = !nextActive
          ? 'VISITOR'
          : canonicalRoleToManagedRole(nextRole);
        const rootActive = rootRole !== 'VISITOR';
        const rolePayload: Record<string, unknown> = {
          uid: target.uid,
          email: target.email.trim().slice(0, 160),
          displayName: target.displayName.trim().slice(0, 120),
          role: rootRole,
          active: rootActive,
          updatedBy: currentAdmin.uid,
          updatedAt: nowIso,
        };
        if (target.company?.trim()) rolePayload.company = target.company.trim().slice(0, 100);
        await sbUpsertDoc('userRoles', target.uid, rolePayload, currentAdmin.uid);
        if (nextActive && nextRole === 'owner') {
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
      }
      return nextList;
    }

    const batch = writeBatch(db);
    const migRef = doc(db, MIGRATED_ROOT, USER_ROLES_MIGRATED_COL, 'docs', safeRoleDocId(target.docId || target.uid));
    batch.set(
      migRef,
      {
        docType: 'userRole',
        uid: target.uid,
        email: target.email,
        displayName: target.displayName,
        photoUrl: target.photoUrl || '',
        company: target.company || '',
        canonicalRole: nextRole,
        active: nextActive,
        registeredAt: target.registeredAt || '—',
        updatedBy: currentAdmin.uid,
        updatedAt: nowIso,
      },
      { merge: true },
    );

    // Sync root V3 RBAC docs if this account has a real V3 Firebase Auth UID
    if (target.isAuthUid && isValidAuthUidFormat(target.uid)) {
      const rootRole: ManagedRole = !nextActive
        ? 'VISITOR'
        : canonicalRoleToManagedRole(nextRole);
      const rootActive = rootRole !== 'VISITOR';
      const rootRoleRef = doc(db, 'userRoles', target.uid);
      const rootAdminRef = doc(db, 'admins', target.uid);

      const [existingRoleSnap, existingAdminSnap] = await Promise.all([
        getDoc(rootRoleRef).catch(() => null),
        getDoc(rootAdminRef).catch(() => null),
      ]);

      const rolePayload: Record<string, unknown> = {
        uid: target.uid,
        email: target.email.trim().slice(0, 160),
        displayName: target.displayName.trim().slice(0, 120),
        role: rootRole,
        active: rootActive,
        updatedBy: currentAdmin.uid,
        updatedAt: serverTimestamp(),
      };
      if (target.company?.trim()) rolePayload.company = target.company.trim().slice(0, 100);

      if (existingRoleSnap?.exists()) {
        batch.update(rootRoleRef, rolePayload);
      } else {
        batch.set(rootRoleRef, { ...rolePayload, createdAt: serverTimestamp() });
      }

      if (nextActive && nextRole === 'owner') {
        if (existingAdminSnap?.exists()) {
          batch.update(rootAdminRef, {
            email: target.email.trim().slice(0, 160),
            displayName: target.displayName.trim().slice(0, 120),
          });
        } else {
          batch.set(rootAdminRef, {
            email: target.email.trim().slice(0, 160),
            displayName: target.displayName.trim().slice(0, 120),
            createdAt: serverTimestamp(),
          });
        }
      } else if (existingAdminSnap?.exists()) {
        batch.delete(rootAdminRef);
      }
    }

    await batch.commit();
    return nextList;
  } catch (err) {
    // Revert optimistic update on failure
    setCacheEntry(MANAGED_USERS_CACHE_KEY, currentList, CACHE_TTL.USERS_ROLES_MS, true);
    if (!USE_SUPABASE && isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err), 'firebase');
    }
    throw err;
  }
}
