import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { signOut, type User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Building2,
  ClipboardCheck,
  ClipboardList,
  Database,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Flame,
  GraduationCap,
  HardHat,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Trash2,
  Truck,
  User as UserIcon,
  UserCheck,
  Users,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  addRecordAtomic,
  deleteRecordAtomic,
  deleteWorkerAtomic,
  loadAdminDashboard,
  loadDashboardSummaryCounts,
  saveQrSettings,
  saveWorkerAtomic,
  seedSampleWorkers,
  type DashboardSummaryCounts,
  type SaveWorkerResult,
} from '../lib/hseService';
import type { RecordFormInput, WorkerFormInput } from '../lib/validation';
import {
  PORTAL_MODULES,
  RECORD_KIND_LABELS,
  STATUS_LABELS,
  type DailyCountRecord,
  type HseRecord,
  type InventoryItem,
  type NavViewId,
  type Permit,
  type PortalEntry,
  type PortalModuleId,
  type QrSettings,
  type RecordKind,
  type Worker,
  type WorkerStatus,
} from '../types';
import { WorkerPhoto } from './WorkerPhoto';
import { WorkerFormModal } from './WorkerFormModal';
import { RecordFormModal } from './RecordFormModal';
import { BadgePrintStudio } from './BadgePrintStudio';
import { ImportMigrationTab } from './ImportMigrationTab';
import { DailyCountView } from './DailyCountView';
import { PortalModuleView } from './PortalModuleView';
import { InductionView } from './InductionView';
import { InventoryView } from './InventoryView';
import { ContractorEvalView } from './ContractorEvalView';
import { EmployeeFileView } from './EmployeeFileView';
import { OverviewReportsView } from './OverviewReportsView';
import { LegacyConnectionBanner } from './LegacyConnectionBanner';
import { LegacyExplorerView } from './LegacyExplorerView';
import { HistoricalAnalyticsView } from './HistoricalAnalyticsView';
import { LegacyMigrationToolView } from './LegacyMigrationToolView';
import { UsersRolesView } from './UsersRolesView';
import { MyProfileView } from './MyProfileView';
import { ExecutiveDashboardView } from './ExecutiveDashboardView';
import { TodayActivityView } from './TodayActivityView';
import { NewKairoBackdrop } from './NewKairoBackdrop';
import { PublicStatsPublisherCard } from './PublicStatsPublisherCard';
import { loadPublicPortalStats } from '../lib/publicStatsService';
import { RmedLogo } from './RmedLogo';

