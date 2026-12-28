import { useState, useEffect, type FormEvent } from 'react';
import { Check, Copy, ExternalLink, FileDown, Loader2, Printer, RefreshCw, Save } from 'lucide-react';
import type { QrSettings, Worker } from '../types';
import { buildQrUrl, resolveWorkerQrId, validateQrSettings } from '../lib/validation';
import { downloadBulkBadgesA4Pdf } from '../lib/badgeExport';
import { batchUpdateMigratedWorkerQrUrls } from '../lib/hseService';
import { usePermissions } from '../lib/permissionsService';
import { BadgeBackCard, BadgeCard, BadgeDownloadButton } from './BadgeCard';

interface BadgePrintStudioProps {
  workers: Worker[];
  qrSettings: QrSettings;
  focusedWorkerCode?: string | null;
  onSaveSettings: (baseUrl: string, companyLabel: string) => Promise<void>;
  onOpenProfile: (code: string, worker?: Worker) => void;
  onBatchQrUpdated?: () => void;
}

export function BadgePrintStudio({
  workers,
  qrSettings,
  focusedWorkerCode,
  onSaveSettings,
  onOpenProfile,
  onBatchQrUpdated,
}: BadgePrintStudioProps) {
  const perms = usePermissions();
  const canRegenerateQr =
    perms.isOwner || perms.canManageRolesAndDelete;
  const liveOrigin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const [baseUrl, setBaseUrl] = useState(liveOrigin || qrSettings.baseUrl || '');
  const [companyLabel, setCompanyLabel] = useState(qrSettings.companyLabel || 'RMED HSE MANAGEMENT');
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sideMode, setSideMode] = useState<'front' | 'back' | 'both'>('both');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkProgress, setBulkProgress] = useState('');
  const [batchQrBusy, setBatchQrBusy] = useState(false);
  const [batchQrProgress, setBatchQrProgress] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setBaseUrl(liveOrigin || qrSettings.baseUrl || '');
    setCompanyLabel(qrSettings.companyLabel || 'RMED HSE MANAGEMENT');
  }, [qrSettings, liveOrigin]);

  useEffect(() => {
    if (focusedWorkerCode) {
      setSelectedCodes([focusedWorkerCode]);
    } else if (selectedCodes.length === 0 && workers.length > 0) {
      setSelectedCodes(workers.map((w) => w.code));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedWorkerCode, workers.length]);

  const toggleSelect = (code: string) => {
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  };

  const selectAll = () => setSelectedCodes(workers.map((w) => w.code));
  const clearAll = () => setSelectedCodes([]);

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!canRegenerateQr) {
      setStatusMsg({ type: 'err', text: 'تعديل إعدادات رابط الـ QR متاح للمشرف العام (Admin) فقط.' });
      return;
    }
    setStatusMsg(null);
    const err = validateQrSettings(baseUrl, companyLabel);
    if (err) {
      setStatusMsg({ type: 'err', text: err });
      return;
    }
    setSaving(true);
    try {
      await onSaveSettings(baseUrl.trim() || window.location.origin, companyLabel.trim());
      setStatusMsg({ type: 'ok', text: 'تم حفظ إعدادات رابط الـ QR — كل الكارنيهات ستستخدم هذا الرابط.' });
    } catch (e2) {
      setStatusMsg({
        type: 'err',
        text: e2 instanceof Error ? e2.message : 'تعذّر حفظ الإعدادات.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (code: string) => {
    const url = buildQrUrl(liveOrigin || baseUrl, code);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 1800);
    } catch {
      // Fallback ignored inside restricted clipboard contexts
    }
  };

  const printableWorkers =
    selectedCodes.length > 0
      ? workers.filter((w) => selectedCodes.includes(w.code))
      : workers;

  const handleBatchQrUpdate = async () => {
    if (!canRegenerateQr) return;
    setBatchQrBusy(true);
    setStatusMsg(null);
    setBatchQrProgress('0 / ...');
    try {
      const res = await batchUpdateMigratedWorkerQrUrls(workers, (done, total) => {
        setBatchQrProgress(`${done} / ${total}`);
      });
      onBatchQrUpdated?.();
      setStatusMsg({
        type: 'ok',
        text: `تم تحديث وتوليد أكواد QR الجديدة في Supabase بنجاح (${res.updatedCount} عامل و${res.inductionUpdatedCount} سجل محاضرة عبر ${res.batchesCommitted} دفعة · مع الإبقاء على جميع أكواد العمال الحالية كما هي)${res.skippedCount > 0 ? ` — تم تخطي ${res.skippedCount}` : ''}. النطاق: ${res.origin}`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذّر تحديث وتوليد أكواد QR الجديدة.',
      });
    } finally {
      setBatchQrBusy(false);
      setBatchQrProgress('');
    }
  };

  const handleBulkPdf = async () => {
    if (printableWorkers.length === 0) return;
    setBulkBusy(true);
    setStatusMsg(null);
    setBulkProgress(`0 / ${printableWorkers.length}`);
    try {
      const fileName = await downloadBulkBadgesA4Pdf(printableWorkers, {
        qrBaseUrl: liveOrigin || baseUrl,
        companyLabel,
        sideMode,
        onProgress: (cur, total, name) => setBulkProgress(`${cur}/${total} · ${name}`),
      });
      setStatusMsg({
        type: 'ok',
        text: `تم تجهيز ملف الطباعة المجمّع (A4): ${fileName} — جاهز للقص والطباعة دفعة واحدة.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذّر إنشاء ملف PDF المجمّع.',
      });
    } finally {
      setBulkBusy(false);
      setBulkProgress('');
    }
  };

  return (
    <div className="space-y-6">
      {/* QR Link Configuration */}
      <form
        onSubmit={handleSaveSettings}
        className="no-print bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#0f2a4d]">ربط رابط الـ QR الخاص بالكارنيهات</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              كل كود QR على الكارنيه يفتح ملف العامل المباشر تلقائياً (البيانات العامة + التدريبات + المخالفات + PPE).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleBulkPdf()}
              disabled={printableWorkers.length === 0 || bulkBusy}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-extrabold text-[#0f223d] bg-[#f5d878] border border-[#d4af37] rounded-lg hover:bg-[#e8c65c] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {bulkBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              {bulkBusy
                ? `جاري التجهيز (${bulkProgress})`
                : `تحميل الكارنيهات المحددة (PDF A4 · ${printableWorkers.length})`}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={printableWorkers.length === 0}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              طباعة المتصفح ({printableWorkers.length})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              الرابط الأساسي لكود الـ QR (Base URL)
            </label>
            <input
              type="url"
              dir="ltr"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={window.location.origin}
              className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
            />
            <p className="text-[11px] text-slate-500 mt-1" dir="ltr">
              الرابط الفعلي المولّد دائماً من النطاق الحالي: {buildQrUrl(liveOrigin || baseUrl, workers[0] ? resolveWorkerQrId(workers[0]) : 'RM-9751')}
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              عنوان الشركة على الكارنيه
            </label>
            <input
              type="text"
              value={companyLabel}
              onChange={(e) => setCompanyLabel(e.target.value)}
              placeholder="RMED HSE MANAGEMENT"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setBaseUrl(window.location.origin)}
              className="text-[#0f2a4d] underline underline-offset-2 hover:text-[#0a1f3a] cursor-pointer"
            >
              استخدام رابط هذا النظام الحالي
            </button>
            <span className="text-slate-300">·</span>
            <button
              type="button"
              onClick={selectAll}
              className="text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              تحديد الكل ({workers.length})
            </button>
            <span className="text-slate-300">·</span>
            <button
              type="button"
              onClick={clearAll}
              className="text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              إلغاء التحديد
            </button>
            <span className="text-slate-300">|</span>
            <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'front', label: 'الوجه فقط' },
                  { id: 'back', label: 'الظهر فقط' },
                  { id: 'both', label: 'الوجه + الظهر' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSideMode(m.id)}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-md cursor-pointer ${
                    sideMode === m.id ? 'bg-[#0f2a4d] text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canRegenerateQr && (
              <button
                type="button"
                onClick={() => void handleBatchQrUpdate()}
                disabled={batchQrBusy || workers.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                title="تحديث وتوليد روابط QR الجديدة في Supabase على دفعات (10 سجلات) للعمال والمحاضرة مع الإبقاء على الأكواد الحالية كما هي"
              >
                {batchQrBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 text-amber-300" />
                )}
                {batchQrBusy
                  ? `جاري تحديث وتوليد أكواد QR (${batchQrProgress})`
                  : 'تحديث وتوليد أكواد QR الجديدة'}
              </button>
            )}
            {canRegenerateQr && (
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-[#0f2a4d] bg-[#f5ecd0] border border-[#d4af37] rounded-lg hover:bg-[#ecdca9] disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'جاري الحفظ...' : 'حفظ رابط الـ QR'}
            </button>
            )}
          </div>
        </div>

        {statusMsg && (
          <div
            className={`px-3.5 py-2.5 text-xs font-medium rounded-lg border ${
              statusMsg.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {statusMsg.text}
          </div>
        )}
      </form>

      {/* Badge preview grid (and print layout) */}
      {workers.length === 0 ? (
        <div className="no-print bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
          لا يوجد عمال حالياً لإصدار كارنيهات لهم. أضف أول عامل من تبويب «العمال» أو حمّل البيانات التجريبية.
        </div>
      ) : (
        <div className="print-grid grid grid-cols-1 lg:grid-cols-2 gap-6">
          {workers.map((worker) => {
            const isSelected = selectedCodes.includes(worker.code);
            return (
              <div
                key={worker.code}
                className={`flex flex-col items-center gap-2 ${isSelected ? '' : 'no-print opacity-55'}`}
              >
                <div className="flex flex-col items-center gap-2 w-full overflow-x-auto print:overflow-visible">
                  {(sideMode === 'front' || sideMode === 'both') && (
                    <BadgeCard
                      worker={worker}
                      qrBaseUrl={liveOrigin || baseUrl}
                      companyLabel={companyLabel}
                    />
                  )}
                  {(sideMode === 'back' || sideMode === 'both') && (
                    <BadgeBackCard companyLabel={companyLabel} />
                  )}
                </div>

                <div className="no-print w-full max-w-[440px] flex flex-wrap items-center justify-between gap-2 text-xs px-1">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 font-medium">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(worker.code)}
                      className="w-3.5 h-3.5 accent-[#0f2a4d]"
                    />
                    تضمين في الطباعة
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <BadgeDownloadButton
                      worker={worker}
                      qrBaseUrl={liveOrigin || baseUrl}
                      companyLabel={companyLabel}
                      label="تحميل PNG/PDF"
                      align="left"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-[#0f223d] bg-[#f5d878] hover:bg-[#e8c65c] border border-[#d4af37] rounded-lg cursor-pointer whitespace-nowrap"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopy(resolveWorkerQrId(worker))}
                      className="inline-flex items-center gap-1 text-slate-600 hover:text-[#0f2a4d] cursor-pointer"
                      title="نسخ رابط QR"
                    >
                      {copiedCode === resolveWorkerQrId(worker) ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                          <span className="text-emerald-700">تم النسخ</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>نسخ الرابط</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenProfile(resolveWorkerQrId(worker), worker)}
                      className="inline-flex items-center gap-1 text-[#0f2a4d] font-semibold hover:underline cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>معاينة</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
