import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Database,
  Eye,
  EyeOff,
  FileSearch,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { Worker } from '../types';
import {
  LEGACY_DATABASE_ID,
  LEGACY_PROJECT_ID,
  READ_ONLY_RECONNECTION_MODE,
  fetchWorker360LegacyHistory,
} from '../lib/legacyFirebase';
import {
  NON_WORKER_SCOPED_LEGACY_COLLECTIONS,
  WORKER_360_CATEGORY_LABELS,
  maskNationalId,
  summarizeWorker360Results,
  toWorker360Identity,
  type Worker360CategoryKey,
  type Worker360MatchStatus,
  type Worker360Record,
  type Worker360Snapshot,
  type Worker360SourceStatus,
} from '../lib/worker360';
import { isQuotaCircuitOpen } from '../lib/readOptimizer';

interface WorkerHistorical360TabProps {
  worker: Worker;
  /** True only for verified Admin / Medical roles; defaults to false. */
  canViewMedical: boolean;
  /** True only for verified Admin roles; defaults to false. */
  canViewPii: boolean;
}

type ActiveFilter = Worker360CategoryKey | 'all' | 'review';

const MATCH_BADGE_STYLE: Record<Worker360MatchStatus, { label: string; className: string }> = {
  EXACT_WORKER_ID: {
    label: 'مطابقة معرف فريد (workerId)',
    className: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  },
  EXACT_CODE: {
    label: 'مطابقة كود موثّقة (code)',
    className: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  },
  EXACT_BADGE_NO: {
    label: 'مطابقة رقم الكارنيه (badgeNo)',
    className: 'bg-teal-100 text-teal-900 border-teal-300',
  },
  EXACT_NATIONAL_ID: {
    label: 'مطابقة رقم قومي مقنّع (nationalId)',
    className: 'bg-blue-100 text-blue-900 border-blue-300',
  },
  EXACT_LEGACY_ID: {
    label: 'مطابقة معرّف أرشيفي (legacyId)',
    className: 'bg-indigo-100 text-indigo-900 border-indigo-300',
  },
  AMBIGUOUS_NAME_ONLY: {
    label: 'تحتاج مراجعة يدوية (اسم فقط)',
    className: 'bg-amber-100 text-amber-950 border-amber-300',
  },
  CONFLICTING_ID_SAME_NAME: {
    label: 'تعارض معرف لنفس الاسم — غير مدمج',
    className: 'bg-red-100 text-red-900 border-red-300',
  },
  UNLINKED: {
    label: 'غير مرتبط',
    className: 'bg-slate-100 text-slate-700 border-slate-300',
  },
};

const SOURCE_STATUS_STYLE: Record<Worker360SourceStatus, { label: string; className: string }> = {
  LOADED: { label: 'تم التحميل', className: 'bg-emerald-100 text-emerald-900' },
  EMPTY_RESULT: { label: 'لا توجد سجلات مطابقة', className: 'bg-slate-100 text-slate-700' },
  SKIPPED_EMPTY_IN_PHASE92: { label: 'تخطّي (فارغة في 9.2)', className: 'bg-slate-100 text-slate-600' },
  SKIPPED_NO_UNIQUE_KEY: { label: 'تخطّي (بلا كود فريد)', className: 'bg-amber-100 text-amber-900' },
  PERMISSION_DENIED: { label: 'رفض صلاحية', className: 'bg-red-100 text-red-900' },
  QUOTA_EXCEEDED: { label: 'تم إيقاف الحصة (429)', className: 'bg-amber-100 text-amber-950' },
  QUERY_ERROR: { label: 'خطأ استعلام', className: 'bg-orange-100 text-orange-950' },
  CONNECTION_ERROR: { label: 'خطأ اتصال', className: 'bg-rose-100 text-rose-950' },
};

const CATEGORY_FILTER_ORDER: ActiveFilter[] = [
  'all',
  'profile',
  'induction',
  'training',
  'violations',
  'medical',
  'store',
  'incidents',
  'review',
];

