import { useState } from 'react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  ChevronLeft,
  Database,
  Eye,
  Hash,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  LEGACY_DATABASE_ID,
  LEGACY_EXPLORER_PAGE_SIZE,
  LEGACY_PROJECT_ID,
  VERIFIED_LEGACY_EXPLORER_COLLECTIONS,
  fetchLegacyCollectionCount,
  fetchLegacyCollectionPage,
  READ_ONLY_RECONNECTION_MODE,
  searchLegacyByWorkerCode,
  type CollectionLoadStatus,
  type LegacyCountResult,
  type LegacyExplorerRow,
} from '../lib/legacyFirebase';
import {
  getReadMetrics,
  isQuotaCircuitOpen,
  resetQuotaCircuitManually,
} from '../lib/readOptimizer';

const STATUS_STYLE: Record<CollectionLoadStatus, string> = {
  LOADED: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  EMPTY_COLLECTION: 'bg-slate-100 text-slate-700 border-slate-300',
  NO_MATCHING_RECORDS: 'bg-blue-100 text-blue-900 border-blue-300',
  PERMISSION_DENIED: 'bg-red-100 text-red-900 border-red-300',
  QUOTA_EXCEEDED: 'bg-amber-100 text-amber-950 border-amber-300',
  QUERY_ERROR: 'bg-orange-100 text-orange-950 border-orange-300',
  CONNECTION_ERROR: 'bg-rose-100 text-rose-950 border-rose-300',
};