interface SidebarItem {
  id: NavViewId;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

interface SidebarGroup {
  title: string;
  items: SidebarItem[];
}

const SIDEBAR_GROUPS: SidebarGroup[] = [
  {
    title: 'MAIN',
    items: [
      { id: 'home', label: 'الرئيسية', icon: Home },
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'supervisors', label: 'لوحة المشرفين', icon: UserCheck },
      { id: 'activity_today', label: 'نشاط اليوم للمشرفين', icon: Activity },
      { id: 'reports', label: 'التقارير', icon: BarChart3 },
      { id: 'profile', label: 'الملف الشخصي', icon: UserIcon },
    ],
  },
  {
    title: 'WORKERS & TRAINING',
    items: [
      { id: 'workers', label: 'العمال (Employees)', icon: Users },
      { id: 'employee_file', label: 'ملف العامل الكامل', icon: FileText },
      { id: 'daily_count', label: 'عدد عمال اليوم', icon: ClipboardList },
      { id: 'induction', label: 'التوعية الأولية (Induction)', icon: FileCheck2 },
      { id: 'training', label: 'التدريبات', icon: GraduationCap },
      { id: 'weekly', label: 'Weekly Meeting', icon: ClipboardCheck },
      { id: 'minutes', label: 'Minutes of Meeting', icon: FileText },
      { id: 'badges', label: 'الكارنيهات وQR', icon: QrCode },
      { id: 'evaluation', label: 'تقييم الموظفين', icon: UserCheck },
    ],
  },
  {
    title: 'SAFETY & INSPECTIONS',
    items: [
      { id: 'accident', label: 'الحوادث (Accidents)', icon: ShieldAlert },
      { id: 'near_miss', label: 'الحوادث الوشيكة (Near Miss)', icon: AlertTriangle },
      { id: 'incident', label: 'سجل مخالفات وحوادث QR', icon: ShieldAlert },
      { id: 'observation', label: 'ملاحظات السلامة', icon: Activity },
      { id: 'ncr', label: 'NCR', icon: AlertTriangle },
      { id: 'permits', label: 'تصاريح العمل (PTW)', icon: FileCheck2 },
      { id: 'scaffolds', label: 'السقالات', icon: Building2 },
      { id: 'first_aid', label: 'الإسعافات الأولية', icon: Stethoscope },
      { id: 'power_tools', label: 'العدد الكهربائية', icon: Wrench },
      { id: 'heavy_equipment', label: 'المعدات الثقيلة', icon: Truck },
      { id: 'lifting_equipment', label: 'معدات الرفع', icon: Truck },
      { id: 'lifting_accessories', label: 'ملحقات الرفع', icon: Wrench },
      { id: 'safety_harness', label: 'أحزمة الأمان', icon: HardHat },
      { id: 'vehicles', label: 'المركبات', icon: Truck },
      { id: 'electric_panels', label: 'لوحات الكهرباء', icon: Zap },
      { id: 'fire_extinguishers', label: 'طفايات الحريق', icon: Flame },
      { id: 'store_inspection', label: 'تفتيش المخازن', icon: Package },
    ],
  },
  {
    title: 'STORE & CLINIC',
    items: [
      { id: 'ppe', label: 'صرف PPE للعمال', icon: HardHat },
      { id: 'store_stock', label: 'أرصدة المخازن', icon: Package },
      { id: 'clinic', label: 'العيادة والأدوية', icon: Stethoscope },
    ],
  },
  {
    title: 'VIOLATIONS & SETTINGS',
    items: [
      { id: 'contractor_violation', label: 'مخالفات المقاولين', icon: AlertTriangle },
      { id: 'employee_violation', label: 'مخالفات العاملين (NCW)', icon: ShieldAlert },
      { id: 'contractor_eval', label: 'تقييم المقاولين', icon: ClipboardCheck },
      { id: 'users_roles', label: 'إدارة واعتماد المستخدمين', icon: ShieldCheck },
      { id: 'legacy_analytics', label: 'الإحصائيات التاريخية (COUNT)', icon: BarChart3 },
      { id: 'legacy_explorer', label: 'مستكشف البيانات التاريخية', icon: Database },
      { id: 'legacy_migration', label: 'ترحيل البيانات التاريخية (Path A)', icon: FileSpreadsheet },
      { id: 'import', label: 'استيراد وتنظيف الداتا', icon: FileSpreadsheet },
    ],
  },
];

interface AdminDashboardProps {
  user: User;
  onOpenProfile: (code: string) => void;
  onQrSettingsChanged: (settings: QrSettings) => void;
}

