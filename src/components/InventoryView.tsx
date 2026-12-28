import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Download,
  Package,
  Plus,
  Printer,
  QrCode,
  Search,
  Stethoscope,
  Trash2,
  X,
} from 'lucide-react';
import {
  INVENTORY_UNITS,
  STORE_CATEGORIES,
  type InventoryItem,
  type PortalEntry,
  type Worker,
} from '../types';
import {
  deleteInventoryItem,
  deletePortalEntry,
  deriveInventoryItemsFromLogs,
  dispenseInventoryItem,
  optimisticRemovePortalEntryInCache,
  saveInventoryInbound,
} from '../lib/hseService';
import { getTodayIso } from '../lib/validation';
import { normalizeArabicName } from '../lib/v3MigratedAdapter';
import { sbGetCollection, USE_SUPABASE } from '../lib/supabaseAdapter';
import { UNAUTHORIZED_MODIFY_MESSAGE, usePermissions } from '../lib/permissionsService';

interface SearchableWorkerOption {
  workerId: string;
  code: string;
  name: string;
  nationalId: string;
  company: string;
  job: string;
  searchName: string;
  searchCode: string;
  searchNid: string;
}

function firstNonEmptyStr(raw: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = raw[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v).trim();
  }
  return '';
}

interface InventoryViewProps {
  scope: 'store' | 'clinic';
  items: InventoryItem[];
  logs: PortalEntry[];
  workers: Worker[];
  globalSearch: string;
  onOpenProfile: (code: string) => void;
  onRefresh: () => Promise<void>;
}

const CLINIC_CATEGORIES = ['مسكنات وخافض حرارة', 'مضادات وتطهير', 'ضمادات وشاش', 'ضغط وسكر', 'إسعافات طوارئ', 'أخرى'];

