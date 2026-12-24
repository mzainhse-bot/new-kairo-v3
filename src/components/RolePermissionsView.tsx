import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  Crown,
  Eye,
  Lock,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  UserCheck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import {
  CANONICAL_ROLE_META,
  CANONICAL_ROLES,
  DEFAULT_PERMISSIONS_MATRIX,
  loadManagedUsersWithRoles,
  loadPermissionsMatrix,
  PERMISSION_DEFINITIONS,
  savePermissionsMatrix,
  updateManagedUserRoleOrStatus,
  type CanonicalRole,
  type ManagedUserAccount,
  type PermissionKey,
  type PermissionsMatrix,
} from '../lib/permissionsService';

interface RolePermissionsViewProps {
  currentUser: User;
  isOwner: boolean;
  onMatrixChanged?: (matrix: PermissionsMatrix) => void;
}

const ROLE_ICONS: Record<CanonicalRole, typeof Crown> = {
  owner: Crown,
  supervisor: ShieldCheck,
  employee: UserCheck,
  visitor: Eye,
};

function getInitials(name: string, email: string): string {
  const src = (name || email || 'U').trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function ToggleSwitch({
  checked,
  disabled,
  onChange,
  label,
  tone = 'amber',
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  label: string;
  tone?: 'amber' | 'emerald';
}) {
  const activeBg = tone === 'emerald' ? 'bg-emerald-500' : 'bg-amber-500';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
        checked ? `${activeBg} border-white/30` : 'bg-slate-700/80 border-white/15'
      } ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:brightness-110'}`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
          checked ? '-translate-x-5' : '-translate-x-1'
        }`}
      />
    </button>
  );
}

export function RolePermissionsView({
  currentUser,
  isOwner,
  onMatrixChanged,
}: RolePermissionsViewProps) {
  const [matrix, setMatrix] = useState<PermissionsMatrix>(DEFAULT_PERMISSIONS_MATRIX);
  const [savedMatrixJson, setSavedMatrixJson] = useState<string>(
    JSON.stringify(DEFAULT_PERMISSIONS_MATRIX),
  );
  const [users, setUsers] = useState<ManagedUserAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [savingMatrix, setSavingMatrix] = useState(false);
  const [busyUserKey, setBusyUserKey] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | CanonicalRole>('all');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const showToast = useCallback((type: 'ok' | 'err', msg: string) => {
    setToast({ type, msg });
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4500);
  }, []);

  const loadAll = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const [loadedMatrix, loadedUsers] = await Promise.all([
        loadPermissionsMatrix(forceRefresh),
        loadManagedUsersWithRoles(forceRefresh),
      ]);
      setMatrix(loadedMatrix);
      setSavedMatrixJson(JSON.stringify(loadedMatrix));
      setUsers(loadedUsers.users);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذّر تحميل بيانات الأدوار والصلاحيات.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showToast]);

  const didInitRolesRef = useRef(false);

  useEffect(() => {
    if (isOwner && !didInitRolesRef.current) {
      didInitRolesRef.current = true;
      void loadAll(false);
    }
  }, [isOwner, loadAll]);

  const roleCounts = useMemo(() => {
    const counts: Record<CanonicalRole, number> = {
      owner: 0,
      supervisor: 0,
      employee: 0,
      visitor: 0,
    };
    for (const u of users) {
      counts[u.canonicalRole] = (counts[u.canonicalRole] || 0) + 1;
    }
    return counts;
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.canonicalRole !== roleFilter) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.company || '').toLowerCase().includes(q)
      );
    });
  }, [users, searchQuery, roleFilter]);

  const isMatrixDirty = JSON.stringify(matrix) !== savedMatrixJson;

  const handleTogglePermission = (role: CanonicalRole, key: PermissionKey) => {
    if (role === 'owner') return; // Owner locked ON to prevent self-lockout
    setMatrix((prev) => ({
      ...prev,
      [role]: {
        ...prev[role],
        [key]: !prev[role][key],
      },
    }));
  };

  const handleSaveMatrix = async () => {
    setSavingMatrix(true);
    try {
      const saved = await savePermissionsMatrix(matrix, currentUser.uid);
      setMatrix(saved);
      setSavedMatrixJson(JSON.stringify(saved));
      onMatrixChanged?.(saved);
      showToast('ok', 'تم حفظ مصفوفة الصلاحيات وتحديث الكاش المحلي فوراً.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذّر حفظ مصفوفة الصلاحيات.');
    } finally {
      setSavingMatrix(false);
    }
  };

  const handleRoleChange = async (account: ManagedUserAccount, nextRole: CanonicalRole) => {
    if (account.canonicalRole === nextRole) return;
    setBusyUserKey(account.docId);
    const prevUsers = users;
    try {
      const nextUsers = await updateManagedUserRoleOrStatus({
        target: account,
        nextRole,
        nextActive: nextRole === 'visitor' ? account.active : true,
        currentAdmin: currentUser,
        currentList: users,
      });
      setUsers(nextUsers);
      showToast(
        'ok',
        `تم تغيير دور "${account.displayName}" إلى ${CANONICAL_ROLE_META[nextRole].titleAr} (${CANONICAL_ROLE_META[nextRole].titleEn}).`,
      );
    } catch (err) {
      setUsers(prevUsers);
      showToast('err', err instanceof Error ? err.message : 'تعذّر تحديث دور المستخدم.');
    } finally {
      setBusyUserKey(null);
    }
  };

  const handleToggleActive = async (account: ManagedUserAccount) => {
    setBusyUserKey(account.docId);
    const prevUsers = users;
    const nextActive = !account.active;
    try {
      const nextUsers = await updateManagedUserRoleOrStatus({
        target: account,
        nextActive,
        currentAdmin: currentUser,
        currentList: users,
      });
      setUsers(nextUsers);
      showToast(
        'ok',
        nextActive
          ? `تم تفعيل حساب "${account.displayName}".`
          : `تم تعطيل حساب "${account.displayName}" مؤقتاً.`,
      );
    } catch (err) {
      setUsers(prevUsers);
      showToast('err', err instanceof Error ? err.message : 'تعذّر تغيير حالة الحساب.');
    } finally {
      setBusyUserKey(null);
    }
  };

  // Strict Owner-only guard
  if (!isOwner) {
    return (
      <div
        dir="rtl"
        className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-10 text-center text-white space-y-3"
      >
        <Lock className="w-10 h-10 text-rose-300 mx-auto" />
        <h1 className="text-lg font-extrabold">هذه الصفحة متاحة للمالك (Owner) فقط</h1>
        <p className="text-xs text-slate-300">
          لا يملك حسابك الحالي صلاحية الوصول إلى إدارة الأدوار والصلاحيات.
        </p>
      </div>
    );
  }

  return (
    <div dir="rtl" className="space-y-6 text-white">
      {/* Feedback Banner */}
      {toast && (
        <div
          className={`rounded-xl backdrop-blur-md px-4 py-2.5 text-xs sm:text-sm font-bold flex items-center justify-between gap-3 border ${
            toast.type === 'ok'
              ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100'
              : 'bg-rose-500/20 border-rose-400/40 text-rose-100'
          }`}
        >
          <span>{toast.msg}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-500/30 to-orange-600/20 border border-amber-400/40 flex items-center justify-center shrink-0">
            <UserCog className="w-6 h-6 text-amber-300" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-white">
              إدارة الأدوار والصلاحيات
              <span className="text-amber-300 text-sm sm:text-base mr-2">• Role & Permissions</span>
            </h1>
            <p className="text-xs text-slate-300 mt-1">
              التحكم الكامل في صلاحيات الأدوار الأربعة وحسابات المستخدمين (متاح للمالك فقط)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 border border-white/20 text-white cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            تحديث البيانات
          </button>

          <button
            type="button"
            onClick={() => void handleSaveMatrix()}
            disabled={savingMatrix || !isMatrixDirty}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer transition-all disabled:opacity-50 ${
              isMatrixDirty
                ? 'bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 shadow-lg'
                : 'bg-emerald-500/20 border border-emerald-400/35 text-emerald-200'
            }`}
          >
            {isMatrixDirty ? (
              <>
                <Save className="w-3.5 h-3.5" />
                {savingMatrix ? 'جارٍ الحفظ...' : 'حفظ التغييرات'}
              </>
            ) : (
              <>
                <Check className="w-3.5 h-3.5" />
                محفوظ
              </>
            )}
          </button>
        </div>
      </div>

      {/* SECTION 1: 4 Core Role Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {CANONICAL_ROLES.map((roleKey) => {
          const meta = CANONICAL_ROLE_META[roleKey];
          const Icon = ROLE_ICONS[roleKey];
          const count = roleCounts[roleKey] || 0;
          const activeFilter = roleFilter === roleKey;
          return (
            <button
              key={roleKey}
              type="button"
              onClick={() => setRoleFilter((prev) => (prev === roleKey ? 'all' : roleKey))}
              className={`text-right rounded-2xl border backdrop-blur-md p-4 bg-slate-900/55 bg-gradient-to-br ${meta.accentBg} ${meta.accentBorder} transition-all hover:-translate-y-0.5 cursor-pointer ${
                activeFilter ? 'ring-2 ring-amber-400/70' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-slate-950/50 border border-white/15 flex items-center justify-center">
                    <Icon className={`w-5 h-5 ${meta.accentText}`} />
                  </div>
                  <div>
                    <div className="font-extrabold text-sm text-white">
                      {meta.titleAr}
                    </div>
                    <div className={`text-[11px] font-bold ${meta.accentText}`} dir="ltr">
                      {meta.titleEn}
                    </div>
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded-lg text-xs font-extrabold border ${meta.accentBadge}`}>
                  {count}
                </span>
              </div>
              <p className="text-[11px] text-slate-200 leading-relaxed mt-3">
                {meta.summaryAr}
              </p>
            </button>
          );
        })}
      </section>

      {/* SECTION 2: Interactive Permissions Matrix */}
      <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl overflow-hidden">
        <div className="p-5 border-b border-white/15 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-amber-300" />
              مصفوفة الصلاحيات (Permissions Matrix)
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              فعّل أو عطّل أي صلاحية لكل دور ثم اضغط «حفظ التغييرات» لتطبيقها فوراً على جميع صفحات وأزرار الموقع.
            </p>
          </div>
          {isMatrixDirty && (
            <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-200 border border-amber-400/35">
              توجد تغييرات غير محفوظة
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-white/5 text-slate-200 border-b border-white/10">
              <tr>
                <th className="py-3.5 px-4 font-extrabold min-w-[260px]">الصلاحية</th>
                {CANONICAL_ROLES.map((r) => (
                  <th key={r} className="py-3.5 px-3 font-extrabold text-center whitespace-nowrap">
                    <div className="text-white">{CANONICAL_ROLE_META[r].titleAr}</div>
                    <div className={`text-[10px] font-bold ${CANONICAL_ROLE_META[r].accentText}`}>
                      {CANONICAL_ROLE_META[r].titleEn}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {PERMISSION_DEFINITIONS.map((perm) => (
                <tr key={perm.key} className="hover:bg-white/5 transition-colors">
                  <td className="py-3.5 px-4">
                    <div className="font-bold text-white">{perm.labelAr}</div>
                    <div className="text-[11px] text-slate-300 mt-0.5">{perm.descAr}</div>
                  </td>
                  {CANONICAL_ROLES.map((roleKey) => {
                    const checked = matrix[roleKey]?.[perm.key] ?? false;
                    const locked = roleKey === 'owner';
                    return (
                      <td key={roleKey} className="py-3.5 px-3 text-center">
                        <div className="inline-flex items-center justify-center gap-1.5">
                          <ToggleSwitch
                            checked={checked}
                            disabled={locked || savingMatrix}
                            onChange={() => handleTogglePermission(roleKey, perm.key)}
                            label={`${perm.labelAr} — ${CANONICAL_ROLE_META[roleKey].titleEn}`}
                          />
                          {locked && (
                            <span title="صلاحيات المالك مقفلة لمنع فقدان التحكم">
                              <Lock className="w-3 h-3 text-amber-300/80" />
                            </span>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 3: Users List */}
      <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl overflow-hidden">
        <div className="p-5 border-b border-white/15 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-sky-300" />
              إدارة حسابات المستخدمين
              <span className="text-xs font-bold text-slate-300">({filteredUsers.length})</span>
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              تغيير الدور أو تفعيل/تعطيل الحساب يتم بتحديث محلي فوري (Optimistic Local Update) دون إعادة قراءة الجدول بالكامل.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {roleFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setRoleFilter('all')}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/35 cursor-pointer"
              >
                إلغاء التصفية ({CANONICAL_ROLE_META[roleFilter].titleAr}) ×
              </button>
            )}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-300 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث بالاسم أو الإيميل..."
                className="w-56 pr-9 pl-3 py-2 text-xs bg-white/10 text-white placeholder:text-slate-300 border border-white/20 focus:border-amber-400/60 rounded-xl focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-white/5 text-slate-200 border-b border-white/10">
              <tr>
                <th className="py-3 px-4 font-bold">المستخدم</th>
                <th className="py-3 px-4 font-bold">الإيميل</th>
                <th className="py-3 px-4 font-bold">تاريخ التسجيل</th>
                <th className="py-3 px-4 font-bold">الدور الحالي</th>
                <th className="py-3 px-4 font-bold text-center">حالة الحساب</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-300">
                    جارٍ تحميل المستخدمين المسجلين...
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    لا توجد حسابات مطابقة للبحث.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((acc) => {
                  const isLocked = acc.isPrimaryOwner || acc.uid === currentUser.uid;
                  const isBusy = busyUserKey === acc.docId;
                  const roleMeta = CANONICAL_ROLE_META[acc.canonicalRole];
                  return (
                    <tr key={`${acc.docId}-${acc.uid}`} className="hover:bg-white/5 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          {acc.photoUrl ? (
                            <img
                              src={acc.photoUrl}
                              alt={acc.displayName}
                              className="w-9 h-9 rounded-full object-cover border border-white/20 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-white/10 border border-white/20 flex items-center justify-center font-extrabold text-[11px] text-amber-200 shrink-0">
                              {getInitials(acc.displayName, acc.email)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-bold text-white flex items-center gap-1.5">
                              <span className="truncate">{acc.displayName}</span>
                              {acc.isPrimaryOwner && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/35 shrink-0">
                                  المالك الأساسي
                                </span>
                              )}
                            </div>
                            {acc.company && (
                              <div className="text-[10px] text-slate-400 truncate">{acc.company}</div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4 font-mono text-slate-200" dir="ltr">
                        {acc.email || '—'}
                      </td>

                      <td className="py-3 px-4 font-mono text-slate-300" dir="ltr">
                        {acc.registeredAt || '—'}
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <select
                            value={acc.canonicalRole}
                            disabled={isLocked || isBusy}
                            onChange={(e) =>
                              void handleRoleChange(acc, e.target.value as CanonicalRole)
                            }
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border bg-slate-800 text-white focus:outline-none focus:border-amber-400 ${
                              isLocked || isBusy ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                            } ${roleMeta.accentBorder}`}
                          >
                            {CANONICAL_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {CANONICAL_ROLE_META[r].titleAr} ({r})
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex items-center justify-center gap-2.5">
                          <ToggleSwitch
                            checked={acc.active}
                            disabled={isLocked || isBusy}
                            onChange={() => void handleToggleActive(acc)}
                            label={`حالة حساب ${acc.displayName}`}
                            tone="emerald"
                          />
                          <span
                            className={`text-[11px] font-bold min-w-[54px] text-right ${
                              acc.active ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {acc.active ? 'مفعّل' : 'موقوف'}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
