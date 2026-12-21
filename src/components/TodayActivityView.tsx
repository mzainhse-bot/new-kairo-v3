import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  ArrowRight,
  Calendar,
  Clock,
  ExternalLink,
  Eye,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import type { NavViewId } from '../types';
import type { AppUserRole } from '../lib/authErrors';
import {
  ACTIVITY_ACTION_LABELS,
  ACTIVITY_FILTER_OPTIONS,
  ACTIVITY_TYPE_META,
  computeTodayActivityStats,
  filterTodayActivityLogs,
  formatCairoDateLabelAr,
  formatCairoTimeExactAr,
  loadTodayActivityLogs,
  subscribeTodayActivityLogs,
  type ActivityEntityType,
  type ActivityLogEntry,
} from '../lib/activityLogService';
import { formatShortUid, ROLE_META } from '../lib/userRolesService';
import { NewKairoBackdrop } from './NewKairoBackdrop';
import { RmedLogo } from './RmedLogo';

interface TodayActivityViewProps {
  currentUser: User;
  currentRole: AppUserRole;
  onNavigate?: (view: NavViewId) => void;
  standalone?: boolean;
  onBack?: () => void;
}

const GLASS_CARD =
  'bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl';

const ROLE_DARK_BADGE: Record<AppUserRole, string> = {
  ADMIN: 'bg-amber-500/15 text-amber-300 border-amber-400/35',
  SUPERVISOR: 'bg-sky-500/15 text-sky-300 border-sky-400/35',
  MEDICAL: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
  EMPLOYEE: 'bg-purple-500/15 text-purple-300 border-purple-400/35',
  VISITOR: 'bg-white/10 text-slate-300 border-white/15',
};

