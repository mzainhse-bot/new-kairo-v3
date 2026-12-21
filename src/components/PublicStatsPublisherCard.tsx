import { useEffect, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import { CheckCircle2, Globe, Save } from 'lucide-react';
import type { DashboardSummaryCounts } from '../lib/hseService';
import {
  loadPublicPortalStats,
  savePublicPortalStats,
  type ProjectPortalStatus,
} from '../lib/publicStatsService';

interface PublicStatsPublisherCardProps {
  currentAdmin: User;
  summaryCounts?: DashboardSummaryCounts | null;
  fallbackTrainingCount: number;
}

export function PublicStatsPublisherCard({
  currentAdmin,
  summaryCounts,
  fallbackTrainingCount,
}: PublicStatsPublisherCardProps) {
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
    void loadPublicPortalStats().then((existing) => {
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
  }, [summaryCounts, fallbackTrainingCount]);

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

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      className="no-print bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl p-5 space-y-4"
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
  );
}