export function WorkerHistorical360Tab({
  worker,
  canViewMedical,
  canViewPii,
}: WorkerHistorical360TabProps) {
  const [snapshot, setSnapshot] = useState<Worker360Snapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('all');
  const [inspected, setInspected] = useState<Worker360Record | null>(null);
  const [showNonWorkerNotice, setShowNonWorkerNotice] = useState(false);

  // Explicit opt-in query toggles — all OFF by default to protect quota & avoid ambiguous auto-merges.
  const [includeNationalIdLookup, setIncludeNationalIdLookup] = useState(false);
  const [includeAmbiguousNameScan, setIncludeAmbiguousNameScan] = useState(false);
  const [includePhase92EmptySources, setIncludePhase92EmptySources] = useState(false);

  // Least-privilege defaults: medical & PII stay REDACTED by default even for authorized roles.
  const [showMedicalFields, setShowMedicalFields] = useState(false);
  const [showPiiFields, setShowPiiFields] = useState(false);

  // Reset loaded legacy snapshot whenever selected worker changes (never auto-fetch!).
  useEffect(() => {
    setSnapshot(null);
    setActiveFilter('all');
    setInspected(null);
  }, [worker.code]);

  const effectiveAllowMedical = canViewMedical && showMedicalFields;
  const effectiveAllowPii = canViewPii && showPiiFields;

  const handleLoadHistory = async (forceRefresh = false) => {
    setLoading(true);
    setInspected(null);
    try {
      const result = await fetchWorker360LegacyHistory(toWorker360Identity(worker), {
        allowMedical: effectiveAllowMedical,
        allowPii: effectiveAllowPii,
        includeNationalIdLookup: includeNationalIdLookup && Boolean(worker.nationalId),
        includeAmbiguousNameScan,
        includePhase92EmptySources,
        forceRefresh,
      });
      setSnapshot(result);
      if (
        result.verifiedRecords.length === 0 &&
        result.reviewRecords.length > 0 &&
        activeFilter === 'all'
      ) {
        setActiveFilter('review');
      }
    } finally {
      setLoading(false);
    }
  };

  const summary = useMemo(
    () => (snapshot ? summarizeWorker360Results(snapshot) : null),
    [snapshot],
  );

  const visibleRecords = useMemo(() => {
    if (!snapshot) return [];
    if (activeFilter === 'review') return snapshot.reviewRecords;
    if (activeFilter === 'all') return snapshot.verifiedRecords;
    return snapshot.verifiedRecords.filter((r) => r.category === activeFilter);
  }, [snapshot, activeFilter]);

  const maskedNid = worker.nationalId ? maskNationalId(worker.nationalId) : '';
  const quotaOpen = isQuotaCircuitOpen();

  return (
    <div className="space-y-4">
      {/* Header & Read-Only Source Badge */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-[#0f223d] text-white">
                <Database className="w-3.5 h-3.5 text-[#f5c842]" />
                Legacy: {LEGACY_PROJECT_ID} - Read Only
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                <Lock className="w-3 h-3" />
                {READ_ONLY_RECONNECTION_MODE ? 'READ_ONLY_MODE = true' : 'READ_ONLY'}
              </span>
              <span className="font-mono text-[11px] text-slate-500" dir="ltr">
                DB: {LEGACY_DATABASE_ID}
              </span>
            </div>
            <h3 className="text-base font-extrabold text-[#0f223d]">
              السجل التاريخي 360° للعامل: {worker.name} ({worker.code})
            </h3>
            <p className="text-xs text-slate-600">
              يعتمد على مطابقة صارمة بالمعرّفات الفريدة فقط (<span className="font-mono">workerId / code / badgeNo / nationalId</span>).
              لا يتم الدمج التلقائي بالاسم فقط مطلقاً، ولا يتم تنفيذ أي قراءة تلقائية عند فتح التبويب حمايةً للحصة.
            </p>
            {maskedNid && (
              <div className="text-[11px] text-slate-500">
                الرقم القومي المقنّع للمطابقة الداخلية:{' '}
                <span className="font-mono font-bold text-slate-700" dir="ltr">
                  {effectiveAllowPii ? worker.nationalId : maskedNid}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => handleLoadHistory(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0f223d] hover:bg-[#1a345a] disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <FileSearch className="w-4 h-4" />
              {loading ? 'جاري الجلب الآمن...' : snapshot ? 'إعادة العرض (كاش آمن)' : 'تحميل السجل التاريخي 360°'}
            </button>
            {snapshot && (
              <button
                type="button"
                disabled={loading}
                onClick={() => handleLoadHistory(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#0f223d] bg-slate-100 hover:bg-slate-200 border border-slate-300 disabled:opacity-50 rounded-lg cursor-pointer"
                title="تحديث من قاعدة البيانات (يستهلك قراءات محدودة)"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                تحديث
              </button>
            )}
          </div>
        </div>

        {/* Safe Query & Privacy Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-slate-100 text-xs">
          <div className="space-y-2">
            <div className="font-bold text-slate-700">خيارات الفحص المستهدف (لحماية الحصة اليومية):</div>
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeNationalIdLookup}
                disabled={!worker.nationalId}
                onChange={(e) => setIncludeNationalIdLookup(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>
                فحص إضافي بالرقم القومي المطابق (<span className="font-mono">nationalId / nid / idNumber</span>)
                {!worker.nationalId && <span className="text-slate-400"> — غير مسجل لهذا العامل</span>}
              </span>
            </label>
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeAmbiguousNameScan}
                onChange={(e) => setIncludeAmbiguousNameScan(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>فحص تطابق الاسم الغامض (حد أقصى 10 — يظهر في المراجعة اليدوية فقط)</span>
            </label>
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includePhase92EmptySources}
                onChange={(e) => setIncludePhase92EmptySources(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>فحص مجموعات الإسعافات/الحوادث التي كانت فارغة في Phase 9.2</span>
            </label>
          </div>

          <div className="space-y-2">
            <div className="font-bold text-slate-700">ضوابط الخصوصية (`sanitizeLegacyRecord`):</div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!canViewMedical}
                onClick={() => setShowMedicalFields((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-bold text-[11px] ${
                  !canViewMedical
                    ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                    : effectiveAllowMedical
                      ? 'bg-purple-100 text-purple-900 border-purple-300 cursor-pointer'
                      : 'bg-white text-slate-700 border-slate-300 cursor-pointer'
                }`}
              >
                {effectiveAllowMedical ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                البيانات الطبية: {effectiveAllowMedical ? 'ظاهرة (مصرح)' : 'محجوبة افتراضياً'}
              </button>
              <button
                type="button"
                disabled={!canViewPii}
                onClick={() => setShowPiiFields((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-bold text-[11px] ${
                  !canViewPii
                    ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                    : effectiveAllowPii
                      ? 'bg-blue-100 text-blue-900 border-blue-300 cursor-pointer'
                      : 'bg-white text-slate-700 border-slate-300 cursor-pointer'
                }`}
              >
                {effectiveAllowPii ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                بيانات PII: {effectiveAllowPii ? 'ظاهرة (مصرح)' : 'مقنّعة افتراضياً'}
              </button>
            </div>
            <div className="text-[11px] text-slate-500 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              كلمات المرور والأسرار تُحجب دائماً (<span className="font-mono">[REDACTED]</span>) ولا تُخزَّن في <span className="font-mono">sessionStorage</span>.
            </div>
            {snapshot && (snapshot.medicalAllowed !== effectiveAllowMedical || snapshot.piiAllowed !== effectiveAllowPii) && (
              <div className="text-[11px] font-bold text-amber-800">
                تم تغيير إعداد الخصوصية — اضغط «تحميل السجل التاريخي 360°» لتطبيق التصفية الجديدة.
              </div>
            )}
          </div>
        </div>
      </section>

      {quotaOpen && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex items-start gap-2 text-xs text-amber-950">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
          <div>
            <strong>قاطع الحصة مفعّل (RESOURCE_EXHAUSTED):</strong> تم إيقاف أي طلبات تلقائية على المشروع الأصلي لحين توفر الحصة. لا توجد إعادة محاولة تلقائية.
          </div>
        </div>
      )}

      {/* Results Summary & Tabs */}
      {snapshot && summary && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-bold text-slate-500">سجلات مطابقة موثّقة</div>
              <div className="text-2xl font-extrabold text-emerald-700 mt-1">{summary.totalVerified}</div>
              <div className="text-[10px] text-slate-400 mt-0.5">مرتبطة بمعرّف فريد</div>
            </div>
            <div className="bg-white border border-amber-200 rounded-xl p-4">
              <div className="text-[11px] font-bold text-amber-800">تحتاج مراجعة يدوية</div>
              <div className="text-2xl font-extrabold text-amber-700 mt-1">{summary.totalReview}</div>
              <div className="text-[10px] text-amber-700 mt-0.5">
                غامضة: {summary.ambiguousNameOnlyCount} · تعارض معرّف: {summary.conflictingCount}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-bold text-slate-500">سجلات طبية موثّقة</div>
              <div className="text-2xl font-extrabold text-purple-800 mt-1">{summary.medicalVerifiedCount}</div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {snapshot.medicalAllowed ? 'مفعل للمصرح لهم' : 'الحقول الطبية محجوبة'}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-bold text-slate-500">حالة المصادر</div>
              <div className="text-2xl font-extrabold text-[#0f223d] mt-1">
                {snapshot.sourceResults.length - summary.errorSourcesCount}/{snapshot.sourceResults.length}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {summary.errorSourcesCount > 0 ? `أخطاء/توقف: ${summary.errorSourcesCount}` : 'بدون أخطاء صلاحيات'}
              </div>
            </div>
          </div>

          {/* Category Tabs */}
          <div className="flex flex-wrap gap-2">
            {CATEGORY_FILTER_ORDER.map((key) => {
              const count =
                key === 'all'
                  ? summary.totalVerified
                  : key === 'review'
                    ? summary.totalReview
                    : summary.byCategory[key] || 0;
              const isSelected = activeFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveFilter(key)}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                    isSelected
                      ? key === 'review'
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-[#0f223d] text-white border-[#0f223d]'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-[#f97316]'
                  }`}
                >
                  {WORKER_360_CATEGORY_LABELS[key]} ({count})
                </button>
              );
            })}
          </div>

          {/* Records Timeline */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-[#0f223d]">
                {activeFilter === 'review'
                  ? `سجلات للمراجعة اليدوية — غير مدمجة تلقائياً (${visibleRecords.length})`
                  : `${WORKER_360_CATEGORY_LABELS[activeFilter]} (${visibleRecords.length})`}
              </h4>
              <span className="text-[11px] font-mono text-slate-500" dir="ltr">
                {new Date(snapshot.fetchedAt).toLocaleString('ar-EG')}
              </span>
            </div>

            {activeFilter === 'review' && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-950 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                <div>
                  تم عزل هذه السجلات تماماً عن ملف العامل الموثّق لأنها تطابق <strong>الاسم فقط</strong> بدون معرّف فريد، أو لأنها تحمل <strong>كوداً/معرّفاً مختلفاً</strong> لعامل آخر يشترك في نفس الاسم.
                </div>
              </div>
            )}

            {visibleRecords.length === 0 ? (
              <div className="text-xs text-slate-500 py-6 text-center">
                {activeFilter === 'review'
                  ? 'لا توجد حالات تطابق غامض أو تعارض معرفات في النتائج المحمّلة.'
                  : 'لا توجد سجلات تاريخية مطابقة بمعرّف فريد ضمن هذا التبويب.'}
              </div>
            ) : (
              <div className="space-y-2.5">
                {visibleRecords.map((rec) => {
                  const badge = MATCH_BADGE_STYLE[rec.match.status];
                  return (
                    <div
                      key={rec.uid}
                      className={`p-3.5 rounded-lg border flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                        rec.match.requiresManualReview
                          ? 'bg-amber-50/40 border-amber-300'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-2 py-0.5 text-[10px] font-bold rounded border ${badge.className}`}>
                            {badge.label}
                          </span>
                          <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-100 text-slate-800">
                            {rec.labelAr}
                          </span>
                          {rec.isMedical && (
                            <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-purple-100 text-purple-900">
                              {rec.medicalRedacted ? 'طبي (محجوب)' : 'طبي (مصرح)'}
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-bold text-slate-900 break-words">{rec.title}</div>
                        {rec.detail && <div className="text-xs text-slate-600 break-words">{rec.detail}</div>}
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2">
                          <span>{rec.match.reasonAr}</span>
                          <span className="font-mono text-slate-400" dir="ltr">
                            {rec.dataSource} · id:{rec.docId}
                          </span>
                        </div>
                      </div>

                      <div className="flex md:flex-col items-center md:items-end justify-between gap-2 shrink-0">
                        <span className="font-mono text-xs text-slate-500" dir="ltr">
                          {rec.recordDate || '—'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setInspected(rec)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-[#0f223d] bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          عرض التفاصيل المنقّحة
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Source Coverage Audit Table */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h4 className="text-xs font-extrabold text-[#0f223d]">
              حالة استعلامات المصادر التاريخية ({snapshot.sourceResults.length} مجموعة)
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pl-3">المجموعة</th>
                    <th className="py-2 px-2">الحالة</th>
                    <th className="py-2 px-2">مفاتيح البحث</th>
                    <th className="py-2 px-2">مطابق</th>
                    <th className="py-2 px-2">مراجعة</th>
                    <th className="py-2 pr-2">ملاحظة</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.sourceResults.map((src) => {
                    const st = SOURCE_STATUS_STYLE[src.status];
                    return (
                      <tr key={src.collection} className="border-b border-slate-100 last:border-0">
                        <td className="py-2 pl-3 font-bold text-slate-800">
                          {src.labelAr}{' '}
                          <span className="font-mono text-[10px] text-slate-400" dir="ltr">
                            ({src.collection})
                          </span>
                        </td>
                        <td className="py-2 px-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${st.className}`}>
                            {st.label}
                          </span>
                          {src.fromCache && (
                            <span className="mr-1 text-[10px] text-slate-400">(كاش)</span>
                          )}
                        </td>
                        <td className="py-2 px-2 font-mono text-[10px] text-slate-600" dir="ltr">
                          {src.queriedFields.length ? src.queriedFields.join(', ') : '—'}
                        </td>
                        <td className="py-2 px-2 font-mono font-bold text-emerald-700">{src.verifiedCount}</td>
                        <td className="py-2 px-2 font-mono font-bold text-amber-700">{src.reviewCount}</td>
                        <td className="py-2 pr-2 text-[11px] text-slate-500">{src.errorMessage || '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Non-worker-scoped legacy collections transparency notice */}
      <section className="bg-slate-50 border border-slate-200 rounded-xl p-4">
        <button
          type="button"
          onClick={() => setShowNonWorkerNotice((v) => !v)}
          className="w-full flex items-center justify-between text-xs font-bold text-[#0f223d] cursor-pointer"
        >
          <span>
            مجموعات لم تُربط تلقائياً بملف العامل لمنع الربط الخاطئ ({NON_WORKER_SCOPED_LEGACY_COLLECTIONS.length} مجموعة)
          </span>
          <span className="text-[#f97316]">{showNonWorkerNotice ? 'إخفاء' : 'عرض التفاصيل'}</span>
        </button>
        {showNonWorkerNotice && (
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
            {NON_WORKER_SCOPED_LEGACY_COLLECTIONS.map((item) => (
              <div key={item.collection} className="bg-white border border-slate-200 rounded-lg p-2.5">
                <div className="font-mono font-bold text-[#0f223d]" dir="ltr">
                  {item.collection} ({item.countPhase92})
                </div>
                <div className="text-slate-600 mt-0.5">{item.reasonAr}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Sanitized Record Detail Modal */}
      {inspected && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setInspected(null)}
        >
          <div
            className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full max-h-[85vh] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-[#0f223d] text-white">
              <div>
                <div className="text-xs font-bold text-[#f5c842]">
                  {inspected.dataSource} · READ ONLY
                </div>
                <div className="text-sm font-extrabold">
                  {inspected.labelAr} — id: <span className="font-mono">{inspected.docId}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspected(null)}
                className="p-1.5 rounded hover:bg-white/10 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2 py-0.5 rounded border font-bold ${MATCH_BADGE_STYLE[inspected.match.status].className}`}>
                  {MATCH_BADGE_STYLE[inspected.match.status].label}
                </span>
                <span className="text-slate-600">{inspected.match.reasonAr}</span>
              </div>
              <pre
                dir="ltr"
                className="bg-slate-950 text-emerald-200 p-4 rounded-lg text-[11px] overflow-x-auto leading-relaxed"
              >
                {JSON.stringify(inspected.sanitizedFields, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
