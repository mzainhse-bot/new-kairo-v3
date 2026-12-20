import { useRef, useState, type ChangeEvent } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, QrCode, Upload, AlertTriangle } from 'lucide-react';
import {
  analyzeLegacyPayload,
  buildCsvTemplate,
  commitLegacyImport,
  type CleanupReport,
  type ImportMode,
} from '../lib/legacyImporter';
import { RECORD_KIND_LABELS, STATUS_LABELS, type Worker } from '../types';

interface ImportMigrationTabProps {
  existingWorkers: Worker[];
  onImportComplete: () => Promise<void>;
  onGoToBadges: () => void;
}

export function ImportMigrationTab({
  existingWorkers,
  onImportComplete,
  onGoToBadges,
}: ImportMigrationTabProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<ImportMode>('auto');
  const [rawInput, setRawInput] = useState('');
  const [report, setReport] = useState<CleanupReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [doneResult, setDoneResult] = useState<{ workersWritten: number; recordsWritten: number } | null>(null);

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setDoneResult(null);
    setReport(null);
    try {
      const text = await file.text();
      setRawInput(text);
      const result = analyzeLegacyPayload(
        text,
        mode,
        existingWorkers.map((w) => ({ code: w.code, name: w.name, nationalId: w.nationalId })),
      );
      setReport(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر قراءة الملف.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAnalyze = () => {
    setError(null);
    setDoneResult(null);
    try {
      const result = analyzeLegacyPayload(
        rawInput,
        mode,
        existingWorkers.map((w) => ({ code: w.code, name: w.name, nationalId: w.nationalId })),
      );
      setReport(result);
    } catch (err) {
      setReport(null);
      setError(err instanceof Error ? err.message : 'تعذّر تحليل البيانات.');
    }
  };

  const handleCommit = async () => {
    if (!report) return;
    setError(null);
    setImporting(true);
    setProgress({ done: 0, total: report.workers.length + report.records.length });
    try {
      const res = await commitLegacyImport(report, (done, total) => setProgress({ done, total }));
      setDoneResult(res);
      setReport(null);
      setRawInput('');
      await onImportComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ البيانات المستوردة.');
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([buildCsvTemplate()], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rmed-workers-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Intro & Input Box */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-[#0f2a4d]">
              نقل وتنظيف الداتا القديمة تلقائياً
            </h2>
            <p className="text-sm text-slate-600 max-w-2xl leading-relaxed">
              ارفع ملف JSON مُصدّر من قاعدة Firebase القديمة (أو ملف CSV من Excel) — الأداة بتوحّد أسماء الحقول القديمة والأكواد (`rm9751` ← `RM-9751`)، بتدمج المكرر، بتصلح التواريخ، بتشيل صور Base64 الثقيلة لتوفير الباقة المجانية، وبتعزل البيانات الحساسة عن كود الـ QR.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#0f2a4d] bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            تحميل قالب CSV للعمال
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              نوع البيانات في الملف
            </label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as ImportMode)}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
            >
              <option value="auto">اكتشاف تلقائي (JSON متعدد المجموعات)</option>
              <option value="workers">عمال فقط (CSV أو JSON Array)</option>
              <option value="training">تدريبات فقط</option>
              <option value="incident">حوادث ومخالفات فقط</option>
              <option value="ppe">مهمات وقاية PPE فقط</option>
            </select>
          </div>

          <div className="md:col-span-2 flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.csv,text/csv,application/json"
              onChange={(e) => void handleFileSelected(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold text-[#0f2a4d] bg-[#f5ecd0] border border-[#d4af37] rounded-lg hover:bg-[#ecdca9] cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              رفع ملف JSON أو CSV
            </button>
            <span className="text-xs text-slate-500">
              يدعم مجموعات: workers, users, employees, train, accidents, violations, store-stock
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-700">
            أو الصق محتوى JSON / CSV مباشرة للمراجعة قبل الحفظ
          </label>
          <textarea
            rows={7}
            dir="ltr"
            value={rawInput}
            onChange={(e) => setRawInput(e.target.value)}
            placeholder='{"workers":[{"employeeCode":"rm9751","fullName":"أحمد محمود","status":"نشط","hireDate":"15/02/2025"}],"train":[{"code":"RM-9751","topic":"LOTO","date":"2026-10-12"}]}'
            className="w-full p-3.5 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
          />
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={handleAnalyze}
              disabled={!rawInput.trim()}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-50 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              فحص وتنظيف البيانات
            </button>
          </div>
        </div>

        {error && (
          <div className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {error}
          </div>
        )}

        {doneResult && (
          <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-bold text-emerald-900">
                  تم نقل الداتا النظيفة وربطها بكود الـ QR بنجاح
                </div>
                <div className="text-xs text-emerald-800 mt-0.5">
                  تم حفظ {doneResult.workersWritten} عامل و{doneResult.recordsWritten} سجل (تدريبات / حوادث / PPE).
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onGoToBadges}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] whitespace-nowrap cursor-pointer"
            >
              <QrCode className="w-4 h-4" />
              عرض الكارنيهات وQR
            </button>
          </div>
        )}
      </div>

      {/* Cleanup Preview Report */}
      {report && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-[#0f2a4d]">تقرير الفحص والتنظيف (قبل الحفظ في Firebase)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                راجع الأرقام التالية ثم اضغط «تأكيد الاستيراد والربط» لحفظها في القاعدة الجديدة.
              </p>
            </div>
            <button
              type="button"
              disabled={importing || (report.workers.length === 0 && report.records.length === 0)}
              onClick={() => void handleCommit()}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {importing
                ? `جاري الحفظ (${progress?.done || 0}/${progress?.total || 0})...`
                : `تأكيد الاستيراد (${report.workers.length} عامل · ${report.records.length} سجل)`}
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-2xl font-bold font-mono tabular-nums text-[#0f2a4d]">
                {report.workers.length}
              </div>
              <div className="text-xs text-slate-600">عمال جاهزون</div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-2xl font-bold font-mono tabular-nums text-[#0f2a4d]">
                {report.records.length}
              </div>
              <div className="text-xs text-slate-600">سجلات مربوطة</div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
                {report.stats.codesNormalized + report.stats.datesRepaired + report.stats.statusTranslated}
              </div>
              <div className="text-xs text-slate-600">أخطاء تم إصلاحها</div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-2xl font-bold font-mono tabular-nums text-amber-700">
                {report.stats.mergedDuplicates + report.stats.base64Stripped}
              </div>
              <div className="text-xs text-slate-600">مكرر / صور ثقيلة أُزيلت</div>
            </div>
          </div>

          {report.warnings.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-1.5">
              <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" />
                ملاحظات الفحص ({report.warnings.length})
              </div>
              <ul className="text-xs text-amber-800 space-y-1 list-disc pr-5 max-h-36 overflow-y-auto">
                {report.warnings.slice(0, 20).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {report.workers.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-700">معاينة العمال بعد التنظيف (أول 10)</h4>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3">الكود الموحد</th>
                      <th className="py-2 px-3">الاسم</th>
                      <th className="py-2 px-3">الوظيفة</th>
                      <th className="py-2 px-3">الحالة</th>
                      <th className="py-2 px-3">تاريخ المباشرة</th>
                      <th className="py-2 px-3">ما تم إصلاحه</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.workers.slice(0, 10).map((w) => (
                      <tr key={w.code}>
                        <td className="py-2 px-3 font-mono font-semibold text-[#0f2a4d]" dir="ltr">{w.code}</td>
                        <td className="py-2 px-3 font-semibold text-slate-900">{w.name}</td>
                        <td className="py-2 px-3 text-slate-600">{w.job}</td>
                        <td className="py-2 px-3 text-slate-700">{STATUS_LABELS[w.status]}</td>
                        <td className="py-2 px-3 font-mono text-slate-600" dir="ltr">{w.hireDate || '—'}</td>
                        <td className="py-2 px-3 text-emerald-700">
                          {w.fixes.length ? w.fixes.join(' · ') : 'سليم'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {report.records.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-700">معاينة السجلات المربوطة بالكارنيهات (أول 10)</h4>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3">النوع</th>
                      <th className="py-2 px-3">كود العامل</th>
                      <th className="py-2 px-3">العنوان</th>
                      <th className="py-2 px-3">التاريخ</th>
                      <th className="py-2 px-3">الكمية</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.records.slice(0, 10).map((r, idx) => (
                      <tr key={`${r.workerCode}-${idx}`}>
                        <td className="py-2 px-3 text-slate-700">{RECORD_KIND_LABELS[r.kind]}</td>
                        <td className="py-2 px-3 font-mono text-[#0f2a4d]" dir="ltr">{r.workerCode}</td>
                        <td className="py-2 px-3 font-semibold text-slate-900">{r.title}</td>
                        <td className="py-2 px-3 font-mono text-slate-600" dir="ltr">{r.date || '—'}</td>
                        <td className="py-2 px-3 font-mono tabular-nums text-slate-600">{r.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
