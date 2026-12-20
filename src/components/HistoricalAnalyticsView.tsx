import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Clock,
  Database,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { NavViewId } from '../types';
import type { DashboardSummaryCounts } from '../lib/hseService';
import {
  LEGACY_DATABASE_ID,
  LEGACY_PROJECT_ID,
  READ_ONLY_RECONNECTION_MODE,
  fetchLegacyAnalyticsCounts,
} from '../lib/legacyFirebase';
import {
  LEGACY_ANALYTICS_COLLECTIONS,
  LEGACY_ANALYTICS_GROUPS,
  clearCachedLegacyAnalyticsSnapshot,
  createEmptyLegacyAnalyticsSnapshot,
  loadCachedLegacyAnalyticsSnapshot,
  summarizeLegacyAnalytics,
  type LegacyAnalyticsEntryStatus,
  type LegacyAnalyticsGroupId,
  type LegacyAnalyticsSnapshot,
} from '../lib/legacyAnalytics';
import { isQuotaCircuitOpen, resetQuotaCircuitManually } from '../lib/readOptimizer';

interface HistoricalAnalyticsViewProps {
  /** Real V3 aggregate counts (shown strictly SEPARATE from legacy rmed-c2cbd counts). */
  v3SummaryCounts: DashboardSummaryCounts | null;
  onNavigate: (view: NavViewId) => void;
}

const STATUS_META: Record<
  LegacyAnalyticsEntryStatus,
  { label: string; className: string }