export function AdminDashboard({
  user,
  onOpenProfile,
  onQrSettingsChanged,
}: AdminDashboardProps) {
  const [activeView, setActiveView] = useState<NavViewId>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [publishedSafeManHours, setPublishedSafeManHours] = useState<number | null>(null);
  const [showStatsPublisher, setShowStatsPublisher] = useState(false);

  const [workers, setWorkers] = useState<Worker[]>([]);
  const [records, setRecords] = useState<HseRecord[]>([]);
  const [permits, setPermits] = useState<Permit[]>([]);
  const [portalEntries, setPortalEntries] = useState<PortalEntry[]>([]);
  const [dailyCounts, setDailyCounts] = useState<DailyCountRecord[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [summaryCounts, setSummaryCounts] = useState<DashboardSummaryCounts | null>(null);
  const [qrSettings, setQrSettings] = useState<QrSettings>({
    baseUrl: window.location.origin,
    companyLabel: 'RMED HSE MANAGEMENT',
    dailyTotalHeadcount: 0,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'warning';
    message: string;
    code: string;
  } | null>(null);

  const [globalSearch, setGlobalSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | WorkerStatus>('all');
  const [seeding, setSeeding] = useState(false);

  const [workerModalOpen, setWorkerModalOpen] = useState(false);
  const [editingWorker, setEditingWorker] = useState<Worker | null>(null);
  const [recordModalState, setRecordModalState] = useState<{
    open: boolean;
    kind: RecordKind;
    workerCode: string;
  }>({ open: false, kind: 'training', workerCode: '' });
  const [focusedBadgeCode, setFocusedBadgeCode] = useState<string | null>(null);

  const refreshAll = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const data = await loadAdminDashboard({ forceRefresh });
      setWorkers(data.workers);
      setRecords(data.records);
      setPermits(data.permits);
      setPortalEntries(data.portalEntries);
      setDailyCounts(data.dailyCounts);
      setInventoryItems(data.inventoryItems);
      setQrSettings(data.qrSettings);
      onQrSettingsChanged(data.qrSettings);
      try {
        const counts = await loadDashboardSummaryCounts(forceRefresh);
        setSummaryCounts(counts);
      } catch {
        // Honest fallback: never fabricate totals if aggregation fails or is blocked by quota
        setSummaryCounts(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحميل بيانات البوابة.');
    } finally {
      setLoading(false);
    }
  }, [onQrSettingsChanged]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    let active = true;
    void loadPublicPortalStats().then((stats) => {
      if (active && stats) {
        setPublishedSafeManHours(stats.safeManHours);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const isExecutiveDashboard = activeView === 'home' || activeView === 'dashboard';
  const isDarkGlassView = isExecutiveDashboard || activeView === 'activity_today';
  const accidentsCount = useMemo(
    () => portalEntries.filter((e) => e.module === 'accident').length,
    [portalEntries],
  );
  const formattedHeaderDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        weekday: 'short',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }, []);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3200);
  };

  const navigate = (view: NavViewId) => {
    setActiveView(view);
    if (view !== 'badges') setFocusedBadgeCode(null);
    setSidebarOpen(false);
  };

  const handleSaveWorker = async (
    input: WorkerFormInput,
    isEdit: boolean,
    originalCode?: string,
  ): Promise<SaveWorkerResult> => {
    const result = await saveWorkerAtomic(input, isEdit, originalCode);
    await refreshAll();
    setActionBanner({
      type: result.status === 'duplicate_rehab' ? 'warning' : 'success',
      message: result.message,
      code: result.code,
    });
    return result;
  };

  const handleDeleteWorker = async (worker: Worker) => {
    const confirmed = window.confirm(
      `هل أنت متأكد من حذف العامل "${worker.name}" (${worker.code}) وجميع سجلاته المرتبطة بالكارنيه؟`,
    );
    if (!confirmed) return;
    try {
      await deleteWorkerAtomic(worker.code);
      await refreshAll();
      showNotice(`تم حذف العامل ${worker.code}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حذف العامل.');
    }
  };

  const handleSaveRecord = async (input: RecordFormInput, workerName: string) => {
    await addRecordAtomic(input, workerName);
    await refreshAll();
    showNotice('تمت إضافة السجل وربطه مباشرة بكود الـ QR الخاص بالعامل.');
  };

  const handleDeleteRecord = async (record: HseRecord) => {
    const confirmed = window.confirm(`هل تريد حذف السجل "${record.title}"؟`);
    if (!confirmed) return;
    try {
      await deleteRecordAtomic(record);
      await refreshAll();
      showNotice('تم حذف السجل وتحديث عدّادات الكارنيه.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حذف السجل.');
    }
  };

  const handleSaveSettings = async (baseUrl: string, companyLabel: string) => {
    await saveQrSettings(baseUrl, companyLabel, qrSettings.dailyTotalHeadcount);
    const updated = { ...qrSettings, baseUrl, companyLabel };
    setQrSettings(updated);
    onQrSettingsChanged(updated);
  };

  const handleSaveDailyHeadcount = async (count: number) => {
    await saveQrSettings(qrSettings.baseUrl, qrSettings.companyLabel, count);
    const updated = { ...qrSettings, dailyTotalHeadcount: count };
    setQrSettings(updated);
    onQrSettingsChanged(updated);
    showNotice(`تم تحديث إجمالي عمال اليوم إلى ${count}.`);
  };

  const handleSeedWorkers = async () => {
    setSeeding(true);
    setError(null);
    try {
      await seedSampleWorkers();
      await refreshAll();
      showNotice('تم تحميل 3 عمال تجريبيين وسجلاتهم وربطهم بالكارنيهات.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحميل البيانات التجريبية.');
    } finally {
      setSeeding(false);
    }
  };

  const filteredWorkers = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    return workers.filter((w) => {
      if (statusFilter !== 'all' && w.status !== statusFilter) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.code.toLowerCase().includes(q) ||
        (w.job || '').toLowerCase().includes(q) ||
        (w.company || '').toLowerCase().includes(q) ||
        (w.nationalId || '').toLowerCase().includes(q)
      );
    });
  }, [workers, globalSearch, statusFilter]);

  const filteredRecords = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    return records.filter((r) => {
      if (activeView === 'training' && r.kind !== 'training') return false;
      if (activeView === 'incident' && r.kind !== 'incident') return false;
      if (activeView === 'ppe' && r.kind !== 'ppe') return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.workerCode.toLowerCase().includes(q) ||
        (r.workerName || '').toLowerCase().includes(q) ||
        (r.location || '').toLowerCase().includes(q)
      );
    });
  }, [records, activeView, globalSearch]);

  const isPortalModuleView = activeView in PORTAL_MODULES;

  const renderMainContent = () => {
    if (loading && workers.length === 0 && permits.length === 0) {
      return (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
          جاري تحميل بيانات بوابة RMED...
        </div>
      );
    }

    if (activeView === 'legacy_explorer') {
      return <LegacyExplorerView />;
    }

    if (activeView === 'legacy_analytics') {
      return (
        <HistoricalAnalyticsView
          v3SummaryCounts={summaryCounts}
          onNavigate={navigate}
        />
      );
    }

    if (activeView === 'legacy_migration') {
      return <LegacyMigrationToolView />;
    }

    if (activeView === 'users_roles') {
      return <UsersRolesView currentUser={user} />;
    }

    if (activeView === 'profile') {
      return (
        <MyProfileView
          user={user}
          role="ADMIN"
          permits={permits}
          records={records}
          portalEntries={portalEntries}
        />
      );
    }

    if (activeView === 'daily_count' || activeView === 'permits') {
      return (
        <DailyCountView
          mode={activeView}
          permits={permits}
          dailyCounts={dailyCounts}
          dailyTotalHeadcount={qrSettings.dailyTotalHeadcount || 0}
          globalSearch={globalSearch}
          onSaveDailyHeadcount={handleSaveDailyHeadcount}
          onRefresh={refreshAll}
        />
      );
    }

    if (activeView === 'activity_today') {
      return (
        <TodayActivityView
          currentUser={user}
          currentRole="ADMIN"
          onNavigate={navigate}
        />
      );
    }

    if (activeView === 'home' || activeView === 'dashboard') {
      return (
        <div className="space-y-5">
          <ExecutiveDashboardView
            workers={workers}
            records={records}
            permits={permits}
            portalEntries={portalEntries}
            dailyCounts={dailyCounts}
            dailyTotalHeadcount={qrSettings.dailyTotalHeadcount || 0}
            summaryCounts={summaryCounts}
            publishedSafeManHours={publishedSafeManHours}
            globalSearch={globalSearch}
            onNavigate={navigate}
          />
          <div className="no-print space-y-3">
            <button
              type="button"
              onClick={() => setShowStatsPublisher((v) => !v)}
              className="text-xs font-bold text-slate-300 hover:text-white bg-slate-900/60 hover:bg-slate-900/80 border border-white/10 rounded-xl px-4 py-2 transition-colors cursor-pointer"
            >
              {showStatsPublisher
                ? 'إخفاء إدارة أرقام البوابة العامة'
                : 'إدارة أرقام البوابة العامة المنشورة (Safe Man Hours)'}
            </button>
            {showStatsPublisher && (
              <PublicStatsPublisherCard
                currentAdmin={user}
                summaryCounts={summaryCounts}
                fallbackTrainingCount={records.filter((r) => r.kind === 'training').length}
              />
            )}
          </div>
        </div>
      );
    }

    if (activeView === 'supervisors' || activeView === 'reports') {
      return (
        <OverviewReportsView
          mode={activeView}
          workers={workers}
          records={records}
          permits={permits}
          portalEntries={portalEntries}
          dailyCounts={dailyCounts}
          dailyTotalHeadcount={qrSettings.dailyTotalHeadcount || 0}
          summaryCounts={summaryCounts}
          onNavigate={navigate}
        />
      );
    }

    if (activeView === 'employee_file') {
      return (
        <EmployeeFileView
          workers={workers}
          records={records}
          portalEntries={portalEntries}
          onOpenProfile={onOpenProfile}
          canViewMedical={true}
          canViewPii={true}
          onPrintBadge={(code) => {
            setFocusedBadgeCode(code);
            setActiveView('badges');
          }}
        />
      );
    }

    if (activeView === 'store_stock' || activeView === 'clinic') {
      return (
        <InventoryView
          key={activeView}
          scope={activeView === 'clinic' ? 'clinic' : 'store'}
          items={inventoryItems}
          logs={portalEntries}
          workers={workers}
          globalSearch={globalSearch}
          onOpenProfile={onOpenProfile}
          onRefresh={refreshAll}
        />
      );
    }

    if (activeView === 'contractor_eval' || activeView === 'evaluation') {
      return (
        <ContractorEvalView
          key={activeView}
          mode={activeView}
          entries={portalEntries}
          permits={permits}
          onRefresh={refreshAll}
        />
      );
    }

    if (activeView === 'badges') {
      return (
        <BadgePrintStudio
          workers={workers}
          qrSettings={qrSettings}
          focusedWorkerCode={focusedBadgeCode}
          onSaveSettings={handleSaveSettings}
          onOpenProfile={onOpenProfile}
        />
      );
    }

    if (activeView === 'import') {
      return (
        <ImportMigrationTab
          existingWorkers={workers}
          onImportComplete={refreshAll}
          onGoToBadges={() => navigate('badges')}
        />
      );
    }

    if (activeView === 'induction') {
      return (
        <InductionView
          workers={workers}
          globalSearch={globalSearch}
          onAddWorker={() => {
            setEditingWorker(null);
            setWorkerModalOpen(true);
          }}
          onEditWorker={(worker) => {
            setEditingWorker(worker);
            setWorkerModalOpen(true);
          }}
          onDeleteWorker={(worker) => void handleDeleteWorker(worker)}
          onOpenProfile={onOpenProfile}
          onPrintBadge={(code) => {
            setFocusedBadgeCode(code);
            setActiveView('badges');
          }}
        />
      );
    }

    if (isPortalModuleView) {
      return (
        <PortalModuleView
          key={activeView}
          moduleId={activeView as PortalModuleId}
          entries={portalEntries}
          workers={workers}
          permits={permits}
          globalSearch={globalSearch}
          onOpenProfile={onOpenProfile}
          onRefresh={refreshAll}
        />
      );
    }

    if (activeView === 'workers') {
      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-extrabold text-[#0f223d]">
                ملفات العمال <span className="text-[#f97316] text-lg">· Employees</span>
              </h1>
              <p className="text-xs text-slate-500 mt-1">
                كل عامل مرتبط مباشرة بكارنيه QR مستقل مع عزل البيانات الشخصية للمشرفين فقط.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingWorker(null);
                setWorkerModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              إضافة عامل جديد
            </button>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-bold text-slate-600">
                النتائج: <span className="font-mono tabular-nums text-[#0f223d]">{filteredWorkers.length}</span>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(['all', 'Active', 'Resigned', 'Excluded'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                      statusFilter === st ? 'bg-white text-[#0f223d]' : 'text-slate-600'
                    }`}
                  >
                    {st === 'all' ? 'الكل' : STATUS_LABELS[st]}
                  </button>
                ))}
              </div>
            </div>

            {workers.length === 0 ? (
              <div className="p-12 text-center space-y-4">
                <div className="text-base font-bold text-[#0f223d]">قاعدة العمال جاهزة وفارغة</div>
                <p className="text-sm text-slate-600 max-w-md mx-auto">
                  أضف أول عامل، أو استورد داتا Firebase/Excel القديمة، أو حمّل 3 عمال تجريبيين.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingWorker(null);
                      setWorkerModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    إضافة أول عامل
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('import')}
                    className="px-4 py-2 text-xs font-bold text-[#0f223d] border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    استيراد الداتا القديمة
                  </button>
                  <button
                    type="button"
                    disabled={seeding}
                    onClick={() => void handleSeedWorkers()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-[#0f223d] bg-[#f5ecd0] border border-[#d4af37] rounded-lg hover:bg-[#ecdca9] disabled:opacity-60 cursor-pointer"
                  >
                    <Database className="w-4 h-4" />
                    {seeding ? 'جاري التحميل...' : 'تحميل بيانات تجريبية'}
                  </button>
                </div>
              </div>
            ) : filteredWorkers.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">لا توجد نتائج مطابقة للبحث.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                    <tr>
                      <th className="py-3 px-4">العامل</th>
                      <th className="py-3 px-4">الكود</th>
                      <th className="py-3 px-4">الوظيفة والشركة</th>
                      <th className="py-3 px-4">الحالة</th>
                      <th className="py-3 px-4 text-center">التدريب</th>
                      <th className="py-3 px-4 text-center">الحوادث</th>
                      <th className="py-3 px-4 text-center">PPE</th>
                      <th className="py-3 px-4 text-left">إجراءات QR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredWorkers.map((worker) => (
                      <tr key={worker.code} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <WorkerPhoto src={worker.photoUrl} alt={worker.name} className="w-9 h-9 rounded-lg" compact />
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 truncate">{worker.name}</div>
                              <div className="text-xs text-slate-500 truncate">
                                {worker.nationalId || worker.phone || '—'}
                                {worker.age ? ` · ${worker.age} سنة` : ''}
                                {worker.governorate ? ` · ${worker.governorate}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono font-semibold text-[#0f223d] tabular-nums whitespace-nowrap" dir="ltr">
                          {worker.code}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{worker.job}</div>
                          <div className="text-xs text-slate-500">{worker.company || '—'}</div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                          <span className={worker.status === 'Active' ? 'text-emerald-700' : 'text-red-700'}>
                            {STATUS_LABELS[worker.status]}
                          </span>
                          {worker.isRehab && <span className="text-amber-800"> · إعادة تأهيل</span>}
                        </td>
                        <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-700">{worker.trainingCount}</td>
                        <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-700">{worker.incidentCount}</td>
                        <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-700">{worker.ppeCount}</td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onOpenProfile(worker.code)}
                              className="p-2 text-[#0f223d] hover:bg-slate-100 rounded-lg cursor-pointer"
                              title="فتح ملف الـ QR"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFocusedBadgeCode(worker.code);
                                setActiveView('badges');
                              }}
                              className="p-2 text-[#f97316] hover:bg-orange-50 rounded-lg cursor-pointer"
                              title="طباعة كارنيه QR"
                            >
                              <QrCode className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setRecordModalState({ open: true, kind: 'training', workerCode: worker.code })
                              }
                              className="p-2 text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                              title="إضافة سجل"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingWorker(worker);
                                setWorkerModalOpen(true);
                              }}
                              className="p-2 text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                              title="تعديل"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteWorker(worker)}
                              className="p-2 text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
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
        </div>
      );
    }

    // Worker-linked records: training / incident / ppe
    const kind = activeView as RecordKind;
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-[#0f223d]">
              {RECORD_KIND_LABELS[kind]}{' '}
              <span className="text-[#f97316] text-base">· مربوطة بكود QR</span>
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              كل سجل يُضاف هنا يظهر تلقائياً في ملف العامل عند مسح كارنيه الـ QR.
            </p>
          </div>
          <button
            type="button"
            disabled={workers.length === 0}
            onClick={() => setRecordModalState({ open: true, kind, workerCode: '' })}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            إضافة {RECORD_KIND_LABELS[kind]}
          </button>
        </div>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {filteredRecords.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-700">
                لا توجد سجلات في قسم «{RECORD_KIND_LABELS[kind]}» بعد.
              </div>
              <button
                type="button"
                disabled={workers.length === 0}
                onClick={() => setRecordModalState({ open: true, kind, workerCode: '' })}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0f223d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                إضافة أول سجل
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                  <tr>
                    <th className="py-3 px-4">العنوان والتفاصيل</th>
                    <th className="py-3 px-4">العامل</th>
                    <th className="py-3 px-4">الموقع</th>
                    <th className="py-3 px-4">التاريخ</th>
                    <th className="py-3 px-4 text-center">العدد</th>
                    <th className="py-3 px-4 text-left">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRecords.map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{rec.title}</div>
                        <div className="text-xs text-slate-500">{rec.subtitle || rec.notes || '—'}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(rec.workerCode)}
                          className="text-right hover:underline cursor-pointer"
                        >
                          <div className="font-semibold text-[#0f223d]">{rec.workerName || rec.workerCode}</div>
                          <div className="text-xs font-mono text-slate-500" dir="ltr">{rec.workerCode}</div>
                        </button>
                      </td>
                      <td className="py-3 px-4 text-slate-600">{rec.location || '—'}</td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap" dir="ltr">{rec.date || '—'}</td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-700">{rec.quantity}</td>
                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleDeleteRecord(rec)}
                          className="p-2 text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                          title="حذف السجل"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  };

  return (
    <div className="relative isolate min-h-screen flex print:bg-white">
      <NewKairoBackdrop variant={isDarkGlassView ? 'dashboardDark' : 'dashboard'} />
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden no-print"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Right-hand Dark Navy Sidebar matching RMED portal */}
      <aside
        className={`no-print fixed lg:sticky top-0 right-0 z-50 h-screen w-[264px] shrink-0 bg-[#0f223d] text-white flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Brand card */}
        <div className="p-4 border-b border-white/10">
          <div className="bg-white rounded-xl px-3 py-2 flex items-center justify-between gap-2">
            <div className="flex-1 flex justify-center">
              <RmedLogo variant="light" size="lg" />
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1 text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
              aria-label="إغلاق القائمة"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="text-center mt-2.5">
            <div className="text-[10px] font-bold tracking-[0.16em] text-[#f97316] uppercase">
              HSE Management System
            </div>
            <div className="text-[10px] text-slate-300 mt-0.5">
              Safety Today ... A Better Tomorrow
            </div>
          </div>
        </div>

        {/* Scrollable grouped navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
          {SIDEBAR_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              <div className="px-3 text-[10px] font-bold tracking-wider text-slate-400 uppercase mb-1">
                {group.title}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors text-right cursor-pointer ${
                      isActive
                        ? 'bg-[#f97316] text-white'
                        : 'text-slate-200 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Bottom user profile & logout */}
        <div className="p-3 border-t border-white/10 space-y-2">
          <button
            type="button"
            onClick={() => navigate('profile')}
            className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-right transition-colors cursor-pointer ${
              activeView === 'profile'
                ? 'bg-white/15 ring-1 ring-amber-400/50'
                : 'hover:bg-white/10'
            }`}
            title="عرض الملف الشخصي"
          >
            <div className="w-8 h-8 rounded-full bg-[#f97316] text-white font-bold text-xs flex items-center justify-center shrink-0">
              {(user.displayName || user.email || 'M').charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-white truncate">
                {user.displayName || 'مدير السلامة'}
              </div>
              <div className="text-[10px] text-slate-300 truncate" dir="ltr">
                {user.email}
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-red-200 bg-white/5 hover:bg-red-500/20 border border-white/10 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            تسجيل الخروج
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header Bar */}
        <header
          className={`no-print sticky top-0 z-30 backdrop-blur-md border-b px-4 sm:px-6 transition-colors ${
            isDarkGlassView
              ? 'bg-slate-900/75 border-white/10 text-white py-2.5 min-h-16'
              : 'bg-white/90 border-slate-200/80 h-16'
          } flex flex-wrap items-center justify-between gap-3`}
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 bg-[#f97316] text-white rounded-lg hover:bg-[#ea580c] shrink-0 cursor-pointer"
              aria-label="فتح القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>

            {isExecutiveDashboard ? (
              <div className="min-w-0">
                <div className="text-sm sm:text-base font-extrabold text-white truncate">
                  لوحة التحكم الرئيسية • RMED V3
                </div>
                <div className="text-[11px] text-slate-300 truncate">
                  NEWKAIRO - حي الأعمال والتجزئة • G Developments
                </div>
              </div>
            ) : activeView === 'activity_today' ? (
              <div className="min-w-0">
                <div className="text-sm sm:text-base font-extrabold text-white truncate">
                  نشاط اليوم للمشرفين • RMED V3
                </div>
                <div className="text-[11px] text-slate-300 truncate">
                  NEWKAIRO - حي الأعمال والتجزئة • G Developments
                </div>
              </div>
            ) : (
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="بحث شامل في البوابة..."
                  className="w-full pr-9 pl-3 py-2 text-xs bg-slate-100 border border-transparent focus:border-[#0f223d] focus:bg-white rounded-full focus:outline-none transition-colors"
                />
              </div>
            )}
          </div>

          {isExecutiveDashboard && (
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <div className="relative w-44 sm:w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="بحث في البلاغات والتصاريح..."
                  className="w-full pr-8 pl-3 py-1.5 text-xs bg-white/10 text-white placeholder:text-slate-400 border border-white/15 focus:border-amber-400/60 focus:bg-white/15 rounded-full focus:outline-none transition-colors"
                />
              </div>

              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold whitespace-nowrap ${
                  accidentsCount === 0
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                    : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                {accidentsCount === 0
                  ? 'الموقع آمن • صفر حوادث (LTI-Free)'
                  : `تنبيه • ${accidentsCount} حوادث مسجلة`}
              </span>

              <span className="hidden xl:inline text-[11px] text-slate-300 whitespace-nowrap">
                {formattedHeaderDate}
              </span>
            </div>
          )}

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate('profile')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                isDarkGlassView
                  ? 'bg-white/10 text-white border-white/15 hover:bg-white/20'
                  : activeView === 'profile'
                    ? 'bg-[#0f223d] text-white border-[#0f223d]'
                    : 'bg-white/80 text-[#0f223d] border-slate-200 hover:bg-slate-100'
              }`}
              title="الملف الشخصي"
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">الملف الشخصي</span>
            </button>
            <button
              type="button"
              onClick={() => void refreshAll(true)}
              className={`p-2 rounded-lg cursor-pointer ${
                isDarkGlassView
                  ? 'text-slate-200 hover:bg-white/10'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
              title="تحديث البيانات"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <div className="shrink-0">
              <RmedLogo variant={isDarkGlassView ? 'dark' : 'light'} size="md" />
            </div>
          </div>
        </header>

        <main
          className={`flex-1 p-4 sm:p-6 print:p-0 print:max-w-none w-full mx-auto space-y-5 ${
            isDarkGlassView ? 'max-w-[1600px]' : 'max-w-7xl'
          }`}
        >
          {activeView !== 'badges' && (
            <div className="hidden print:flex items-center justify-between border-b-2 border-[#0f223d] pb-3 mb-2">
              <RmedLogo variant="light" size="lg" />
              <div className="text-left text-[11px] font-bold text-[#0f223d]">
                <div>HSE Management System</div>
                <div className="text-slate-500 font-normal">Safety Today ... A Better Tomorrow</div>
              </div>
            </div>
          )}
          <LegacyConnectionBanner />
          {actionBanner && (
            <div
              className={`no-print px-4 py-3.5 text-sm rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                actionBanner.type === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {actionBanner.type === 'warning' && (
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                )}
                <span className="font-semibold">{actionBanner.message}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenProfile(actionBanner.code)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-[#0f223d] text-white hover:bg-[#0a1f3a] cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  {actionBanner.type === 'warning' ? 'فتح ملف إعادة التوعية' : 'فتح ملف QR'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFocusedBadgeCode(actionBanner.code);
                    setActiveView('badges');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-white border border-slate-300 text-[#0f223d] hover:bg-slate-50 cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  طباعة الكارنيه
                </button>
                <button
                  type="button"
                  onClick={() => setActionBanner(null)}
                  className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                  aria-label="إغلاق التنبيه"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {notice && (
            <div className="no-print px-4 py-3 text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
              {notice}
            </div>
          )}

          {error && (
            <div className="no-print px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}

          {renderMainContent()}
        </main>
      </div>

      <WorkerFormModal
        open={workerModalOpen}
        editingWorker={editingWorker}
        onClose={() => {
          setWorkerModalOpen(false);
          setEditingWorker(null);
        }}
        onSave={handleSaveWorker}
      />

      <RecordFormModal
        open={recordModalState.open}
        workers={workers}
        initialKind={recordModalState.kind}
        initialWorkerCode={recordModalState.workerCode}
        onClose={() => setRecordModalState((prev) => ({ ...prev, open: false }))}
        onSave={handleSaveRecord}
      />
    </div>
  );
}
