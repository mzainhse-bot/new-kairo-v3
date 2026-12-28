import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Database,
  Download,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Users,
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
  creatorIdentityFields,
  deleteDailyCount,
  deletePermit,
  loadDailyCountsFromSupabase,
  parseSafeCount,
  saveDailyCount,
  savePermit,
  seedSamplePermits,
  updatePermitStatus,
  type PermitFormInput,
} from '../lib/hseService';
import { USE_SUPABASE } from '../lib/v3MigratedAdapter';
import { getTodayIso } from '../lib/validation';
import { UNAUTHORIZED_MODIFY_MESSAGE, usePermissions } from '../lib/permissionsService';

interface DailyCountViewProps {
  mode: 'daily_count' | 'permits';
  permits: Permit[];
  dailyCounts: DailyCountRecord[];
  dailyTotalHeadcount: number;
  globalSearch: string;
  onSaveDailyHeadcount: (count: number) => Promise<void>;
  onRefresh: () => Promise<void>;
  onDailyCountsChanged?: (next: DailyCountRecord[]) => void;
}

const LOCAL_DAILY_HEADCOUNTS_KEY = 'rmed_daily_headcounts_by_date_v1';
const LOCAL_DAILY_COMPANY_COUNTS_KEY = 'rmed_daily_company_counts_by_date_v1';

function readLocalDailyHeadcounts(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_DAILY_HEADCOUNTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeLocalDailyHeadcounts(map: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_DAILY_HEADCOUNTS_KEY, JSON.stringify(map));
  } catch {
    // Handle storage quota gracefully
  }
}

function readLocalDailyCompanyCounts(): Record<string, DailyCountRecord[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_DAILY_COMPANY_COUNTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, DailyCountRecord[]>)
      : {};
  } catch {
    return {};
  }
}

