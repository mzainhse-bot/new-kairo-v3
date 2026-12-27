import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  Clock,
  Download,
  ExternalLink,
  FileDown,
  GraduationCap,
  Loader2,
  Pencil,
  Plus,
  QrCode,
  Search,
  Trash2,
} from 'lucide-react';
import { STATUS_LABELS, type Worker, type WorkerStatus } from '../types';
import { getTodayIso } from '../lib/validation';
import { usePermissions } from '../lib/permissionsService';
import { downloadBulkBadgesA4Pdf, downloadWorkerBadgePng } from '../lib/badgeExport';
import { WorkerPhoto } from './WorkerPhoto';

interface InductionViewProps {
  workers: Worker[];
  globalSearch: string;
  qrBaseUrl?: string;
  companyLabel?: string;
  onAddWorker: () => void;
  onEditWorker: (worker: Worker) => void;
  onDeleteWorker: (worker: Worker) => void;
  onOpenProfile: (code: string, worker?: Worker) => void;
  onPrintBadge: (code: string) => void;
}

const QUARTER_HOUR = 0.25;
const MINUTES_PER_LECTURE = 15;

function formatHoursDecimal(hours: number): string {
  return Number.isInteger(hours) ? String(hours) : hours.toFixed(2).replace(/\.?0+$/, '');
}

function formatArabicDuration(totalMinutes: number): string {
  if (totalMinutes <= 0) return '0 دقيقة';
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hrs === 0) return `${mins} دقيقة`;
  if (mins === 0) return hrs === 1 ? 'ساعة واحدة' : hrs === 2 ? 'ساعتان' : `${hrs} ساعات`;
  const hrsLabel = hrs === 1 ? 'ساعة' : hrs === 2 ? 'ساعتان' : `${hrs} ساعات`;
  return `${hrsLabel} و${mins} دقيقة`;
}

