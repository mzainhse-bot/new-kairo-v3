import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  RefreshCw,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../lib/firebase';
import {
  createOrAssignUserRoleAsAdmin,
  filterUserRoles,
  formatShortUid,
  isValidUid,
  listUserRolesForAdmin,
  MANAGED_ROLES,
  ROLE_META,
  setUserRoleAsAdmin,
  summarizeUserRoles,
  type ManagedRole,
  type UserRoleRecord,
} from '../lib/userRolesService';

interface UsersRolesViewProps {
  currentUser: User;
}

export function UsersRolesView({ currentUser }: UsersRolesViewProps) {
  const [users, setUsers] = useState<UserRoleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);
  const [copiedUid, setCopiedUid] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | ManagedRole>('ALL');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [newUid, setNewUid] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newRole, setNewRole] = useState<ManagedRole>('SUPERVISOR');
  const [newNotes, setNewNotes] = useState('');
  const [adding, setAdding] = useState(false);

  const loadUsers = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    else setLoading(true);
    setBanner(null);
    try {
      const list = await listUserRolesForAdmin(200);
      setUsers(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذّر تحميل قائمة المستخدمين.';
      setBanner({
        type: 'err',
        text: msg.includes('Missing or insufficient permissions')
          ? 'صلاحيات القراءة مرفوضة على /userRoles. تأكد من نشر قواعد الأمان المحدثة على RMED وتسجيل الدخول بحساب ADMIN.'
          : msg.includes('Quota exceeded')
            ? 'تم الوصول للحد اليومي المجاني لقاعدة البيانات (Quota exceeded).'
            : msg,
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers(false);
  }, [loadUsers]);

  const summary = useMemo(() => summarizeUserRoles(users), [users]);
  const filtered = useMemo(
    () => filterUserRoles(users, searchQuery, roleFilter),
    [users, searchQuery, roleFilter],
  );

  const handleCopyUid = async (uid: string) => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedUid(uid);
      setTimeout(() => setCopiedUid((prev) => (prev === uid ? null : prev)), 1500);
    } catch {
      // Clipboard may be restricted in iframe contexts
    }
  };

  const handleRoleChange = async (target: UserRoleRecord, nextRole: ManagedRole) => {
    if (target.role === nextRole && target.active === (nextRole !== 'VISITOR')) return;
    setBanner(null);
    setUpdatingUid(target.uid);
    try {
      const updated = await setUserRoleAsAdmin({
        target,
        nextRole,
        currentAdmin: currentUser,
      });
      setUsers((prev) => prev.map((u) => (u.uid === updated.uid ? updated : u)));
      setBanner({
        type: 'ok',
        text:
          nextRole === 'VISITOR'
            ? `تم تحويل حساب «${updated.displayName}» إلى VISITOR (قيد المراجعة / موقوف مؤقتاً).`
            : `تم اعتماد حساب «${updated.displayName}» وتحديث دوره إلى ${ROLE_META[nextRole].labelAr}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذّر تحديث دور المستخدم.';
      setBanner({ type: 'err', text: msg });
    } finally {
      setUpdatingUid(null);
    }
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    if (!isValidUid(newUid)) {
      setBanner({
        type: 'err',
        text: 'معرّف الـ UID غير صالح. يجب أن يحتوي على أحرف إنجليزية وأرقام أو (-) أو (_) فقط.',
      });
      return;
    }
    setAdding(true);
    try {
      const created = await createOrAssignUserRoleAsAdmin({
        uid: newUid,
        email: newEmail,
        displayName: newDisplayName,
        company: newCompany,
        notes: newNotes,
        role: newRole,
        currentAdmin: currentUser,
      });
      setUsers((prev) => {
        const exists = prev.some((u) => u.uid === created.uid);
        return exists
          ? prev.map((u) => (u.uid === created.uid ? created : u))
          : [created, ...prev];
      });
      setNewUid('');
      setNewEmail('');
      setNewDisplayName('');
      setNewCompany('');
      setNewNotes('');
      setNewRole('SUPERVISOR');
      setAddOpen(false);
      setBanner({
        type: 'ok',
        text: `تم حفظ صلاحية المستخدم «${created.displayName}» بدور ${ROLE_META[newRole].labelAr} بنجاح.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذّر حفظ بيانات المستخدم.',
      });
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold bg-emerald-50 text-emerald-900 border border-emerald-200 rounded-md">
            <Database className="w-3.5 h-3.5" />
            <span>RMED فقط (gen-lang-client-0048081749) · صفر استعلامات على rmed-c2cbd</span>
          </div>
          <h1 className="text-2xl font-extrabold text-[#0f223d] flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-[#f97316]" />
            <span>إدارة واعتماد المستخدمين (Users & Roles)</span>
          </h1>
          <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
            اعتماد الحسابات الجديدة المنتظرة بدور <strong dir="ltr">VISITOR</strong> وتغيير صلاحيات المستخدمين بضغطة زر داخل{' '}
            <code dir="ltr" className="px-1 py-0.5 bg-slate-100 rounded font-mono text-[11px]">/userRoles/{'{uid}'}</code>.
            عند ترقية مستخدم إلى <strong dir="ltr">ADMIN</strong> تتم مزامنة{' '}
            <code dir="ltr" className="px-1 py-0.5 bg-slate-100 rounded font-mono text-[11px]">/admins/{'{uid}'}</code> تلقائياً في نفس العملية.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void loadUsers(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#0f223d] bg-white hover:bg-slate-50 border border-slate-300 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            تحديث القائمة
          </button>
          <button
            type="button"
            onClick={() => setAddOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0f223d] hover:bg-[#19355c] rounded-lg cursor-pointer"
          >
            <UserPlus className="w-4 h-4 text-[#f5c842]" />
            {addOpen ? 'إغلاق نموذج الإضافة' : 'إضافة / اعتماد مستخدم بـ UID'}
          </button>
        </div>
      </div>

      {/* Status Banner */}
      {banner && (
        <div
          className={`px-4 py-3 text-xs font-semibold rounded-xl border flex items-start justify-between gap-3 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2">
            {banner.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed">{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-0.5 hover:opacity-70 cursor-pointer shrink-0"
            aria-label="إغلاق التنبيه"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
            <Users className="w-3.5 h-3.5" />
            إجمالي الحسابات
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#0f223d] mt-1">
            {summary.total}
          </div>
        </div>
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold text-amber-900 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" />
            منتظر / موقوف (VISITOR)
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-amber-900 mt-1">
            {summary.pendingVisitor}
          </div>
        </div>
        <div className="bg-purple-50/70 border border-purple-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold text-purple-900">مديرو النظام (ADMIN)</div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-purple-900 mt-1">
            {summary.admin}
          </div>
        </div>
        <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold text-blue-900">المشرفون (SUPERVISOR)</div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-blue-900 mt-1">
            {summary.supervisor}
          </div>
        </div>
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold text-emerald-900">الطبيون (MEDICAL)</div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-emerald-900 mt-1">
            {summary.medical}
          </div>
        </div>
      </section>

      {/* Manual Add / Pre-authorize Form */}
      {addOpen && (
        <form
          onSubmit={(e) => void handleCreateSubmit(e)}
          className="bg-white border-2 border-[#0f223d]/20 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-[#0f223d]">
                إضافة أو اعتماد مستخدم يدوياً باستخدام Firebase Auth UID
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                يمكنك نسخ معرّف الـ UID من شاشة انتظار المستخدم أو من Firebase Auth Console ومنحه الدور المناسب فوراً.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">معرّف Firebase Auth UID *</label>
              <input
                type="text"
                dir="ltr"
                required
                value={newUid}
                onChange={(e) => setNewUid(e.target.value)}
                placeholder="مثال: aB1cD2eF3gH4iJ5kL6mN..."
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">البريد الإلكتروني *</label>
              <input
                type="email"
                dir="ltr"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="name@company.com"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">الاسم الكامل</label>
              <input
                type="text"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                placeholder="اسم الموظف أو المشرف"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">الشركة / القسم (اختياري)</label>
              <input
                type="text"
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
                placeholder="RMED / المقاول"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">الدور المطلوب *</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as ManagedRole)}
                className="w-full px-3 py-2 text-xs font-bold border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
              >
                {MANAGED_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_META[r].labelAr}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">ملاحظة إدارية (اختياري)</label>
              <input
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="سبب الاعتماد أو الموقع"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={adding}
              className="px-5 py-2 text-xs font-bold text-white bg-[#f97316] hover:bg-[#ea580c] disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {adding ? 'جاري الحفظ...' : 'حفظ الدور'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Role Filters */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث بالاسم أو البريد الإلكتروني أو الدور أو UID..."
              className="w-full pr-9 pl-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `الكل (${summary.total})` },
                { id: 'VISITOR', label: `VISITOR (${summary.pendingVisitor})` },
                { id: 'ADMIN', label: `ADMIN (${summary.admin})` },
                { id: 'SUPERVISOR', label: `SUPERVISOR (${summary.supervisor})` },
                { id: 'MEDICAL', label: `MEDICAL (${summary.medical})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setRoleFilter(f.id)}
                className={`px-3 py-1.5 text-[11px] font-bold rounded-lg border cursor-pointer transition-colors ${
                  roleFilter === f.id
                    ? 'bg-[#0f223d] text-white border-[#0f223d]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm font-semibold text-slate-500">
            جاري تحميل المستخدمين من قاعدة RMED...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="text-sm font-bold text-[#0f223d]">
              {users.length === 0
                ? 'لا يوجد مستخدمون مسجلون في /userRoles بعد'
                : 'لا توجد نتائج مطابقة للبحث أو الفلتر الحالي'}
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {users.length === 0
                ? 'بمجرد تسجيل دخول أي مستخدم جديد سيظهر هنا تلقائياً بدور VISITOR بانتظار اعتمادك، أو يمكنك إضافته يدوياً عبر زر «إضافة / اعتماد مستخدم بـ UID».'
                : 'جرّب مسح نص البحث أو اختيار فلتر «الكل».'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse min-w-[820px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-bold">المستخدم / البريد الإلكتروني</th>
                  <th className="px-4 py-3 font-bold">UID المختصر</th>
                  <th className="px-4 py-3 font-bold">الدور الحالي</th>
                  <th className="px-4 py-3 font-bold">حالة الاعتماد</th>
                  <th className="px-4 py-3 font-bold">تغيير الدور / الاعتماد بضغطة زر</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => {
                  const meta = ROLE_META[item.role] || ROLE_META.VISITOR;
                  const isBusy = updatingUid === item.uid;
                  const isBootstrapped =
                    item.email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
                  const isSelf = item.uid === currentUser.uid;
                  const isApproved = item.active && item.role !== 'VISITOR';

                  return (
                    <tr key={item.uid} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3.5 align-middle">
                        <div className="font-bold text-[#0f223d] flex items-center gap-1.5">
                          <span>{item.displayName}</span>
                          {isSelf && (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-slate-200 text-slate-700">
                              أنت
                            </span>
                          )}
                          {isBootstrapped && (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-purple-100 text-purple-800">
                              أساسي
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5" dir="ltr">
                          {item.email || '—'}
                        </div>
                        {item.company && (
                          <div className="text-[10px] text-slate-400 mt-0.5">{item.company}</div>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-middle whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleCopyUid(item.uid)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 font-mono text-[11px] text-slate-700 cursor-pointer"
                          title={`نسخ UID الكامل: ${item.uid}`}
                          dir="ltr"
                        >
                          <span>{formatShortUid(item.uid)}</span>
                          {copiedUid === item.uid ? (
                            <Check className="w-3 h-3 text-emerald-700" />
                          ) : (
                            <Copy className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </td>

                      <td className="px-4 py-3.5 align-middle whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 text-[11px] font-bold rounded-md border ${meta.badgeCls}`}
                          dir="ltr"
                        >
                          {item.role}
                        </span>
                      </td>

                      <td className="px-4 py-3.5 align-middle whitespace-nowrap">
                        {isApproved ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            معتمد ونشط
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-md bg-amber-50 text-amber-900 border border-amber-200">
                            <Clock className="w-3.5 h-3.5" />
                            بانتظار الاعتماد
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-middle">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {MANAGED_ROLES.map((roleOpt) => {
                            const isCurrent = item.role === roleOpt;
                            const isProtectedAdmin =
                              (isBootstrapped || isSelf) && roleOpt !== 'ADMIN';
                            const disabled = isBusy || isCurrent || isProtectedAdmin;
                            const optMeta = ROLE_META[roleOpt];
                            return (
                              <button
                                key={roleOpt}
                                type="button"
                                disabled={disabled}
                                onClick={() => void handleRoleChange(item, roleOpt)}
                                title={
                                  isProtectedAdmin
                                    ? 'لا يمكن خفض صلاحية المدير الأساسي أو حسابك الحالي'
                                    : optMeta.descAr
                                }
                                className={`px-2.5 py-1 text-[11px] font-bold rounded-md border transition-colors ${
                                  isCurrent
                                    ? `${optMeta.activeBtnCls} cursor-default`
                                    : isProtectedAdmin
                                      ? 'bg-slate-50 text-slate-300 border-slate-200 cursor-not-allowed'
                                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100 cursor-pointer disabled:opacity-50'
                                }`}
                                dir="ltr"
                              >
                                {isBusy && !isCurrent ? '...' : roleOpt}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-[11px] text-slate-600 leading-relaxed space-y-1">
        <div className="font-bold text-[#0f223d]">ملاحظات أمنية (القواعد المطبّقة على الخادم):</div>
        <ul className="list-disc pr-5 space-y-0.5">
          <li>قراءة القائمة الكاملة وتعديل الأدوار متاحان حصرياً لدور <strong dir="ltr">ADMIN</strong> فقط.</li>
          <li>المستخدم الجديد يظهر تلقائياً بدور <strong dir="ltr">VISITOR</strong> غير نشط، ولا يمكنه ترقية دوره بنفسه بأي شكل.</li>
          <li>التبديل إلى <strong dir="ltr">VISITOR</strong> يعطّل صلاحية المستخدم فوراً مع الاحتفاظ بسجلّه للمراجعة دون حذف.</li>
        </ul>
      </div>
    </div>
  );
}
