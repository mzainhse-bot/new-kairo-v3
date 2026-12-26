import { useEffect, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import { CheckCircle2, Globe, History, Lock, Save, Zap } from 'lucide-react';
import type { DashboardSummaryCounts } from '../lib/hseService';
import {
  loadPublicPortalStats,
  savePublicPortalStats,
  type ProjectPortalStatus,
} from '../lib/publicStatsService';
import {
  loadBaselineValues,
  peekCachedBaselineValues,
  saveBaselineValues,
  type ProjectBaselineValues,
} from '../lib/baselineService';
import { usePermissions } from '../lib/permissionsService';

interface PublicStatsPublisherCardProps {
  currentAdmin: User;
  summaryCounts?: DashboardSummaryCounts | null;
  fallbackTrainingCount: number;
  onBaselineUpdated?: (values: ProjectBaselineValues) => void;
  onBuildSnapshot?: () => Promise<void>;
  snapshotBusy?: boolean;
  snapshotMetaText?: string | null;
}

export function PublicStatsPublisherCard({
  currentAdmin,
  summaryCounts,
  fallbackTrainingCount,
  onBaselineUpdated,
  onBuildSnapshot,
  snapshotBusy = false,
  snapshotMetaText = null,
}: PublicStatsPublisherCardProps) {
  const perms = usePermissions();

  // ---- Project Baseline Values (Owner-Only · migratedLegacy/settings/docs/baseline) ----
  const cachedBaseline = peekCachedBaselineValues();
  const [initialSafeHours, setInitialSafeHours] = useState(
    cachedBaseline ? String(cachedBaseline.initialSafeManHours) : '0',
  );
  const [baselineDate, setBaselineDate] = useState(cachedBaseline?.baselineDate || '');
  const [prevLtiCount, setPrevLtiCount] = useState(
    cachedBaseline ? String(cachedBaseline.previousLtiCount) : '0',
  );
  const [prevFirstAidCount, setPrevFirstAidCount] = useState(
    cachedBaseline ? String(cachedBaseline.previousFirstAidCount) : '0',
  );
  const [prevIncidentsCount, setPrevIncidentsCount] = useState(
    cachedBaseline ? String(cachedBaseline.previousIncidentsCount) : '0',
  );
  const [baselineNote, setBaselineNote] = useState(cachedBaseline?.note || '');
  const [baselineMeta, setBaselineMeta] = useState<{
    updatedAtIso?: string;
    updatedByEmail?: string;
  }>({
    updatedAtIso: cachedBaseline?.updatedAtIso,
    updatedByEmail: cachedBaseline?.updatedByEmail,
  });
  const [baselineLoaded, setBaselineLoaded] = useState(Boolean(cachedBaseline));
  const [savingBaseline, setSavingBaseline] = useState(false);
  const [baselineFeedback, setBaselineFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!perms.isOwner) return;
    let active = true;
    void loadBaselineValues(false).then((existing) => {
      if (!active) return;
      if (existing) {
        setInitialSafeHours(String(existing.initialSafeManHours));
        setBaselineDate(existing.baselineDate || '');
        setPrevLtiCount(String(existing.previousLtiCount));
        setPrevFirstAidCount(String(existing.previousFirstAidCount));
        setPrevIncidentsCount(String(existing.previousIncidentsCount));
        setBaselineNote(existing.note || '');
        setBaselineMeta({
          updatedAtIso: existing.updatedAtIso,
          updatedByEmail: existing.updatedByEmail,
        });
      }
      setBaselineLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [perms.isOwner]);

  const handleSaveBaseline = async (e: FormEvent) => {
    e.preventDefault();
    if (!perms.isOwner) return;
    setBaselineFeedback(null);
    setSavingBaseline(true);
    try {
      const saved = await saveBaselineValues({
        initialSafeManHours: Number(initialSafeHours) || 0,
        baselineDate,
        previousLtiCount: Number(prevLtiCount) || 0,
        previousFirstAidCount: Number(prevFirstAidCount) || 0,
        previousIncidentsCount: Number(prevIncidentsCount) || 0,
        note: baselineNote,
        currentUser: currentAdmin,
      });
      setBaselineMeta({
        updatedAtIso: saved.updatedAtIso,
        updatedByEmail: saved.updatedByEmail,
      });
      onBaselineUpdated?.(saved);
      setBaselineFeedback({
        type: 'ok',
        text: `تم حفظ الأرصدة الافتتاحية وتحديث ساعات العمل الآمنة فوراً (${saved.initialSafeManHours.toLocaleString('en-US')} ساعة${saved.baselineDate ? ` اعتباراً من بعد ${saved.baselineDate}` : ''}).`,
      });
    } catch (err) {
      setBaselineFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذّر حفظ الأرصدة الافتتاحية.',
      });
    } finally {
      setSavingBaseline(false);
    }
  };

  // ---- Public Portal Stats Publisher ----
  const [workersCount, setWorkersCount] = useState('0');
  const [permitsCount, setPermitsCount] = useState('0');
  const [trainingCount, setTrainingCount] = useState('0');
  const [safeManHours, setSafeManHours] = useState('0');
  const [projectStatus, setProjectStatus] = useState<ProjectPortalStatus>('ACTIVE');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    void loadPublicPortalStats(false).then((existing) => {
      if (!active) return;
      if (existing) {
        setWorkersCount(String(existing.workersCount));
        setPermitsCount(String(existing.permitsCount));
        setTrainingCount(String(existing.trainingCount));
        setSafeManHours(String(existing.safeManHours));
        setProjectStatus(existing.projectStatus);
      } else if (summaryCounts) {
        setWorkersCount(String(summaryCounts.workers));
        setPermitsCount(String(summaryCounts.permits));
        setTrainingCount(String(fallbackTrainingCount));
      }
      setLoaded(true);
    });
    return () => {
      active = false;
    };
    // Intentionally fetch once on mount from 60-min cache; never re-read on counter state updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUseCurrentCounts = () => {
    if (summaryCounts) {
      setWorkersCount(String(summaryCounts.workers));
      setPermitsCount(String(summaryCounts.permits));
    }
    setTrainingCount(String(fallbackTrainingCount));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      await savePublicPortalStats({
        workersCount: Number(workersCount) || 0,
        permitsCount: Number(permitsCount) || 0,
        trainingCount: Number(trainingCount) || 0,
        safeManHours: Number(safeManHours) || 0,
        projectStatus,
        currentAdmin,
      });
      setFeedback({
        type: 'ok',
        text: 'تم تحديث ونشر إحصائيات البوابة العامة وساعات العمل الآمنة (Safe Man Hours) بنجاح.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذّر حفظ الإحصائيات العامة.',
      });
    } finally {
      setSaving(false);
    }
  };

  const previewInitialHours = Math.max(0, Math.floor(Number(initialSafeHours) || 0));

  return (
    <div className="no-print space-y-4">
      {perms.isOwner && onBuildSnapshot && (
        <div className="bg-slate-900/75 backdrop-blur-md border border-emerald-400/35 shadow-xl rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-white">
          <div className="space-y-0.5">
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Zap className="w-4 h-4 text-emerald-400 shrink-0" />
              النسخة السريعة المجمّعة (Single-Document Snapshot)
            </h2>
            <p className="text-[11px] text-slate-300">
              {snapshotMetaText ||
                'تجمع بيانات العمال الأساسية للبحث والـ QR وإحصائيات لوحة التحكم في مستند واحد (أو مستندين إن تجاوز 820 KB) لخدمة الموظفين والزوار بقراءة واحدة كل 6 ساعات.'}
            </p>
          </div>
          <button
            type="button"
            disabled={snapshotBusy}
            onClick={() => void onBuildSnapshot()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            <Zap className="w-3.5 h-3.5" />
            {snapshotBusy ? 'جاري التحديث...' : 'تحديث النسخة السريعة (Snapshot)'}
          </button>
        </div>
      )}
      {perms.isOwner && (
        <form
          onSubmit={(e) => void handleSaveBaseline(e)}
          className="bg-slate-900/75 backdrop-blur-md border border-amber-400/35 shadow-xl rounded-2xl p-5 space-y-4 text-white"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                <History className="w-4 h-4 text-amber-400 shrink-0" />
                الأرصدة الافتتاحية للمشروع (قبل الترحيل)
              </h2>
              <p className="text-[11px] text-slate-300 mt-0.5">
                يبدأ النظام في الحساب تلقائياً فوق هذا الرصيد: الإجمالي = الرصيد الافتتاحي + مجموع السجلات اليومية بعد تاريخ بداية الحساب.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-200 text-[10px] font-bold self-start sm:self-auto whitespace-nowrap">
              <Lock className="w-3 h-3" />
              للمالك (Owner) فقط
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="space-y-1 lg:col-span-2">
              <label className="text-[11px] font-bold text-amber-200 flex items-center justify-between gap-2">
                <span>إجمالي ساعات العمل الآمنة السابقة (Initial Safe Man-Hours)</span>
                <span className="font-mono text-amber-400" dir="ltr">
                  {previewInitialHours.toLocaleString('en-US')}
                </span>
              </label>
              <input
                type="number"
                min={0}
                max={500000000}
                dir="ltr"
                disabled={!baselineLoaded}
                value={initialSafeHours}
                onChange={(e) => setInitialSafeHours(e.target.value)}
                placeholder="مثال: 1000000"
                className="w-full px-3 py-2 text-xs font-mono text-white bg-slate-950/60 border border-amber-400/40 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-200">
                تاريخ بداية الحساب الجديد (اختياري)
              </label>
              <input
                type="date"
                dir="ltr"
                disabled={!baselineLoaded}
                value={baselineDate}
                onChange={(e) => setBaselineDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono text-white bg-slate-950/60 border border-white/20 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-200">
                إصابات مضيعة للوقت سابقة (LTI)
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                disabled={!baselineLoaded}
                value={prevLtiCount}
                onChange={(e) => setPrevLtiCount(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono text-white bg-slate-950/60 border border-white/20 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-200">
                إسعافات أولية سابقة (First Aid)
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                disabled={!baselineLoaded}
                value={prevFirstAidCount}
                onChange={(e) => setPrevFirstAidCount(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono text-white bg-slate-950/60 border border-white/20 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-200">
                إجمالي الحوادث السابقة (اختياري)
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                disabled={!baselineLoaded}
                value={prevIncidentsCount}
                onChange={(e) => setPrevIncidentsCount(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono text-white bg-slate-950/60 border border-white/20 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>

            <div className="space-y-1 lg:col-span-4">
              <label className="text-[11px] font-bold text-slate-200">
                ملاحظة / سبب التعديل (رقم المرجع أو آخر تقرير)
              </label>
              <input
                type="text"
                maxLength={500}
                disabled={!baselineLoaded}
                value={baselineNote}
                onChange={(e) => setBaselineNote(e.target.value)}
                placeholder="مثال: رصيد معتمد من التقرير الشهري قبل الترحيل إلى V3"
                className="w-full px-3 py-2 text-xs text-white placeholder:text-slate-400 bg-slate-950/60 border border-white/20 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {baselineFeedback ? (
              <div
                className={`text-xs font-semibold flex items-center gap-1.5 ${
                  baselineFeedback.type === 'ok' ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {baselineFeedback.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                <span>{baselineFeedback.text}</span>
              </div>
            ) : (
              <span className="text-[11px] text-slate-400">
                {baselineMeta.updatedAtIso
                  ? `آخر تحديث: ${baselineMeta.updatedAtIso.slice(0, 10)}${baselineMeta.updatedByEmail ? ` · ${baselineMeta.updatedByEmail}` : ''}`
                  : 'يُحفظ في migratedLegacy/settings/docs/baseline مع تحديث الكاش المحلي فوراً (30 دقيقة).'}
              </span>
            )}
            <button
              type="submit"
              disabled={savingBaseline || !baselineLoaded}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {savingBaseline ? 'جاري الحفظ...' : 'حفظ الأرصدة الافتتاحية'}
            </button>
          </div>
        </form>
      )}

      <form
        onSubmit={(e) => void handleSave(e)}
        className="bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-extrabold text-[#0f223d] flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#f97316]" />
              إعدادات بطاقة الإحصائيات العامة (صفحة زوار NEWKAIRO)
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              تُعرض هذه القيم فقط على الصفحة الرئيسية للزوار (بدون أي بيانات شخصية)، ويمكنك تعديل ساعات العمل الآمنة في أي وقت.
            </p>
          </div>
          <button
            type="button"
            onClick={handleUseCurrentCounts}
            className="px-3 py-1.5 text-[11px] font-bold text-[#0f223d] bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap self-start sm:self-auto"
          >
            سحب الأعداد الحالية
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-700">العمال المقيدون</label>
            <input
              type="number"
              min={0}
              dir="ltr"
              disabled={!loaded}
              value={workersCount}
              onChange={(e) => setWorkersCount(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-700">تصاريح العمل</label>
            <input
              type="number"
              min={0}
              dir="ltr"
              disabled={!loaded}
              value={permitsCount}
              onChange={(e) => setPermitsCount(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-700">سجلات التدريب</label>
            <input
              type="number"
              min={0}
              dir="ltr"
              disabled={!loaded}
              value={trainingCount}
              onChange={(e) => setTrainingCount(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-amber-800">ساعات العمل الآمنة (Safe Man Hours)</label>
            <input
              type="number"
              min={0}
              dir="ltr"
              disabled={!loaded}
              value={safeManHours}
              onChange={(e) => setSafeManHours(e.target.value)}
              placeholder="مثال: 1240000"
              className="w-full px-3 py-2 text-xs font-mono border border-amber-300 bg-amber-50/40 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-700">حالة المشروع</label>
            <select
              value={projectStatus}
              disabled={!loaded}
              onChange={(e) => setProjectStatus(e.target.value as ProjectPortalStatus)}
              className="w-full px-3 py-2 text-xs font-bold border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
            >
              <option value="ACTIVE">نشط (ACTIVE)</option>
              <option value="PAUSED">متوقف مؤقتاً (PAUSED)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {feedback ? (
            <div
              className={`text-xs font-semibold flex items-center gap-1.5 ${
                feedback.type === 'ok' ? 'text-emerald-800' : 'text-red-700'
              }`}
            >
              {feedback.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
              <span>{feedback.text}</span>
            </div>
          ) : (
            <span className="text-[11px] text-slate-400">
              في حال عدم النشر تعرض البوابة العامة «—» حفاظاً على أمانة البيانات.
            </span>
          )}
          <button
            type="submit"
            disabled={saving || !loaded}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0f223d] hover:bg-[#19355c] disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <Save className="w-3.5 h-3.5 text-[#f5c842]" />
            {saving ? 'جاري النشر...' : 'حفظ ونشر للبوابة العامة'}
          </button>
        </div>
      </form>
    </div>
  );
}
