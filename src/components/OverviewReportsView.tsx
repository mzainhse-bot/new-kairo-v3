import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { Download, Moon, Printer } from 'lucide-react';
import {
  PORTAL_MODULES,
  STATUS_LABELS,
  type DailyCountRecord,
  type HseRecord,
  type NavViewId,
  type Permit,
  type PortalEntry,
  type Worker,
} from '../types';
import { getTodayIso } from '../lib/validation';
import type { DashboardSummaryCounts } from '../lib/hseService';
import {
  computeSafeManHoursWithBaseline,
  type ProjectBaselineValues,
} from '../lib/baselineService';
import { TodayActivityView } from './TodayActivityView';

interface OverviewReportsViewProps {
  mode: 'supervisors' | 'reports';
  currentUser: User;
  workers: Worker[];
  records: HseRecord[];
  permits: Permit[];
  portalEntries: PortalEntry[];
  dailyCounts?: DailyCountRecord[];
  dailyTotalHeadcount: number;
  summaryCounts?: DashboardSummaryCounts | null;
  baselineValues?: ProjectBaselineValues | null;
  onNavigate: (view: NavViewId) => void;
}

type PeriodId = 'month' | 'quarter' | 'half' | 'year' | 'all';

function isWithinPeriod(dateStr: string | undefined, period: PeriodId, today: string): boolean {
  if (period === 'all') return true;
  if (!dateStr) return false;
  const d = new Date(`${dateStr}T00:00:00`);
  const t = new Date(`${today}T00:00:00`);
  if (Number.isNaN(d.getTime())) return false;
  const diffDays = (t.getTime() - d.getTime()) / (1000 * 60 * 60 * 24);
  if (period === 'month') return dateStr.slice(0, 7) === today.slice(0, 7);
  if (period === 'quarter') return diffDays >= 0 && diffDays <= 92;
  if (period === 'half') return diffDays >= 0 && diffDays <= 183;
  return dateStr.slice(0, 4) === today.slice(0, 4);
}