function daysUntil(dateStr?: string): number | null {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date(`${getTodayIso()}T00:00:00`);
  return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function InventoryView({
  scope,
  items,
  logs,
  workers,
  globalSearch,
  onOpenProfile,
  onRefresh,
}: InventoryViewProps) {
  const perms = usePermissions();
  const isClinic = scope === 'clinic';
  const moduleId = isClinic ? 'clinic' : 'store_stock';
  const categories = isClinic ? CLINIC_CATEGORIES : STORE_CATEGORIES;

  const [activeTab, setActiveTab] = useState<'stock' | 'inbound' | 'outbound' | 'history'>('stock');
  const [localSearch, setLocalSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [inForm, setInForm] = useState({
    existingItemId: '',
    name: '',
    category: categories[0],
    unit: isClinic ? 'علبة' : 'قطعة',
    qtyAdded: 10,
    minStock: 10,
    expiryDate: '',
    supplier: '',
    date: getTodayIso(),
    notes: '',
  });

  const [outItems, setOutItems] = useState<Array<{ rowId: string; itemId: string; quantity: number }>>([
    { rowId: 'row-initial-0', itemId: '', quantity: 1 },
  ]);

  const [outForm, setOutForm] = useState({
    workerId: '',
    workerCode: '',
    workerName: '',
    nationalId: '',
    contractor: '',
    location: isClinic ? 'العيادة' : 'المخزن الرئيسي',
    diagnosis: '',
    date: getTodayIso(),
    notes: '',
  });

  const [workerQuery, setWorkerQuery] = useState('');
  const [workerDropdownOpen, setWorkerDropdownOpen] = useState(false);
  const [extraWorkerRows, setExtraWorkerRows] = useState<SearchableWorkerOption[]>([]);
  const [loadingWorkers, setLoadingWorkers] = useState(false);
  const didFetchWorkersRef = useRef(false);
  const workerPickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!workerDropdownOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (workerPickerRef.current && !workerPickerRef.current.contains(e.target as Node)) {
        setWorkerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [workerDropdownOpen]);

  // Lazily fetch all migrated & new workers (+ induction) from Supabase once (cached 6h)
  useEffect(() => {
    if (activeTab !== 'outbound' || !USE_SUPABASE || didFetchWorkersRef.current) return;
    didFetchWorkersRef.current = true;
    let active = true;
    setLoadingWorkers(true);
    void Promise.all([
      sbGetCollection('workers').catch(() => []),
      sbGetCollection('induction').catch(() => []),
    ])
      .then(([workerRows, inductionRows]) => {
        if (!active) return;
        const collected: SearchableWorkerOption[] = [];
        for (const row of workerRows) {
          const d = row.data || {};
          const code = firstNonEmptyStr(d, ['code', 'workerCode', 'employeeCode', 'qrCode']) || row.id;
          const workerId = firstNonEmptyStr(d, ['workerId', 'employeeId']) || row.id;
          const name = firstNonEmptyStr(d, ['name', 'fullName', 'workerName', 'employeeName']) || code;
          const nationalId = firstNonEmptyStr(d, ['nationalId', 'nid', 'idNumber']).replace(/\s+/g, '');
          const company = firstNonEmptyStr(d, ['company', 'contractor', 'companyName']);
          const job = firstNonEmptyStr(d, ['job', 'trade', 'role']);
          collected.push({
            workerId,
            code,
            name,
            nationalId,
            company,
            job,
            searchName: normalizeArabicName(name),
            searchCode: code.toLowerCase(),
            searchNid: nationalId.toLowerCase(),
          });
        }
        for (const row of inductionRows) {
          const d = row.data || {};
          const code = firstNonEmptyStr(d, ['code', 'workerCode', 'employeeCode']);
          const workerId = firstNonEmptyStr(d, ['workerId', 'employeeId']) || '';
          const name = firstNonEmptyStr(d, ['name', 'fullName', 'workerName', 'empName']);
          if (!code && !name) continue;
          const nationalId = firstNonEmptyStr(d, ['nationalId', 'nid', 'idNumber']).replace(/\s+/g, '');
          const company = firstNonEmptyStr(d, ['company', 'contractor', 'companyName']);
          const job = firstNonEmptyStr(d, ['job', 'trade', 'role']);
          collected.push({
            workerId,
            code: code || '',
            name: name || code,
            nationalId,
            company,
            job,
            searchName: normalizeArabicName(name || code),
            searchCode: (code || '').toLowerCase(),
            searchNid: nationalId.toLowerCase(),
          });
        }
        setExtraWorkerRows(collected);
      })
      .finally(() => {
        if (active) setLoadingWorkers(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab]);

  const searchableWorkers = useMemo<SearchableWorkerOption[]>(() => {
    const byKey = new Map<string, SearchableWorkerOption>();
    const addOrMerge = (opt: SearchableWorkerOption) => {
      const key =
        (opt.searchCode && `c:${opt.searchCode}`) ||
        (opt.searchNid && opt.searchNid.length === 14 && `n:${opt.searchNid}`) ||
        (opt.searchName && `m:${opt.searchName}`) ||
        '';
      if (!key) return;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, opt);
      } else {
        byKey.set(key, {
          workerId: existing.workerId || opt.workerId,
          code: existing.code || opt.code,
          name: existing.name || opt.name,
          nationalId: existing.nationalId || opt.nationalId,
          company: existing.company || opt.company,
          job: existing.job || opt.job,
          searchName: existing.searchName || opt.searchName,
          searchCode: existing.searchCode || opt.searchCode,
          searchNid: existing.searchNid || opt.searchNid,
        });
      }
    };
    for (const w of workers) {
      const code = (w.code || '').trim();
      const workerId = (w.workerId || w.docId || code).trim();
      const name = (w.name || code).trim();
      const nationalId = (w.nationalId || '').replace(/\s+/g, '').trim();
      addOrMerge({
        workerId,
        code,
        name,
        nationalId,
        company: (w.company || '').trim(),
        job: (w.job || '').trim(),
        searchName: normalizeArabicName(name),
        searchCode: code.toLowerCase(),
        searchNid: nationalId.toLowerCase(),
      });
    }
    for (const extra of extraWorkerRows) {
      addOrMerge(extra);
    }
    return Array.from(byKey.values());
  }, [workers, extraWorkerRows]);

  const workerSearchResults = useMemo(() => {
    const rawQ = workerQuery.trim();
    if (!rawQ) return searchableWorkers.slice(0, 10);
    const normNameQ = normalizeArabicName(rawQ);
    const lowerQ = rawQ.toLowerCase();
    const digitsQ = rawQ.replace(/\s+/g, '').toLowerCase();
    const out: SearchableWorkerOption[] = [];
    for (const w of searchableWorkers) {
      const hitName = normNameQ && w.searchName.includes(normNameQ);
      const hitCode = w.searchCode && w.searchCode.includes(lowerQ);
      const hitNid = digitsQ && w.searchNid && w.searchNid.includes(digitsQ);
      if (hitName || hitCode || hitNid) {
        out.push(w);
        if (out.length >= 10) break;
      }
    }
    return out;
  }, [searchableWorkers, workerQuery]);

  const scopedLogs = useMemo(
    () => logs.filter((l) => l.module === moduleId && l.txType !== 'delete'),
    [logs, moduleId],
  );

  // Derive live stock balances purely from cached migratedLegacy storeTransactions/clinicTransactions (0 extra reads)
  const scopedItems = useMemo(() => {
    const derived = deriveInventoryItemsFromLogs(scope, logs);
    const byKey = new Map<string, InventoryItem>();
    for (const it of derived) byKey.set(it.name.trim().toLowerCase(), it);
    for (const it of items) {
      if (it.scope !== scope) continue;
      const k = it.name.trim().toLowerCase();
      if (!byKey.has(k)) byKey.set(k, it);
    }
    return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [items, logs, scope]);

  const filteredItems = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    return scopedItems.filter((it) => {
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        (it.lastSupplier || '').toLowerCase().includes(q)
      );
    });
  }, [scopedItems, localSearch, globalSearch]);

  const filteredLogs = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    return scopedLogs.filter((l) => {
      if (!q) return true;
      return (
        l.title.toLowerCase().includes(q) ||
        (l.workerCode || '').toLowerCase().includes(q) ||
        (l.workerName || '').toLowerCase().includes(q) ||
        (l.contractor || '').toLowerCase().includes(q)
      );
    });
  }, [scopedLogs, localSearch, globalSearch]);

  const lowStockCount = useMemo(
    () => scopedItems.filter((it) => it.qty <= (it.minStock || 10)).length,
    [scopedItems],
  );

  const expiringSoonCount = useMemo(() => {
    if (!isClinic) return 0;
    return scopedItems.filter((it) => {
      const d = daysUntil(it.expiryDate);
      return d !== null && d <= 30;
    }).length;
  }, [scopedItems, isClinic]);

  const totalUnits = useMemo(
    () => scopedItems.reduce((sum, it) => sum + (it.qty || 0), 0),
    [scopedItems],
  );

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3500);
  };

  const handleExistingSelect = (itemId: string) => {
    const found = scopedItems.find((i) => i.id === itemId);
    setInForm((p) => ({
      ...p,
      existingItemId: itemId,
      name: found ? found.name : '',
      category: found ? found.category : categories[0],
      unit: found ? found.unit : p.unit,
      minStock: found ? found.minStock : 10,
      expiryDate: found?.expiryDate || '',
    }));
  };

  const handleSelectWorkerOption = (w: SearchableWorkerOption) => {
    setOutForm((p) => ({
      ...p,
      workerId: w.workerId,
      workerCode: w.code,
      workerName: w.name,
      nationalId: w.nationalId,
      contractor: !p.contractor.trim() || p.contractor.trim() === '—' ? w.company || p.contractor : p.contractor,
    }));
    setWorkerQuery('');
    setWorkerDropdownOpen(false);
  };

  const handleClearSelectedWorker = () => {
    setOutForm((p) => ({
      ...p,
      workerId: '',
      workerCode: '',
      workerName: '',
      nationalId: '',
    }));
    setWorkerQuery('');
    setWorkerDropdownOpen(false);
  };

  const handleInboundSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await saveInventoryInbound({
        scope,
        existingItemId: inForm.existingItemId || undefined,
        name: inForm.name,
        category: inForm.category,
        unit: inForm.unit,
        qtyAdded: inForm.qtyAdded,
        minStock: inForm.minStock,
        expiryDate: inForm.expiryDate,
        supplier: inForm.supplier,
        date: inForm.date,
        notes: inForm.notes,
      });
      await onRefresh();
      flashNotice(`تم تسجيل الوارد وتحديث رصيد "${inForm.name}" بنجاح.`);
      setInForm((p) => ({ ...p, existingItemId: '', name: '', qtyAdded: 10, supplier: '', notes: '' }));
      setActiveTab('stock');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تسجيل الوارد.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddOutItemRow = () => {
    setError(null);
    setOutItems((prev) => [
      ...prev,
      {
        rowId: `row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        itemId: '',
        quantity: 1,
      },
    ]);
  };

  const handleRemoveOutItemRow = (rowId: string) => {
    setError(null);
    setOutItems((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.rowId !== rowId)));
  };

  const handleUpdateOutItemRow = (
    rowId: string,
    patch: Partial<{ itemId: string; quantity: number }>,
  ) => {
    setError(null);
    setOutItems((prev) =>
      prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)),
    );
  };

  const handleOutboundSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (outItems.length === 0) {
      setError('يرجى إضافة صنف واحد على الأقل.');
      return;
    }

    const seenItemIds = new Set<string>();
    const validatedRows: Array<{
      rowId: string;
      itemId: string;
      itemName: string;
      unit: string;
      availableQty: number;
      qty: number;
    }> = [];

    for (const row of outItems) {
      if (!row.itemId) {
        setError('يرجى اختيار الصنف في جميع الصفوف أو حذف الصف الفارغ.');
        return;
      }
      const selectedItem = scopedItems.find((i) => i.id === row.itemId);
      if (!selectedItem) {
        setError('أحد الأصناف المختارة غير موجود في القائمة الحالية.');
        return;
      }
      if (seenItemIds.has(row.itemId)) {
        setError(
          `لا يمكن تكرار الصنف «${selectedItem.name}» مرتين في نفس الطلب — يرجى تعديل الكمية في صف واحد.`,
        );
        return;
      }
      seenItemIds.add(row.itemId);

      const qty = Math.round(Number(row.quantity) || 0);
      if (qty < 1) {
        setError(`يرجى إدخال كمية صحيحة (1 على الأقل) للصنف «${selectedItem.name}».`);
        return;
      }
      if (qty > selectedItem.qty) {
        setError(
          `الكمية المطلوبة من «${selectedItem.name}» (${qty}) تتجاوز الرصيد المتاح (${selectedItem.qty} ${selectedItem.unit}).`,
        );
        return;
      }
      validatedRows.push({
        rowId: row.rowId,
        itemId: selectedItem.id,
        itemName: selectedItem.name,
        unit: selectedItem.unit,
        availableQty: selectedItem.qty,
        qty,
      });
    }

    const dispatchBatchId = `DSP-${Date.now().toString(36).toUpperCase()}-${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`;

    setSaving(true);
    const savedRowIds = new Set<string>();
    try {
      for (const line of validatedRows) {
        await dispenseInventoryItem({
          scope,
          itemId: line.itemId,
          itemName: line.itemName,
          unit: line.unit,
          currentQty: line.availableQty,
          qty: line.qty,
          workerId: outForm.workerId,
          workerCode: outForm.workerCode,
          workerName: outForm.workerName,
          nationalId: outForm.nationalId,
          contractor: outForm.contractor,
          location: outForm.location,
          diagnosis: outForm.diagnosis,
          date: outForm.date,
          notes: outForm.notes,
          dispatchBatchId,
        });
        savedRowIds.add(line.rowId);
      }

      await onRefresh();
      const countLabel =
        validatedRows.length === 1
          ? `صنف واحد («${validatedRows[0].itemName}»)`
          : `${validatedRows.length} أصناف`;
      flashNotice(
        isClinic
          ? `تم صرف ${countLabel} وخصم الرصيد (إذن ${dispatchBatchId}) مع إخفاء التشخيص عن الـ QR العام.`
          : `تم صرف ${countLabel} وخصم الأرصدة (إذن ${dispatchBatchId}) وتحديث الكاش المحلي فوراً.`,
      );
      setOutItems([{ rowId: `row-${Date.now()}-0`, itemId: '', quantity: 1 }]);
      setOutForm((p) => ({
        ...p,
        workerId: '',
        workerCode: '',
        workerName: '',
        nationalId: '',
        diagnosis: '',
        notes: '',
      }));
      setWorkerQuery('');
      setWorkerDropdownOpen(false);
      setActiveTab('stock');
    } catch (err) {
      if (savedRowIds.size > 0) {
        await onRefresh();
        setOutItems((prev) => {
          const remaining = prev.filter((r) => !savedRowIds.has(r.rowId));
          return remaining.length > 0
            ? remaining
            : [{ rowId: `row-${Date.now()}-0`, itemId: '', quantity: 1 }];
        });
      }
      setError(err instanceof Error ? err.message : 'تعذّر تسجيل الصرف.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    const header = isClinic
      ? 'Name,Category,Unit,Qty,MinStock,ExpiryDate,LastSupplier,LastInboundDate'
      : 'Name,Category,Unit,Qty,MinStock,LastSupplier,LastInboundDate';
    const rows = scopedItems.map((it) => {
      const cols = isClinic
        ? [it.name, it.category, it.unit, it.qty, it.minStock, it.expiryDate || '', it.lastSupplier || '', it.lastInboundDate || '']
        : [it.name, it.category, it.unit, it.qty, it.minStock, it.lastSupplier || '', it.lastInboundDate || ''];
      return cols.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',');
    });
    const csv = `\uFEFF${header}\n${rows.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rmed-${scope}-stock-${getTodayIso()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#0f223d] flex flex-wrap items-center gap-2">
            <span>{isClinic ? 'العيادة والأدوية' : 'أرصدة المخازن (PPE)'}</span>
            <span className="text-[#f97316] text-base font-bold">
              · {isClinic ? 'Clinic Inventory' : 'Store Stock'}
            </span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {isClinic
              ? 'متابعة أرصدة الأدوية وتواريخ الصلاحية وصرف العلاج مع عزل التشخيص الطبي عن ملف الـ QR العام.'
              : 'إدارة الوارد والمنصرف لمهمات الوقاية الشخصية بخصم لحظي وربط مباشر بملف العامل (QR).'}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={scopedItems.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#0f223d] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            تصدير CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-[#0f223d] rounded-lg hover:bg-[#0a1f3a] cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            طباعة
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-slate-500">إجمالي الأصناف</div>
            <div className="text-3xl font-extrabold font-mono tabular-nums text-[#0f223d] mt-1">
              {scopedItems.length}
            </div>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#0f223d]/10 text-[#0f223d] flex items-center justify-center">
            {isClinic ? <Stethoscope className="w-5 h-5" /> : <Package className="w-5 h-5" />}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-semibold text-slate-500">إجمالي الوحدات المتاحة</div>
          <div className="text-3xl font-extrabold font-mono tabular-nums text-emerald-700 mt-1">
            {totalUnits}
          </div>
        </div>

        <div className={`rounded-xl p-5 border ${lowStockCount > 0 ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
          <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            {lowStockCount > 0 && <AlertTriangle className="w-4 h-4 text-amber-700" />}
            أصناف منخفضة (≤ 10)
          </div>
          <div className={`text-3xl font-extrabold font-mono tabular-nums mt-1 ${lowStockCount > 0 ? 'text-amber-800' : 'text-slate-700'}`}>
            {lowStockCount}
          </div>
        </div>

        <div className={`rounded-xl p-5 border ${expiringSoonCount > 0 ? 'bg-red-50 border-red-300' : 'bg-white border-slate-200'}`}>
          <div className="text-xs font-semibold text-slate-700">
            {isClinic ? 'تنتهي خلال 30 يوم / منتهية' : 'إجمالي حركات الصرف والوارد'}
          </div>
          <div className={`text-3xl font-extrabold font-mono tabular-nums mt-1 ${expiringSoonCount > 0 ? 'text-red-700' : 'text-[#0f223d]'}`}>
            {isClinic ? expiringSoonCount : scopedLogs.length}
          </div>
        </div>
      </section>

      {notice && (
        <div className="px-4 py-3 text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
          {notice}
        </div>
      )}
      {error && (
        <div className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      {/* Tabs */}
      <div className="no-print flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/70 rounded-xl w-fit">
        {(
          [
            { id: 'stock', label: `الأرصدة الحالية (${scopedItems.length})` },
            { id: 'inbound', label: 'وارد جديد (+)' },
            { id: 'outbound', label: isClinic ? 'صرف دواء لمريض (-)' : 'صرف لعامل (-)' },
            { id: 'history', label: `سجل الحركات (${scopedLogs.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setActiveTab(t.id);
              setError(null);
            }}
            className={`px-3.5 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
              activeTab === t.id
                ? 'bg-white text-[#0f223d] shadow-xs'
                : 'text-slate-700 hover:text-[#0f223d]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* STOCK TABLE */}
      {activeTab === 'stock' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                placeholder="بحث باسم الصنف أو التصنيف..."
                className="w-full pr-9 pl-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
              />
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <div className="text-sm font-bold text-[#0f223d]">لا توجد أصناف مسجّلة حالياً</div>
              <button
                type="button"
                onClick={() => setActiveTab('inbound')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] cursor-pointer"
              >
                <ArrowDownToLine className="w-4 h-4" />
                إضافة أول وارد
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                  <tr>
                    <th className="py-3 px-4">الصنف</th>
                    <th className="py-3 px-4">التصنيف</th>
                    <th className="py-3 px-4 text-center">الرصيد المتاح</th>
                    <th className="py-3 px-4">الوحدة</th>
                    {isClinic && <th className="py-3 px-4">تاريخ الصلاحية</th>}
                    <th className="py-3 px-4">آخر مورد / توريد</th>
                    <th className="py-3 px-4 text-left no-print">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((it) => {
                    const isLow = it.qty <= (it.minStock || 10);
                    const expDays = isClinic ? daysUntil(it.expiryDate) : null;
                    const expAlert = expDays !== null && expDays <= 30;
                    return (
                      <tr key={it.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-bold text-[#0f223d]">{it.name}</td>
                        <td className="py-3 px-4 text-xs text-slate-600">{it.category}</td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`font-mono font-extrabold tabular-nums px-2.5 py-0.5 rounded-full text-xs ${
                              it.qty === 0
                                ? 'bg-red-100 text-red-800'
                                : isLow
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {it.qty}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">{it.unit}</td>
                        {isClinic && (
                          <td className="py-3 px-4 text-xs whitespace-nowrap">
                            <span
                              className={`font-mono tabular-nums font-semibold ${
                                expDays !== null && expDays < 0
                                  ? 'text-red-700'
                                  : expAlert
                                    ? 'text-amber-700'
                                    : 'text-slate-700'
                              }`}
                              dir="ltr"
                            >
                              {it.expiryDate || '—'}
                            </span>
                            {expDays !== null && expDays < 0 && (
                              <span className="mr-1.5 text-[10px] font-bold text-red-700">منتهي</span>
                            )}
                            {expDays !== null && expDays >= 0 && expDays <= 30 && (
                              <span className="mr-1.5 text-[10px] font-bold text-amber-700">
                                ({expDays} يوم)
                              </span>
                            )}
                          </td>
                        )}
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {it.lastSupplier || '—'}
                          {it.lastInboundDate && (
                            <span className="block font-mono text-[11px] text-slate-400" dir="ltr">
                              {it.lastInboundDate}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-left whitespace-nowrap no-print">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setError(null);
                                setOutItems([{ rowId: `row-${Date.now()}-0`, itemId: it.id, quantity: 1 }]);
                                setActiveTab('outbound');
                              }}
                              disabled={it.qty <= 0}
                              className="px-2.5 py-1 text-[11px] font-bold text-white bg-[#f97316] rounded hover:bg-[#ea580c] disabled:opacity-40 cursor-pointer"
                            >
                              صرف
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                handleExistingSelect(it.id);
                                setActiveTab('inbound');
                              }}
                              className="px-2.5 py-1 text-[11px] font-bold text-[#0f223d] bg-slate-100 rounded hover:bg-slate-200 cursor-pointer"
                            >
                              + وارد
                            </button>
                            {perms.canEditRecord(it) ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!perms.canEditRecord(it)) {
                                    setError(UNAUTHORIZED_MODIFY_MESSAGE);
                                    return;
                                  }
                                  if (!window.confirm(`حذف الصنف "${it.name}"؟`)) return;
                                  setError(null);
                                  try {
                                    await deleteInventoryItem(it.id, { scope, name: it.name });
                                    await onRefresh();
                                    flashNotice(`تم حذف الصنف "${it.name}" وتحديث الرصيد محلياً.`);
                                  } catch (err) {
                                    setError(err instanceof Error ? err.message : 'تعذّر حذف الصنف.');
                                  }
                                }}
                                className="p-1.5 text-red-700 hover:bg-red-50 rounded cursor-pointer"
                                title="حذف"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            ) : (
                              <span
                                className="px-2 py-0.5 text-[10px] text-slate-400 bg-slate-100 rounded whitespace-nowrap"
                                title="للعرض فقط — خاص بموظف آخر"
                              >
                                للعرض فقط
                              </span>
                            )}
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
      )}

      {/* INBOUND FORM */}
      {activeTab === 'inbound' && (
        <form onSubmit={handleInboundSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-2xl">
          <div className="flex items-center gap-2 text-base font-bold text-[#0f223d]">
            <ArrowDownToLine className="w-5 h-5 text-emerald-700" />
            <span>{isClinic ? 'توريد أدوية / مستلزمات جديدة' : 'تسجيل وارد جديد للمخزن'}</span>
          </div>

          {scopedItems.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                إضافة رصيد لصنف موجود (اختياري)
              </label>
              <select
                value={inForm.existingItemId}
                onChange={(e) => handleExistingSelect(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">— إنشاء صنف جديد —</option>
                {scopedItems.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} (الرصيد الحالي: {i.qty} {i.unit})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">اسم الصنف *</label>
              <input
                type="text"
                required
                value={inForm.name}
                onChange={(e) => setInForm((p) => ({ ...p, name: e.target.value }))}
                placeholder={isClinic ? 'مثال: بنادول إكسترا' : 'مثال: خوذة أمان بيضاء'}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">التصنيف</label>
              <select
                value={inForm.category}
                onChange={(e) => setInForm((p) => ({ ...p, category: e.target.value }))}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">الكمية المضافة *</label>
              <input
                type="number"
                required
                min={1}
                max={100000}
                value={inForm.qtyAdded}
                onChange={(e) => setInForm((p) => ({ ...p, qtyAdded: Number(e.target.value) }))}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">الوحدة</label>
              <select
                value={inForm.unit}
                onChange={(e) => setInForm((p) => ({ ...p, unit: e.target.value }))}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {INVENTORY_UNITS.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">حد التنبيه المنخفض</label>
              <input
                type="number"
                min={0}
                max={10000}
                value={inForm.minStock}
                onChange={(e) => setInForm((p) => ({ ...p, minStock: Number(e.target.value) }))}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">تاريخ التوريد *</label>
              <input
                type="date"
                required
                value={inForm.date}
                onChange={(e) => setInForm((p) => ({ ...p, date: e.target.value }))}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            {isClinic && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">تاريخ انتهاء الصلاحية *</label>
                <input
                  type="date"
                  required
                  value={inForm.expiryDate}
                  onChange={(e) => setInForm((p) => ({ ...p, expiryDate: e.target.value }))}
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">المورد</label>
              <input
                type="text"
                value={inForm.supplier}
                onChange={(e) => setInForm((p) => ({ ...p, supplier: e.target.value }))}
                placeholder="اسم المورد أو الشركة"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">ملاحظات</label>
            <textarea
              rows={2}
              value={inForm.notes}
              onChange={(e) => setInForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
          >
            <ArrowDownToLine className="w-4 h-4" />
            {saving ? 'جاري التسجيل...' : 'حفظ الوارد وتحديث الرصيد'}
          </button>
        </form>
      )}

      {/* OUTBOUND / DISPENSE FORM */}
      {activeTab === 'outbound' && (
        <form onSubmit={handleOutboundSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-2xl">
          <div className="flex items-center gap-2 text-base font-bold text-[#0f223d]">
            <ArrowUpFromLine className="w-5 h-5 text-[#f97316]" />
            <span>{isClinic ? 'صرف دواء لمريض (خصم لحظي)' : 'صرف مهمات لعامل (خصم لحظي + ربط QR)'}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-[#0f223d]">
                  الأصناف المطلوب صرفها *
                </label>
                <span className="text-[11px] font-bold text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-md">
                  {outItems.length} {outItems.length === 1 ? 'صنف' : 'أصناف'} •{' '}
                  {outItems.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0)} وحدة
                </span>
              </div>

              <div className="space-y-2.5">
                {outItems.map((row, rowIdx) => {
                  const selectedItem = scopedItems.find((i) => i.id === row.itemId);
                  const qtyExceeds =
                    Boolean(selectedItem) && Number(row.quantity) > (selectedItem?.qty ?? 0);
                  const duplicateIds = new Set(
                    outItems
                      .filter((r) => r.rowId !== row.rowId && r.itemId)
                      .map((r) => r.itemId),
                  );
                  return (
                    <div key={row.rowId} className="space-y-1">
                      <div className="flex items-end gap-2">
                        <div className="flex-1 min-w-0">
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            {rowIdx === 0 ? 'اختر الصنف *' : `الصنف #${rowIdx + 1} *`}
                          </label>
                          <select
                            required
                            value={row.itemId}
                            onChange={(e) =>
                              handleUpdateOutItemRow(row.rowId, { itemId: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#f97316]/50"
                          >
                            <option value="">— اختر من الأصناف المتاحة —</option>
                            {scopedItems.map((i) => {
                              const alreadyPicked = duplicateIds.has(i.id);
                              return (
                                <option
                                  key={i.id}
                                  value={i.id}
                                  disabled={i.qty <= 0 || alreadyPicked}
                                >
                                  {i.name} — المتاح: {i.qty} {i.unit}
                                  {alreadyPicked ? ' (مختار بالفعل)' : ''}
                                </option>
                              );
                            })}
                          </select>
                        </div>

                        <div className="w-24 sm:w-28 shrink-0">
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            الكمية *
                          </label>
                          <input
                            type="number"
                            required
                            min={1}
                            max={10000}
                            value={row.quantity}
                            onChange={(e) =>
                              handleUpdateOutItemRow(row.rowId, {
                                quantity: Number(e.target.value),
                              })
                            }
                            className={`w-full px-3 py-2 text-sm font-mono border rounded-lg bg-white focus:outline-none focus:ring-2 ${
                              qtyExceeds
                                ? 'border-rose-500 text-rose-700 focus:ring-rose-400/60'
                                : 'border-slate-300 focus:ring-[#f97316]/50'
                            }`}
                          />
                        </div>

                        {outItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveOutItemRow(row.rowId)}
                            className="shrink-0 h-[38px] w-[38px] inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 hover:text-rose-700 transition-colors cursor-pointer"
                            title="حذف هذا الصنف"
                            aria-label="حذف الصنف"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {qtyExceeds && selectedItem && (
                        <p className="text-[11px] font-semibold text-rose-600 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          الكمية تتجاوز الرصيد المتاح من «{selectedItem.name}» ({selectedItem.qty}{' '}
                          {selectedItem.unit})
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={handleAddOutItemRow}
                disabled={scopedItems.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#0f223d] bg-white border border-dashed border-slate-400 rounded-lg hover:bg-orange-50 hover:border-[#f97316] hover:text-[#ea580c] transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة صنف آخر</span>
              </button>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">التاريخ *</label>
              <input
                type="date"
                required
                value={outForm.date}
                onChange={(e) => setOutForm((p) => ({ ...p, date: e.target.value }))}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div
              ref={workerPickerRef}
              className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 relative"
            >
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-bold text-[#0f223d]">
                  العامل المستلم (اختياري — يُضاف تلقائياً إلى كود QR الخاص به)
                </label>
                {loadingWorkers && (
                  <span className="text-[10px] font-semibold text-slate-400">
                    جاري تحديث القائمة...
                  </span>
                )}
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={workerQuery}
                  onFocus={() => setWorkerDropdownOpen(true)}
                  onChange={(e) => {
                    setWorkerQuery(e.target.value);
                    setWorkerDropdownOpen(true);
                  }}
                  placeholder="ابحث باسم العامل أو الكود (RM-...) أو الرقم القومي..."
                  className="w-full pr-9 pl-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#f97316]/60"
                  autoComplete="off"
                />

                {workerDropdownOpen && (
                  <div className="absolute z-40 mt-1.5 w-full max-h-64 overflow-y-auto rounded-xl border border-white/20 bg-slate-900/95 backdrop-blur-md shadow-2xl divide-y divide-white/10">
                    {workerSearchResults.length === 0 ? (
                      <div className="px-3.5 py-3 text-xs text-slate-300 text-center">
                        لا توجد نتائج مطابقة للبحث
                      </div>
                    ) : (
                      workerSearchResults.map((w, idx) => (
                        <button
                          key={`${w.code || w.workerId || w.name}-${idx}`}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectWorkerOption(w);
                          }}
                          className="w-full px-3.5 py-2.5 text-right hover:bg-white/10 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white truncate">
                              {w.name}
                            </div>
                            <div className="text-[11px] text-slate-300 truncate">
                              {w.company || w.job || '—'}
                            </div>
                          </div>
                          <span
                            dir="ltr"
                            className="shrink-0 px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-300/30 text-amber-200 font-mono text-[11px] font-bold"
                          >
                            {w.code || w.workerId || '—'}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {outForm.workerCode || outForm.workerName || outForm.workerId ? (
                <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-xs font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  <span>
                    مربوط بـ: {outForm.workerName || '—'} ({outForm.workerCode || outForm.workerId || '—'})
                  </span>
                  <button
                    type="button"
                    onClick={handleClearSelectedWorker}
                    className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-white/10 hover:bg-rose-500/80 text-white transition-colors cursor-pointer"
                    title="مسح الاختيار والعودة لحالة بدون ربط بعامل محدد"
                    aria-label="مسح العامل المختار"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <div className="text-[11px] text-slate-500">
                  بدون ربط بعامل محدد
                </div>
              )}

              {isClinic && (
                <p className="text-[11px] text-slate-600">
                  لحماية الخصوصية الطبية: يظهر على الـ QR العام فقط «زيارة عيادة / متابعة طبية» دون التشخيص أو اسم الدواء.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">الشركة / المقاول</label>
              <input
                type="text"
                value={outForm.contractor}
                onChange={(e) => setOutForm((p) => ({ ...p, contractor: e.target.value }))}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">المكان</label>
              <input
                type="text"
                value={outForm.location}
                onChange={(e) => setOutForm((p) => ({ ...p, location: e.target.value }))}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            {isClinic && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  التشخيص / السبب الطبي (سري للإدارة فقط)
                </label>
                <input
                  type="text"
                  value={outForm.diagnosis}
                  onChange={(e) => setOutForm((p) => ({ ...p, diagnosis: e.target.value }))}
                  placeholder="مثال: صداع / إجهاد حراري"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">ملاحظات</label>
            <textarea
              rows={2}
              value={outForm.notes}
              onChange={(e) => setOutForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <button
            type="submit"
            disabled={saving || scopedItems.length === 0}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] disabled:opacity-60 cursor-pointer"
          >
            <ArrowUpFromLine className="w-4 h-4" />
            {saving ? 'جاري الصرف...' : 'تأكيد الصرف وخصم الرصيد'}
          </button>
        </form>
      )}

      {/* HISTORY TABLE */}
      {activeTab === 'history' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {filteredLogs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">لا توجد حركات مسجلة بعد.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                  <tr>
                    <th className="py-3 px-4">الحركة</th>
                    <th className="py-3 px-4">النوع</th>
                    <th className="py-3 px-4">العامل / المورد</th>
                    <th className="py-3 px-4 text-center">الكمية</th>
                    <th className="py-3 px-4">التاريخ</th>
                    <th className="py-3 px-4">ملاحظات</th>
                    <th className="py-3 px-4 text-left no-print">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-bold text-slate-900">{l.title}</td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs font-bold">
                        <span className={l.txType === 'inbound' ? 'text-emerald-700' : 'text-[#f97316]'}>
                          {l.txType === 'inbound' ? 'وارد +' : 'صرف -'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {l.workerCode ? (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(l.workerCode!)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 hover:bg-[#f5ecd0] rounded font-bold text-[#0f223d] cursor-pointer"
                          >
                            <QrCode className="w-3 h-3 text-[#f97316]" />
                            {l.workerName || l.workerCode}
                          </button>
                        ) : (
                          l.contractor || '—'
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold tabular-nums">{l.quantity}</td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap" dir="ltr">{l.date}</td>
                      <td className="py-3 px-4 text-xs text-slate-500 max-w-xs truncate">{l.notes || '—'}</td>
                      <td className="py-3 px-4 text-left no-print">
                        {perms.canEditRecord(l) ? (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!perms.canEditRecord(l)) {
                                setError(UNAUTHORIZED_MODIFY_MESSAGE);
                                return;
                              }
                              if (!window.confirm('حذف سجل الحركة فقط (لا يعكس الرصيد تلقائياً)؟')) return;
                              setError(null);
                              try {
                                await deletePortalEntry(l.id);
                                optimisticRemovePortalEntryInCache(l.id, l.module);
                                await onRefresh();
                              } catch (err) {
                                setError(err instanceof Error ? err.message : 'تعذّر حذف السجل.');
                              }
                            }}
                            className="p-1.5 text-red-700 hover:bg-red-50 rounded cursor-pointer"
                            title="حذف"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        ) : (
                          <span
                            className="px-2 py-0.5 text-[10px] text-slate-400 bg-slate-100 rounded whitespace-nowrap"
                            title="للعرض فقط — خاص بموظف آخر"
                          >
                            للعرض فقط
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
