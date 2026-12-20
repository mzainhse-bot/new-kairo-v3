import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ACCIDENT_CLASSES,
  EMP_VIOLATION_ACTIONS,
  FIRST_AID_ACTIONS,
  INJURY_NATURES,
  INSPECTION_MODULE_IDS,
  NCW_CHECKLIST_ITEMS,
  PORTAL_MODULES,
  PORTAL_STATUS_LABELS,
  SAFETY_COLOR_CODES,
  SCAFFOLD_LOADS,
  SCAFFOLD_TYPES,
  SEVERITY_LABELS,
  type MomActionItem,
  type Permit,
  type PortalEntry,
  type PortalEntryStatus,
  type PortalModuleId,
  type PortalSeverity,
  type SafetyColorCode,
  type Worker,
} from '../types';
import { deletePortalEntry, savePortalEntry, type PortalEntryInput } from '../lib/hseService';
import { getTodayIso } from '../lib/validation';
import { RmedLogo } from './RmedLogo';

interface PortalModuleViewProps {
  moduleId: PortalModuleId;
  entries: PortalEntry[];
  workers: Worker[];
  permits?: Permit[];
  globalSearch: string;
  onOpenProfile: (code: string) => void;
  onRefresh: () => Promise<void>;
}

function addDaysIso(baseDate: string, days: number): string {
  const d = new Date(`${baseDate || getTodayIso()}T00:00:00`);
  if (Number.isNaN(d.getTime())) return getTodayIso();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysUntil(dateStr?: string): number | null {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date(`${getTodayIso()}T00:00:00`);
  return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function safeParseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function PortalModuleView({
  moduleId,
  entries,
  workers,
  permits = [],
  globalSearch,
  onOpenProfile,
  onRefresh,
}: PortalModuleViewProps) {
  const meta = PORTAL_MODULES[moduleId];
  const isInspection = INSPECTION_MODULE_IDS.includes(moduleId);

  const [localSearch, setLocalSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PortalEntryStatus>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PortalEntry | null>(null);
  const [printingNcw, setPrintingNcw] = useState<PortalEntry | null>(null);
  const [qrScaffold, setQrScaffold] = useState<PortalEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState<PortalEntryInput>({
    module: moduleId,
    title: '',
    reference: '',
    location: '',
    contractor: '',
    owner: '',
    workerCode: '',
    workerName: '',
    status: meta.defaultStatus,
    severity: 'Medium',
    quantity: 1,
    date: getTodayIso(),
    notes: '',
    dueDate: '',
    closeDate: '',
    closedByCompany: '',
    colorCode: '',
    itemCode: '',
    serial: '',
    calExpiry: '',
    operator: '',
    directCause: '',
    rootCause: '',
    correctiveAction: '',
    preventiveAction: '',
    bodyPart: '',
    injuryNature: '',
    classification: '',
    warningNo: 'إنذار #1',
    amount: 0,
    attendance: 0,
    hours: 0,
    subType: '',
    extraJson: '',
  });

  // Extra structured states for specialized modules
  const [accClasses, setAccClasses] = useState<string[]>([]);
  const [ncwChecks, setNcwChecks] = useState<string[]>([]);
  const [momItems, setMomItems] = useState<MomActionItem[]>([]);
  const [newMomDesc, setNewMomDesc] = useState('');
  const [newMomResp, setNewMomResp] = useState('');
  const [newMomComp, setNewMomComp] = useState('');
  const [newMomDue, setNewMomDue] = useState(addDaysIso(getTodayIso(), 7));

  const moduleEntries = useMemo(() => entries.filter((e) => e.module === moduleId), [entries, moduleId]);

  const activePermitZones = useMemo(
    () =>
      new Set(
        permits
          .filter((p) => p.status === 'Open' || p.status === 'Delivered')
          .map((p) => p.zone.trim().toLowerCase()),
      ),
    [permits],
  );

  const filtered = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    return moduleEntries.filter((e) => {
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        (e.reference || '').toLowerCase().includes(q) ||
        (e.itemCode || '').toLowerCase().includes(q) ||
        (e.serial || '').toLowerCase().includes(q) ||
        (e.location || '').toLowerCase().includes(q) ||
        (e.contractor || '').toLowerCase().includes(q) ||
        (e.owner || '').toLowerCase().includes(q) ||
        (e.workerCode || '').toLowerCase().includes(q) ||
        (e.workerName || '').toLowerCase().includes(q)
      );
    });
  }, [moduleEntries, statusFilter, localSearch, globalSearch]);

  // Module KPI summaries
  const kpis = useMemo(() => {
    const total = moduleEntries.length;
    const closed = moduleEntries.filter((e) => e.status === 'Closed' || e.status === 'Pass').length;
    const open = moduleEntries.filter((e) => e.status === 'Open' || e.status === 'InProgress').length;
    const fail = moduleEntries.filter((e) => e.status === 'Fail').length;
    const closePct = total > 0 ? Math.round((closed / total) * 100) : 0;
    const totalFines = moduleEntries.reduce((s, e) => s + (e.amount || 0), 0);
    const totalAttendance = moduleEntries.reduce((s, e) => s + (e.attendance || e.quantity || 0), 0);
    const totalHours =
      moduleId === 'weekly'
        ? Math.round(moduleEntries.reduce((s, e) => s + (e.hours || (e.attendance || e.quantity || 0) * 0.5), 0) * 10) / 10
        : Math.round(moduleEntries.reduce((s, e) => s + (e.hours || 0), 0) * 10) / 10;
    const expiringSoon = moduleEntries.filter((e) => {
      const d = daysUntil(e.calExpiry);
      return d !== null && d <= 30;
    }).length;
    const overdue = moduleEntries.filter((e) => {
      if (e.status === 'Closed' || e.status === 'Pass') return false;
      const d = daysUntil(e.dueDate);
      return d !== null && d < 0;
    }).length;

    return { total, closed, open, fail, closePct, totalFines, totalAttendance, totalHours, expiringSoon, overdue };
  }, [moduleEntries, moduleId]);

  const repeatOffenders = useMemo(() => {
    if (moduleId !== 'employee_violation') return [];
    const map = new Map<string, { name: string; code: string; count: number; lastAction: string }>();
    for (const e of moduleEntries) {
      const key = e.workerCode || e.workerName || '';
      if (!key) continue;
      const prev = map.get(key) || { name: e.workerName || key, code: e.workerCode || '', count: 0, lastAction: '' };
      prev.count += 1;
      prev.lastAction = e.subType || e.warningNo || '';
      map.set(key, prev);
    }
    return Array.from(map.values())
      .filter((r) => r.count >= 2)
      .sort((a, b) => b.count - a.count);
  }, [moduleEntries, moduleId]);

  const generateRef = () => {
    const prefix = meta.codePrefix || 'REF';
    const year = getTodayIso().slice(0, 4);
    return `${prefix}-${year}-${String(moduleEntries.length + 1).padStart(3, '0')}`;
  };

  const openAdd = () => {
    setEditing(null);
    setAccClasses([]);
    setNcwChecks([]);
    setMomItems([]);
    setForm({
      module: moduleId,
      title: '',
      reference: generateRef(),
      location: '',
      contractor: '',
      owner: '',
      workerCode: '',
      workerName: '',
      status: meta.defaultStatus,
      severity: moduleId === 'accident' ? 'High' : 'Medium',
      quantity: 1,
      date: getTodayIso(),
      notes: '',
      dueDate: moduleId === 'ncr' ? addDaysIso(getTodayIso(), 7) : '',
      closeDate: '',
      closedByCompany: '',
      colorCode: isInspection ? 'Green' : '',
      itemCode: isInspection ? `${meta.codePrefix || 'EQ'}-${String(moduleEntries.length + 1).padStart(3, '0')}` : '',
      serial: '',
      calExpiry: '',
      operator: '',
      directCause: '',
      rootCause: '',
      correctiveAction: '',
      preventiveAction: '',
      bodyPart: '',
      injuryNature: INJURY_NATURES[0],
      classification: moduleId === 'ncr' ? 'Simple' : moduleId === 'observation' ? 'Unsafe Condition' : '',
      warningNo: 'إنذار #1',
      amount: 0,
      attendance: 10,
      hours: moduleId === 'weekly' ? 5 : 0,
      subType:
        moduleId === 'scaffolds'
          ? SCAFFOLD_TYPES[0]
          : moduleId === 'employee_violation'
            ? EMP_VIOLATION_ACTIONS[0]
            : moduleId === 'first_aid'
              ? FIRST_AID_ACTIONS[0]
              : '',
      extraJson: '',
    });
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (entry: PortalEntry) => {
    setEditing(entry);
    const parsedExtra = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
    setAccClasses(Array.isArray(parsedExtra.accClasses) ? (parsedExtra.accClasses as string[]) : []);
    setNcwChecks(Array.isArray(parsedExtra.ncwChecks) ? (parsedExtra.ncwChecks as string[]) : []);
    setMomItems(Array.isArray(parsedExtra.momItems) ? (parsedExtra.momItems as MomActionItem[]) : []);
    setForm({
      module: moduleId,
      title: entry.title,
      reference: entry.reference || '',
      location: entry.location || '',
      contractor: entry.contractor || '',
      owner: entry.owner || '',
      workerCode: entry.workerCode || '',
      workerName: entry.workerName || '',
      status: entry.status,
      severity: entry.severity,
      quantity: entry.quantity,
      date: entry.date,
      notes: entry.notes || '',
      dueDate: entry.dueDate || '',
      closeDate: entry.closeDate || '',
      closedByCompany: entry.closedByCompany || '',
      colorCode: entry.colorCode || '',
      itemCode: entry.itemCode || '',
      serial: entry.serial || '',
      calExpiry: entry.calExpiry || '',
      operator: entry.operator || '',
      directCause: entry.directCause || '',
      rootCause: entry.rootCause || '',
      correctiveAction: entry.correctiveAction || '',
      preventiveAction: entry.preventiveAction || '',
      bodyPart: entry.bodyPart || '',
      injuryNature: entry.injuryNature || '',
      classification: entry.classification || '',
      warningNo: entry.warningNo || 'إنذار #1',
      amount: entry.amount || 0,
      attendance: entry.attendance || entry.quantity || 0,
      hours: entry.hours || 0,
      subType: entry.subType || '',
      extraJson: entry.extraJson || '',
    });
    setError(null);
    setModalOpen(true);
  };

  const handleWorkerSelect = (selectedCode: string) => {
    const found = workers.find((w) => w.code === selectedCode);
    setForm((p) => ({
      ...p,
      workerCode: selectedCode,
      workerName: found ? found.name : '',
      contractor: found && !p.contractor ? found.company || '' : p.contractor,
    }));
  };

  const handleStatusSelect = (nextStatus: PortalEntryStatus) => {
    setForm((p) => ({
      ...p,
      status: nextStatus,
      // Auto-lock Red color code when rejected/fail in inspection modules
      colorCode: isInspection && nextStatus === 'Fail' ? 'Red' : p.colorCode,
      closeDate: nextStatus === 'Closed' && !p.closeDate ? getTodayIso() : p.closeDate,
    }));
  };

  const handleAddMomItem = () => {
    if (!newMomDesc.trim()) return;
    const item: MomActionItem = {
      id: `a-${Date.now()}`,
      desc: newMomDesc.trim(),
      responsible: newMomResp.trim(),
      company: newMomComp.trim(),
      priority: 'Medium',
      dueDate: newMomDue,
      status: 'Open',
    };
    setMomItems((prev) => [...prev, item]);
    setNewMomDesc('');
    setNewMomResp('');
    setNewMomComp('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) {
      setError('العنوان / الوصف مطلوب.');
      return;
    }
    setSaving(true);
    setError(null);

    let extraObj: Record<string, unknown> = {};
    if (moduleId === 'accident') extraObj = { accClasses };
    if (moduleId === 'employee_violation') extraObj = { ncwChecks };
    if (moduleId === 'minutes') extraObj = { momItems };

    const computedQty =
      moduleId === 'minutes' && momItems.length > 0
        ? momItems.length
        : moduleId === 'weekly'
          ? form.attendance || form.quantity
          : form.quantity;

    const computedHours =
      moduleId === 'weekly'
        ? Math.round((form.attendance || 0) * 0.5 * 10) / 10
        : form.hours;

    const lockedColor: SafetyColorCode =
      isInspection && form.status === 'Fail' ? 'Red' : form.colorCode || '';

    try {
      await savePortalEntry(
        {
          ...form,
          module: moduleId,
          quantity: computedQty,
          hours: computedHours,
          colorCode: lockedColor,
          extraJson: Object.keys(extraObj).length > 0 ? JSON.stringify(extraObj) : form.extraJson || '',
        },
        editing?.id,
      );
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ السجل.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entry: PortalEntry) => {
    if (!window.confirm(`هل تريد حذف "${entry.title}"؟`)) return;
    try {
      await deletePortalEntry(entry.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حذف السجل.');
    }
  };

  const handleExportCsv = () => {
    const header = 'Ref,Title,WorkerCode,WorkerName,Location,Contractor,Owner,Date,DueDate,Status,Severity,Color,Amount,Qty,Notes';
    const rows = filtered.map((e) =>
      [
        e.reference || '',
        e.title,
        e.workerCode || '',
        e.workerName || '',
        e.location || '',
        e.contractor || '',
        e.owner || '',
        e.date,
        e.dueDate || '',
        PORTAL_STATUS_LABELS[e.status],
        SEVERITY_LABELS[e.severity],
        e.colorCode || '',
        e.amount || 0,
        e.quantity,
        e.notes || '',
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(','),
    );
    const csv = `\uFEFF${header}\n${rows.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rmed-${moduleId}-${getTodayIso()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="no-print flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#0f223d] flex flex-wrap items-center gap-2">
            <span>{meta.titleAr}</span>
            <span className="text-[#f97316] text-base font-bold">· {meta.titleEn}</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">{meta.description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#0f223d] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#0f223d] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            طباعة
          </button>
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            إضافة سجل جديد
          </button>
        </div>
      </div>

      {/* KPI Strip tailored per module */}
      <section className="no-print grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">إجمالي السجلات</div>
          <div className="text-2xl font-extrabold font-mono text-[#0f223d] mt-1">{kpis.total}</div>
        </div>

        {moduleId === 'weekly' ? (
          <>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">إجمالي الحضور</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-700 mt-1">{kpis.totalAttendance}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">إجمالي الساعات (×0.5)</div>
              <div className="text-2xl font-extrabold font-mono text-[#f97316] mt-1">{kpis.totalHours} س</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">معدل الحضور / جلسة</div>
              <div className="text-2xl font-extrabold font-mono text-[#0f223d] mt-1">
                {kpis.total > 0 ? Math.round(kpis.totalAttendance / kpis.total) : 0}
              </div>
            </div>
          </>
        ) : moduleId === 'contractor_violation' ? (
          <>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">إجمالي الغرامات (ج.م)</div>
              <div className="text-2xl font-extrabold font-mono text-red-700 mt-1">
                {kpis.totalFines.toLocaleString()}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">مفتوح</div>
              <div className="text-2xl font-extrabold font-mono text-amber-700 mt-1">{kpis.open}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">نسبة الإغلاق</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-700 mt-1">{kpis.closePct}%</div>
            </div>
          </>
        ) : isInspection ? (
          <>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">مطابق / سليم</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-700 mt-1">{kpis.closed}</div>
            </div>
            <div className={`rounded-xl p-4 border ${kpis.fail > 0 ? 'bg-red-50 border-red-200' : 'bg-white border-slate-200'}`}>
              <div className="text-xs font-semibold text-slate-600">مرفوض (أحمر)</div>
              <div className="text-2xl font-extrabold font-mono text-red-700 mt-1">{kpis.fail}</div>
            </div>
            <div className={`rounded-xl p-4 border ${kpis.expiringSoon > 0 ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
              <div className="text-xs font-semibold text-slate-600">معايرة ≤ 30 يوم</div>
              <div className="text-2xl font-extrabold font-mono text-amber-800 mt-1">{kpis.expiringSoon}</div>
            </div>
          </>
        ) : (
          <>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">مفتوح / جاري</div>
              <div className="text-2xl font-extrabold font-mono text-amber-700 mt-1">{kpis.open}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-500">نسبة الإغلاق</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-700 mt-1">{kpis.closePct}%</div>
            </div>
            <div className={`rounded-xl p-4 border ${kpis.overdue > 0 ? 'bg-red-50 border-red-200' : 'bg-white border-slate-200'}`}>
              <div className="text-xs font-semibold text-slate-600">متأخر عن الموعد</div>
              <div className="text-2xl font-extrabold font-mono text-red-700 mt-1">{kpis.overdue}</div>
            </div>
          </>
        )}
      </section>

      {error && (
        <div className="no-print px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      {/* Repeat offenders strip for employee_violation */}
      {moduleId === 'employee_violation' && repeatOffenders.length > 0 && (
        <section className="no-print bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-extrabold text-amber-900">
            <AlertTriangle className="w-4 h-4" />
            <span>تكرار المخالفات (Repeat Offenders)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {repeatOffenders.map((r) => (
              <span key={r.code || r.name} className="px-3 py-1 bg-white border border-amber-300 rounded-lg text-xs font-bold text-[#0f223d]">
                {r.name} {r.code ? `(${r.code})` : ''} — <span className="text-red-700">{r.count} مخالفات</span>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Main Data Table */}
      <section className="no-print bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="بحث بالعنوان، الكود، الموقع، المقاول، العامل..."
              className="w-full pr-9 pl-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | PortalEntryStatus)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
          >
            <option value="all">كل الحالات</option>
            {(Object.keys(PORTAL_STATUS_LABELS) as PortalEntryStatus[]).map((st) => (
              <option key={st} value={st}>
                {PORTAL_STATUS_LABELS[st]}
              </option>
            ))}
          </select>
        </div>

        {moduleEntries.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className="text-sm font-bold text-[#0f223d]">لا توجد سجلات في هذا القسم بعد</div>
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0f223d] rounded-lg hover:bg-[#0a1f3a] cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              إضافة أول سجل
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">لا توجد نتائج مطابقة للبحث.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                <tr>
                  <th className="py-3 px-4">العنوان والمرجع</th>
                  <th className="py-3 px-4">ربط بعامل (QR)</th>
                  <th className="py-3 px-4">الموقع / المقاول</th>
                  <th className="py-3 px-4">التفاصيل الخاصة</th>
                  <th className="py-3 px-4">التاريخ</th>
                  <th className="py-3 px-4">الأهمية</th>
                  <th className="py-3 px-4">الحالة</th>
                  <th className="py-3 px-4 text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => {
                  const hasActivePermit =
                    moduleId === 'accident' &&
                    item.location &&
                    activePermitZones.has(item.location.trim().toLowerCase());
                  const expDays = isInspection ? daysUntil(item.calExpiry) : null;
                  const dueDays = moduleId === 'ncr' && item.status !== 'Closed' ? daysUntil(item.dueDate) : null;
                  const swatch = SAFETY_COLOR_CODES.find((c) => c.value === item.colorCode)?.swatch;

                  return (
                    <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{item.title}</div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 mt-0.5">
                          {item.reference && <span className="font-mono" dir="ltr">{item.reference}</span>}
                          {item.itemCode && <span className="font-mono text-[#0f223d] font-bold" dir="ltr">{item.itemCode}</span>}
                          {hasActivePermit && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                              تصريح نشط بالموقع
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {item.workerCode ? (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(item.workerCode!)}
                            className="inline-flex items-center gap-1.5 text-right px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-[#f5ecd0] text-[#0f223d] transition-colors cursor-pointer"
                          >
                            <QrCode className="w-3.5 h-3.5 text-[#f97316] shrink-0" />
                            <span>
                              <span className="block text-xs font-bold leading-tight">
                                {item.workerName || item.workerCode}
                              </span>
                              <span className="block text-[10px] font-mono text-slate-600" dir="ltr">
                                {item.workerCode}
                              </span>
                            </span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-xs text-slate-700">
                        <div className="font-semibold">{item.location || '—'}</div>
                        {item.contractor && <div className="text-slate-500">{item.contractor}</div>}
                      </td>

                      <td className="py-3 px-4 text-xs text-slate-700">
                        {isInspection && (
                          <div className="flex flex-col gap-1">
                            {item.colorCode && (
                              <span className="inline-flex items-center gap-1 font-bold">
                                <span className={`w-3 h-3 rounded-full border ${swatch}`} />
                                {item.colorCode}
                              </span>
                            )}
                            {item.calExpiry && (
                              <span className={`font-mono text-[11px] ${expDays !== null && expDays <= 30 ? 'text-red-700 font-bold' : 'text-slate-500'}`} dir="ltr">
                                معايرة: {item.calExpiry}
                              </span>
                            )}
                          </div>
                        )}
                        {moduleId === 'contractor_violation' && (
                          <span className="font-mono font-bold text-red-700">{(item.amount || 0).toLocaleString()} ج.م</span>
                        )}
                        {moduleId === 'weekly' && (
                          <span className="font-mono font-bold text-[#0f223d]">
                            {item.attendance || item.quantity} حضور · {item.hours || (item.attendance || item.quantity) * 0.5} س
                          </span>
                        )}
                        {moduleId === 'ncr' && (
                          <div className="space-y-0.5">
                            <span className={`font-bold ${item.classification === 'Critical' ? 'text-red-700' : 'text-slate-600'}`}>
                              {item.classification === 'Critical' ? 'حرج (Critical)' : 'بسيط (Simple)'}
                            </span>
                            {item.dueDate && (
                              <div className={`font-mono text-[11px] ${dueDays !== null && dueDays < 0 ? 'text-red-700 font-bold' : 'text-slate-500'}`} dir="ltr">
                                استحقاق: {item.dueDate}
                                {dueDays !== null && dueDays < 0 ? ` (متأخر ${Math.abs(dueDays)}ي)` : ''}
                              </div>
                            )}
                          </div>
                        )}
                        {moduleId === 'employee_violation' && (
                          <div>
                            <div className="font-bold text-red-700">{item.subType || 'إنذار كتابي'}</div>
                            <div className="text-[11px] text-slate-500">{item.warningNo}</div>
                          </div>
                        )}
                        {moduleId === 'scaffolds' && (
                          <div>{item.subType} · {item.classification}</div>
                        )}
                        {moduleId === 'observation' && <div>{item.classification || '—'}</div>}
                        {moduleId === 'accident' && <div>{item.injuryNature} · {item.bodyPart}</div>}
                        {moduleId === 'first_aid' && <div>{item.subType || item.injuryNature || '—'}</div>}
                        {moduleId === 'minutes' && <div>{item.quantity} بنود عمل</div>}
                      </td>

                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap" dir="ltr">
                        {item.date || '—'}
                      </td>

                      <td className="py-3 px-4 text-xs font-semibold whitespace-nowrap">
                        <span
                          className={
                            item.severity === 'Critical' || item.severity === 'High'
                              ? 'text-red-700'
                              : item.severity === 'Medium'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                          }
                        >
                          {SEVERITY_LABELS[item.severity]}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-xs font-bold whitespace-nowrap">
                        <span
                          className={
                            item.status === 'Pass' || item.status === 'Closed'
                              ? 'text-emerald-700'
                              : item.status === 'Fail'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }
                        >
                          {PORTAL_STATUS_LABELS[item.status]}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          {moduleId === 'employee_violation' && (
                            <button
                              type="button"
                              onClick={() => setPrintingNcw(item)}
                              className="p-1.5 text-[#0f223d] hover:bg-slate-100 rounded cursor-pointer"
                              title="طباعة نموذج NCW"
                            >
                              <Printer className="w-4 h-4" />
                            </button>
                          )}
                          {moduleId === 'scaffolds' && (
                            <button
                              type="button"
                              onClick={() => setQrScaffold(item)}
                              className="p-1.5 text-[#f97316] hover:bg-orange-50 rounded cursor-pointer"
                              title="عرض QR السقالة"
                            >
                              <QrCode className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-red-700 hover:bg-red-50 rounded cursor-pointer"
                            title="حذف"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Scaffold QR Modal */}
      {qrScaffold && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4" onClick={() => setQrScaffold(null)}>
          <div className="bg-white rounded-xl p-6 max-w-xs w-full text-center space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-[#0f223d]">{qrScaffold.reference || qrScaffold.title}</h3>
            <p className="text-xs text-slate-600">{qrScaffold.location} · {qrScaffold.subType} · {qrScaffold.classification}</p>
            <div className="flex justify-center p-3 border border-slate-200 rounded-lg">
              <QRCodeSVG
                value={`RMED-SCAFFOLD:${qrScaffold.reference || qrScaffold.id}|${qrScaffold.location}|${qrScaffold.status}`}
                size={150}
                level="M"
              />
            </div>
            <button
              type="button"
              onClick={() => setQrScaffold(null)}
              className="w-full py-2 text-xs font-bold bg-[#0f223d] text-white rounded-lg cursor-pointer"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}

      {/* Printable A4 NCW Form (F-P-SF-01-07) */}
      {printingNcw && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4 overflow-y-auto" onClick={() => setPrintingNcw(null)}>
          <div className="bg-white rounded-xl max-w-3xl w-full p-6 space-y-4 my-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b-2 border-[#0f223d] pb-3">
              <RmedLogo variant="light" showSubtext />
              <div className="text-center">
                <div className="text-base font-extrabold text-[#0f223d]">إشعار مخالفة سلامة عامل (NCW)</div>
                <div className="text-[11px] font-mono text-slate-500">Form: F-P-SF-01-07 · {printingNcw.reference}</div>
              </div>
              <div className="no-print flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 text-xs font-bold text-white bg-[#0f223d] rounded-lg cursor-pointer"
                >
                  طباعة A4
                </button>
                <button type="button" onClick={() => setPrintingNcw(null)} className="p-1.5 text-slate-500 hover:bg-slate-100 rounded cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs border border-slate-300 rounded-lg p-3">
              <div><strong>العامل:</strong> {printingNcw.workerName || '—'}</div>
              <div><strong>الكود:</strong> <span className="font-mono">{printingNcw.workerCode || '—'}</span></div>
              <div><strong>الشركة:</strong> {printingNcw.contractor || '—'}</div>
              <div><strong>المكان:</strong> {printingNcw.location || '—'}</div>
              <div><strong>التاريخ:</strong> <span className="font-mono">{printingNcw.date}</span></div>
              <div><strong>الإجراء:</strong> {printingNcw.subType || '—'} ({printingNcw.warningNo})</div>
            </div>

            <div className="text-xs border border-slate-300 rounded-lg p-3">
              <strong>وصف المخالفة:</strong> {printingNcw.title}
              {printingNcw.notes && <div className="mt-1 text-slate-600">{printingNcw.notes}</div>}
            </div>

            <div className="border border-slate-300 rounded-lg overflow-hidden">
              <div className="bg-slate-100 px-3 py-2 text-xs font-bold text-[#0f223d]">
                قائمة بنود المخالفات (NCW Checklist — 11 Items)
              </div>
              <div className="divide-y divide-slate-200 text-xs">
                {NCW_CHECKLIST_ITEMS.map((ci) => {
                  const parsed = safeParseJson<{ ncwChecks?: string[] }>(printingNcw.extraJson, {});
                  const checked = (parsed.ncwChecks || []).includes(ci.key);
                  return (
                    <div key={ci.key} className={`px-3 py-1.5 flex items-center justify-between gap-2 ${checked ? 'bg-red-50 font-bold' : ''}`}>
                      <span>{checked ? '☑' : '☐'} {ci.ar}</span>
                      <span className="text-[10px] text-slate-500" dir="ltr">{ci.en}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4 pt-6 text-center text-xs font-bold text-slate-700">
              <div className="border-t border-slate-400 pt-2">توقيع العامل</div>
              <div className="border-t border-slate-400 pt-2">مسؤول السلامة (HSE)</div>
              <div className="border-t border-slate-400 pt-2">مدير المشروع</div>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4" onClick={() => setModalOpen(false)}>
          <div
            className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h2 className="text-lg font-bold text-[#0f223d]">
                {editing ? 'تعديل السجل' : `إضافة سجل — ${meta.titleAr}`}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">العنوان / الوصف *</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                  placeholder={meta.placeholder}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                />
              </div>

              {/* Worker selector linking to QR */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                <label className="block text-xs font-bold text-[#0f223d]">
                  ربط بعامل (اختياري — يظهر تلقائياً على كود الـ QR الخاص به)
                </label>
                <select
                  value={form.workerCode || ''}
                  onChange={(e) => handleWorkerSelect(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">بدون ربط بعامل محدد</option>
                  {workers.map((w) => (
                    <option key={w.code} value={w.code}>
                      {w.name} ({w.code}) — {w.job}
                    </option>
                  ))}
                </select>
              </div>

              {/* Core Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">رقم مرجعي</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={form.reference}
                    onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">التاريخ *</label>
                  <input
                    type="date"
                    required
                    value={form.date}
                    onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">الموقع / Zone</label>
                  <input
                    type="text"
                    value={form.location}
                    onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))}
                    placeholder="Zone 08 / B11"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">الشركة / المقاول</label>
                  <input
                    type="text"
                    value={form.contractor}
                    onChange={(e) => setForm((p) => ({ ...p, contractor: e.target.value }))}
                    placeholder="السلام / المغربل"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">المسؤول / المُبلّغ / الفاحص</label>
                  <input
                    type="text"
                    value={form.owner}
                    onChange={(e) => setForm((p) => ({ ...p, owner: e.target.value }))}
                    placeholder="اسم المسؤول"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">الحالة</label>
                  <select
                    value={form.status}
                    onChange={(e) => handleStatusSelect(e.target.value as PortalEntryStatus)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {(Object.keys(PORTAL_STATUS_LABELS) as PortalEntryStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {PORTAL_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">الأهمية</label>
                  <select
                    value={form.severity}
                    onChange={(e) => setForm((p) => ({ ...p, severity: e.target.value as PortalSeverity }))}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {(Object.keys(SEVERITY_LABELS) as PortalSeverity[]).map((sv) => (
                      <option key={sv} value={sv}>
                        {SEVERITY_LABELS[sv]}
                      </option>
                    ))}
                  </select>
                </div>

                {moduleId === 'weekly' ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      عدد الحضور (الساعات = {((form.attendance || 0) * 0.5).toFixed(1)} س)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      value={form.attendance || 0}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          attendance: Number(e.target.value),
                          quantity: Number(e.target.value),
                          hours: Number(e.target.value) * 0.5,
                        }))
                      }
                      className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">{meta.quantityLabel}</label>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={form.quantity}
                      onChange={(e) => setForm((p) => ({ ...p, quantity: Number(e.target.value) }))}
                      className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                )}
              </div>

              {/* Module-Specific Legacy Fields */}
              {moduleId === 'ncr' && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">تصنيف الـ NCR</label>
                      <select
                        value={form.classification || 'Simple'}
                        onChange={(e) => setForm((p) => ({ ...p, classification: e.target.value }))}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="Simple">بسيط (Simple)</option>
                        <option value="Critical">حرج (Critical)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">تاريخ الاستحقاق (Due Date)</label>
                      <input
                        type="date"
                        value={form.dueDate || ''}
                        onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[1, 3, 7, 14].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, dueDate: addDaysIso(p.date, d) }))}
                        className="px-2.5 py-1 text-[11px] font-bold bg-white border border-slate-300 rounded hover:border-[#f97316] cursor-pointer"
                      >
                        +{d} يوم
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {moduleId === 'contractor_violation' && (
                <div className="p-4 bg-red-50/50 border border-red-200 rounded-lg">
                  <label className="block text-xs font-bold text-red-900 mb-1.5">قيمة الغرامة المالية (ج.م)</label>
                  <input
                    type="number"
                    min={0}
                    max={10000000}
                    value={form.amount || 0}
                    onChange={(e) => setForm((p) => ({ ...p, amount: Number(e.target.value) }))}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-red-300 rounded-lg bg-white"
                  />
                </div>
              )}

              {moduleId === 'observation' && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <select
                    value={form.classification || 'Unsafe Condition'}
                    onChange={(e) => setForm((p) => ({ ...p, classification: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Unsafe Condition">ظرف غير آمن (Unsafe Condition)</option>
                    <option value="Unsafe Act">تصرف غير آمن (Unsafe Act)</option>
                    <option value="Positive">ملاحظة إيجابية (Positive)</option>
                  </select>
                  <input
                    type="text"
                    value={form.correctiveAction || ''}
                    onChange={(e) => setForm((p) => ({ ...p, correctiveAction: e.target.value }))}
                    placeholder="الإجراء التصحيحي المقترح"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              )}

              {(moduleId === 'accident' || moduleId === 'near_miss') && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  {moduleId === 'accident' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <select
                        value={form.injuryNature || ''}
                        onChange={(e) => setForm((p) => ({ ...p, injuryNature: e.target.value }))}
                        className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        {INJURY_NATURES.map((n) => (
                          <option key={n} value={n}>{n}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={form.bodyPart || ''}
                        onChange={(e) => setForm((p) => ({ ...p, bodyPart: e.target.value }))}
                        placeholder="الجزء المصاب (مثال: اليد اليمنى)"
                        className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      />
                      <div className="sm:col-span-2 flex flex-wrap gap-3">
                        {ACCIDENT_CLASSES.map((c) => {
                          const on = accClasses.includes(c);
                          return (
                            <label key={c} className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                              <input
                                type="checkbox"
                                checked={on}
                                onChange={() =>
                                  setAccClasses((prev) =>
                                    on ? prev.filter((x) => x !== c) : [...prev, c],
                                  )
                                }
                              />
                              {c}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <input
                    type="text"
                    value={form.directCause || ''}
                    onChange={(e) => setForm((p) => ({ ...p, directCause: e.target.value }))}
                    placeholder="السبب المباشر (Direct Cause)"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="text"
                    value={form.rootCause || ''}
                    onChange={(e) => setForm((p) => ({ ...p, rootCause: e.target.value }))}
                    placeholder="السبب الجذري (Root Cause)"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="text"
                    value={form.correctiveAction || ''}
                    onChange={(e) => setForm((p) => ({ ...p, correctiveAction: e.target.value }))}
                    placeholder="الإجراء التصحيحي (Corrective Action)"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="text"
                    value={form.preventiveAction || ''}
                    onChange={(e) => setForm((p) => ({ ...p, preventiveAction: e.target.value }))}
                    placeholder="الإجراء الوقائي (Preventive Action)"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              )}

              {moduleId === 'scaffolds' && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-2 gap-3">
                  <select
                    value={form.subType || SCAFFOLD_TYPES[0]}
                    onChange={(e) => setForm((p) => ({ ...p, subType: e.target.value }))}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {SCAFFOLD_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <select
                    value={form.classification || SCAFFOLD_LOADS[0]}
                    onChange={(e) => setForm((p) => ({ ...p, classification: e.target.value }))}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {SCAFFOLD_LOADS.map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
              )}

              {moduleId === 'first_aid' && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={form.injuryNature || ''}
                    onChange={(e) => setForm((p) => ({ ...p, injuryNature: e.target.value }))}
                    placeholder="نوع الإصابة"
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="text"
                    value={form.bodyPart || ''}
                    onChange={(e) => setForm((p) => ({ ...p, bodyPart: e.target.value }))}
                    placeholder="الجزء المصاب"
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                  <select
                    value={form.subType || FIRST_AID_ACTIONS[0]}
                    onChange={(e) => setForm((p) => ({ ...p, subType: e.target.value }))}
                    className="sm:col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {FIRST_AID_ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
              )}

              {moduleId === 'employee_violation' && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <select
                      value={form.subType || EMP_VIOLATION_ACTIONS[0]}
                      onChange={(e) => setForm((p) => ({ ...p, subType: e.target.value }))}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {EMP_VIOLATION_ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
                    </select>
                    <select
                      value={form.warningNo || 'إنذار #1'}
                      onChange={(e) => setForm((p) => ({ ...p, warningNo: e.target.value }))}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="إنذار #1">إنذار #1</option>
                      <option value="إنذار #2">إنذار #2</option>
                      <option value="إنذار #3 (نهائي)">إنذار #3 (نهائي)</option>
                    </select>
                  </div>
                  <div className="text-xs font-bold text-[#0f223d]">قائمة بنود المخالفة (F-P-SF-01-07)</div>
                  <div className="grid grid-cols-1 gap-1.5 max-h-44 overflow-y-auto bg-white border border-slate-200 rounded-lg p-2.5">
                    {NCW_CHECKLIST_ITEMS.map((ci) => {
                      const on = ncwChecks.includes(ci.key);
                      return (
                        <label key={ci.key} className="flex items-center gap-2 text-xs cursor-pointer">
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setNcwChecks((prev) =>
                                on ? prev.filter((k) => k !== ci.key) : [...prev, ci.key],
                              )
                            }
                          />
                          <span>{ci.ar}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {moduleId === 'minutes' && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                  <div className="text-xs font-bold text-[#0f223d]">بنود العمل (Action Items) — {momItems.length}</div>
                  {momItems.map((it) => (
                    <div key={it.id} className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-bold">{it.desc}</span>
                        <span className="text-slate-500"> · {it.responsible} ({it.company}) · {it.dueDate}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setMomItems((prev) =>
                            prev.map((x) => (x.id === it.id ? { ...x, status: x.status === 'Closed' ? 'Open' : 'Closed' } : x)),
                          )
                        }
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          it.status === 'Closed' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {it.status === 'Closed' ? 'مغلق' : 'مفتوح'}
                      </button>
                    </div>
                  ))}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input type="text" value={newMomDesc} onChange={(e) => setNewMomDesc(e.target.value)} placeholder="وصف البند" className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white" />
                    <input type="text" value={newMomResp} onChange={(e) => setNewMomResp(e.target.value)} placeholder="المسؤول" className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white" />
                    <input type="text" value={newMomComp} onChange={(e) => setNewMomComp(e.target.value)} placeholder="الشركة" className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white" />
                    <div className="flex gap-2">
                      <input type="date" value={newMomDue} onChange={(e) => setNewMomDue(e.target.value)} className="flex-1 px-2 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white" />
                      <button type="button" onClick={handleAddMomItem} className="px-3 py-1.5 text-xs font-bold bg-[#0f223d] text-white rounded cursor-pointer">
                        + إضافة
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {isInspection && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">كود المعدة / الأداة</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={form.itemCode || ''}
                      onChange={(e) => setForm((p) => ({ ...p, itemCode: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">الرقم التسلسلي (Serial)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={form.serial || ''}
                      onChange={(e) => setForm((p) => ({ ...p, serial: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      كود الألوان الشهري {form.status === 'Fail' && '(مقفول أحمر تلقائياً)'}
                    </label>
                    <select
                      disabled={form.status === 'Fail'}
                      value={form.status === 'Fail' ? 'Red' : form.colorCode || ''}
                      onChange={(e) => setForm((p) => ({ ...p, colorCode: e.target.value as SafetyColorCode }))}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-red-50 disabled:text-red-700"
                    >
                      {SAFETY_COLOR_CODES.map((c) => (
                        <option key={c.value} value={c.value}>{c.labelAr}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">تاريخ انتهاء المعايرة / الصلاحية</label>
                    <input
                      type="date"
                      value={form.calExpiry || ''}
                      onChange={(e) => setForm((p) => ({ ...p, calExpiry: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">المشغّل / السائق / رقم الرخصة</label>
                    <input
                      type="text"
                      value={form.operator || ''}
                      onChange={(e) => setForm((p) => ({ ...p, operator: e.target.value }))}
                      placeholder="اختياري — للمعدات الثقيلة والمركبات والأوناش"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">ملاحظات وتوصيات</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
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
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-bold text-white bg-[#0f223d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-60 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {saving ? 'جاري الحفظ...' : 'حفظ السجل'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