export function TodayActivityView({
  currentRole,
  onNavigate,
  standalone = false,
  onBack,
}: TodayActivityViewProps) {
  const isAuthorized = currentRole === 'ADMIN' || currentRole === 'SUPERVISOR';
  const [entries, setEntries] = useState<ActivityLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [liveMode, setLiveMode] = useState(false);

  const [selectedUser, setSelectedUser] = useState<string>('all');
  const [selectedType, setSelectedType] = useState<'all' | ActivityEntityType>('all');
  const [search, setSearch] = useState('');
  const [detailEntry, setDetailEntry] = useState<ActivityLogEntry | null>(null);

  const todayLabel = useMemo(() => formatCairoDateLabelAr(new Date()), []);

  const fetchToday = useCallback(async () => {
    if (!isAuthorized) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const rows = await loadTodayActivityLogs();
      setEntries(rows);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذّر تحميل سجل نشاط اليوم.';
      setError(
        msg.includes('permission') || msg.includes('PERMISSION')
          ? 'لا تملك صلاحية قراءة سجل نشاط اليوم. متاح فقط للمدير (ADMIN) والمشرف (SUPERVISOR).'
          : 'تعذّر تحميل سجل نشاط اليوم حالياً. يرجى المحاولة لاحقاً.',
      );
    } finally {
      setLoading(false);
    }
  }, [isAuthorized]);

  useEffect(() => {
    if (!isAuthorized) {
      setLoading(false);
      return;
    }
    if (liveMode) {
      setLoading(true);
      setError(null);
      const unsub = subscribeTodayActivityLogs(
        (rows) => {
          setEntries(rows);
          setLoading(false);
        },
        () => {
          setError('تعذّر الاتصال اللحظي بسجل اليوم. جرّب التحديث اليدوي.');
          setLoading(false);
        },
      );
      return () => unsub();
    }
    void fetchToday();
  }, [isAuthorized, liveMode, fetchToday]);

  const stats = useMemo(() => computeTodayActivityStats(entries), [entries]);

  const userOptions = useMemo(() => {
    const map = new Map<string, { uid: string; name: string; role: ActivityLogEntry['actorRole'] }>();
    for (const e of entries) {
      if (!map.has(e.actorUid)) {
        map.set(e.actorUid, { uid: e.actorUid, name: e.actorName, role: e.actorRole });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [entries]);

  const filteredEntries = useMemo(
    () =>
      filterTodayActivityLogs(entries, {
        actorUid: selectedUser,
        entityType: selectedType,
        search,
      }),
    [entries, selectedUser, selectedType, search],
  );

  const content = !isAuthorized ? (
    <div className={`${GLASS_CARD} p-10 text-center text-white space-y-3`}>
      <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
      <h2 className="text-lg font-extrabold">هذه الشاشة مقيدة الصلاحية</h2>
      <p className="text-sm text-slate-300 max-w-md mx-auto">
        عرض «نشاط اليوم للمشرفين» متاح فقط لحسابات المدير (`ADMIN`) والمشرف (`SUPERVISOR`).
      </p>
    </div>
  ) : (
    <div className="space-y-5 text-white">
      {/* Header & Today Scope Badge */}
      <section className={`${GLASS_CARD} p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4`}>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-200 text-xs font-bold">
              <Calendar className="w-3.5 h-3.5" />
              تغييرات اليوم — {todayLabel}
            </span>
            <span className="text-[11px] text-slate-400">
              بتوقيت مصر (Africa/Cairo) · من 12:00 ص حتى الآن فقط
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">
            نشاط اليوم للمشرفين
          </h1>
          <p className="text-xs text-slate-300">
            متابعة التغييرات والسجلات المرفوعة اليوم فقط من قاعدة بيانات RMED الجديدة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLiveMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
              liveMode
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                : 'bg-white/5 text-slate-200 border-white/15 hover:bg-white/10'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${liveMode ? 'text-emerald-300' : 'text-slate-400'}`} />
            {liveMode ? 'تحديث لحظي مفعّل' : 'تفعيل التحديث اللحظي'}
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchToday()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            تحديث الآن
          </button>
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-4 py-3 text-xs font-semibold text-rose-200">
          {error}
        </div>
      )}

      {/* 4 KPI Cards (Today Only) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className={`${GLASS_CARD} p-4 flex items-start justify-between gap-3`}>
          <div>
            <div className="text-xs font-semibold text-slate-300">إجمالي العمليات اليوم</div>
            <div className="mt-2 font-mono tabular-nums text-3xl font-extrabold text-white">
              {stats.totalOperations.toLocaleString('en-US')}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              {entries.length} حركة مسجّلة
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/25 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5 text-sky-300" />
          </div>
        </div>

        <div className={`${GLASS_CARD} p-4 flex items-start justify-between gap-3`}>
          <div>
            <div className="text-xs font-semibold text-slate-300">المشرفون النشطون اليوم</div>
            <div className="mt-2 font-mono tabular-nums text-3xl font-extrabold text-white">
              {stats.activeUsersCount}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">مستخدمون رفعوا سجلات اليوم</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5 text-emerald-300" />
          </div>
        </div>

        <div className={`${GLASS_CARD} p-4 flex items-start justify-between gap-3`}>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-300">أكثر نوع سجل اليوم</div>
            <div className="mt-2 text-lg font-extrabold text-amber-300 truncate">
              {stats.topType ? stats.topType.label : '—'}
            </div>
            <div className="text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
              {stats.topType ? `${stats.topType.count} عملية` : 'لا توجد بيانات بعد'}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center shrink-0">
            <TrendingUp className="w-5 h-5 text-amber-300" />
          </div>
        </div>

        <div className={`${GLASS_CARD} p-4 flex items-start justify-between gap-3`}>
          <div>
            <div className="text-xs font-semibold text-slate-300">آخر نشاط مسجّل اليوم</div>
            <div className="mt-2 font-mono tabular-nums text-2xl font-extrabold text-cyan-300">
              {formatCairoTimeExactAr(stats.lastActivityAt)}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">بتوقيت القاهرة</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/25 flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5 text-cyan-300" />
          </div>
        </div>
      </section>

      {/* Filter Bar (Today's Data Only) */}
      <section className={`${GLASS_CARD} p-4 flex flex-col lg:flex-row lg:items-center gap-3`}>
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث باسم المستخدم أو الوصف أو كود السجل..."
            className="w-full pr-9 pl-3 py-2 text-xs bg-white/10 text-white placeholder:text-slate-400 border border-white/15 focus:border-amber-400/60 focus:bg-white/15 rounded-xl focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedUser}
            onChange={(e) => setSelectedUser(e.target.value)}
            aria-label="تصفية حسب المستخدم"
            className="px-3 py-2 text-xs bg-slate-950/70 text-white border border-white/15 rounded-xl focus:border-amber-400/60 focus:outline-none cursor-pointer"
          >
            <option value="all">كل المستخدمين ({userOptions.length})</option>
            {userOptions.map((u) => (
              <option key={u.uid} value={u.uid}>
                {u.name} ({ROLE_META[u.role]?.labelAr || u.role})
              </option>
            ))}
          </select>

          <select
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value as 'all' | ActivityEntityType)}
            aria-label="تصفية حسب نوع العملية"
            className="px-3 py-2 text-xs bg-slate-950/70 text-white border border-white/15 rounded-xl focus:border-amber-400/60 focus:outline-none cursor-pointer"
          >
            {ACTIVITY_FILTER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Today's User Breakdown */}
      <section className={`${GLASS_CARD} p-5 space-y-4`}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-white">ملخص مساهمات كل مستخدم اليوم</h2>
          <span className="font-mono tabular-nums text-[11px] text-slate-400">
            {stats.userBreakdown.length} مستخدم
          </span>
        </div>

        {stats.userBreakdown.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            لا توجد مساهمات مسجّلة اليوم حتى الآن.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {stats.userBreakdown.map((u) => (
              <button
                key={u.actorUid}
                type="button"
                onClick={() =>
                  setSelectedUser((prev) => (prev === u.actorUid ? 'all' : u.actorUid))
                }
                className={`text-right p-4 rounded-xl border transition-colors cursor-pointer space-y-2 ${
                  selectedUser === u.actorUid
                    ? 'bg-amber-500/15 border-amber-400/50'
                    : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">{u.actorName}</div>
                    <span
                      className={`inline-flex mt-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${ROLE_DARK_BADGE[u.actorRole]}`}
                    >
                      {ROLE_META[u.actorRole]?.labelAr || u.actorRole}
                    </span>
                  </div>
                  <div className="text-left shrink-0">
                    <div className="font-mono tabular-nums text-2xl font-extrabold text-amber-300">
                      {u.totalCount}
                    </div>
                    <div className="text-[10px] text-slate-400">سجل اليوم</div>
                  </div>
                </div>
                <div className="text-[11px] text-slate-300 pt-2 border-t border-white/10 truncate">
                  {u.summaryLine || '—'}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Detailed Today Activity Table */}
      <section className={`${GLASS_CARD} p-5 space-y-4`}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">سجل تغييرات اليوم التفصيلي</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">مرتب من الأحدث إلى الأقدم</p>
          </div>
          <span className="font-mono tabular-nums text-xs px-2.5 py-1 rounded-full bg-white/10 text-slate-200">
            {filteredEntries.length}
          </span>
        </div>

        {loading && entries.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-300">
            جاري تحميل تغييرات اليوم...
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="py-14 flex flex-col items-center justify-center text-center gap-2.5">
            <div className="w-12 h-12 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
              <Clock className="w-6 h-6 text-slate-400" />
            </div>
            <div className="text-sm font-bold text-white">
              لا توجد تغييرات مسجّلة اليوم حتى الآن
            </div>
            <p className="text-xs text-slate-400 max-w-md">
              أي إضافة أو تعديل على التصاريح أو ملاحظات السلامة أو المخالفات أو NCR أو التدريبات أو العمال سيظهر هنا تلقائياً فور حفظه.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full text-right border-collapse min-w-[740px]">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-400">
                  <th className="py-2.5 px-2 font-semibold">الساعة</th>
                  <th className="py-2.5 px-2 font-semibold">المستخدم</th>
                  <th className="py-2.5 px-2 font-semibold">نوع العملية</th>
                  <th className="py-2.5 px-2 font-semibold">ماذا رفع / تفاصيل التغيير</th>
                  <th className="py-2.5 px-2 font-semibold text-center">العدد</th>
                  <th className="py-2.5 px-2 font-semibold text-center">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-xs">
                {filteredEntries.map((row) => {
                  const typeMeta = ACTIVITY_TYPE_META[row.entityType];
                  return (
                    <tr key={row.id} className="hover:bg-white/[0.05] transition-colors">
                      <td className="py-3 px-2 font-mono tabular-nums font-bold text-cyan-300 whitespace-nowrap">
                        {formatCairoTimeExactAr(row.createdAtDate)}
                      </td>
                      <td className="py-3 px-2 whitespace-nowrap">
                        <div className="font-bold text-white">{row.actorName}</div>
                        <span
                          className={`inline-flex mt-0.5 px-2 py-0.5 rounded-full border text-[10px] font-bold ${ROLE_DARK_BADGE[row.actorRole]}`}
                        >
                          {ROLE_META[row.actorRole]?.labelAr || row.actorRole}
                        </span>
                      </td>
                      <td className="py-3 px-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${typeMeta.badgeCls}`}
                        >
                          {typeMeta.labelAr} · {ACTIVITY_ACTION_LABELS[row.action]}
                        </span>
                      </td>
                      <td className="py-3 px-2 text-slate-200 max-w-[300px]">
                        <div className="truncate font-semibold text-white" title={row.summary}>
                          {row.summary}
                        </div>
                        {row.entityCode && (
                          <div className="font-mono text-[10px] text-amber-300 mt-0.5" dir="ltr">
                            {row.entityCode}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-2 font-mono tabular-nums font-extrabold text-white text-center whitespace-nowrap">
                        {row.count}
                      </td>
                      <td className="py-3 px-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDetailEntry(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-bold text-white cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          عرض
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Entry Detail Modal */}
      {detailEntry && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setDetailEntry(null)}
        >
          <div
            className="w-full max-w-lg bg-slate-900 border border-white/15 rounded-2xl p-6 text-white space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span
                  className={`inline-flex px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${ACTIVITY_TYPE_META[detailEntry.entityType].badgeCls}`}
                >
                  {ACTIVITY_TYPE_META[detailEntry.entityType].labelAr} ·{' '}
                  {ACTIVITY_ACTION_LABELS[detailEntry.action]}
                </span>
                <h3 className="text-base font-extrabold text-white mt-2">تفاصيل التغيير</h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailEntry(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/10 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-white/5 border border-white/10 p-4 text-sm font-semibold text-white leading-relaxed">
              {detailEntry.summary}
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <dt className="text-slate-400">الوقت الدقيق (القاهرة)</dt>
                <dd className="mt-1 font-mono font-bold text-cyan-300">
                  {formatCairoTimeExactAr(detailEntry.createdAtDate)}
                </dd>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <dt className="text-slate-400">العدد</dt>
                <dd className="mt-1 font-mono font-bold text-amber-300">{detailEntry.count}</dd>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <dt className="text-slate-400">المستخدم</dt>
                <dd className="mt-1 font-bold text-white">{detailEntry.actorName}</dd>
                <dd className="text-[10px] font-mono text-slate-400 mt-0.5" dir="ltr">
                  {formatShortUid(detailEntry.actorUid)}
                </dd>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <dt className="text-slate-400">الدور</dt>
                <dd className="mt-1 font-bold text-white">
                  {ROLE_META[detailEntry.actorRole]?.labelAr || detailEntry.actorRole}
                </dd>
              </div>
              {detailEntry.entityCode && (
                <div className="col-span-2 p-3 rounded-xl bg-white/[0.04] border border-white/10">
                  <dt className="text-slate-400">مرجع / كود السجل</dt>
                  <dd className="mt-1 font-mono font-bold text-amber-300" dir="ltr">
                    {detailEntry.entityCode}
                  </dd>
                </div>
              )}
            </dl>

            <div className="flex items-center justify-end gap-2 pt-2">
              {onNavigate && detailEntry.targetView && (
                <button
                  type="button"
                  onClick={() => {
                    const target = detailEntry.targetView!;
                    setDetailEntry(null);
                    onNavigate(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  الانتقال للقسم
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailEntry(null)}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (standalone) {
    return (
      <div className="relative isolate min-h-screen flex flex-col">
        <NewKairoBackdrop variant="dashboardDark" />
        <header className="sticky top-0 z-30 backdrop-blur-lg bg-slate-900/65 border-b border-white/15">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4" />
                  رجوع
                </button>
              )}
              <span className="text-sm font-extrabold text-white">نشاط اليوم للمشرفين</span>
            </div>
            <RmedLogo variant="dark" size="md" />
          </div>
        </header>
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">{content}</main>
      </div>
    );
  }

  return content;
}
