import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Database,
  Download,
  Eye,
  FileText,
  Lock,
  Play,
  ShieldCheck,
  Square,
} from 'lucide-react';
import {
  LEGACY_DATABASE_ID,
  LEGACY_PROJECT_ID,
} from '../lib/legacyFirebase';
import {
  MIGRATION_COLLECTIONS,
  V3_MIGRATED_ROOT,
  generateOnboardingGuideMarkdown,
  runBatchedMigrationToV3,
  runDryRunMigrationPreview,
  type DryRunSummary,
  type MigrationCollectionResult,
  type MigrationRunResult,
} from '../lib/v3MigrationService';
import { isQuotaCircuitOpen, resetQuotaCircuitManually } from '../lib/readOptimizer';

const V3_PROJECT_LABEL = 'gen-lang-client-0048081749';
const V3_DB_LABEL = 'ai-studio-9d49bd83-995b-47ff-bdb0-92b5f81e8879';

export function LegacyMigrationToolView() {
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(MIGRATION_COLLECTIONS.map((c) => c.collection)),
  );
  const [dryRun, setDryRun] = useState<DryRunSummary | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const [confirmed, setConfirmed] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const stopFlagRef = useRef(false);
  const [liveRows, setLiveRows] = useState<MigrationCollectionResult[]>([]);
  const [runResult, setRunResult] = useState<MigrationRunResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showGuidePreview, setShowGuidePreview] = useState(false);
  const [, setTick] = useState(0);

  const toggleCollection = (col: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(col)) next.delete(col);
      else next.add(col);
      return next;
    });
  };

  const selectAll = () => setSelected(new Set(MIGRATION_COLLECTIONS.map((c) => c.collection)));
  const clearAll = () => setSelected(new Set());

  const handleDryRun = async () => {
    setErrorMsg(null);
    setRunResult(null);
    setLiveRows([]);
    setConfirmed(false);
    if (selected.size === 0) {
      setErrorMsg('اختر مجموعة واحدة على الأقل للمعاينة.');
      return;
    }
    setPreviewing(true);
    try {
      const summary = await runDryRunMigrationPreview(Array.from(selected), (partialRows) => {
        setDryRun({
          checkedAt: new Date().toISOString(),
          rows: partialRows,
          totalLegacyDocs: partialRows.reduce((s, r) => s + (r.legacyCount ?? 0), 0),
          totalV3ExistingDocs: partialRows.reduce((s, r) => s + (r.v3ExistingCount ?? 0), 0),
          quotaTripped: isQuotaCircuitOpen(),
        });
      });
      setDryRun(summary);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر تنفيذ معاينة Dry-Run.');
    } finally {
      setPreviewing(false);
      setTick((t) => t + 1);
    }
  };

  const handleStartMigration = async () => {
    if (!dryRun || !confirmed || selected.size === 0) return;
    setErrorMsg(null);
    setRunResult(null);
    setLiveRows([]);
    stopFlagRef.current = false;
    setMigrating(true);
    try {
      const res = await runBatchedMigrationToV3(Array.from(selected), {
        shouldStop: () => stopFlagRef.current,
        onProgress: (current, completed) => {
          const map = new Map<string, MigrationCollectionResult>();
          for (const c of completed) map.set(c.collection, c);
          map.set(current.collection, current);
          setLiveRows(Array.from(map.values()));
        },
      });
      setRunResult(res);
      setLiveRows(res.results);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر إكمال عملية الترحيل.');
    } finally {
      setMigrating(false);
      setTick((t) => t + 1);
    }
  };

  const guideMarkdown = useMemo(() => {
    const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
    return generateOnboardingGuideMarkdown(runResult?.safeUserMappings ?? [], appUrl);
  }, [runResult]);

  const handleDownloadGuide = () => {
    const blob = new Blob([`\uFEFF${guideMarkdown}`], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'RMED_V3_USER_ONBOARDING_GUIDE.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const quotaOpen = isQuotaCircuitOpen();
  const isBusy = previewing || migrating;

  return (
    <div className="space-y-6">
      {/* Header Banner: Source (READ ONLY) -> Target (V3) */}
      <section className="bg-[#0f223d] text-white rounded-2xl p-6 border border-[#1e3a5f] space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
            <Lock className="w-3.5 h-3.5" />
            المصدر (قراءة فقط): {LEGACY_PROJECT_ID} / {LEGACY_DATABASE_ID}
          </span>
          <ArrowLeft className="w-4 h-4 text-[#f5c842]" />
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#d4af37]/20 text-[#f5c842] border border-[#d4af37]/40">
            <Database className="w-3.5 h-3.5" />
            الهدف (RMED): {V3_PROJECT_LABEL} / {V3_DB_LABEL}
          </span>
        </div>

        <div className="space-y-1.5">
          <h1 className="text-2xl font-extrabold">
            أداة سحب وترحيل البيانات التاريخية (Path A Migration Tool)
          </h1>
          <p className="text-xs text-slate-300 max-w-3xl leading-relaxed">
            تنسخ المجموعات التاريخية الـ <strong>{MIGRATION_COLLECTIONS.length}</strong> من <span className="font-mono text-white">{LEGACY_PROJECT_ID}</span> إلى المسار المعزول{' '}
            <span className="font-mono text-[#f5c842]">{V3_MIGRATED_ROOT}/&#123;collection&#125;/docs/&#123;docId&#125;</span> داخل القاعدة الجديدة مع الحفاظ على نفس المعرّفات (Document IDs).
            يتم حذف كل حقول كلمات المرور النصية (<span className="font-mono text-white">pass / password / pwd / secret</span>) نهائياً قبل الكتابة، ولا يُعدَّل أو يُحذف أي مستند في المشروع القديم.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-200">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>ترحيل Idempotent على دفعات — إعادة التشغيل تتخطى المستندات المنسوخة مسبقاً ولا تكررها أبداً.</span>
        </div>
      </section>

      {quotaOpen && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <span>
              <strong>قاطع الحصة مفعّل (RESOURCE_EXHAUSTED):</strong> تم إيقاف القراءة من <span className="font-mono">{LEGACY_PROJECT_ID}</span> فوراً بدون إعادة محاولة تلقائية.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              resetQuotaCircuitManually();
              setTick((t) => t + 1);
            }}
            className="px-3 py-1.5 bg-amber-600 text-white font-bold rounded-lg cursor-pointer shrink-0"
          >
            إعادة ضبط القاطع يدوياً
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs font-bold text-red-800">
          {errorMsg}
        </div>
      )}

      {/* Collection Selector */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-extrabold text-[#0f223d]">
              1. اختر المجموعات المطلوب معاينتها وترحيلها ({selected.size}/{MIGRATION_COLLECTIONS.length})
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              مجموعة <code className="font-mono">users</code> تُنسخ بدون أي كلمات مرور وتبقى الحسابات بدور <code className="font-mono">VISITOR</code> حتى يعتمدها المدير.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={isBusy}
              onClick={selectAll}
              className="px-3 py-1.5 font-bold bg-slate-100 hover:bg-slate-200 text-[#0f223d] rounded-lg cursor-pointer disabled:opacity-50"
            >
              تحديد الكل
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={clearAll}
              className="px-3 py-1.5 font-bold bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-lg cursor-pointer disabled:opacity-50"
            >
              إلغاء التحديد
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          {MIGRATION_COLLECTIONS.map((def) => {
            const checked = selected.has(def.collection);
            return (
              <label
                key={def.collection}
                className={`p-3 rounded-lg border flex items-start gap-2 cursor-pointer transition-colors ${
                  checked
                    ? def.sensitive
                      ? 'bg-purple-50/60 border-purple-300'
                      : 'bg-slate-50 border-[#0f223d]/40'
                    : 'bg-white border-slate-200 opacity-75'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={isBusy}
                  onChange={() => toggleCollection(def.collection)}
                  className="mt-0.5 rounded border-slate-300"
                />
                <div className="min-w-0">
                  <div className="font-bold text-[#0f223d] truncate">{def.labelAr}</div>
                  <div className="font-mono text-[10px] text-slate-500" dir="ltr">
                    {def.collection}
                  </div>
                  {def.noteAr && (
                    <div className="text-[10px] text-purple-800 mt-1 leading-snug">{def.noteAr}</div>
                  )}
                </div>
              </label>
            );
          })}
        </div>

        <div className="pt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={isBusy || selected.size === 0}
            onClick={() => void handleDryRun()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-extrabold bg-[#0f223d] hover:bg-[#19355c] disabled:opacity-50 text-white rounded-xl cursor-pointer"
          >
            <Eye className="w-4 h-4 text-[#f5c842]" />
            {previewing ? 'جاري فحص الأعداد (Dry-Run)...' : 'معاينة قبل الترحيل (Dry-Run — بدون كتابة)'}
          </button>
          <span className="text-[11px] text-slate-500">
            يستخدم استعلامات <span className="font-mono">COUNT</span> فقط ولا يكتب أي مستند.
          </span>
        </div>
      </section>

      {/* Step 2: Dry-Run Table + Explicit Migration Start */}
      {dryRun && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-extrabold text-[#0f223d]">
                2. نتائج المعاينة (Dry-Run Preview)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                إجمالي في القديم: <strong className="text-[#0f223d]">{dryRun.totalLegacyDocs.toLocaleString('en-US')}</strong> ·
                مُرحّل بالفعل في RMED: <strong className="text-emerald-700">{dryRun.totalV3ExistingDocs.toLocaleString('en-US')}</strong>
              </p>
            </div>
            <span className="font-mono text-[10px] text-slate-500" dir="ltr">
              {new Date(dryRun.checkedAt).toLocaleString('ar-EG')}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pl-3">المجموعة</th>
                  <th className="py-2 px-2">في rmed-c2cbd</th>
                  <th className="py-2 px-2">مُرحّل مسبقاً</th>
                  <th className="py-2 px-2">الحالة</th>
                  <th className="py-2 pr-2">ملاحظة</th>
                </tr>
              </thead>
              <tbody>
                {dryRun.rows.map((r) => (
                  <tr key={r.collection} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pl-3 font-bold text-[#0f223d]">
                      {r.labelAr}{' '}
                      <span className="font-mono text-[10px] text-slate-400" dir="ltr">
                        ({r.collection})
                      </span>
                    </td>
                    <td className="py-2 px-2 font-mono font-bold tabular-nums">
                      {r.legacyCount !== null ? r.legacyCount.toLocaleString('en-US') : '—'}
                    </td>
                    <td className="py-2 px-2 font-mono font-bold text-emerald-700 tabular-nums">
                      {r.v3ExistingCount !== null ? r.v3ExistingCount.toLocaleString('en-US') : '—'}
                    </td>
                    <td className="py-2 px-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          r.status === 'READY'
                            ? 'bg-emerald-100 text-emerald-900'
                            : r.status === 'EMPTY'
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-amber-100 text-amber-950'
                        }`}
                      >
                        {r.status === 'READY'
                          ? 'جاهز للنسخ'
                          : r.status === 'EMPTY'
                            ? 'فارغة'
                            : r.status}
                      </span>
                    </td>
                    <td className="py-2 pr-2 text-[11px] text-slate-500">
                      {r.errorMessage || (r.collection === 'users' ? 'سيُحذف حقل password تماماً' : '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
            <label className="flex items-start gap-2 text-xs text-amber-950 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={isBusy}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-amber-400"
              />
              <span>
                أؤكد أن النسخ يتم <strong>إلى القاعدة الجديدة ({V3_PROJECT_LABEL}) فقط</strong> مع الحفاظ على نفس المعرّفات (Doc IDs)، وإبقاء <span className="font-mono">{LEGACY_PROJECT_ID}</span> للقراءة فقط، وعدم نقل أي كلمات مرور نصية.
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isBusy || !confirmed || selected.size === 0}
                onClick={() => void handleStartMigration()}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-extrabold bg-[#f97316] hover:bg-[#ea580c] disabled:opacity-50 text-white rounded-xl cursor-pointer"
              >
                <Play className="w-4 h-4" />
                {migrating ? 'جاري الترحيل على دفعات...' : 'بدء الترحيل الآمن على دفعات (Idempotent)'}
              </button>

              {migrating && (
                <button
                  type="button"
                  onClick={() => {
                    stopFlagRef.current = true;
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold bg-red-600 hover:bg-red-700 text-white rounded-xl cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  إيقاف آمن بعد الدفعة الحالية
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Live Migration Progress / Final Summary */}
      {(liveRows.length > 0 || runResult) && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-[#0f223d] flex items-center gap-2">
              {runResult && !runResult.quotaTripped && (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              )}
              3. تقرير الترحيل (دفعات Idempotent)
            </h2>
            {runResult && (
              <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
                <span className="text-emerald-700">تم النسخ: {runResult.totalWritten}</span>
                <span className="text-slate-600">تخطّي (موجود مسبقاً): {runResult.totalSkippedExisting}</span>
                <span className="text-purple-800">حقول سرية محذوفة: {runResult.totalStrippedSecrets}</span>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pl-3">المجموعة</th>
                  <th className="py-2 px-2">مقروء من القديم</th>
                  <th className="py-2 px-2">تم النسخ</th>
                  <th className="py-2 px-2">موجود مسبقاً (تخطّي)</th>
                  <th className="py-2 px-2">أسرار محذوفة</th>
                  <th className="py-2 pr-2">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {liveRows.map((r) => (
                  <tr key={r.collection} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pl-3 font-bold text-[#0f223d]">
                      {r.labelAr}{' '}
                      <span className="font-mono text-[10px] text-slate-400" dir="ltr">
                        ({r.collection})
                      </span>
                    </td>
                    <td className="py-2 px-2 font-mono">{r.readFromLegacy}</td>
                    <td className="py-2 px-2 font-mono font-bold text-emerald-700">{r.writtenToV3}</td>
                    <td className="py-2 px-2 font-mono text-slate-600">{r.skippedExisting}</td>
                    <td className="py-2 px-2 font-mono text-purple-800">{r.strippedSecretFields}</td>
                    <td className="py-2 pr-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          r.status === 'DONE'
                            ? 'bg-emerald-100 text-emerald-900'
                            : r.status === 'EMPTY'
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-red-100 text-red-900'
                        }`}
                      >
                        {r.status}
                      </span>
                      {r.errorMessage && (
                        <div className="text-[10px] text-red-700 mt-1">{r.errorMessage}</div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Step 4: Firebase Auth Onboarding Guide Generator */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-extrabold text-[#0f223d] flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#f97316]" />
              4. دليل تفعيل دخول المستخدمين القدامى عبر Firebase Auth (بدون كلمات مرور)
            </h2>
            <p className="text-xs text-slate-500">
              يولّد ملف Markdown توجيهياً يشرح تفعيل الدخول عبر <strong>Google Sign-In</strong> أو رابط <strong>sendPasswordResetEmail</strong>، ويُرفق تلقائياً جدول المستخدمين المنقّح بعد ترحيل <code className="font-mono">users</code>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowGuidePreview((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#0f223d] bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              {showGuidePreview ? 'إخفاء المعاينة' : 'معاينة الدليل'}
            </button>
            <button
              type="button"
              onClick={handleDownloadGuide}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0f223d] hover:bg-[#19355c] rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#f5c842]" />
              تحميل RMED_V3_USER_ONBOARDING_GUIDE.md
            </button>
          </div>
        </div>

        {showGuidePreview && (
          <pre className="bg-slate-950 text-slate-100 p-4 rounded-xl text-[11px] overflow-x-auto leading-relaxed whitespace-pre-wrap max-h-96 overflow-y-auto">
            {guideMarkdown}
          </pre>
        )}
      </section>
    </div>
  );
}