export function OverviewReportsView({
  mode,
  currentUser,
  workers,
  records,
  permits,
  portalEntries,
  dailyCounts = [],
  dailyTotalHeadcount,
  summaryCounts = null,
  baselineValues = null,
  onNavigate,
}: OverviewReportsViewProps) {
  const today = getTodayIso();
  const [period, setPeriod] = useState<PeriodId>('month');
  const [ramadanMode, setRamadanMode] = useState(false);

  const stats = useMemo(() => {
    const pEntries = portalEntries.filter((e) => isWithinPeriod(e.date, period, today));
    const pRecords = records.filter((r) => isWithinPeriod(r.date, period, today));
    const pCounts = dailyCounts.filter((c) => isWithinPeriod(c.date, period, today));

    const todayOpenPermits = permits.filter(
      (p) => p.date === today && (p.status === 'Open' || p.status === 'Delivered'),
    );
    const covered = todayOpenPermits.reduce((sum, p) => sum + (p.workerCount || 0), 0);
    const gap = Math.max(0, (dailyTotalHeadcount || 0) - covered);

    // Safe Man-Hours using Baseline Values formula:
    //   Total = Initial Safe Man-Hours + Sum(daily records strictly after baselineDate)
    const safeHoursCalc = computeSafeManHoursWithBaseline(
      pCounts,
      baselineValues,
      null,
      ramadanMode,
    );
    const safeHours = safeHoursCalc.total;

    const inductionHours = Math.round(workers.length * 0.25 * 100) / 100;
    const weeklyHours = Math.round(
      pEntries
        .filter((e) => e.module === 'weekly')
        .reduce((s, e) => s + (e.hours || (e.attendance || e.quantity || 0) * 0.5), 0) * 10,
    ) / 10;
    const trainingHours = pRecords
      .filter((r) => r.kind === 'training')
      .reduce((s, r) => s + Math.max(1, r.quantity || 1), 0);

    const accidents = pEntries.filter((e) => e.module === 'accident').length;
    const violEntries = pEntries.filter((e) => e.module === 'contractor_violation');
    const violFines = violEntries.reduce((s, e) => s + (e.amount || 0), 0);
    const empViolations = pEntries.filter((e) => e.module === 'employee_violation').length;

    const closeRate = (mod: string) => {
      const list = pEntries.filter((e) => e.module === mod);
      if (list.length === 0) return { total: 0, closed: 0, pct: 0 };
      const closed = list.filter((e) => e.status === 'Closed' || e.status === 'Pass').length;
      return { total: list.length, closed, pct: Math.round((closed / list.length) * 100) };
    };

    const ncr = closeRate('ncr');
    const nearMiss = closeRate('near_miss');
    const obs = closeRate('observation');

    const bySupervisor = new Map<string, { permits: number; workers: number }>();
    for (const p of todayOpenPermits) {
      const name = p.supervisor?.trim() || 'غير محدد';
      const prev = bySupervisor.get(name) || { permits: 0, workers: 0 };
      bySupervisor.set(name, { permits: prev.permits + 1, workers: prev.workers + p.workerCount });
    }

    return {
      todayOpenPermits,
      covered,
      gap,
      safeHours,
      safeHoursSource: safeHoursCalc.source,
      safeHoursBaseline: safeHoursCalc.baselineHours,
      safeHoursAdded: safeHoursCalc.addedSinceBaseline,
      safeHoursBaselineDate: safeHoursCalc.baselineDate,
      inductionHours,
      weeklyHours,
      trainingHours,
      accidents,
      violCount: violEntries.length,
      violFines,
      empViolations,
      ncr,
      nearMiss,
      obs,
      activeWorkers: workers.filter((w) => w.status === 'Active').length,
      trainings: pRecords.filter((r) => r.kind === 'training').length,
      incidents: pRecords.filter((r) => r.kind === 'incident').length,
      ppes: pRecords.filter((r) => r.kind === 'ppe').length,
      supervisors: Array.from(bySupervisor.entries()).sort((a, b) => b[1].workers - a[1].workers),
    };
  }, [workers, records, permits, portalEntries, dailyCounts, dailyTotalHeadcount, period, ramadanMode, baselineValues, today]);

  const handleExportCsv = () => {
    const header = 'Code,Name,Job,Company,Status,Trainings,Incidents,PPE';
    const rows = workers.map((w) =>
      [w.code, w.name, w.job, w.company || '', STATUS_LABELS[w.status], w.trainingCount, w.incidentCount, w.ppeCount]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(','),
    );
    const csv = `\uFEFF${header}\n${rows.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rmed-hse-report-${today}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (mode === 'supervisors') {
    return (
      <div className="space-y-6 text-white">
        <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl p-5">
          <h1 className="text-2xl font-extrabold text-white">
            لوحة المشرفين ونشاط اليوم <span className="text-[#f97316] text-lg">· Supervisor Dashboard</span>
          </h1>
          <p className="text-xs text-slate-200 mt-1">
            توزيع تصاريح العمل والعمالة اليوم ({today}) لكل مشرف موقع، مع سجل تغييرات اليوم المباشر في نفس الصفحة.
          </p>
        </div>

        {stats.supervisors.length === 0 ? (
          <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl p-8 text-center space-y-2">
            <div className="text-base font-bold text-white">لا توجد تصاريح نشطة اليوم بعد.</div>
            <p className="text-xs text-slate-200">
              أضف تصاريح من صفحة «عدد عمال اليوم» لعرض توزيع المشرفين.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {stats.supervisors.map(([sup, info]) => (
              <div
                key={sup}
                className="bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl p-5 space-y-2"
              >
                <div className="text-base font-bold text-white">{sup}</div>
                <div className="flex items-center justify-between text-xs text-slate-200 pt-2 border-t border-white/15 font-mono tabular-nums">
                  <span>{info.permits} تصريح مفتوح</span>
                  <strong className="text-sm text-amber-300">{info.workers} عامل</strong>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Merged Today-Only Supervisor Activity Log (In-Place) */}
        <TodayActivityView
          currentUser={currentUser}
          currentRole="ADMIN"
          onNavigate={onNavigate}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl p-5 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
            الإحصائيات والتقارير
            <span className="text-[#f97316] text-lg mr-2">· RMED HSE</span>
          </h1>
          <p className="text-xs text-slate-200 mt-1">
            Safety Today ... A Better Tomorrow · ملخص لحظي وإحصائيات الساعات الآمنة ونسب الإغلاق.
          </p>
          <div className="no-print mt-2 inline-flex flex-wrap items-center gap-2 text-[11px]">
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/35 font-bold">
              المصدر: النظام الحالي (RMED) فقط
            </span>
            <button
              type="button"
              onClick={() => onNavigate('legacy_analytics')}
              className="px-2.5 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/20 font-bold cursor-pointer"
            >
              عرض الإحصائيات التاريخية (rmed-c2cbd · Read Only) ←
            </button>
          </div>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRamadanMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-lg border cursor-pointer ${
              ramadanMode
                ? 'bg-[#0f223d] text-[#f5d878] border-[#0f223d]'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
            title="رمضان: ×6 ساعات يومياً — عادي: السبت للخميس ×12 ساعة والجمعة ×5 ساعات"
          >
            <Moon className="w-3.5 h-3.5" />
            {ramadanMode ? 'وضع رمضان (×6س)' : 'الدوام العادي (12س/5س)'}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={workers.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#0f223d] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            تصدير CSV
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#0f223d] rounded-lg hover:bg-[#0a1f3a] cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            طباعة PDF
          </button>
        </div>
      </div>

      {/* Honest Statistics Scope Notice — Never disguise partial page slices as historical totals */}
      <div className="no-print bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-xs text-blue-950 space-y-1.5">
        <div className="font-bold">
          {summaryCounts
            ? 'الإجماليات التاريخية معتمدة على عدّادات الخادم المجمّعة (getCountFromServer).'
            : 'تنبيه دقة الإحصائيات: الأرقام المعروضة أدناه تخص الشريحة المحمّلة حالياً فقط وليست إجماليات تاريخية كاملة.'}
        </div>
        <div className="flex flex-wrap gap-3 font-mono text-[11px] text-blue-900" dir="ltr">
          <span>Workers total: {summaryCounts ? summaryCounts.workers : `N/A (sample: ${workers.length})`}</span>
          <span>Records total: {summaryCounts ? summaryCounts.records : `N/A (sample: ${records.length})`}</span>
          <span>Permits total: {summaryCounts ? summaryCounts.permits : `N/A (sample: ${permits.length})`}</span>
          <span>PortalEntries total: {summaryCounts ? summaryCounts.portalEntries : `N/A (sample: ${portalEntries.length})`}</span>
        </div>
      </div>

      {/* Period Filter Strip */}
      <div className="no-print flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/70 rounded-xl w-fit">
        {(
          [
            { id: 'month', label: 'الشهر الحالي' },
            { id: 'quarter', label: 'ربع سنوي' },
            { id: 'half', label: 'نصف سنوي' },
            { id: 'year', label: 'السنة الحالية' },
            { id: 'all', label: 'من بداية المشروع' },
          ] as const
        ).map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPeriod(p.id)}
            className={`px-3 py-1.5 text-xs font-bold rounded-lg cursor-pointer ${
              period === p.id ? 'bg-white text-[#0f223d] shadow-xs' : 'text-slate-700 hover:text-[#0f223d]'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Legacy Hours & Safety KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-semibold text-slate-500">ساعات العمل الآمنة (Safe Hours)</div>
          <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-emerald-700 mt-1">
            {stats.safeHours.toLocaleString('en-US')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {stats.safeHoursSource === 'baseline'
              ? `افتتاحي ${stats.safeHoursBaseline.toLocaleString('en-US')} + ${stats.safeHoursAdded.toLocaleString('en-US')} ساعة${stats.safeHoursBaselineDate ? ` (بعد ${stats.safeHoursBaselineDate})` : ''}`
              : ramadanMode
                ? 'معدل رمضان: 6 س/يوم'
                : 'السبت-الخميس 12س · الجمعة 5س'}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('induction')}
          className="text-right bg-white border border-slate-200 rounded-xl p-5 hover:border-[#f97316] transition-colors cursor-pointer"
        >
          <div className="text-xs font-semibold text-slate-500">ساعات التوعية والتدريب</div>
          <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#f97316] mt-1">
            {(stats.inductionHours + stats.weeklyHours + stats.trainingHours).toFixed(1)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            توعية: {stats.inductionHours} · أسبوعي: {stats.weeklyHours} · تدريب: {stats.trainingHours}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('daily_count')}
          className="text-right bg-white border border-slate-200 rounded-xl p-5 hover:border-[#f97316] transition-colors cursor-pointer"
        >
          <div className="text-xs font-semibold text-slate-500">العمال / تصاريح اليوم</div>
          <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#0f223d] mt-1">
            {workers.length} <span className="text-base text-slate-400">/ {stats.todayOpenPermits.length}</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            نشط: {stats.activeWorkers} · تغطية اليوم: {stats.covered}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('contractor_violation')}
          className="text-right bg-white border border-slate-200 rounded-xl p-5 hover:border-[#f97316] transition-colors cursor-pointer"
        >
          <div className="text-xs font-semibold text-slate-500">الحوادث والغرامات</div>
          <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#b91c1c] mt-1">
            {stats.accidents + stats.violCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            حوادث: {stats.accidents} · مخالفات: {stats.violCount} ({stats.violFines.toLocaleString()} ج.م)
          </div>
        </button>
      </div>

      {/* Closing % Progress Bars (NCR / Near Miss / Safety Observations) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="text-base font-bold text-[#0f223d]">معدلات الإغلاق خلال الفترة المختارة</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            { label: 'تقارير عدم المطابقة (NCR)', data: stats.ncr, mod: 'ncr' as NavViewId },
            { label: 'الحوادث الوشيكة (Near Miss)', data: stats.nearMiss, mod: 'near_miss' as NavViewId },
            { label: 'ملاحظات السلامة (Observations)', data: stats.obs, mod: 'observation' as NavViewId },
          ].map((item) => (
            <button
              key={item.mod}
              type="button"
              onClick={() => onNavigate(item.mod)}
              className="text-right p-4 border border-slate-200 rounded-lg hover:border-[#0f223d] space-y-2 cursor-pointer"
            >
              <div className="flex items-center justify-between text-xs font-bold text-[#0f223d]">
                <span>{item.label}</span>
                <span className="font-mono text-emerald-700">{item.data.pct}%</span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all"
                  style={{ width: `${item.data.pct}%` }}
                />
              </div>
              <div className="text-[11px] text-slate-500 font-mono">
                مغلق {item.data.closed} من {item.data.total}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Quick Portal Navigation Grid */}
      <section className="no-print bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="text-base font-bold text-[#0f223d]">الوصول السريع إلى أقسام البوابة</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {(
            [
              { id: 'daily_count', title: 'عدد عمال اليوم', sub: `${stats.todayOpenPermits.length} تصريح نشط` },
              { id: 'employee_file', title: 'ملف العامل الكامل', sub: 'الخط الزمني والبحث الشامل' },
              { id: 'contractor_eval', title: 'تقييم المقاولين', sub: 'معادلة الخصومات التلقائية' },
              { id: 'badges', title: 'الكارنيهات وQR', sub: 'طباعة الوجه والظهر' },
            ] as Array<{ id: NavViewId; title: string; sub: string }>
          ).map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => onNavigate(card.id)}
              className="text-right p-4 border border-slate-200 rounded-lg hover:border-[#f97316] hover:bg-orange-50/30 transition-colors cursor-pointer"
            >
              <div className="text-sm font-bold text-[#0f223d]">{card.title}</div>
              <div className="text-xs text-slate-500 mt-1">{card.sub}</div>
            </button>
          ))}
        </div>
      </section>

      {/* Module Activity Summary */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="text-base font-bold text-[#0f223d]">ملخص سجلات الأقسام والتفتيش</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {Object.values(PORTAL_MODULES).map((m) => {
            const count = portalEntries.filter((e) => e.module === m.id).length;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onNavigate(m.id)}
                className="text-right p-3.5 border border-slate-200 rounded-lg hover:border-[#0f223d] transition-colors flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="text-xs font-semibold text-slate-700 truncate">{m.titleAr}</span>
                <span className="text-xs font-mono font-bold tabular-nums text-[#0f223d] shrink-0">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
