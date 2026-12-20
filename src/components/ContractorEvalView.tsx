import { useMemo, useState, type FormEvent } from 'react';
import { Award, Download, Printer, Save } from 'lucide-react';
import type { Permit, PortalEntry } from '../types';
import { savePortalEntry } from '../lib/hseService';
import { getTodayIso } from '../lib/validation';

interface ContractorEvalViewProps {
  mode: 'contractor_eval' | 'evaluation';
  entries: PortalEntry[];
  permits: Permit[];
  onRefresh: () => Promise<void>;
}

const CRITERIA = [
  { key: 'ppe', label: 'الالتزام بمهمات الوقاية (PPE)' },
  { key: 'housekeeping', label: 'النظافة والترتيب (Housekeeping)' },
  { key: 'ptw', label: 'الالتزام بتصاريح العمل (PTW)' },
  { key: 'training', label: 'التدريب والتوعية الأسبوعية' },
  { key: 'tools', label: 'سلامة المعدات والسقالات' },
  { key: 'cooperation', label: 'سرعة إغلاق الملاحظات والتعاون' },
] as const;

export function ContractorEvalView({
  mode,
  entries,
  permits,
  onRefresh,
}: ContractorEvalViewProps) {
  const currentMonth = getTodayIso().slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [companyInput, setCompanyInput] = useState('');
  const [scores, setScores] = useState<Record<string, number>>({
    ppe: 8,
    housekeeping: 8,
    ptw: 8,
    training: 8,
    tools: 8,
    cooperation: 8,
  });
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Employee Evaluation (1 pt per report in selected month)
  const employeeRanking = useMemo(() => {
    const map = new Map<string, { name: string; total: number; closed: number; modules: Set<string> }>();
    const monthEntries = entries.filter((e) => !selectedMonth || (e.date || '').startsWith(selectedMonth));
    for (const e of monthEntries) {
      const reporter = (e.owner || '').trim();
      if (!reporter) continue;
      const prev = map.get(reporter) || { name: reporter, total: 0, closed: 0, modules: new Set<string>() };
      prev.total += 1;
      if (e.status === 'Closed' || e.status === 'Pass') prev.closed += 1;
      prev.modules.add(e.module);
      map.set(reporter, prev);
    }
    return Array.from(map.values())
      .map((r) => ({
        ...r,
        points: r.total,
        closeRate: r.total > 0 ? Math.round((r.closed / r.total) * 100) : 0,
      }))
      .sort((a, b) => b.points - a.points || b.closeRate - a.closeRate);
  }, [entries, selectedMonth]);

  // Contractor Evaluation (legacy exact auto formula)
  const contractorStats = useMemo(() => {
    const names = new Set<string>();
    permits.forEach((p) => p.contractor && names.add(p.contractor.trim()));
    entries.forEach((e) => e.contractor && names.add(e.contractor.trim()));

    const filtered = entries.filter((e) => !selectedMonth || (e.date || '').startsWith(selectedMonth));

    return Array.from(names)
      .filter(Boolean)
      .map((name) => {
        const coEntries = filtered.filter((e) => (e.contractor || '').trim() === name);
        const violations = coEntries.filter((e) => e.module === 'contractor_violation').length;
        const openNcr = coEntries.filter((e) => e.module === 'ncr' && e.status !== 'Closed').length;
        const accidents = coEntries.filter((e) => e.module === 'accident').length;
        const openNm = coEntries.filter((e) => e.module === 'near_miss' && e.status !== 'Closed').length;
        const openObs = coEntries.filter((e) => e.module === 'observation' && e.status !== 'Closed').length;
        const fineTotal = coEntries
          .filter((e) => e.module === 'contractor_violation')
          .reduce((s, e) => s + (e.amount || 0), 0);

        const rawDeduction = violations * 3 + openNcr * 2 + accidents * 10 + openNm * 1 + openObs * 0.5;
        const deduction = Math.min(60, Math.round(rawDeduction * 10) / 10);
        const autoScore = Math.max(0, Math.round((100 - deduction) * 10) / 10);

        return {
          name,
          violations,
          openNcr,
          accidents,
          openNm,
          openObs,
          fineTotal,
          deduction,
          autoScore,
        };
      })
      .sort((a, b) => b.autoScore - a.autoScore);
  }, [entries, permits, selectedMonth]);

  const savedSnapshots = useMemo(
    () => entries.filter((e) => e.module === 'contractor_eval'),
    [entries],
  );

  const manualRaw = CRITERIA.reduce((s, c) => s + (scores[c.key] || 0), 0);
  const manualBase100 = Math.round((manualRaw / 60) * 100);
  const selectedCoAuto = contractorStats.find((c) => c.name === companyInput.trim());
  const finalCombined = Math.max(
    0,
    Math.round(manualBase100 - (selectedCoAuto ? selectedCoAuto.deduction : 0)),
  );

  const handleSaveSnapshot = async (e: FormEvent) => {
    e.preventDefault();
    if (!companyInput.trim()) {
      setError('اختر أو اكتب اسم شركة المقاول أولاً.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await savePortalEntry({
        module: 'contractor_eval',
        title: `تقييم مقاول: ${companyInput.trim()} (${selectedMonth})`,
        reference: `EVAL-${selectedMonth}`,
        location: '',
        contractor: companyInput.trim(),
        owner: '',
        status: finalCombined >= 75 ? 'Pass' : 'Fail',
        severity: finalCombined >= 75 ? 'Low' : finalCombined >= 50 ? 'Medium' : 'High',
        quantity: finalCombined,
        date: getTodayIso(),
        notes: notes.trim() || `تقييم يدوي: ${manualBase100}% | خصم تلقائي: -${selectedCoAuto?.deduction || 0} | النتيجة النهائية: ${finalCombined}/100`,
        extraJson: JSON.stringify({ criteria: scores, manualBase100, deduction: selectedCoAuto?.deduction || 0 }),
      });
      await onRefresh();
      setNotice(`تم حفظ تقييم "${companyInput.trim()}" بدرجة ${finalCombined}/100.`);
      setTimeout(() => setNotice(null), 3500);
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ التقييم.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    if (mode === 'evaluation') {
      const header = 'Rank,Employee,Points,Closed,CloseRate%';
      const rows = employeeRanking.map((r, i) => [i + 1, r.name, r.points, r.closed, r.closeRate].join(','));
      const csv = `\uFEFF${header}\n${rows.join('\n')}`;
      downloadCsv(csv, `rmed-employee-eval-${selectedMonth}.csv`);
    } else {
      const header = 'Company,AutoScore,Deduction,Violations,OpenNCR,Accidents,OpenNearMiss,OpenObs,FinesEGP';
      const rows = contractorStats.map((c) =>
        [c.name, c.autoScore, c.deduction, c.violations, c.openNcr, c.accidents, c.openNm, c.openObs, c.fineTotal]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(','),
      );
      downloadCsv(`\uFEFF${header}\n${rows.join('\n')}`, `rmed-contractor-eval-${selectedMonth}.csv`);
    }
  };

  if (mode === 'evaluation') {
    const podium = employeeRanking.slice(0, 3);
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-[#0f223d]">
              تقييم الموظفين <span className="text-[#f97316] text-base">· Employee Evaluation</span>
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              يُمنح كل موظف / مسؤول نقطة واحدة مقابل كل تقرير أو فحص يرفعه خلال الشهر المختار.
            </p>
          </div>
          <div className="no-print flex flex-wrap items-center gap-2">
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#0f223d] bg-white border border-slate-300 rounded-lg cursor-pointer"
            >
              <Download className="w-4 h-4" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-[#0f223d] rounded-lg cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              طباعة
            </button>
          </div>
        </div>

        {/* Gold / Silver / Bronze Podium */}
        {podium.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {podium.map((p, idx) => {
              const badge =
                idx === 0
                  ? { label: 'المركز الأول', cls: 'border-[#d4af37] bg-[#fdf8e6] text-[#92690a]' }
                  : idx === 1
                    ? { label: 'المركز الثاني', cls: 'border-slate-300 bg-slate-50 text-slate-700' }
                    : { label: 'المركز الثالث', cls: 'border-amber-300 bg-amber-50/70 text-amber-800' };
              return (
                <div key={p.name} className={`rounded-xl border-2 p-5 text-center space-y-2 ${badge.cls}`}>
                  <Award className="w-8 h-8 mx-auto" />
                  <div className="text-[11px] font-extrabold">{badge.label}</div>
                  <div className="text-base font-extrabold text-[#0f223d] truncate">{p.name}</div>
                  <div className="text-3xl font-extrabold font-mono tabular-nums">{p.points}</div>
                  <div className="text-[11px] text-slate-600">
                    نقطة · نسبة الإغلاق {p.closeRate}%
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {employeeRanking.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              لا توجد تقارير مسجّلة بأسماء المسؤولين خلال شهر {selectedMonth}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                  <tr>
                    <th className="py-3 px-4">#</th>
                    <th className="py-3 px-4">الاسم / المسؤول</th>
                    <th className="py-3 px-4 text-center">التقارير (النقاط)</th>
                    <th className="py-3 px-4 text-center">المغلق / المطابق</th>
                    <th className="py-3 px-4 text-center">نسبة الإغلاق</th>
                    <th className="py-3 px-4 text-center">عدد الأقسام</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {employeeRanking.map((r, idx) => (
                    <tr key={r.name} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono font-bold text-slate-500">{idx + 1}</td>
                      <td className="py-3 px-4 font-bold text-[#0f223d]">{r.name}</td>
                      <td className="py-3 px-4 text-center font-mono font-extrabold text-[#f97316]">{r.points}</td>
                      <td className="py-3 px-4 text-center font-mono">{r.closed}</td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-emerald-700">{r.closeRate}%</td>
                      <td className="py-3 px-4 text-center font-mono">{r.modules.size}</td>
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#0f223d]">
            تقييم المقاولين <span className="text-[#f97316] text-base">· Contractor Evaluation</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1" dir="ltr">
            Auto = 100 - min(60, Violations×3 + OpenNCR×2 + Accidents×10 + OpenNM×1 + OpenObs×0.5)
          </p>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
          />
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={contractorStats.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#0f223d] bg-white border border-slate-300 rounded-lg cursor-pointer"
          >
            <Download className="w-4 h-4" />
            تصدير CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-[#0f223d] rounded-lg cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            طباعة
          </button>
        </div>
      </div>

      {notice && <div className="px-4 py-3 text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">{notice}</div>}
      {error && <div className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>}

      {/* Auto-Score Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 font-bold text-sm text-[#0f223d]">
          التقييم التلقائي للشركات — شهر {selectedMonth}
        </div>
        {contractorStats.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">لا توجد بيانات مقاولين مسجّلة بعد.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 font-bold text-slate-600">
                <tr>
                  <th className="py-3 px-4">الشركة</th>
                  <th className="py-3 px-3 text-center">مخالفات (×3)</th>
                  <th className="py-3 px-3 text-center">NCR مفتوح (×2)</th>
                  <th className="py-3 px-3 text-center">حوادث (×10)</th>
                  <th className="py-3 px-3 text-center">وشيك مفتوح (×1)</th>
                  <th className="py-3 px-3 text-center">ملاحظات (×0.5)</th>
                  <th className="py-3 px-3 text-center">الخصم (حد 60)</th>
                  <th className="py-3 px-3 text-center">غرامات ج.م</th>
                  <th className="py-3 px-4 text-center">الدرجة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {contractorStats.map((c) => (
                  <tr key={c.name} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-bold text-[#0f223d]">
                      <button
                        type="button"
                        onClick={() => setCompanyInput(c.name)}
                        className="hover:underline cursor-pointer"
                      >
                        {c.name}
                      </button>
                    </td>
                    <td className="py-3 px-3 text-center font-mono">{c.violations}</td>
                    <td className="py-3 px-3 text-center font-mono">{c.openNcr}</td>
                    <td className="py-3 px-3 text-center font-mono text-red-700 font-bold">{c.accidents}</td>
                    <td className="py-3 px-3 text-center font-mono">{c.openNm}</td>
                    <td className="py-3 px-3 text-center font-mono">{c.openObs}</td>
                    <td className="py-3 px-3 text-center font-mono font-bold text-red-700">-{c.deduction}</td>
                    <td className="py-3 px-3 text-center font-mono">{c.fineTotal.toLocaleString()}</td>
                    <td className="py-3 px-4 text-center">
                      <span
                        className={`font-mono font-extrabold px-2.5 py-0.5 rounded-full ${
                          c.autoScore >= 85
                            ? 'bg-emerald-100 text-emerald-800'
                            : c.autoScore >= 65
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {c.autoScore}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Manual 6-Criteria Sliders */}
      <form onSubmit={handleSaveSnapshot} className="no-print bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-[#0f223d]">التقييم اليدوي التفصيلي (6 معايير × 10)</h2>
          <div className="flex items-center gap-3 text-xs font-bold">
            <span className="text-slate-600">يدوي: {manualBase100}%</span>
            <span className="text-red-700">خصم تلقائي: -{selectedCoAuto?.deduction || 0}</span>
            <span className="px-3 py-1 rounded-full bg-[#0f223d] text-white font-mono">
              النهائي: {finalCombined}/100
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">اسم شركة المقاول *</label>
            <input
              type="text"
              required
              list="rmed-eval-companies"
              value={companyInput}
              onChange={(e) => setCompanyInput(e.target.value)}
              placeholder="اختر أو اكتب اسم الشركة"
              className="w-full max-w-md px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <datalist id="rmed-eval-companies">
              {contractorStats.map((c) => (
                <option key={c.name} value={c.name} />
              ))}
            </datalist>
          </div>

          {CRITERIA.map((cr) => (
            <div key={cr.key} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-[#0f223d]">
                <span>{cr.label}</span>
                <span className="font-mono text-[#f97316]">{scores[cr.key]}/10</span>
              </div>
              <input
                type="range"
                min={0}
                max={10}
                step={1}
                value={scores[cr.key]}
                onChange={(e) => setScores((p) => ({ ...p, [cr.key]: Number(e.target.value) }))}
                className="w-full accent-[#0f223d]"
              />
            </div>
          ))}
        </div>

        <textarea
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="ملاحظات وتوصيات التقييم..."
          className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
        />

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] disabled:opacity-60 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {saving ? 'جاري الحفظ...' : 'حفظ لقطة التقييم في قاعدة البيانات'}
        </button>
      </form>

      {savedSnapshots.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#0f223d]">التقييمات المحفوظة ({savedSnapshots.length})</h3>
          <div className="divide-y divide-slate-100">
            {savedSnapshots.slice(0, 12).map((s) => (
              <div key={s.id} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                <div>
                  <div className="font-bold text-slate-900">{s.title}</div>
                  <div className="text-slate-500">{s.notes}</div>
                </div>
                <div className="text-left shrink-0">
                  <div className="font-mono font-extrabold text-sm text-[#0f223d]">{s.quantity}/100</div>
                  <div className="font-mono text-[11px] text-slate-400" dir="ltr">{s.date}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function downloadCsv(csv: string, filename: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