> = {
  NOT_LOADED: {
    label: 'لم يُحمّل بعد',
    className: 'bg-slate-100 text-slate-600 border-slate-200',
  },
  LOADED: {
    label: 'إجمالي فعلي (COUNT)',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  EMPTY_COLLECTION: {
    label: 'إجمالي فعلي (COUNT = 0)',
    className: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  PERMISSION_DENIED: {
    label: 'رفض صلاحية',
    className: 'bg-red-50 text-red-800 border-red-200',
  },
  QUOTA_EXCEEDED: {
    label: 'توقف الحصة (429)',
    className: 'bg-amber-50 text-amber-900 border-amber-300',
  },
  QUERY_ERROR: {
    label: 'خطأ استعلام',
    className: 'bg-orange-50 text-orange-900 border-orange-200',
  },
  CONNECTION_ERROR: {
    label: 'خطأ اتصال',
    className: 'bg-rose-50 text-rose-900 border-rose-200',
  },
};

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'لم يُحدّث بعد';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function HistoricalAnalyticsView({
  v3SummaryCounts,
  onNavigate,
}: HistoricalAnalyticsViewProps) {
  // Restores ONLY aggregate COUNT integers from sessionStorage — ZERO network calls on mount!
  const [snapshot, setSnapshot] = useState<LegacyAnalyticsSnapshot>(() =>
    loadCachedLegacyAnalyticsSnapshot(LEGACY_PROJECT_ID, LEGACY_DATABASE_ID),
  );
  const [loadingTarget, setLoadingTarget] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const summary = useMemo(() => summarizeLegacyAnalytics(snapshot), [snapshot]);
  const quotaOpen = isQuotaCircuitOpen();

  const handleRefresh = async (
    label: string,
    onlyCollections?: string[],
    forceRefresh = true,
  ) => {
    setLoadingTarget(label);
    try {
      const updated = await fetchLegacyAnalyticsCounts({
        existingSnapshot: snapshot,
        onlyCollections,
        forceRefresh,
        onProgress: (partial) => {
          setSnapshot(partial);
        },
      });
      setSnapshot(updated);
    } finally {
      setLoadingTarget(null);
      setTick((t) => t + 1);
    }
  };

  const handleClearCache = () => {
    clearCachedLegacyAnalyticsSnapshot();
    setSnapshot(createEmptyLegacyAnalyticsSnapshot(LEGACY_PROJECT_ID, LEGACY_DATABASE_ID));
  };

  const handleResetQuotaFlag = () => {
    resetQuotaCircuitManually();
    setTick((t) => t + 1);
  };

  const loadedRowsForChart = useMemo(() => {
    return LEGACY_ANALYTICS_COLLECTIONS.map((def) => ({
      def,
      entry: snapshot.entries[def.collection],
    }))
      .filter(
        (item) =>
          item.entry &&
          (item.entry.status === 'LOADED' || item.entry.status === 'EMPTY_COLLECTION') &&
          typeof item.entry.count === 'number',
      )
      .sort((a, b) => (b.entry.count ?? 0) - (a.entry.count ?? 0));
  }, [snapshot]);

  const isBusy = loadingTarget !== null;

  return (
    <div className="space-y-6">
      {/* Header Banner — Explicitly branded as LEGACY rmed-c2cbd READ ONLY */}
      <section className="bg-[#0f223d] text-white rounded-2xl p-6 border border-[#1e3a5f] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-[#d4af37]/20 text-[#f5c842] border border-[#d4af37]/40">
                <Database className="w-3.5 h-3.5" />
                Legacy: {LEGACY_PROJECT_ID} · Read Only
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
                <Lock className="w-3 h-3" />
                {READ_ONLY_RECONNECTION_MODE ? 'READ_ONLY_MODE = true' : 'READ_ONLY'}
              </span>
              <span className="text-[11px] font-mono text-slate-300" dir="ltr">
                DB: {LEGACY_DATABASE_ID} · getCountFromServer()
              </span>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight">
              لوحة الإحصائيات التاريخية الفعلية
              <span className="text-[#f5c842] text-base font-bold mr-2">· Historical Analytics</span>
            </h1>
            <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
              تعرض هذه اللوحة أرقاماً إجمالية فعلية عبر استعلامات <span className="font-mono text-white">COUNT</span> من الخادم فقط
              للمجموعات الأساسية في المشروع القديم (<span className="font-mono text-white">{summary.totalCollections}</span> مجموعة).
              لا تُنفَّذ أي استعلامات تلقائية عند فتح الصفحة، وتُخزَّن الأرقام الإجمالية فقط (بدون أي بيانات شخصية أو طبية) مؤقتاً في المتصفح.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleRefresh('all', undefined, true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-extrabold bg-[#f97316] hover:bg-[#ea580c] disabled:opacity-50 text-white rounded-xl cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loadingTarget === 'all' ? 'animate-spin' : ''}`} />
              {loadingTarget === 'all' ? 'جاري تحديث الإجماليات...' : 'تحديث الإحصائيات التاريخية'}
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleClearCache}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-bold bg-white/10 hover:bg-white/20 disabled:opacity-50 text-white border border-white/20 rounded-xl cursor-pointer"
              title="مسح الأرقام المخزنة مؤقتاً في sessionStorage"
            >
              <Trash2 className="w-3.5 h-3.5" />
              مسح الكاش
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/10 text-[11px] text-slate-300">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#f5c842]" />
              آخر تحديث: <strong className="text-white">{formatTimestamp(snapshot.updatedAt)}</strong>
            </span>
            <span>
              المحمّل فعلياً: <strong className="text-emerald-300">{summary.loadedCollections}</strong> / {summary.totalCollections}
            </span>
            <span>
              مجموع الإجماليات المحمّلة:{' '}
              <strong className="text-[#f5c842]">
                {summary.loadedTotalDocs !== null ? summary.loadedTotalDocs.toLocaleString('en-US') : 'لم يُحمّل بعد'}
              </strong>
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-emerald-300">
            <ShieldCheck className="w-3.5 h-3.5" />
            أرقام تجميعية فقط (صفر PII / صفر بيانات طبية)
          </span>
        </div>
      </section>

      {/* Quota Circuit Breaker Notice */}
      {(quotaOpen || snapshot.quotaTripped) && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <div>
              <strong>تم تفعيل قاطع الحصة (RESOURCE_EXHAUSTED):</strong> توقفت الاستعلامات فوراً لحماية حصة القراءة اليومية دون أي إعادة محاولة تلقائية. يمكنك إعادة المحاولة يدوياً فقط بعد توفر الحصة.
            </div>
          </div>
          <button
            type="button"
            onClick={handleResetQuotaFlag}
            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg cursor-pointer shrink-0"
          >
            إعادة ضبط القاطع يدوياً
          </button>
        </div>
      )}

      {/* Explicit Visual Separation: Legacy (rmed-c2cbd) vs New System (V3) */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border-2 border-[#0f223d] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="px-2.5 py-1 text-[11px] font-bold rounded-md bg-[#0f223d] text-white">
              Legacy: {LEGACY_PROJECT_ID} · Read Only
            </span>
            <span className="text-[11px] font-bold text-slate-500">
              {summary.loadedCollections > 0 ? 'إجمالي فعلي (COUNT)' : 'لم يُحمّل بعد'}
            </span>
          </div>
          <div className="text-sm font-bold text-[#0f223d]">
            إحصائيات الأرشيف التاريخي (18 مجموعة أساسية)
          </div>
          <div className="grid grid-cols-3 gap-3 pt-1">
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <div className="text-[10px] font-bold text-slate-500">الإجمالي المحمّل</div>
              <div className="text-xl font-extrabold text-[#0f223d] mt-0.5 tabular-nums">
                {summary.loadedTotalDocs !== null ? summary.loadedTotalDocs.toLocaleString('en-US') : '—'}
              </div>
            </div>
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <div className="text-[10px] font-bold text-slate-500">مجموعات محمّلة</div>
              <div className="text-xl font-extrabold text-emerald-700 mt-0.5 tabular-nums">
                {summary.loadedCollections}/{summary.totalCollections}
              </div>
            </div>
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <div className="text-[10px] font-bold text-slate-500">قيد الفحص / خطأ</div>
              <div className="text-xl font-extrabold text-amber-700 mt-0.5 tabular-nums">
                {summary.pendingCollections} / {summary.errorCollections}
              </div>
            </div>
          </div>
          <div className="text-[11px] text-slate-500">
            منفصلة تماماً عن النظام الجديد — <strong>لا يتم جمعها أو خلطها</strong> مع أرقام V3.
          </div>
        </div>

        <div className="bg-emerald-50/40 border-2 border-emerald-300 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="px-2.5 py-1 text-[11px] font-bold rounded-md bg-emerald-700 text-white">
              النظام الجديد: RMED V3 (منفصل تماماً)
            </span>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 hover:underline cursor-pointer"
            >
              فتح تقارير V3
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="text-sm font-bold text-emerald-950">
            إحصائيات قاعدة بيانات V3 الحالية (مرجع للمقارنة فقط)
          </div>
          <div className="grid grid-cols-3 gap-3 pt-1">
            <div className="bg-white rounded-lg p-3 border border-emerald-200">
              <div className="text-[10px] font-bold text-emerald-800">العمال (V3)</div>
              <div className="text-xl font-extrabold text-emerald-900 mt-0.5 tabular-nums">
                {typeof v3SummaryCounts?.workers === 'number' ? v3SummaryCounts.workers.toLocaleString('en-US') : '—'}
              </div>
            </div>
            <div className="bg-white rounded-lg p-3 border border-emerald-200">
              <div className="text-[10px] font-bold text-emerald-800">التصاريح (V3)</div>
              <div className="text-xl font-extrabold text-emerald-900 mt-0.5 tabular-nums">
                {typeof v3SummaryCounts?.permits === 'number' ? v3SummaryCounts.permits.toLocaleString('en-US') : '—'}
              </div>
            </div>
            <div className="bg-white rounded-lg p-3 border border-emerald-200">
              <div className="text-[10px] font-bold text-emerald-800">سجلات HSE (V3)</div>
              <div className="text-xl font-extrabold text-emerald-900 mt-0.5 tabular-nums">
                {typeof v3SummaryCounts?.records === 'number' ? v3SummaryCounts.records.toLocaleString('en-US') : '—'}
              </div>
            </div>
          </div>
          <div className="text-[11px] text-emerald-900/80">
            {v3SummaryCounts
              ? 'الأرقام أعلاه مجمّعة من قاعدة V3 الجديدة فقط (COUNT) وتُعرض كمرجع مستقل.'
              : 'لم تتوفر إحصائيات COUNT لقاعدة V3 حالياً — لا تُعرض أي تقديرات.'}
          </div>
        </div>
      </section>

      {/* Categorized Historical KPI Cards */}
      {LEGACY_ANALYTICS_GROUPS.map((group) => {
        const defs = LEGACY_ANALYTICS_COLLECTIONS.filter((c) => c.groupId === group.id);
        const groupStats = summary.groupTotals[group.id];
        const groupBusy = loadingTarget === `group:${group.id}`;

        return (
          <section key={group.id} className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <div>
                <h2 className="text-base font-extrabold text-[#0f223d]">
                  {group.labelAr}{' '}
                  <span className="text-xs font-bold text-slate-400">· {group.labelEn}</span>
                </h2>
                <p className="text-xs text-slate-500">{group.descriptionAr}</p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-bold text-slate-600 tabular-nums">
                  المجموع المحمّل:{' '}
                  <span className="text-[#0f223d]">
                    {groupStats.docs !== null ? groupStats.docs.toLocaleString('en-US') : '—'}
                  </span>{' '}
                  <span className="text-[11px] text-slate-400">
                    ({groupStats.loaded}/{groupStats.total})
                  </span>
                </span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    handleRefresh(
                      `group:${group.id}`,
                      defs.map((d) => d.collection),
                      true,
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-[#0f223d] bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${groupBusy ? 'animate-spin' : ''}`} />
                  تحديث الفئة
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {defs.map((def) => {
                const entry = snapshot.entries[def.collection] ?? {
                  collection: def.collection,
                  status: 'NOT_LOADED' as const,
                  count: null,
                  source: 'none' as const,
                  updatedAt: null,
                };
                const st = STATUS_META[entry.status];
                const cardBusy = loadingTarget === `col:${def.collection}`;
                const hasRealCount =
                  (entry.status === 'LOADED' || entry.status === 'EMPTY_COLLECTION') &&
                  typeof entry.count === 'number';

                return (
                  <article
                    key={def.collection}
                    className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3 hover:border-[#0f223d]/40 transition-colors"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-[#0f223d] truncate">
                            {def.labelAr}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400" dir="ltr">
                            {def.collection}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRefresh(`col:${def.collection}`, [def.collection], true)}
                          className="p-1.5 text-slate-500 hover:text-[#0f223d] hover:bg-slate-100 rounded-md disabled:opacity-40 cursor-pointer shrink-0"
                          title={`تحديث عدّ ${def.collection} فقط`}
                          aria-label={`تحديث عدّ ${def.collection}`}
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${cardBusy ? 'animate-spin' : ''}`} />
                        </button>
                      </div>

                      <div className="text-3xl font-extrabold text-[#0f223d] tabular-nums tracking-tight pt-1">
                        {hasRealCount ? entry.count!.toLocaleString('en-US') : '—'}
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-slate-100">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-[#0f223d]/5 text-[#0f223d] border border-[#0f223d]/15">
                          Legacy: {LEGACY_PROJECT_ID} · Read Only
                        </span>
                        <span className={`px-1.5 py-0.5 text-[9px] font-bold rounded border ${st.className}`}>
                          {st.label}
                          {entry.source === 'cache' && hasRealCount ? ' · كاش' : ''}
                        </span>
                      </div>

                      <div className="text-[10px] text-slate-500 flex items-center gap-1">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span className="truncate">{formatTimestamp(entry.updatedAt)}</span>
                      </div>

                      {def.noteAr && (
                        <div className="text-[10px] text-slate-500">{def.noteAr}</div>
                      )}
                      {entry.errorMessage && (
                        <div className="text-[10px] text-red-700 leading-snug">
                          {entry.errorMessage}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}

      {/* Actual Distribution Chart (ONLY loaded real COUNT values) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-[#f97316]" />
            <div>
              <h3 className="text-sm font-extrabold text-[#0f223d]">
                التوزيع الفعلي للمجموعات التاريخية المحمّلة (COUNT)
              </h3>
              <p className="text-[11px] text-slate-500">
                يعرض فقط المجموعات التي تم جلب عدّها الفعلي من <span className="font-mono">{LEGACY_PROJECT_ID}</span> — بدون أي تقديرات أو أرقام ثابتة.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-bold text-[#0f223d] bg-slate-100 px-2.5 py-1 rounded-md">
            Legacy: {LEGACY_PROJECT_ID} · Read Only
          </span>
        </div>

        {loadedRowsForChart.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-xl">
            لم تُحمّل أي إحصائيات بعد. اضغط زر <strong>«تحديث الإحصائيات التاريخية»</strong> أعلاه لتشغيل استعلامات <span className="font-mono">getCountFromServer()</span>.
          </div>
        ) : (
          <div className="space-y-2.5">
            {loadedRowsForChart.map(({ def, entry }) => {
              const count = entry.count ?? 0;
              const pct =
                summary.maxLoadedCount > 0
                  ? Math.max(count > 0 ? 2 : 0, Math.round((count / summary.maxLoadedCount) * 100))
                  : 0;
              return (
                <div key={def.collection} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <div className="col-span-5 sm:col-span-3 truncate font-bold text-slate-800">
                    {def.labelAr}
                  </div>
                  <div className="col-span-5 sm:col-span-7 bg-slate-100 rounded-full h-4 overflow-hidden">
                    <div
                      className={`${def.barColor} h-full rounded-full transition-all duration-300`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="col-span-2 text-left font-mono font-extrabold text-[#0f223d] tabular-nums">
                    {count.toLocaleString('en-US')}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Transparency Footer — Consistent with Phase 9.3B decisions */}
      <section className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <strong>ملاحظات نطاق البيانات:</strong> وفقاً لقرارات Phase 9.3B، تبقى <code>firstAid</code> و<code>accidents</code> متخطّاة افتراضياً في الفحص التلقائي، بينما تبقى <code>nearMiss</code> على مستوى الموقع/الشركة.
        </div>
        <button
          type="button"
          onClick={() => onNavigate('legacy_explorer')}
          className="text-[#0f223d] font-bold hover:underline shrink-0 cursor-pointer"
        >
          فتح مستكشف السجلات (صفحة بصفحة) ←
        </button>
      </section>
    </div>
  );
}