export function InductionView({
  workers,
  globalSearch,
  qrBaseUrl,
  companyLabel = 'RMED HSE MANAGEMENT',
  onAddWorker,
  onEditWorker,
  onDeleteWorker,
  onOpenProfile,
  onPrintBadge,
}: InductionViewProps) {
  const perms = usePermissions();
  const [localSearch, setLocalSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | WorkerStatus | 'rehab'>('all');
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [bulkPdfBusy, setBulkPdfBusy] = useState(false);
  const [bulkPdfProgress, setBulkPdfProgress] = useState('');
  const [rowPngBusy, setRowPngBusy] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const liveQrBaseUrl =
    (typeof window !== 'undefined' && window.location?.origin) || qrBaseUrl || '';

  const today = getTodayIso();
  const totalLectures = workers.length;
  const totalHours = totalLectures * QUARTER_HOUR;
  const totalMinutes = totalLectures * MINUTES_PER_LECTURE;
  const rehabCount = useMemo(() => workers.filter((w) => w.isRehab).length, [workers]);
  const todayRegistered = useMemo(
    () =>
      workers.filter((w) => {
        if (w.hireDate === today) return true;
        const created = w.createdAt?.toDate ? w.createdAt.toDate().toISOString().slice(0, 10) : '';
        return created === today;
      }).length,
    [workers, today],
  );

  const filtered = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    return workers.filter((w) => {
      if (statusFilter === 'rehab' && !w.isRehab) return false;
      if (statusFilter !== 'all' && statusFilter !== 'rehab' && w.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.code.toLowerCase().includes(q) ||
        (w.nationalId || '').toLowerCase().includes(q) ||
        (w.job || '').toLowerCase().includes(q) ||
        (w.company || '').toLowerCase().includes(q) ||
        (w.phone || '').toLowerCase().includes(q) ||
        (w.governorate || '').toLowerCase().includes(q)
      );
    });
  }, [workers, localSearch, globalSearch, statusFilter]);

  const selectedWorkers = useMemo(
    () => workers.filter((w) => selectedCodes.includes(w.code)),
    [workers, selectedCodes],
  );

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((w) => selectedCodes.includes(w.code));

  const toggleWorkerSelection = (code: string) => {
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const removeSet = new Set(filtered.map((w) => w.code));
      setSelectedCodes((prev) => prev.filter((c) => !removeSet.has(c)));
    } else {
      setSelectedCodes((prev) => {
        const next = new Set(prev);
        for (const w of filtered) next.add(w.code);
        return Array.from(next);
      });
    }
  };

  const handleBulkPdfExport = async () => {
    if (selectedWorkers.length === 0) return;
    setBulkPdfBusy(true);
    setExportNotice(null);
    setBulkPdfProgress(`0/${selectedWorkers.length}`);
    try {
      const fileName = await downloadBulkBadgesA4Pdf(selectedWorkers, {
        qrBaseUrl: liveQrBaseUrl,
        companyLabel,
        sideMode: 'both',
        onProgress: (cur, total, name) => setBulkPdfProgress(`${cur}/${total} · ${name}`),
      });
      setExportNotice({
        type: 'ok',
        text: `تم تحميل الكارنيهات المحددة (${selectedWorkers.length}) في ملف A4 جاهز للطباعة: ${fileName}`,
      });
    } catch (err) {
      setExportNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذّر إنشاء ملف PDF المجمّع.',
      });
    } finally {
      setBulkPdfBusy(false);
      setBulkPdfProgress('');
    }
  };

  const handleQuickPngDownload = async (worker: Worker) => {
    setRowPngBusy(worker.code);
    setExportNotice(null);
    try {
      const fileName = await downloadWorkerBadgePng(worker, {
        qrBaseUrl: liveQrBaseUrl,
        companyLabel,
        sideMode: 'front',
      });
      setExportNotice({ type: 'ok', text: `تم تحميل صورة الكارنيه: ${fileName}` });
    } catch (err) {
      setExportNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذّر تحميل صورة الكارنيه.',
      });
    } finally {
      setRowPngBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#0f223d] flex flex-wrap items-center gap-2">
            <span>محاضرة التوعية الأولية</span>
            <span className="text-[#f97316] text-base font-bold">· Induction</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            تسجيل بيانات كل عامل بشكل فردي (كل عامل = محاضرة توعية أولية مدتها ربع ساعة مرتبطة بكود QR).
          </p>
        </div>

        {perms.canCreateReports && (
        <button
          type="button"
          onClick={onAddWorker}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          تسجيل عامل (محاضرة جديدة)
        </button>
        )}
      </div>

      {/* Top KPI Statistics Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-slate-500">عدد محاضرات التوعية</div>
            <div className="text-3xl font-extrabold font-mono tabular-nums text-[#0f223d] mt-1">
              {totalLectures}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              محاضرة فردية لكل عامل مسجّل
            </div>
          </div>
          <div className="w-12 h-12 rounded-xl bg-[#0f223d]/10 text-[#0f223d] flex items-center justify-center shrink-0">
            <GraduationCap className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-slate-500">إجمالي ساعات التوعية</div>
            <div className="text-3xl font-extrabold font-mono tabular-nums text-[#f97316] mt-1">
              {formatHoursDecimal(totalHours)}{' '}
              <span className="text-sm font-sans font-bold text-slate-600">ساعة</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1 font-mono" dir="ltr">
              {totalLectures} × 0.25 hr = {formatArabicDuration(totalMinutes)}
            </div>
          </div>
          <div className="w-12 h-12 rounded-xl bg-[#f97316]/10 text-[#f97316] flex items-center justify-center shrink-0">
            <Clock className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-slate-500">مسجل اليوم</div>
            <div className="text-3xl font-extrabold font-mono tabular-nums text-emerald-700 mt-1">
              {todayRegistered}
            </div>
            <div className="text-[11px] text-slate-500 mt-1 font-mono" dir="ltr">
              {today}
            </div>
          </div>
          <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <CalendarCheck className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-slate-500">حالات إعادة التوعية</div>
            <div className="text-3xl font-extrabold font-mono tabular-nums text-amber-700 mt-1">
              {rehabCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              رُصدت من تكرار الرقم القومي أو إعادة التأهيل
            </div>
          </div>
          <div className="w-12 h-12 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
        </div>
      </section>

      {/* Individual Workers Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="بحث بالكود، الاسم، الرقم القومي، الشركة..."
              className="w-full pr-9 pl-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {selectedWorkers.length > 0 && (
              <button
                type="button"
                disabled={bulkPdfBusy}
                onClick={() => void handleBulkPdfExport()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold text-[#0f223d] bg-[#f5d878] hover:bg-[#e8c65c] border border-[#d4af37] rounded-lg whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                {bulkPdfBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5" />
                )}
                {bulkPdfBusy
                  ? `جاري التجهيز (${bulkPdfProgress})`
                  : `تحميل الكارنيهات المحددة (PDF · ${selectedWorkers.length})`}
              </button>
            )}
            <span className="text-xs font-bold text-slate-600">
              المعروض:{' '}
              <span className="font-mono tabular-nums text-[#0f223d]">{filtered.length}</span>
            </span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'Active', label: STATUS_LABELS.Active },
                  { id: 'Resigned', label: STATUS_LABELS.Resigned },
                  { id: 'Excluded', label: STATUS_LABELS.Excluded },
                  { id: 'rehab', label: 'إعادة توعية' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                    statusFilter === opt.id ? 'bg-white text-[#0f223d]' : 'text-slate-600'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {exportNotice && (
          <div
            className={`mx-4 mt-3 px-3.5 py-2 text-xs font-bold rounded-lg border ${
              exportNotice.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {exportNotice.text}
          </div>
        )}

        {workers.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className="text-sm font-bold text-[#0f223d]">
              لا توجد محاضرات توعية أولية مسجّلة بعد
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              ابدأ بتسجيل بيانات أول عامل؛ سيُحتسب تلقائياً كمحاضرة توعية مدتها 15 دقيقة (0.25 ساعة) مع توليد كود QR خاص به.
            </p>
            <button
              type="button"
              onClick={onAddWorker}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0f223d] rounded-lg hover:bg-[#0a1f3a] cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              تسجيل أول عامل
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            لا توجد نتائج مطابقة للبحث.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                <tr>
                  <th className="py-3 px-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      title="تحديد كل المعروض للطباعة المجمعة (PDF)"
                      className="w-3.5 h-3.5 accent-[#0f2a4d] cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-4">العامل والكود</th>
                  <th className="py-3 px-4">الرقم القومي وبيانات البطاقة</th>
                  <th className="py-3 px-4">المهنة والشركة</th>
                  <th className="py-3 px-4">تاريخ التعيين</th>
                  <th className="py-3 px-4">التواصل والطوارئ</th>
                  <th className="py-3 px-4">الحالة الطبية</th>
                  <th className="py-3 px-4">الحالة</th>
                  <th className="py-3 px-4 text-left">إجراءات QR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((worker) => (
                  <tr
                    key={worker.code}
                    className={`transition-colors ${
                      selectedCodes.includes(worker.code) ? 'bg-amber-50/60 hover:bg-amber-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 px-3 text-center">
                      <input
                        type="checkbox"
                        checked={selectedCodes.includes(worker.code)}
                        onChange={() => toggleWorkerSelection(worker.code)}
                        aria-label={`تحديد ${worker.name}`}
                        className="w-3.5 h-3.5 accent-[#0f2a4d] cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <WorkerPhoto
                          src={worker.photoUrl}
                          alt={worker.name}
                          className="w-9 h-9 rounded-lg"
                          compact
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">{worker.name}</div>
                          <div
                            className="text-xs font-mono font-semibold text-[#0f223d] tabular-nums"
                            dir="ltr"
                          >
                            {worker.code}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono text-xs font-semibold text-slate-900" dir="ltr">
                        {worker.nationalId || '—'}
                      </div>
                      {worker.idType === 'foreign' ? (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          جواز سفر / إقامة{worker.nationality ? ` · ${worker.nationality}` : ''}
                        </div>
                      ) : (
                        (worker.age || worker.birthDate || worker.governorate || worker.gender) && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {worker.age ? `${worker.age} سنة` : ''}
                            {worker.gender ? ` · ${worker.gender}` : ''}
                            {worker.governorate ? ` · ${worker.governorate}` : ''}
                            {worker.birthDate ? ` (${worker.birthDate})` : ''}
                          </div>
                        )
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-medium text-slate-900">{worker.job}</div>
                      <div className="text-xs text-slate-500">{worker.company || '—'}</div>
                    </td>

                    <td
                      className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap"
                      dir="ltr"
                    >
                      {worker.hireDate || '—'}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono text-xs text-slate-800" dir="ltr">
                        {worker.phone || '—'}
                      </div>
                      {(worker.emergency || worker.kin) && (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          طوارئ: <span className="font-mono" dir="ltr">{worker.emergency || '—'}</span>
                          {worker.kin ? ` (${worker.kin})` : ''}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                      {worker.health || '—'}
                    </td>

                    <td className="py-3 px-4 text-xs font-semibold whitespace-nowrap">
                      <span
                        className={
                          worker.status === 'Active' ? 'text-emerald-700' : 'text-red-700'
                        }
                      >
                        {STATUS_LABELS[worker.status]}
                      </span>
                      {worker.isRehab && (
                        <div className="text-[11px] text-amber-800 font-bold mt-0.5">
                          إعادة توعية
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(worker.docId || worker.code, worker)}
                          className="p-2 text-[#0f223d] hover:bg-slate-100 rounded-lg cursor-pointer"
                          title="فتح ملف الـ QR"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={rowPngBusy === worker.code}
                          onClick={() => void handleQuickPngDownload(worker)}
                          className="p-2 text-emerald-700 hover:bg-emerald-50 rounded-lg cursor-pointer disabled:opacity-50"
                          title="تحميل الكارنيه PNG (300 DPI)"
                        >
                          {rowPngBusy === worker.code ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Download className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onPrintBadge(worker.code)}
                          className="p-2 text-[#f97316] hover:bg-orange-50 rounded-lg cursor-pointer"
                          title="طباعة وتصدير كارنيه QR (PDF/PNG)"
                        >
                          <QrCode className="w-4 h-4" />
                        </button>
                        {(perms.isOwner ||
                          perms.canManageOthersRecords ||
                          perms.canCreateReports ||
                          perms.canEditRecord({ createdBy: worker.createdBy })) && (
                          <button
                            type="button"
                            onClick={() => onEditWorker(worker)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-[#0f223d] bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer transition-colors"
                            title="تعديل بيانات العامل بالكامل"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>تعديل</span>
                          </button>
                        )}
                        {perms.canManageRolesAndDelete && (
                        <button
                          type="button"
                          onClick={() => onDeleteWorker(worker)}
                          className="p-2 text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                          title="حذف"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
