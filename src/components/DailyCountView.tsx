import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  COMMON_WORK_TYPES,
  PERMIT_STATUS_LABELS,
  type DailyCountRecord,
  type Permit,
  type PermitStatus,
} from '../types';
import {
  deleteDailyCount,
  deletePermit,
  saveDailyCount,
  savePermit,
  seedSamplePermits,
  updatePermitStatus,
  type PermitFormInput,
} from '../lib/hseService';
import { getTodayIso } from '../lib/validation';

interface DailyCountViewProps {
  mode: 'daily_count' | 'permits';
  permits: Permit[];
  dailyCounts: DailyCountRecord[];
  dailyTotalHeadcount: number;
  globalSearch: string;
  onSaveDailyHeadcount: (count: number) => Promise<void>;
  onRefresh: () => Promise<void>;
}

const EMPTY_PERMIT: PermitFormInput = {
  permitNo: '',
  zone: '',
  contractor: '',
  workerCount: 10,
  workType: 'Cold',
  supervisor: '',
  engineer: '',
  safetyOfficer: '',
  date: getTodayIso(),
  endDate: '',
  startTime: '08:00',
  endTime: '17:00',
  status: 'Open',
  notes: '',
};

export function DailyCountView({
  mode,
  permits,
  dailyCounts,
  dailyTotalHeadcount,
  globalSearch,
  onSaveDailyHeadcount,
  onRefresh,
}: DailyCountViewProps) {
  const [selectedDate, setSelectedDate] = useState(getTodayIso());
  const [localSearch, setLocalSearch] = useState('');
  const [contractorFilter, setContractorFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | PermitStatus>(
    mode === 'daily_count' ? 'Open' : 'all',
  );
  const [headcountInput, setHeadcountInput] = useState(String(dailyTotalHeadcount || 0));
  const [savingHeadcount, setSavingHeadcount] = useState(false);

  const [companyForm, setCompanyForm] = useState({ company: '', safety: 1, total: 10, notes: '' });
  const [savingCompany, setSavingCompany] = useState(false);

  useEffect(() => {
    setHeadcountInput(String(dailyTotalHeadcount || 0));
  }, [dailyTotalHeadcount]);

  useEffect(() => {
    setStatusFilter(mode === 'daily_count' ? 'Open' : 'all');
  }, [mode]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingPermit, setEditingPermit] = useState<Permit | null>(null);
  const [form, setForm] = useState<PermitFormInput>({ ...EMPTY_PERMIT, date: selectedDate });
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const datePermits = useMemo(() => {
    return permits.filter((p) => p.date === selectedDate);
  }, [permits, selectedDate]);

  const openDatePermits = useMemo(() => {
    return datePermits.filter((p) => p.status === 'Open' || p.status === 'Delivered');
  }, [datePermits]);

  const dateCompanyCounts = useMemo(() => {
    return dailyCounts.filter((d) => d.date === selectedDate);
  }, [dailyCounts, selectedDate]);

  const companyCountsTotal = useMemo(
    () => dateCompanyCounts.reduce((s, d) => s + (d.total || 0), 0),
    [dateCompanyCounts],
  );
  const companySafetyTotal = useMemo(
    () => dateCompanyCounts.reduce((s, d) => s + (d.safety || 0), 0),
    [dateCompanyCounts],
  );

  const contractors = useMemo(() => {
    return Array.from(
      new Set([
        ...datePermits.map((p) => p.contractor),
        ...dateCompanyCounts.map((c) => c.company),
      ].filter(Boolean)),
    );
  }, [datePermits, dateCompanyCounts]);

  const coveredWorkers = useMemo(() => {
    return openDatePermits.reduce((sum, p) => sum + (p.workerCount || 0), 0);
  }, [openDatePermits]);

  const effectiveTotal = companyCountsTotal > 0 ? companyCountsTotal : Math.max(dailyTotalHeadcount || 0, 0);
  const uncoveredGap = Math.max(0, effectiveTotal - coveredWorkers);
  const overCountGap = Math.max(0, coveredWorkers - effectiveTotal);
  const coveragePct =
    effectiveTotal > 0 ? Math.min(100, Math.round((coveredWorkers / effectiveTotal) * 100)) : coveredWorkers > 0 ? 100 : 0;

  const filteredPermits = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    return datePermits.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (contractorFilter !== 'all' && p.contractor !== contractorFilter) return false;
      if (!q) return true;
      return (
        p.permitNo.toLowerCase().includes(q) ||
        p.zone.toLowerCase().includes(q) ||
        p.contractor.toLowerCase().includes(q) ||
        p.workType.toLowerCase().includes(q) ||
        (p.supervisor || '').toLowerCase().includes(q)
      );
    });
  }, [datePermits, statusFilter, contractorFilter, localSearch, globalSearch]);

  const zoneSummary = useMemo(() => {
    const map = new Map<string, { permits: number; workers: number }>();
    for (const p of openDatePermits) {
      const prev = map.get(p.zone) || { permits: 0, workers: 0 };
      map.set(p.zone, { permits: prev.permits + 1, workers: prev.workers + p.workerCount });
    }
    return Array.from(map.entries()).sort((a, b) => b[1].workers - a[1].workers);
  }, [openDatePermits]);

  const contractorSummary = useMemo(() => {
    const map = new Map<string, { permits: number; workers: number }>();
    for (const p of openDatePermits) {
      const prev = map.get(p.contractor) || { permits: 0, workers: 0 };
      map.set(p.contractor, { permits: prev.permits + 1, workers: prev.workers + p.workerCount });
    }
    return Array.from(map.entries()).sort((a, b) => b[1].workers - a[1].workers);
  }, [openDatePermits]);

  const handleSaveHeadcount = async (e: FormEvent) => {
    e.preventDefault();
    const num = Math.max(0, Math.min(50000, Math.round(Number(headcountInput) || 0)));
    setSavingHeadcount(true);
    setError(null);
    try {
      await onSaveDailyHeadcount(num);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ إجمالي عمال اليوم.');
    } finally {
      setSavingHeadcount(false);
    }
  };

  const handleSaveCompanyCount = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavingCompany(true);
    try {
      await saveDailyCount({
        date: selectedDate,
        company: companyForm.company,
        safety: companyForm.safety,
        total: companyForm.total,
        notes: companyForm.notes,
      });
      setCompanyForm({ company: '', safety: 1, total: 10, notes: '' });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ عدد الشركة.');
    } finally {
      setSavingCompany(false);
    }
  };

  const handleExportCsv = () => {
    const header = 'Date,Company,Safety,Total,PermitWorkers,Gap';
    const rows = dateCompanyCounts.map((c) => {
      const pWorkers = openDatePermits
        .filter((p) => p.contractor.trim().toLowerCase() === c.company.trim().toLowerCase())
        .reduce((s, p) => s + p.workerCount, 0);
      return [c.date, c.company, c.safety, c.total, pWorkers, c.total - pWorkers]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',');
    });
    const csv = `\uFEFF${header}\n${rows.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rmed-daily-count-${selectedDate}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const openAddModal = () => {
    setEditingPermit(null);
    setForm({
      ...EMPTY_PERMIT,
      permitNo: `PRM-${selectedDate.slice(0, 4)}-${String(datePermits.length + 801).padStart(4, '0')}`,
      date: selectedDate,
      endDate: selectedDate,
    });
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (p: Permit) => {
    setEditingPermit(p);
    setForm({
      permitNo: p.permitNo,
      zone: p.zone,
      contractor: p.contractor,
      workerCount: p.workerCount,
      workType: p.workType,
      supervisor: p.supervisor || '',
      engineer: p.engineer || '',
      safetyOfficer: p.safetyOfficer || '',
      date: p.date,
      endDate: p.endDate || p.date,
      startTime: p.startTime || '08:00',
      endTime: p.endTime || '17:00',
      status: p.status,
      notes: p.notes || '',
    });
    setError(null);
    setModalOpen(true);
  };

  const handleSubmitPermit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.permitNo.trim() || !form.zone.trim() || !form.contractor.trim()) {
      setError('رقم التصريح، منطقة العمل، واسم المقاول حقول مطلوبة.');
      return;
    }
    setSaving(true);
    try {
      await savePermit(form, editingPermit?.id);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ التصريح.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (p: Permit, status: PermitStatus) => {
    try {
      await updatePermitStatus(p.id, status);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحديث حالة التصريح.');
    }
  };

  const handleDelete = async (p: Permit) => {
    if (!window.confirm(`هل تريد حذف التصريح ${p.permitNo}؟`)) return;
    try {
      await deletePermit(p.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حذف التصريح.');
    }
  };

  const handleSeedPermits = async () => {
    setSeeding(true);
    setError(null);
    try {
      await seedSamplePermits(selectedDate);
      if (!dailyTotalHeadcount) {
        await onSaveDailyHeadcount(180);
        setHeadcountInput('180');
      }
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحميل التصاريح التجريبية.');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header row with date & primary actions */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0f223d] flex flex-wrap items-center gap-2">
            <span>{mode === 'daily_count' ? 'عدد عمال اليوم' : 'تصاريح العمل (PTW)'}</span>
            <span className="text-[#f97316] font-bold text-xl">
              · {mode === 'daily_count' ? 'Daily Count' : 'Permit to Work'}
            </span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            مباشر ومربوط بالتصاريح — أي تصريح يُغلق أو يُلغى يُستبعد تلقائياً من أماكن العمل النشطة اليوم.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 bg-white border border-slate-300 rounded-lg px-3 py-1.5">
            <label htmlFor="daily-date-input" className="text-xs font-semibold text-slate-600 whitespace-nowrap">
              اليوم
            </label>
            <input
              id="daily-date-input"
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-sm font-mono font-semibold text-[#0f223d] focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={dateCompanyCounts.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#0f223d] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4" />
            تصدير CSV
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            إضافة تصريح عمل
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      {/* Critical Permit Coverage KPI Strip (elevated from the bottom strip!) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-2">
          <div className="text-xs font-semibold text-slate-500">إجمالي عمال اليوم</div>
          <form onSubmit={handleSaveHeadcount} className="flex items-center gap-2">
            <input
              type="number"
              min={0}
              max={50000}
              value={headcountInput}
              onChange={(e) => setHeadcountInput(e.target.value)}
              className="w-28 text-2xl font-extrabold font-mono tabular-nums text-[#0f223d] border-b border-slate-300 focus:border-[#f97316] focus:outline-none bg-transparent"
              aria-label="إجمالي عمال اليوم"
            />
            <button
              type="submit"
              disabled={savingHeadcount}
              className="px-2.5 py-1 text-[11px] font-bold text-[#0f223d] bg-slate-100 rounded hover:bg-slate-200 cursor-pointer whitespace-nowrap"
            >
              {savingHeadcount ? '...' : 'حفظ'}
            </button>
          </form>
          <div className="text-[11px] text-slate-500">العدد الكلي المسجل بالحضور اليومي</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-semibold text-slate-500">مغطّون بتصاريح نشطة</div>
          <div className="text-3xl font-extrabold font-mono tabular-nums text-emerald-700 mt-1">
            {coveredWorkers}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            نسبة التغطية: <span className="font-mono font-bold">{coveragePct}%</span>
          </div>
        </div>

        <div
          className={`rounded-xl p-5 border ${
            uncoveredGap > 0
              ? 'bg-amber-50 border-amber-300'
              : 'bg-emerald-50 border-emerald-200'
          }`}
        >
          <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            {uncoveredGap > 0 ? (
              <AlertTriangle className="w-4 h-4 text-amber-700" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            )}
            عمال بدون تصريح (Gap)
          </div>
          <div
            className={`text-3xl font-extrabold font-mono tabular-nums mt-1 ${
              uncoveredGap > 0 ? 'text-amber-800' : 'text-emerald-800'
            }`}
          >
            {uncoveredGap}
          </div>
          <div className="text-[11px] text-slate-700 mt-1">
            {uncoveredGap > 0
              ? `إجمالي ${effectiveTotal} مقابل تصاريح ${coveredWorkers}`
              : 'كل العمال مغطّون بتصاريح سارية'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-semibold text-slate-500">التصاريح النشطة اليوم</div>
          <div className="text-3xl font-extrabold font-mono tabular-nums text-[#0f223d] mt-1">
            {openDatePermits.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            مناطق عمل مفتوحة: <span className="font-mono font-bold">{zoneSummary.length}</span> · مقاولون:{' '}
            <span className="font-mono font-bold">{contractorSummary.length}</span>
          </div>
        </div>
      </div>

      {/* Coverage progress bar */}
      {effectiveTotal > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
            <span className="text-[#0f223d]">مؤشر تغطية تصاريح العمل لليوم ({selectedDate})</span>
            <span className="font-mono tabular-nums text-slate-700">
              {coveredWorkers} / {effectiveTotal} عامل ({coveragePct}%)
              {overCountGap > 0 && (
                <span className="mr-2 text-blue-700 font-bold">· زيادة بالتصاريح: +{overCountGap}</span>
              )}
              {companySafetyTotal > 0 && (
                <span className="mr-2 text-emerald-700 font-bold">· سلامة: {companySafetyTotal}</span>
              )}
            </span>
          </div>
          <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                coveragePct >= 90
                  ? 'bg-emerald-600'
                  : coveragePct >= 60
                    ? 'bg-[#f97316]'
                    : 'bg-red-600'
              }`}
              style={{ width: `${coveragePct}%` }}
            />
          </div>
        </div>
      )}

      {/* Per-Company Daily Headcount Entry (Legacy daily-count.html) */}
      {mode === 'daily_count' && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#0f223d]">
              تسجيل عدد العمال لكل شركة — {selectedDate}
            </h2>
            <span className="text-xs text-slate-500">
              يُمنع تسجيل عدد السلامة أكبر من إجمالي عمال الشركة
            </span>
          </div>

          <form onSubmit={handleSaveCompanyCount} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <input
              type="text"
              required
              list="rmed-daily-companies"
              value={companyForm.company}
              onChange={(e) => setCompanyForm((p) => ({ ...p, company: e.target.value }))}
              placeholder="اسم الشركة / المقاول"
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
            />
            <datalist id="rmed-daily-companies">
              {contractors.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <input
              type="number"
              required
              min={0}
              max={5000}
              value={companyForm.safety}
              onChange={(e) => setCompanyForm((p) => ({ ...p, safety: Number(e.target.value) }))}
              placeholder="أفراد السلامة"
              aria-label="أفراد السلامة"
              className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
            <input
              type="number"
              required
              min={0}
              max={50000}
              value={companyForm.total}
              onChange={(e) => setCompanyForm((p) => ({ ...p, total: Number(e.target.value) }))}
              placeholder="إجمالي العمال"
              aria-label="إجمالي العمال"
              className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              value={companyForm.notes}
              onChange={(e) => setCompanyForm((p) => ({ ...p, notes: e.target.value }))}
              placeholder="ملاحظات (اختياري)"
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={savingCompany}
              className="px-4 py-2 text-xs font-bold text-white bg-[#0f223d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-60 cursor-pointer"
            >
              {savingCompany ? 'جاري الحفظ...' : 'حفظ عدد الشركة'}
            </button>
          </form>

          {dateCompanyCounts.length > 0 && (
            <div className="overflow-x-auto border-t border-slate-100 pt-3">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 font-bold">
                  <tr>
                    <th className="py-2 px-3">الشركة</th>
                    <th className="py-2 px-3 text-center">السلامة</th>
                    <th className="py-2 px-3 text-center">الإجمالي المسجّل</th>
                    <th className="py-2 px-3 text-center">عمال التصاريح</th>
                    <th className="py-2 px-3 text-center">المطابقة</th>
                    <th className="py-2 px-3 text-left">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dateCompanyCounts.map((c) => {
                    const permitWorkers = openDatePermits
                      .filter((p) => p.contractor.trim().toLowerCase() === c.company.trim().toLowerCase())
                      .reduce((s, p) => s + p.workerCount, 0);
                    const diff = c.total - permitWorkers;
                    return (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-bold text-[#0f223d]">{c.company}</td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums">{c.safety}</td>
                        <td className="py-2 px-3 text-center font-mono font-bold tabular-nums">{c.total}</td>
                        <td className="py-2 px-3 text-center font-mono font-bold tabular-nums text-emerald-700">
                          {permitWorkers}
                        </td>
                        <td className="py-2 px-3 text-center font-bold whitespace-nowrap">
                          {diff === 0 ? (
                            <span className="text-emerald-700">متطابق</span>
                          ) : diff > 0 ? (
                            <span className="text-amber-700">بدون تصريح ({diff})</span>
                          ) : (
                            <span className="text-blue-700">زيادة بالتصاريح (+{Math.abs(diff)})</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-left">
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`حذف سجل شركة "${c.company}"؟`)) return;
                              await deleteDailyCount(c.id);
                              await onRefresh();
                            }}
                            className="p-1 text-red-700 hover:bg-red-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Main Work Locations / Permits Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0f223d]">
              أماكن العمل اليوم — من التصاريح
              <span className="text-xs font-mono text-slate-500 mr-2 tabular-nums">
                ({filteredPermits.length})
              </span>
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                placeholder="بحث برقم التصريح أو المنطقة..."
                className="pr-9 pl-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d] w-56"
              />
            </div>

            {contractors.length > 0 && (
              <select
                value={contractorFilter}
                onChange={(e) => setContractorFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
              >
                <option value="all">كل المقاولين</option>
                {contractors.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(['Open', 'Delivered', 'Closed', 'Cancelled', 'all'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                    statusFilter === st ? 'bg-white text-[#0f223d]' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'all' ? 'الكل' : PERMIT_STATUS_LABELS[st]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {datePermits.length === 0 ? (
          <div className="p-12 text-center space-y-4">
            <div className="text-base font-bold text-[#0f223d]">
              لا توجد تصاريح عمل مسجلة ليوم {selectedDate}
            </div>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              أضف تصاريح العمل لليوم لحساب تغطية العمال تلقائياً، أو حمّل 8 تصاريح تجريبية لتجربة اللوحة فوراً.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                إضافة تصريح
              </button>
              <button
                type="button"
                disabled={seeding}
                onClick={() => void handleSeedPermits()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-bold text-[#0f223d] bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-60 cursor-pointer"
              >
                <Database className="w-4 h-4" />
                {seeding ? 'جاري التحميل...' : 'تحميل 8 تصاريح تجريبية'}
              </button>
            </div>
          </div>
        ) : filteredPermits.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            لا توجد تصاريح مطابقة للفلتر الحالي.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                <tr>
                  <th className="py-3 px-4">منطقة العمل</th>
                  <th className="py-3 px-4">رقم التصريح</th>
                  <th className="py-3 px-4">المقاول</th>
                  <th className="py-3 px-4">نوع العمل</th>
                  <th className="py-3 px-4">المشرف</th>
                  <th className="py-3 px-4 text-center">العمال</th>
                  <th className="py-3 px-4">الحالة</th>
                  <th className="py-3 px-4 text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPermits.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 px-4 font-bold text-[#0f223d] whitespace-nowrap">{p.zone}</td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap" dir="ltr">
                      {p.permitNo}
                    </td>
                    <td className="py-3 px-4 text-slate-800 whitespace-nowrap">{p.contractor}</td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{p.workType}</td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{p.supervisor || '—'}</td>
                    <td className="py-3 px-4 text-center font-mono font-bold tabular-nums text-[#0f223d]">
                      {p.workerCount}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-xs font-bold">
                      <span
                        className={
                          p.status === 'Open'
                            ? 'text-emerald-700'
                            : p.status === 'Closed'
                              ? 'text-slate-600'
                              : 'text-red-700'
                        }
                      >
                        {PERMIT_STATUS_LABELS[p.status]}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-left whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        {p.status === 'Open' ? (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(p, 'Closed')}
                            className="px-2 py-1 text-[11px] font-bold text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                          >
                            إغلاق
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(p, 'Open')}
                            className="px-2 py-1 text-[11px] font-bold text-emerald-700 border border-emerald-300 rounded hover:bg-emerald-50 cursor-pointer"
                          >
                            فتح
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                          title="تعديل"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(p)}
                          className="p-1.5 text-red-700 hover:bg-red-50 rounded cursor-pointer"
                          title="حذف"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Breakdown by Zone & Contractor */}
      {openDatePermits.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="text-sm font-bold text-[#0f223d] mb-3">توزيع العمال حسب المنطقة</h3>
            <div className="divide-y divide-slate-100">
              {zoneSummary.map(([zone, stat]) => (
                <div key={zone} className="py-2.5 flex items-center justify-between gap-4 text-sm">
                  <div className="font-semibold text-slate-800">{zone}</div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    {stat.permits} تصريح · <strong className="text-[#0f223d]">{stat.workers} عامل</strong>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="text-sm font-bold text-[#0f223d] mb-3">توزيع العمال حسب المقاول</h3>
            <div className="divide-y divide-slate-100">
              {contractorSummary.map(([contractor, stat]) => (
                <div key={contractor} className="py-2.5 flex items-center justify-between gap-4 text-sm">
                  <div className="font-semibold text-slate-800">{contractor}</div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    {stat.permits} تصريح · <strong className="text-[#0f223d]">{stat.workers} عامل</strong>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Permit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4" onClick={() => setModalOpen(false)}>
          <div
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-lg font-bold text-[#0f223d]">
                {editingPermit ? `تعديل التصريح ${editingPermit.permitNo}` : 'إضافة تصريح عمل جديد'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitPermit} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">رقم التصريح *</label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={form.permitNo}
                    onChange={(e) => setForm((p) => ({ ...p, permitNo: e.target.value }))}
                    placeholder="PRM-2026-0830"
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">التاريخ *</label>
                  <input
                    type="date"
                    required
                    value={form.date}
                    onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">منطقة العمل (Zone) *</label>
                  <input
                    type="text"
                    required
                    value={form.zone}
                    onChange={(e) => setForm((p) => ({ ...p, zone: e.target.value }))}
                    placeholder="B3 / Zone 08"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">المقاول *</label>
                  <input
                    type="text"
                    required
                    value={form.contractor}
                    onChange={(e) => setForm((p) => ({ ...p, contractor: e.target.value }))}
                    placeholder="السلام / المغربل"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">عدد العمال *</label>
                  <input
                    type="number"
                    required
                    min={0}
                    max={5000}
                    value={form.workerCount}
                    onChange={(e) => setForm((p) => ({ ...p, workerCount: Number(e.target.value) }))}
                    className="w-full px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">نوع العمل *</label>
                  <input
                    type="text"
                    required
                    list="rmed-work-types"
                    value={form.workType}
                    onChange={(e) => setForm((p) => ({ ...p, workType: e.target.value }))}
                    placeholder="Cold / Work at Height"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                  />
                  <datalist id="rmed-work-types">
                    {COMMON_WORK_TYPES.map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">المشرف المسؤول</label>
                  <input
                    type="text"
                    value={form.supervisor}
                    onChange={(e) => setForm((p) => ({ ...p, supervisor: e.target.value }))}
                    placeholder="محمد صبره"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">المهندس المسؤول</label>
                  <input
                    type="text"
                    value={form.engineer || ''}
                    onChange={(e) => setForm((p) => ({ ...p, engineer: e.target.value }))}
                    placeholder="مهندس الموقع"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">مسؤول السلامة (HSE)</label>
                  <input
                    type="text"
                    value={form.safetyOfficer || ''}
                    onChange={(e) => setForm((p) => ({ ...p, safetyOfficer: e.target.value }))}
                    placeholder="مراقب السلامة"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">تاريخ الانتهاء</label>
                  <input
                    type="date"
                    value={form.endDate || ''}
                    onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">وقت البداية</label>
                  <input
                    type="time"
                    value={form.startTime || ''}
                    onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">وقت النهاية</label>
                  <input
                    type="time"
                    value={form.endTime || ''}
                    onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">الحالة</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as PermitStatus }))}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Open">مفتوح (نشط)</option>
                    <option value="Delivered">تم التسليم</option>
                    <option value="Closed">مغلق</option>
                    <option value="Cancelled">ملغى</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">ملاحظات</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-sm font-bold text-white bg-[#0f223d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'جاري الحفظ...' : editingPermit ? 'حفظ التعديل' : 'إضافة التصريح'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