export function LegacyExplorerView() {
  const [selectedCollection, setSelectedCollection] = useState<string>('workers');
  const [rows, setRows] = useState<LegacyExplorerRow[]>([]);
  const [status, setStatus] = useState<CollectionLoadStatus | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [lastCursor, setLastCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const [loadingCount, setLoadingCount] = useState(false);
  const [countResult, setCountResult] = useState<LegacyCountResult | null>(null);
  const [pageNumber, setPageNumber] = useState(0);
  const [modeLabel, setModeLabel] = useState<'browse' | 'search'>('browse');

  const [codeField, setCodeField] = useState<'code' | 'workerCode' | 'employeeCode' | 'empCode'>('code');
  const [searchCode, setSearchCode] = useState('');
  const [inspectedRow, setInspectedRow] = useState<LegacyExplorerRow | null>(null);
  const [, setTick] = useState(0);

  const selectedMeta =
    VERIFIED_LEGACY_EXPLORER_COLLECTIONS.find((c) => c.collection === selectedCollection) ||
    VERIFIED_LEGACY_EXPLORER_COLLECTIONS[0];
  const metrics = getReadMetrics();

  const handleSelectCollection = (col: string) => {
    setSelectedCollection(col);
    const meta = VERIFIED_LEGACY_EXPLORER_COLLECTIONS.find((c) => c.collection === col);
    if (meta?.defaultCodeField) {
      setCodeField(meta.defaultCodeField);
    }
    // Never auto-scan when changing collection — reset view and wait for explicit click
    setRows([]);
    setStatus(null);
    setErrorMessage(null);
    setHasMore(false);
    setLastCursor(null);
    setPageNumber(0);
    setCountResult(null);
    setModeLabel('browse');
  };

  const handleFetchCount = async () => {
    setLoadingCount(true);
    try {
      const res = await fetchLegacyCollectionCount(selectedCollection);
      setCountResult(res);
    } finally {
      setLoadingCount(false);
      setTick((t) => t + 1);
    }
  };

  const handleLoadFirstPage = async () => {
    setLoadingPage(true);
    setErrorMessage(null);
    setModeLabel('browse');
    try {
      const res = await fetchLegacyCollectionPage(
        selectedCollection,
        selectedMeta.module,
        LEGACY_EXPLORER_PAGE_SIZE,
        null,
      );
      setStatus(res.status);
      setRows(res.rows);
      setHasMore(res.hasMore);
      setLastCursor(res.lastCursor);
      setPageNumber(res.rows.length > 0 ? 1 : 0);
      setErrorMessage(res.errorMessage || null);
    } finally {
      setLoadingPage(false);
      setTick((t) => t + 1);
    }
  };

  const handleLoadNextPage = async () => {
    if (!lastCursor || !hasMore) return;
    setLoadingPage(true);
    setErrorMessage(null);
    try {
      const res = await fetchLegacyCollectionPage(
        selectedCollection,
        selectedMeta.module,
        LEGACY_EXPLORER_PAGE_SIZE,
        lastCursor,
      );
      setStatus(res.status);
      if (res.status === 'LOADED') {
        setRows((prev) => [...prev, ...res.rows]);
        setHasMore(res.hasMore);
        setLastCursor(res.lastCursor);
        setPageNumber((p) => p + 1);
      } else {
        setErrorMessage(res.errorMessage || null);
      }
    } finally {
      setLoadingPage(false);
      setTick((t) => t + 1);
    }
  };

  const handleTargetedSearch = async () => {
    setLoadingPage(true);
    setErrorMessage(null);
    setModeLabel('search');
    try {
      const res = await searchLegacyByWorkerCode(
        selectedCollection,
        selectedMeta.module,
        codeField,
        searchCode,
        LEGACY_EXPLORER_PAGE_SIZE,
      );
      setStatus(res.status);
      setRows(res.rows);
      setHasMore(res.hasMore);
      setLastCursor(res.lastCursor);
      setPageNumber(res.rows.length > 0 ? 1 : 0);
      setErrorMessage(res.errorMessage || null);
    } finally {
      setLoadingPage(false);
      setTick((t) => t + 1);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#0f223d] flex items-center gap-2">
            <Database className="w-6 h-6 text-[#f97316]" />
            مستكشف البيانات التاريخية (Legacy Explorer)
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            عرض قراءة فقط مباشر من المشروع الأصلي{' '}
            <code dir="ltr" className="px-1.5 py-0.5 bg-slate-100 rounded font-mono font-bold text-[#0f223d]">
              {LEGACY_PROJECT_ID} / {LEGACY_DATABASE_ID}
            </code>{' '}
            معزول بالكامل عن قاعدة البيانات الجديدة — ترقيم صفحات بالمؤشر (25 سجل لكل طلب).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 font-bold">
            <Lock className="w-3.5 h-3.5" />
            {READ_ONLY_RECONNECTION_MODE ? 'READ_ONLY_MODE = true' : 'LEGACY: READ_ONLY'}
          </span>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
            <ShieldCheck className="w-3.5 h-3.5" />
            معزول عن الإنتاج الجديد
          </span>
        </div>
      </div>

      {/* Quota Circuit Alert */}
      {isQuotaCircuitOpen() && (
        <div className="px-4 py-3 bg-red-50 border border-red-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-900">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong>تم تفعيل قاطع الحصة (RESOURCE_EXHAUSTED):</strong> أُوقفت جميع الطلبات فوراً بدون إعادة محاولة تلقائية.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              resetQuotaCircuitManually();
              setTick((t) => t + 1);
            }}
            className="px-3 py-1.5 font-bold bg-red-600 text-white rounded-lg hover:bg-red-700 cursor-pointer shrink-0"
          >
            إعادة فتح القاطع يدوياً
          </button>
        </div>
      )}

      {/* Control Panel */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-6 space-y-1.5">
            <label htmlFor="legacy-collection-select" className="text-xs font-bold text-slate-700 block">
              اختر المجموعة التاريخية ({VERIFIED_LEGACY_EXPLORER_COLLECTIONS.length} مجموعة فعلية متحققة)
            </label>
            <select
              id="legacy-collection-select"
              value={selectedCollection}
              onChange={(e) => handleSelectCollection(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
            >
              {VERIFIED_LEGACY_EXPLORER_COLLECTIONS.map((item) => (
                <option key={item.collection} value={item.collection}>
                  {item.labelAr} — {item.collection}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-6 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleFetchCount()}
              disabled={loadingCount}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-white border border-slate-300 text-[#0f223d] rounded-lg hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
            >
              <Hash className="w-4 h-4" />
              {loadingCount ? 'جاري الحساب...' : 'حساب الإجمالي (Aggregation)'}
            </button>

            <button
              type="button"
              onClick={() => void handleLoadFirstPage()}
              disabled={loadingPage}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#0f223d] text-white rounded-lg hover:bg-[#0a1f3a] disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loadingPage ? 'animate-spin' : ''}`} />
              تحميل أول {LEGACY_EXPLORER_PAGE_SIZE} سجل
            </button>
          </div>
        </div>

        {selectedMeta.sensitiveNotice && (
          <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-950 font-medium">
            {selectedMeta.sensitiveNotice}
          </div>
        )}

        {/* Targeted worker-code search */}
        <div className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
          <div className="md:col-span-3 space-y-1">
            <label htmlFor="legacy-code-field" className="text-[11px] font-bold text-slate-600 block">
              حقل البحث الدقيق (بدون دمج بالاسم)
            </label>
            <select
              id="legacy-code-field"
              value={codeField}
              onChange={(e) => setCodeField(e.target.value as typeof codeField)}
              className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              dir="ltr"
            >
              <option value="code">code</option>
              <option value="workerCode">workerCode</option>
              <option value="employeeCode">employeeCode</option>
              <option value="empCode">empCode</option>
            </select>
          </div>

          <div className="md:col-span-6 space-y-1">
            <label htmlFor="legacy-code-query" className="text-[11px] font-bold text-slate-600 block">
              كود العامل (استعلام where مستهدف بحد أقصى 25 سجل)
            </label>
            <input
              id="legacy-code-query"
              type="text"
              dir="ltr"
              value={searchCode}
              onChange={(e) => setSearchCode(e.target.value)}
              placeholder="مثال: 10685 أو RM-9751"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
            />
          </div>

          <div className="md:col-span-3">
            <button
              type="button"
              onClick={() => void handleTargetedSearch()}
              disabled={loadingPage || !searchCode.trim()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold bg-[#f97316] text-white rounded-lg hover:bg-[#ea580c] disabled:opacity-50 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              بحث مستهدف بالكود
            </button>
          </div>
        </div>

        {/* Metrics & Count Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 text-[11px]">
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <div className="text-slate-500">إجمالي المجموعة (الخادم)</div>
            <div className="font-bold text-sm text-[#0f223d]">
              {countResult
                ? countResult.count !== null
                  ? countResult.count.toLocaleString()
                  : 'غير متاح'
                : 'لم يُحسب بعد'}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <div className="text-slate-500">السجلات المعروضة حالياً</div>
            <div className="font-bold text-sm text-[#0f223d]">
              {rows.length} {pageNumber > 0 ? `(صفحة ${pageNumber})` : ''}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <div className="text-slate-500">قراءات الجلسة (مستندات)</div>
            <div className="font-bold text-sm text-[#0f223d]">{metrics.documentsRead}</div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <div className="text-slate-500">تجميعات / ضربات كاش</div>
            <div className="font-bold text-sm text-emerald-700">
              {metrics.aggregationQueries} / {metrics.cacheHits}
            </div>
          </div>
        </div>

        {countResult?.errorMessage && (
          <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900">
            خطأ حساب الإجمالي ({countResult.status}): {countResult.errorMessage}
          </div>
        )}
      </section>

      {/* Status & Error Feedback */}
      {(status || errorMessage) && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs flex flex-wrap items-center gap-2 ${
            status ? STATUS_STYLE[status] : 'bg-slate-100 border-slate-200 text-slate-800'
          }`}
        >
          {status && (
            <span className="font-mono font-bold px-2 py-0.5 bg-white/70 rounded" dir="ltr">
              {status}
            </span>
          )}
          <span className="font-semibold">
            {errorMessage ||
              (modeLabel === 'search'
                ? `تم العثور على ${rows.length} سجل مطابق تماماً لكود العامل.`
                : `تم تحميل ${rows.length} سجل من ${LEGACY_PROJECT_ID}/${LEGACY_DATABASE_ID}/${selectedCollection}.`)}
          </span>
        </div>
      )}

      {/* Results Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {status === null
              ? 'اختر المجموعة واضغط «تحميل أول 25 سجل» أو استخدم البحث المستهدف بالكود. لا يتم مسح أي مجموعة تلقائياً.'
              : 'لا توجد سجلات معروضة لهذه العملية.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs border-collapse">
              <thead>
                <tr className="bg-[#0f223d] text-white">
                  <th className="py-2.5 px-3 font-bold">Original Doc ID</th>
                  <th className="py-2.5 px-3 font-bold">Worker Code</th>
                  <th className="py-2.5 px-3 font-bold">Worker Name</th>
                  <th className="py-2.5 px-3 font-bold">Company</th>
                  <th className="py-2.5 px-3 font-bold">Record Date</th>
                  <th className="py-2.5 px-3 font-bold">Module</th>
                  <th className="py-2.5 px-3 font-bold">Data Source</th>
                  <th className="py-2.5 px-3 font-bold">Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.dataSource}:${r.docId}`} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-800 whitespace-nowrap" dir="ltr">
                      {r.docId}
                    </td>
                    <td className="py-2 px-3 font-mono font-bold text-[#0f223d] whitespace-nowrap" dir="ltr">
                      {r.workerCode || '—'}
                    </td>
                    <td className="py-2 px-3 font-semibold text-slate-900">
                      {r.workerName || '—'}
                    </td>
                    <td className="py-2 px-3 text-slate-700">{r.company || '—'}</td>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap" dir="ltr">
                      {r.recordDate || '—'}
                    </td>
                    <td className="py-2 px-3">
                      <span className="px-2 py-0.5 bg-slate-100 text-slate-800 font-mono text-[10px] rounded" dir="ltr">
                        {r.module}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono text-[10px] text-slate-500 whitespace-nowrap" dir="ltr">
                      {r.dataSource}
                    </td>
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        onClick={() => setInspectedRow(r)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-[#0f223d] bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        عرض
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {hasMore && modeLabel === 'browse' && (
          <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-600">
              توجد مستندات إضافية — لا يتم تحميل الصفحة التالية إلا عند الطلب.
            </span>
            <button
              type="button"
              onClick={() => void handleLoadNextPage()}
              disabled={loadingPage}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#0f223d] text-white rounded-lg hover:bg-[#0a1f3a] disabled:opacity-60 cursor-pointer"
            >
              {loadingPage ? 'جاري التحميل...' : `تحميل الصفحة التالية (${LEGACY_EXPLORER_PAGE_SIZE})`}
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>

      {/* Safe Sanitized Record Modal */}
      {inspectedRow && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-hidden flex flex-col border border-slate-200">
            <div className="px-5 py-3.5 bg-[#0f223d] text-white flex items-center justify-between">
              <div className="text-sm font-bold" dir="ltr">
                {inspectedRow.dataSource} / {inspectedRow.docId}
              </div>
              <button
                type="button"
                onClick={() => setInspectedRow(null)}
                className="p-1 hover:bg-white/10 rounded cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-amber-950">
                قراءة فقط — تم حجب أي كلمات مرور أو أسرار (<code dir="ltr">[REDACTED]</code>) واختصار صور base64 لتسريع العرض.
              </div>
              <pre
                dir="ltr"
                className="bg-slate-900 text-slate-100 p-4 rounded-xl text-[11px] overflow-x-auto leading-relaxed"
              >
                {JSON.stringify(inspectedRow.sanitizedFields, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