function writeLocalDailyCompanyCounts(map: Record<string, DailyCountRecord[]>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_DAILY_COMPANY_COUNTS_KEY, JSON.stringify(map));
  } catch {
    // Handle storage quota gracefully
  }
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
  onDailyCountsChanged,
}: DailyCountViewProps) {
  const perms = usePermissions();
  const [selectedDate, setSelectedDate] = useState(getTodayIso());
  const [localSearch, setLocalSearch] = useState('');
  const [contractorFilter, setContractorFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | PermitStatus>(
    mode === 'daily_count' ? 'Open' : 'all',
  );
  const [headcountsByDate, setHeadcountsByDate] = useState<Record<string, number>>(() =>
    readLocalDailyHeadcounts(),
  );
  const [companyCountsByDate, setCompanyCountsByDate] = useState<
    Record<string, DailyCountRecord[]>
  >(() => readLocalDailyCompanyCounts());

  // Synced list of ALL employees' daily counts (Supabase authoritative when USE_SUPABASE is true)
  const [syncedDailyCounts, setSyncedDailyCounts] = useState<DailyCountRecord[]>(dailyCounts);
  const [loadingCounts, setLoadingCounts] = useState(false);

  useEffect(() => {
    setSyncedDailyCounts(dailyCounts);
  }, [dailyCounts]);

  useEffect(() => {
    if (!USE_SUPABASE) return;
    let cancelled = false;
    setLoadingCounts(true);
    void loadDailyCountsFromSupabase(true)
      .then((rows) => {
        if (cancelled) return;
        setSyncedDailyCounts(rows);
        onDailyCountsChanged?.(rows);
      })
      .catch((err) => {
        console.warn('[DAILY COUNTS SYNC WARN]', err);
      })
      .finally(() => {
        if (!cancelled) setLoadingCounts(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onDailyCountsChanged]);

  // Selected date's independent headcount (ZERO carryover from other dates!)
  const selectedDateSavedHeadcount =
    Object.prototype.hasOwnProperty.call(headcountsByDate, selectedDate)
      ? parseSafeCount(headcountsByDate[selectedDate])
      : 0;

  const [headcountInput, setHeadcountInput] = useState(String(selectedDateSavedHeadcount));
  const [savingHeadcount, setSavingHeadcount] = useState(false);

  const [editingCompanyCount, setEditingCompanyCount] = useState<DailyCountRecord | null>(null);
  const [companyForm, setCompanyForm] = useState({ company: '', safety: 1, total: 10, notes: '' });
  const [savingCompany, setSavingCompany] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Synchronize headcount input strictly to the selected date (never leaks other days!)
  useEffect(() => {
    const val = Object.prototype.hasOwnProperty.call(headcountsByDate, selectedDate)
      ? parseSafeCount(headcountsByDate[selectedDate])
      : 0;
    setHeadcountInput(String(val));
  }, [selectedDate, headcountsByDate]);

  useEffect(() => {
    setStatusFilter(mode === 'daily_count' ? 'Open' : 'all');
  }, [mode]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3200);
  };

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

  // All entries for selectedDate keyed strictly by record ID (so multiple employees' submissions NEVER overwrite each other!)
  const dateCompanyCounts = useMemo<DailyCountRecord[]>(() => {
    const byId = new Map<string, DailyCountRecord>();
    for (const r of syncedDailyCounts) {
      if ((r.date || '').slice(0, 10) !== selectedDate) continue;
      byId.set(r.id, {
        ...r,
        total: parseSafeCount(r.total),
        safety: parseSafeCount(r.safety),
      });
    }
    if (!USE_SUPABASE) {
      const localForDate = companyCountsByDate[selectedDate] || [];
      for (const l of localForDate) {
        if ((l.date || '').slice(0, 10) !== selectedDate) continue;
        if (!byId.has(l.id)) {
          byId.set(l.id, {
            ...l,
            total: parseSafeCount(l.total),
            safety: parseSafeCount(l.safety),
          });
        }
      }
    } else {
      // Only include unsynced local-only rows if any exist
      const localForDate = companyCountsByDate[selectedDate] || [];
      for (const l of localForDate) {
        if (l.id.startsWith('local-dc-') && (l.date || '').slice(0, 10) === selectedDate && !byId.has(l.id)) {
          byId.set(l.id, {
            ...l,
            total: parseSafeCount(l.total),
            safety: parseSafeCount(l.safety),
          });
        }
      }
    }
    return Array.from(byId.values());
  }, [syncedDailyCounts, companyCountsByDate, selectedDate]);

  const companyCountsTotal = useMemo(
    () => dateCompanyCounts.reduce((s, d) => s + parseSafeCount(d.total), 0),
    [dateCompanyCounts],
  );
  const companySafetyTotal = useMemo(
    () => dateCompanyCounts.reduce((s, d) => s + parseSafeCount(d.safety), 0),
    [dateCompanyCounts],
  );

  // Per-company aggregated totals for selectedDate (sums all employee rows for each company!)
  const companyTotalsSummary = useMemo(() => {
    const map = new Map<string, { company: string; total: number; safety: number; entries: number }>();
    for (const d of dateCompanyCounts) {
      const key = (d.company || '').trim().toLowerCase() || d.id;
      const prev = map.get(key) || {
        company: (d.company || '').trim() || 'غير محدد',
        total: 0,
        safety: 0,
        entries: 0,
      };
      map.set(key, {
        company: prev.company,
        total: prev.total + parseSafeCount(d.total),
        safety: prev.safety + parseSafeCount(d.safety),
        entries: prev.entries + 1,
      });
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [dateCompanyCounts]);

  // Overall totals grouped by date across ALL uploaded records
  const dailyTotalsAcrossDates = useMemo(() => {
    const map = new Map<string, { date: string; total: number; safety: number; entries: number }>();
    for (const d of syncedDailyCounts) {
      const dt = (d.date || '').slice(0, 10) || getTodayIso();
      const prev = map.get(dt) || { date: dt, total: 0, safety: 0, entries: 0 };
      map.set(dt, {
        date: dt,
        total: prev.total + parseSafeCount(d.total),
        safety: prev.safety + parseSafeCount(d.safety),
        entries: prev.entries + 1,
      });
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [syncedDailyCounts]);

  const allDatesWorkersTotal = useMemo(
    () => syncedDailyCounts.reduce((s, d) => s + parseSafeCount(d.total), 0),
    [syncedDailyCounts],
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
    return openDatePermits.reduce((sum, p) => sum + parseSafeCount(p.workerCount), 0);
  }, [openDatePermits]);

  // Strictly independent per day: if nothing recorded on selectedDate, shows 0 (no carryover!)
  const effectiveTotal = companyCountsTotal > 0 ? companyCountsTotal : selectedDateSavedHeadcount;
  const uncoveredGap = Math.max(0, effectiveTotal - coveredWorkers);
  const overCountGap = Math.max(0, coveredWorkers - effectiveTotal);
  const coveragePct =
    effectiveTotal > 0
      ? Math.min(100, Math.round((coveredWorkers / effectiveTotal) * 100))
      : coveredWorkers > 0
        ? 100
        : 0;

  // Keep Card 1's headcount display synced with the aggregated sum when company records exist
  const totalPermitWorkersForDate = useMemo(() => {
    const matchedCompanies = new Set(
      dateCompanyCounts.map((c) => (c.company || '').trim().toLowerCase()).filter(Boolean),
    );
    return openDatePermits
      .filter((p) => matchedCompanies.has((p.contractor || '').trim().toLowerCase()))
      .reduce((s, p) => s + parseSafeCount(p.workerCount), 0);
  }, [dateCompanyCounts, openDatePermits]);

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
      map.set(p.zone, {
        permits: prev.permits + 1,
        workers: prev.workers + parseSafeCount(p.workerCount),
      });
    }
    return Array.from(map.entries()).sort((a, b) => b[1].workers - a[1].workers);
  }, [openDatePermits]);

  const contractorSummary = useMemo(() => {
    const map = new Map<string, { permits: number; workers: number }>();
    for (const p of openDatePermits) {
      const prev = map.get(p.contractor) || { permits: 0, workers: 0 };
      map.set(p.contractor, {
        permits: prev.permits + 1,
        workers: prev.workers + parseSafeCount(p.workerCount),
      });
    }
    return Array.from(map.entries()).sort((a, b) => b[1].workers - a[1].workers);
  }, [openDatePermits]);

  const handleSaveHeadcount = async (e: FormEvent) => {
    e.preventDefault();
    const num = Math.max(0, Math.min(50000, parseSafeCount(headcountInput)));
    setSavingHeadcount(true);
    setError(null);
    try {
      const next = { ...headcountsByDate, [selectedDate]: num };
      setHeadcountsByDate(next);
      writeLocalDailyHeadcounts(next);
      setHeadcountInput(String(num));
      try {
        await onSaveDailyHeadcount(num);
      } catch {
        // Preserved locally for selectedDate
      }
      showNotice(`تم حفظ إجمالي عمال يوم ${selectedDate} (${num} عامل) بشكل مستقل.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ إجمالي عمال اليوم.');
    } finally {
      setSavingHeadcount(false);
    }
  };

  const handleStartEditCompanyCount = (rec: DailyCountRecord) => {
    if (!perms.canEditRecord(rec)) {
      setError(UNAUTHORIZED_MODIFY_MESSAGE);
      return;
    }
    setError(null);
    setEditingCompanyCount(rec);
    setCompanyForm({
      company: rec.company || '',
      safety: parseSafeCount(rec.safety),
      total: parseSafeCount(rec.total),
      notes: rec.notes || '',
    });
  };

  const handleCancelEditCompanyCount = () => {
    setEditingCompanyCount(null);
    setCompanyForm({ company: '', safety: 1, total: 10, notes: '' });
  };

  const handleSaveCompanyCount = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanCompany = companyForm.company.trim();
    const totalNum = Math.max(0, parseSafeCount(companyForm.total));
    const safetyNum = Math.max(0, parseSafeCount(companyForm.safety));

    if (!cleanCompany) {
      setError('يرجى إدخال اسم الشركة / المقاول.');
      return;
    }
    if (safetyNum > totalNum) {
      setError('يُمنع تسجيل عدد فريق السلامة أكبر من إجمالي عمال الشركة.');
      return;
    }

    const editTarget = editingCompanyCount;
    if (editTarget && !perms.canEditRecord(editTarget)) {
      setError(UNAUTHORIZED_MODIFY_MESSAGE);
      return;
    }

    const targetDate = editTarget ? (editTarget.date || selectedDate).slice(0, 10) : selectedDate;
    setSavingCompany(true);
    try {
      const creator = creatorIdentityFields();

      if (USE_SUPABASE) {
        const savedId = await saveDailyCount(
          {
            date: targetDate,
            company: cleanCompany,
            safety: safetyNum,
            total: totalNum,
            notes: companyForm.notes.trim(),
          },
          editTarget?.id,
        );

        const nextRecord: DailyCountRecord = editTarget
          ? {
              ...editTarget,
              id: savedId,
              date: targetDate,
              company: cleanCompany,
              safety: safetyNum,
              total: totalNum,
              notes: companyForm.notes.trim(),
            }
          : {
              id: savedId,
              date: targetDate,
              company: cleanCompany,
              safety: safetyNum,
              total: totalNum,
              notes: companyForm.notes.trim(),
              ...creator,
            };

        const nextList = editTarget
          ? syncedDailyCounts.map((item) => (item.id === editTarget.id ? nextRecord : item))
          : [nextRecord, ...syncedDailyCounts.filter((item) => item.id !== savedId)];

        setSyncedDailyCounts(nextList);
        onDailyCountsChanged?.(nextList);

        // Clean up any stale local-only copy with same ID
        if (editTarget?.id.startsWith('local-dc-')) {
          const curLocal = companyCountsByDate[targetDate] || [];
          const nextMap = {
            ...companyCountsByDate,
            [targetDate]: curLocal.filter((item) => item.id !== editTarget.id),
          };
          setCompanyCountsByDate(nextMap);
          writeLocalDailyCompanyCounts(nextMap);
        }
      } else {
        const savedId = await saveDailyCount(
          {
            date: targetDate,
            company: cleanCompany,
            safety: safetyNum,
            total: totalNum,
            notes: companyForm.notes.trim(),
          },
          editTarget?.id,
        );

        const nextRecord: DailyCountRecord = editTarget
          ? {
              ...editTarget,
              id: savedId,
              date: targetDate,
              company: cleanCompany,
              safety: safetyNum,
              total: totalNum,
              notes: companyForm.notes.trim(),
            }
          : {
              id: savedId,
              date: targetDate,
              company: cleanCompany,
              safety: safetyNum,
              total: totalNum,
              notes: companyForm.notes.trim(),
              ...creator,
            };

        const existingForDate = companyCountsByDate[targetDate] || [];
        const updatedDateList = editTarget
          ? existingForDate.map((item) => (item.id === editTarget.id ? nextRecord : item))
          : [nextRecord, ...existingForDate.filter((item) => item.id !== savedId)];
        const nextMap = { ...companyCountsByDate, [targetDate]: updatedDateList };
        setCompanyCountsByDate(nextMap);
        writeLocalDailyCompanyCounts(nextMap);

        const nextList = editTarget
          ? syncedDailyCounts.map((item) => (item.id === editTarget.id ? nextRecord : item))
          : [nextRecord, ...syncedDailyCounts.filter((item) => item.id !== savedId)];
        setSyncedDailyCounts(nextList);
        onDailyCountsChanged?.(nextList);
      }

      setEditingCompanyCount(null);
      setCompanyForm({ company: '', safety: 1, total: 10, notes: '' });
      showNotice(
        editTarget
          ? `تم تعديل سجل "${cleanCompany}" ليوم ${targetDate} بنجاح وتحديث الإجماليات.`
          : `تم حفظ سجل "${cleanCompany}" ليوم ${targetDate} بنجاح وتحديث الإجماليات.`,
      );
      void onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ عدد الشركة في قاعدة البيانات.');
    } finally {
      setSavingCompany(false);
    }
  };

  const handleDeleteCompanyCount = async (rec: DailyCountRecord) => {
    if (!perms.canEditRecord(rec)) {
      setError(UNAUTHORIZED_MODIFY_MESSAGE);
      return;
    }
    const recDate = (rec.date || selectedDate).slice(0, 10);
    if (
      !window.confirm(
        `هل أنت متأكد من حذف سجل "${rec.company}" (${parseSafeCount(rec.total)} عامل) ليوم ${recDate}؟`,
      )
    ) {
      return;
    }

    setError(null);
    try {
      if (!rec.id.startsWith('local-dc-')) {
        await deleteDailyCount(rec.id);
      }

      const nextList = syncedDailyCounts.filter((item) => item.id !== rec.id);
      setSyncedDailyCounts(nextList);
      onDailyCountsChanged?.(nextList);

      const currentForDate = companyCountsByDate[recDate] || [];
      if (currentForDate.some((item) => item.id === rec.id)) {
        const nextMap = {
          ...companyCountsByDate,
          [recDate]: currentForDate.filter((item) => item.id !== rec.id),
        };
        setCompanyCountsByDate(nextMap);
        writeLocalDailyCompanyCounts(nextMap);
      }

      if (editingCompanyCount?.id === rec.id) {
        handleCancelEditCompanyCount();
      }

      showNotice(`تم حذف سجل "${rec.company}" من يوم ${recDate} وتحديث الإجماليات.`);
      void onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حذف السجل من قاعدة البيانات.');
    }
  };

  const handleExportCsv = () => {
    const header = 'Date,Company,Safety,Total,PermitWorkers,Gap,CreatedBy';
    const rows = dateCompanyCounts.map((c) => {
      const pWorkers = openDatePermits
        .filter((p) => p.contractor.trim().toLowerCase() === c.company.trim().toLowerCase())
        .reduce((s, p) => s + parseSafeCount(p.workerCount), 0);
      const t = parseSafeCount(c.total);
      const sf = parseSafeCount(c.safety);
      const creator = c.createdByName || c.createdByEmail || c.createdBy || '';
      return [c.date, c.company, sf, t, pWorkers, t - pWorkers, creator]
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
    if (!perms.canEditRecord(p)) {
      setError(UNAUTHORIZED_MODIFY_MESSAGE);
      return;
    }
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
    if (!perms.canEditRecord(p)) {
      setError(UNAUTHORIZED_MODIFY_MESSAGE);
      return;
    }
    try {
      await updatePermitStatus(p.id, status);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحديث حالة التصريح.');
    }
  };

  const handleDelete = async (p: Permit) => {
    if (!perms.canEditRecord(p)) {
      setError(UNAUTHORIZED_MODIFY_MESSAGE);
      return;
    }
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
    <div className="space-y-6 text-white" dir="rtl">
      {/* Header row with date, independent-day badge & CSV export (NO Add Permit button in Daily Count!) */}
      <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-xl">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white flex flex-wrap items-center gap-2">
              <span>{mode === 'daily_count' ? 'عدد عمال اليوم' : 'تصاريح العمل (PTW)'}</span>
              <span className="text-[#f97316] font-bold text-xl">
                · {mode === 'daily_count' ? 'Daily Count' : 'Permit to Work'}
              </span>
            </h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold">
              <Calendar className="w-3 h-3" />
              كل يوم مستقل بذاته
            </span>
          </div>
          <p className="text-xs text-slate-300 mt-1">
            مباشر ومربوط بالتصاريح ليوم ({selectedDate}) فقط — أي تصريح يُغلق أو يُلغى يُستبعد تلقائياً من أماكن العمل النشطة اليوم.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-2 bg-slate-950/60 border border-white/20 rounded-xl px-3 py-1.5">
            <label htmlFor="daily-date-input" className="text-xs font-bold text-slate-200 whitespace-nowrap">
              اليوم
            </label>
            <input
              id="daily-date-input"
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-sm font-mono font-bold text-white bg-transparent focus:outline-none [color-scheme:dark]"
            />
          </div>

          {perms.canDownloadReports && (
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={dateCompanyCounts.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl disabled:opacity-40 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Download className="w-4 h-4" />
            تصدير CSV
          </button>
          )}

          {mode === 'permits' && perms.canCreateReports && (
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-xl hover:bg-[#ea580c] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              إضافة تصريح عمل
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="px-4 py-3 text-xs font-bold text-emerald-100 bg-emerald-500/20 border border-emerald-400/40 rounded-2xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="px-4 py-3 text-xs font-bold text-red-100 bg-red-500/20 border border-red-400/45 rounded-2xl flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Cards Strip — includes NEW «إجمالي عدد فريق السلامة اليوم» Card */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        {/* Card 1: Total Workers Today (Per selectedDate) */}
        <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 flex flex-col justify-between gap-2 shadow-lg">
          <div className="flex items-center justify-between text-xs font-bold text-slate-300">
            <span>إجمالي عمال اليوم</span>
            <Users className="w-4 h-4 text-[#f97316]" />
          </div>
          {companyCountsTotal > 0 ? (
            <div className="text-3xl font-extrabold font-mono tabular-nums text-white mt-0.5">
              {companyCountsTotal}
            </div>
          ) : (
            <form onSubmit={handleSaveHeadcount} className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={50000}
                value={headcountInput}
                onChange={(e) => setHeadcountInput(e.target.value)}
                className="w-24 text-2xl font-extrabold font-mono tabular-nums text-white border-b border-white/25 focus:border-[#f97316] focus:outline-none bg-transparent"
                aria-label="إجمالي عمال اليوم"
              />
              <button
                type="submit"
                disabled={savingHeadcount}
                className="px-2.5 py-1 text-[11px] font-bold text-white bg-[#f97316]/80 hover:bg-[#f97316] rounded-lg cursor-pointer whitespace-nowrap transition-colors"
              >
                {savingHeadcount ? '...' : 'حفظ'}
              </button>
            </form>
          )}
          <div className="text-[11px] text-slate-300">
            {companyCountsTotal > 0
              ? `مجموع ${dateCompanyCounts.length} سجل ليوم ${selectedDate}`
              : `العدد الكلي ليوم ${selectedDate} فقط`}
            {allDatesWorkersTotal > companyCountsTotal && (
              <span className="block text-[10px] text-amber-200/90 mt-0.5 font-mono">
                إجمالي كل الأيام: {allDatesWorkersTotal}
              </span>
            )}
          </div>
        </div>

        {/* Card 2 (NEW): إجمالي عدد فريق السلامة اليوم */}
        <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-5 shadow-lg">
          <div className="flex items-center justify-between text-xs font-bold text-emerald-200">
            <span>إجمالي عدد فريق السلامة اليوم</span>
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-3xl font-extrabold font-mono tabular-nums text-emerald-300 mt-1.5">
            {companySafetyTotal}
          </div>
          <div className="text-[11px] text-slate-300 mt-1">
            إجمالي مشرفي ومراقبي السلامة المسجلين اليوم
          </div>
        </div>

        {/* Card 3: Covered Workers */}
        <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 shadow-lg">
          <div className="text-xs font-bold text-slate-300">مغطّون بتصاريح نشطة</div>
          <div className="text-3xl font-extrabold font-mono tabular-nums text-sky-300 mt-1.5">
            {coveredWorkers}
          </div>
          <div className="text-[11px] text-slate-300 mt-1">
            نسبة التغطية: <span className="font-mono font-bold text-white">{coveragePct}%</span>
          </div>
        </div>

        {/* Card 4: Gap */}
        <div
          className={`backdrop-blur-md rounded-2xl p-5 border shadow-lg ${
            uncoveredGap > 0
              ? 'bg-amber-950/45 border-amber-400/45'
              : 'bg-emerald-950/40 border-emerald-400/40'
          }`}
        >
          <div className="text-xs font-bold text-white flex items-center gap-1.5">
            {uncoveredGap > 0 ? (
              <AlertTriangle className="w-4 h-4 text-amber-300" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-300" />
            )}
            عمال بدون تصريح (Gap)
          </div>
          <div
            className={`text-3xl font-extrabold font-mono tabular-nums mt-1.5 ${
              uncoveredGap > 0 ? 'text-amber-300' : 'text-emerald-300'
            }`}
          >
            {uncoveredGap}
          </div>
          <div className="text-[11px] text-slate-200 mt-1">
            {uncoveredGap > 0
              ? `إجمالي ${effectiveTotal} مقابل تصاريح ${coveredWorkers}`
              : 'كل العمال مغطّون بتصاريح سارية'}
          </div>
        </div>

        {/* Card 5: Active Permits */}
        <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 shadow-lg">
          <div className="text-xs font-bold text-slate-300">التصاريح النشطة اليوم</div>
          <div className="text-3xl font-extrabold font-mono tabular-nums text-white mt-1.5">
            {openDatePermits.length}
          </div>
          <div className="text-[11px] text-slate-300 mt-1">
            مناطق عمل مفتوحة: <span className="font-mono font-bold text-white">{zoneSummary.length}</span> · مقاولون:{' '}
            <span className="font-mono font-bold text-white">{contractorSummary.length}</span>
          </div>
        </div>
      </div>

      {/* Coverage progress bar */}
      {effectiveTotal > 0 && (
        <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 space-y-2 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
            <span className="text-white">مؤشر تغطية تصاريح العمل لليوم ({selectedDate})</span>
            <span className="font-mono tabular-nums text-slate-200">
              {coveredWorkers} / {effectiveTotal} عامل ({coveragePct}%)
              {overCountGap > 0 && (
                <span className="mr-2 text-sky-300 font-bold">· زيادة بالتصاريح: +{overCountGap}</span>
              )}
              {companySafetyTotal > 0 && (
                <span className="mr-2 text-emerald-300 font-bold">· سلامة: {companySafetyTotal}</span>
              )}
            </span>
          </div>
          <div className="h-2.5 bg-slate-950/60 rounded-full overflow-hidden border border-white/10">
            <div
              className={`h-full transition-all duration-300 ${
                coveragePct >= 90
                  ? 'bg-emerald-500'
                  : coveragePct >= 60
                    ? 'bg-[#f97316]'
                    : 'bg-red-500'
              }`}
              style={{ width: `${coveragePct}%` }}
            />
          </div>
        </div>
      )}

      {/* Per-Company Daily Headcount Entry with explicit Labels above every input */}
      {mode === 'daily_count' && (
        <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 space-y-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-extrabold text-white">
                تسجيل عدد العمال لكل شركة — <span className="font-mono text-[#f97316]">{selectedDate}</span>
              </h2>
              {loadingCounts && (
                <span className="text-[11px] text-sky-300">جاري المزامنة...</span>
              )}
            </div>
            <span className="text-xs font-semibold text-amber-200 bg-amber-500/15 border border-amber-400/35 px-2.5 py-1 rounded-full">
              يُمنع تسجيل عدد فريق السلامة أكبر من إجمالي عمال الشركة
            </span>
          </div>

          {editingCompanyCount && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-400/40 text-xs text-amber-100">
              <span>
                وضع التعديل: <strong>{editingCompanyCount.company}</strong> — سيتم تحديث نفس السجل دون إنشاء سجل مكرر
              </span>
              <button
                type="button"
                onClick={handleCancelEditCompanyCount}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
              >
                إلغاء التعديل
              </button>
            </div>
          )}

          <form
            onSubmit={handleSaveCompanyCount}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="dc-company-input"
                className="block text-xs font-bold text-slate-200"
              >
                اسم الشركة / المقاول *
              </label>
              <input
                id="dc-company-input"
                type="text"
                required
                list="rmed-daily-companies"
                value={companyForm.company}
                onChange={(e) => setCompanyForm((p) => ({ ...p, company: e.target.value }))}
                placeholder="مثال: شركة السلام للمقاولات"
                className="w-full px-3 py-2 text-xs rounded-xl bg-slate-950/60 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316]"
              />
              <datalist id="rmed-daily-companies">
                {contractors.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="dc-total-input"
                className="block text-xs font-bold text-slate-200"
              >
                عدد العمال *
              </label>
              <input
                id="dc-total-input"
                type="number"
                required
                min={0}
                max={50000}
                value={companyForm.total}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, total: parseSafeCount(e.target.value) }))
                }
                placeholder="إجمالي العمال"
                className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-950/60 border border-white/20 text-white focus:outline-none focus:border-[#f97316]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="dc-safety-input"
                className="block text-xs font-bold text-emerald-200"
              >
                عدد فريق السلامة *
              </label>
              <input
                id="dc-safety-input"
                type="number"
                required
                min={0}
                max={5000}
                value={companyForm.safety}
                onChange={(e) =>
                  setCompanyForm((p) => ({ ...p, safety: parseSafeCount(e.target.value) }))
                }
                placeholder="عدد فريق السلامة"
                className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-950/60 border border-emerald-400/35 text-white focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="dc-notes-input"
                className="block text-xs font-bold text-slate-200"
              >
                ملاحظات (اختياري)
              </label>
              <input
                id="dc-notes-input"
                type="text"
                value={companyForm.notes}
                onChange={(e) => setCompanyForm((p) => ({ ...p, notes: e.target.value }))}
                placeholder="ملاحظات إضافية..."
                className="w-full px-3 py-2 text-xs rounded-xl bg-slate-950/60 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316]"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={savingCompany}
                className="flex-1 px-4 py-2 text-xs font-bold text-white bg-[#f97316] hover:bg-[#ea580c] rounded-xl disabled:opacity-60 cursor-pointer transition-colors h-[34px] whitespace-nowrap"
              >
                {savingCompany
                  ? 'جاري الحفظ...'
                  : editingCompanyCount
                    ? 'حفظ التعديل'
                    : 'حفظ عدد الشركة'}
              </button>
              {editingCompanyCount && (
                <button
                  type="button"
                  onClick={handleCancelEditCompanyCount}
                  className="px-2.5 py-2 text-xs font-bold text-slate-200 bg-white/10 hover:bg-white/20 rounded-xl h-[34px] cursor-pointer"
                  aria-label="إلغاء التعديل"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </form>

          {dateCompanyCounts.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-300 border border-dashed border-white/15 rounded-xl bg-slate-950/30">
              لم يتم تسجيل أي شركة في يوم {selectedDate} بعد (الأرقام مستقلة لكل يوم).
            </div>
          ) : (
            <div className="space-y-4">
              {companyTotalsSummary.some((s) => s.entries > 1) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                  {companyTotalsSummary.map((item) => (
                    <div
                      key={item.company}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-slate-950/45 border border-white/10 text-xs"
                    >
                      <div className="font-bold text-white truncate">
                        {item.company}
                        <span className="text-[10px] font-normal text-slate-400 mr-1.5">
                          ({item.entries} {item.entries === 1 ? 'سجل' : 'سجلات'})
                        </span>
                      </div>
                      <div className="font-mono tabular-nums whitespace-nowrap flex items-center gap-2">
                        <span className="font-bold text-amber-300">{item.total}</span>
                        <span className="text-emerald-300">سلامة: {item.safety}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto border-t border-white/15 pt-3">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-950/60 text-slate-200 font-bold border-b border-white/15">
                    <tr>
                      <th className="py-2.5 px-3">الشركة / المقاول</th>
                      <th className="py-2.5 px-3 text-center">عدد العمال</th>
                      <th className="py-2.5 px-3 text-center">فريق السلامة</th>
                      <th className="py-2.5 px-3 text-center">عمال التصاريح</th>
                      <th className="py-2.5 px-3 text-center">المطابقة</th>
                      <th className="py-2.5 px-3">ملاحظات</th>
                      <th className="py-2.5 px-3 text-left">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {dateCompanyCounts.map((c) => {
                      const totalVal = parseSafeCount(c.total);
                      const safetyVal = parseSafeCount(c.safety);
                      const permitWorkers = openDatePermits
                        .filter(
                          (p) =>
                            p.contractor.trim().toLowerCase() === c.company.trim().toLowerCase(),
                        )
                        .reduce((s, p) => s + parseSafeCount(p.workerCount), 0);
                      const diff = totalVal - permitWorkers;
                      const creatorLabel =
                        c.createdByName || c.createdByEmail || (c.createdBy !== 'local' ? c.createdBy : '');
                      const isEditingRow = editingCompanyCount?.id === c.id;
                      return (
                        <tr
                          key={c.id}
                          className={`transition-colors ${isEditingRow ? 'bg-amber-500/15' : 'hover:bg-white/5'}`}
                        >
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-white">{c.company}</div>
                            {creatorLabel && (
                              <div className="text-[10px] text-slate-400 truncate max-w-[180px]">
                                بواسطة: {creatorLabel}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums text-white">
                            {totalVal}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums text-emerald-300">
                            {safetyVal}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums text-sky-300">
                            {permitWorkers}
                          </td>
                          <td className="py-2.5 px-3 text-center font-bold whitespace-nowrap">
                            {diff === 0 ? (
                              <span className="text-emerald-300">متطابق</span>
                            ) : diff > 0 ? (
                              <span className="text-amber-300">بدون تصريح ({diff})</span>
                            ) : (
                              <span className="text-sky-300">زيادة بالتصاريح (+{Math.abs(diff)})</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-300">{c.notes || '—'}</td>
                          <td className="py-2.5 px-3 text-left whitespace-nowrap">
                            {perms.canEditRecord(c) ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleStartEditCompanyCount(c)}
                                  className="p-1.5 text-amber-200 hover:bg-amber-500/20 rounded-lg cursor-pointer"
                                  title="تعديل"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteCompanyCount(c)}
                                  className="p-1.5 text-red-300 hover:bg-red-500/20 rounded-lg cursor-pointer"
                                  title="حذف"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span
                                className="px-2 py-0.5 text-[10px] text-slate-300 bg-white/5 border border-white/10 rounded"
                                title="للعرض فقط — خاص بموظف آخر"
                              >
                                للعرض فقط
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-slate-950/75 border-t border-white/20 font-extrabold text-white">
                    <tr>
                      <td className="py-2.5 px-3">الإجمالي ({dateCompanyCounts.length} سجل)</td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-amber-300">
                        {companyCountsTotal}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-emerald-300">
                        {companySafetyTotal}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-sky-300">
                        {totalPermitWorkersForDate}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums">
                        {companyCountsTotal - totalPermitWorkersForDate === 0 ? (
                          <span className="text-emerald-300">متطابق</span>
                        ) : companyCountsTotal - totalPermitWorkersForDate > 0 ? (
                          <span className="text-amber-300">
                            فارق ({companyCountsTotal - totalPermitWorkersForDate})
                          </span>
                        ) : (
                          <span className="text-sky-300">
                            +{Math.abs(companyCountsTotal - totalPermitWorkersForDate)}
                          </span>
                        )}
                      </td>
                      <td colSpan={2} className="py-2.5 px-3" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {dailyTotalsAcrossDates.length > 1 && (
            <div className="pt-3 border-t border-white/10">
              <div className="text-[11px] font-bold text-slate-300 mb-2">
                إجمالي الأعداد المسجلة حسب اليوم (إجمالي كل الأيام: {allDatesWorkersTotal} عامل)
              </div>
              <div className="flex flex-wrap gap-2">
                {dailyTotalsAcrossDates.slice(0, 12).map((d) => (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => {
                      setSelectedDate(d.date);
                      setEditingCompanyCount(null);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-mono border cursor-pointer transition-colors ${
                      d.date === selectedDate
                        ? 'bg-[#f97316]/25 border-[#f97316] text-white font-bold'
                        : 'bg-slate-950/50 border-white/15 text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    {d.date}: <strong className="text-amber-300">{d.total}</strong> · سلامة:{' '}
                    <span className="text-emerald-300">{d.safety}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Main Work Locations / Permits Table */}
      <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl overflow-hidden shadow-xl">
        <div className="p-4 border-b border-white/15 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-white">
              أماكن العمل اليوم — من التصاريح
              <span className="text-xs font-mono text-slate-300 mr-2 tabular-nums">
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
                className="pr-9 pl-3 py-1.5 text-xs rounded-xl bg-slate-950/60 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316] w-56"
              />
            </div>

            {contractors.length > 0 && (
              <select
                value={contractorFilter}
                onChange={(e) => setContractorFilter(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-xl bg-slate-950/60 border border-white/20 text-white"
              >
                <option value="all">كل المقاولين</option>
                {contractors.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-1 p-1 bg-slate-950/50 border border-white/15 rounded-xl overflow-x-auto">
              {(['Open', 'Delivered', 'Closed', 'Cancelled', 'all'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                    statusFilter === st
                      ? 'bg-[#f97316] text-white'
                      : 'text-slate-300 hover:text-white'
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
            <div className="text-base font-bold text-white">
              لا توجد تصاريح عمل مسجلة ليوم {selectedDate}
            </div>
            <p className="text-xs text-slate-300 max-w-md mx-auto">
              كل يوم مستقل بذاته — تظهر هنا تصاريح يوم {selectedDate} فقط لحساب تغطية العمال تلقائياً.
            </p>
            {mode === 'permits' && (
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={openAddModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-xl hover:bg-[#ea580c] cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  إضافة تصريح
                </button>
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => void handleSeedPermits()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-white/10 border border-white/20 rounded-xl hover:bg-white/20 disabled:opacity-60 cursor-pointer"
                >
                  <Database className="w-4 h-4" />
                  {seeding ? 'جاري التحميل...' : 'تحميل 8 تصاريح تجريبية'}
                </button>
              </div>
            )}
          </div>
        ) : filteredPermits.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-300">
            لا توجد تصاريح مطابقة للفلتر الحالي.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-950/65 border-b border-white/15 font-bold text-slate-200">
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
              <tbody className="divide-y divide-white/10">
                {filteredPermits.map((p) => (
                  <tr key={p.id} className="hover:bg-white/5 transition-colors">
                    <td className="py-3 px-4 font-bold text-white whitespace-nowrap">{p.zone}</td>
                    <td className="py-3 px-4 font-mono font-semibold text-amber-300 whitespace-nowrap" dir="ltr">
                      {p.permitNo}
                    </td>
                    <td className="py-3 px-4 text-slate-200 whitespace-nowrap">{p.contractor}</td>
                    <td className="py-3 px-4 text-slate-300 whitespace-nowrap">{p.workType}</td>
                    <td className="py-3 px-4 text-slate-300 whitespace-nowrap">{p.supervisor || '—'}</td>
                    <td className="py-3 px-4 text-center font-mono font-bold tabular-nums text-white">
                      {p.workerCount}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-bold">
                      <span
                        className={
                          p.status === 'Open'
                            ? 'text-emerald-300'
                            : p.status === 'Closed'
                              ? 'text-slate-300'
                              : 'text-red-300'
                        }
                      >
                        {PERMIT_STATUS_LABELS[p.status]}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-left whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        {perms.canEditRecord(p) ? (
                          <>
                            {p.status === 'Open' ? (
                              <button
                                type="button"
                                onClick={() => void handleStatusChange(p, 'Closed')}
                                className="px-2 py-1 text-[11px] font-bold text-slate-200 border border-white/20 rounded-lg hover:bg-white/10 cursor-pointer"
                              >
                                إغلاق
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleStatusChange(p, 'Open')}
                                className="px-2 py-1 text-[11px] font-bold text-emerald-300 border border-emerald-400/40 rounded-lg hover:bg-emerald-500/15 cursor-pointer"
                              >
                                فتح
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              className="p-1.5 text-slate-200 hover:bg-white/10 rounded-lg cursor-pointer"
                              title="تعديل"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(p)}
                              className="p-1.5 text-red-300 hover:bg-red-500/20 rounded-lg cursor-pointer"
                              title="حذف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <span
                            className="px-2 py-1 text-[10px] text-slate-300 bg-white/5 border border-white/10 rounded-lg whitespace-nowrap"
                            title="للعرض فقط — خاص بموظف آخر"
                          >
                            للعرض فقط
                          </span>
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

      {/* Breakdown by Zone & Contractor */}
      {openDatePermits.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 shadow-lg">
            <h3 className="text-sm font-extrabold text-white mb-3">توزيع العمال حسب المنطقة</h3>
            <div className="divide-y divide-white/10">
              {zoneSummary.map(([zone, stat]) => (
                <div key={zone} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                  <div className="font-semibold text-white">{zone}</div>
                  <div className="text-slate-300 font-mono tabular-nums">
                    {stat.permits} تصريح · <strong className="text-amber-300">{stat.workers} عامل</strong>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 shadow-lg">
            <h3 className="text-sm font-extrabold text-white mb-3">توزيع العمال حسب المقاول</h3>
            <div className="divide-y divide-white/10">
              {contractorSummary.map(([contractor, stat]) => (
                <div key={contractor} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                  <div className="font-semibold text-white">{contractor}</div>
                  <div className="text-slate-300 font-mono tabular-nums">
                    {stat.permits} تصريح · <strong className="text-amber-300">{stat.workers} عامل</strong>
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
