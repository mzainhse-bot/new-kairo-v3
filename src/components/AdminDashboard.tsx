import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type DragEvent } from 'react';
import { signOut, type User } from 'firebase/auth';
import { QRCodeSVG } from 'qrcode.react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Ban,
  Bell,
  Building2,
  Calendar,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Flame,
  GraduationCap,
  HardHat,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Network,
  Package,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Trash2,
  Truck,
  Upload,
  User as UserIcon,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  Wrench,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL } from '../lib/firebase';
import {
  addRecordAtomic,
  checkIsAdmin,
  deleteRecordAtomic,
  deleteWorkerFromInductionAtomic,
  deriveInventoryItemsFromLogs,
  isRecordOwnedByWorker,
  loadAdminDashboard,
  peekCachedAdminDashboard,
  READ_ONLY_MODE,
  saveQrSettings,
  saveWorkerAtomic,
  type AdminDashboardResult,
  type DashboardSummaryCounts,
  type InductionDeleteScope,
  type SaveWorkerResult,
} from '../lib/hseService';
import {
  computeTrainingTotalHours,
  DEFAULT_TABLE_PAGE_SIZE,
  invalidateCache,
  peekCache,
  updateCacheEntry,
} from '../lib/readOptimizer';
import {
  createOrAssignUserRoleAsAdmin,
  listUserRolesForAdmin,
  setUserRoleAsAdmin,
  type ManagedRole,
  type UserRoleRecord,
} from '../lib/userRolesService';
import { resolveWorkerQrId, type RecordFormInput, type WorkerFormInput } from '../lib/validation';
import type { AppUserRole } from '../lib/authErrors';
import {
  UNAUTHORIZED_MODIFY_MESSAGE,
  usePermissions,
  type PermissionsMatrix,
} from '../lib/permissionsService';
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
import { LegacyExplorerView } from './LegacyExplorerView';
import { HistoricalAnalyticsView } from './HistoricalAnalyticsView';
import { LegacyMigrationToolView } from './LegacyMigrationToolView';
import { UsersRolesView } from './UsersRolesView';
import { RolePermissionsView } from './RolePermissionsView';
import { HseTeamsView } from './HseTeamsView';
import { MyProfileView } from './MyProfileView';
import { ExecutiveDashboardView } from './ExecutiveDashboardView';
import { EmployeeLiteHome } from './EmployeeLiteHome';
import { QrScannerModal } from './QrScannerModal';
import { NewKairoBackdrop } from './NewKairoBackdrop';
import { PublicStatsPublisherCard } from './PublicStatsPublisherCard';
import { loadPublicPortalStats } from '../lib/publicStatsService';
import {
  loadBaselineValues,
  peekCachedBaselineValues,
  type ProjectBaselineValues,
} from '../lib/baselineService';
import {
  buildAndSaveCompactSnapshot,
  compactSnapshotWorkerToWorker,
  loadCompactSnapshot,
  loadMyReportsLowRead,
  myReportsCacheKey,
  peekCompactSnapshot,
  type CompactPublicSnapshot,
} from '../lib/v3MigratedAdapter';
import {
  migrateAllFirestoreToSupabase,
  subscribeRealtimeHseNotifications,
  USE_SUPABASE,
  type MigrationProgressReport,
  type MigrationSummary,
  type RealtimeHseNotification,
} from '../lib/supabaseAdapter';
import { SUPABASE_KEY_CONFIG_ERROR } from '../lib/supabaseClient';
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

// ============================================================================
// System Users Only (In-Place in Employees View · 30-Min Cache · Read-Only Safe)
// ============================================================================
const LOCAL_SYSTEM_USERS_KEY = 'rmed_system_users_local_v1';
const LOCAL_SYSTEM_USER_OVERRIDES_KEY = 'rmed_system_user_overrides_v1';

interface LocalSystemUserEntry extends UserRoleRecord {
  roleLabelCustom?: string;
  source: 'system' | 'migrated_user' | 'local';
}

interface SystemUserOverride {
  active?: boolean;
  role?: ManagedRole;
  roleLabelCustom?: string;
  notes?: string;
}

const SYSTEM_ROLE_OPTIONS: Array<{ value: ManagedRole; label: string }> = [
  { value: 'ADMIN', label: 'مدير النظام' },
  { value: 'SUPERVISOR', label: 'مشرف سلامة' },
  { value: 'MEDICAL', label: 'مسؤول طبي' },
  { value: 'SUPERVISOR', label: 'مدرب' },
  { value: 'VISITOR', label: 'حساب زائر (موقوف)' },
];

function getSystemUserRoleLabel(u: LocalSystemUserEntry): string {
  if (u.roleLabelCustom && u.roleLabelCustom.trim()) return u.roleLabelCustom.trim();
  const note = (u.notes || '').toLowerCase();
  if (u.role === 'ADMIN') return 'مدير النظام';
  if (u.role === 'MEDICAL') return 'مسؤول طبي';
  if (u.role === 'SUPERVISOR') {
    if (note.includes('مدرب') || note.includes('trainer')) return 'مدرب';
    return 'مشرف سلامة';
  }
  if (u.role === 'EMPLOYEE') {
    if (note.includes('مدرب') || note.includes('trainer')) return 'مدرب';
    return 'موظف';
  }
  return 'مستخدم غير مفعّل';
}

function getSystemUserRoleBadgeCls(u: LocalSystemUserEntry): string {
  const label = getSystemUserRoleLabel(u);
  if (u.role === 'ADMIN') return 'bg-amber-500/20 text-amber-200 border-amber-400/35';
  if (label === 'مدرب') return 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-400/35';
  if (u.role === 'MEDICAL') return 'bg-cyan-500/20 text-cyan-200 border-cyan-400/35';
  if (u.role === 'SUPERVISOR' || u.role === 'EMPLOYEE') {
    return 'bg-sky-500/20 text-sky-200 border-sky-400/35';
  }
  return 'bg-white/10 text-slate-300 border-white/20';
}

function readLocalSystemUsers(): LocalSystemUserEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_SYSTEM_USERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalSystemUserEntry[]) : [];
  } catch {
    return [];
  }
}

function writeLocalSystemUsers(items: LocalSystemUserEntry[]): void {
  try {
    localStorage.setItem(LOCAL_SYSTEM_USERS_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota restrictions
  }
}

function readLocalSystemUserOverrides(): Record<string, SystemUserOverride> {
  try {
    const raw = localStorage.getItem(LOCAL_SYSTEM_USER_OVERRIDES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, SystemUserOverride>) : {};
  } catch {
    return {};
  }
}

function writeLocalSystemUserOverrides(map: Record<string, SystemUserOverride>): void {
  try {
    localStorage.setItem(LOCAL_SYSTEM_USER_OVERRIDES_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota restrictions
  }
}

// ============================================================================
// Training Management (In-Place · NEWKAIRO Glass · Local-First Read-Only Safe)
// ============================================================================
const LOCAL_TRAINING_SESSIONS_KEY = 'rmed_training_sessions_v1';
const LOCAL_WORKER_TRAINING_LINKS_KEY = 'rmed_worker_training_links_v1';
const MAX_TRAINING_IMAGES = 6;

type TrainingPassStatus = 'اجتاز' | 'لم يجتز' | 'قيد التقييم';
type TrainingDurationHours = 1 | 2 | 3;

interface TrainingTraineeItem {
  id: string;
  workerCode: string;
  traineeName: string;
  jobTitle: string;
  companyName: string;
  inductionAttended: boolean;
  inductionDetail?: string;
  passStatus: TrainingPassStatus;
}

interface TrainingSessionRecord {
  id: string;
  trainingCode: string;
  title: string;
  specialty: string;
  trainingDate: string;
  trainingTime: string;
  trainingDateTime: string;
  location: string;
  companyName: string;
  trainerName: string;
  durationHours: TrainingDurationHours;
  totalTrainingHours: number;
  trainees: TrainingTraineeItem[];
  trainingImages: string[];
  attendanceSheetImages: string[];
  notes: string;
  createdBy?: string;
  createdByUid?: string;
  createdByEmail?: string;
  createdByName?: string;
  createdAt: string;
}

interface TrainingDraftState {
  trainingCode: string;
  title: string;
  specialty: string;
  customSpecialty: string;
  trainingDate: string;
  trainingTime: string;
  location: string;
  companyName: string;
  trainerName: string;
  durationHours: TrainingDurationHours;
  trainees: TrainingTraineeItem[];
  trainingImages: string[];
  attendanceSheetImages: string[];
  notes: string;
}

interface QualifiedPersonItem {
  key: string;
  category: string;
  workerCode: string;
  name: string;
  jobTitle: string;
  companyName: string;
  courseTitle: string;
  lastDate: string;
  inductionAttended: boolean;
  passStatus: TrainingPassStatus;
}

const CORE_SPECIALTIES = [
  'مشغلي المعدات',
  'السائقين',
  'مستخدمي الأدوات الكهربائية',
] as const;

const SPECIALTY_PRESETS = [
  'مشغلي المعدات',
  'السائقين',
  'مستخدمي الأدوات الكهربائية',
  'الأعمال على ارتفاع',
  'العمل في الأماكن المغلقة',
  'الأعمال الساخنة',
  'الرفع والتصبين',
  'عام / توعية سلامة',
];

function normalizeArabicLookup(value?: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

function normalizeTrainingCodeKey(value?: string): string {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/^#/, '')
    .replace(/\s+/g, '');
}

function classifyTrainingSpecialty(specialty?: string, title?: string): string {
  const combined = normalizeArabicLookup(`${specialty || ''} ${title || ''}`);
  if (
    /مشغل|معدات ثقيله|تشغيل معد|كلارك|فورك|لودر|حفار|ونش|رافع|بوكلين|بوبكات|equipment|forklift|crane|loader|excavator|bobcat|boom\s*lift|man\s*lift|telehandler/.test(
      combined,
    )
  ) {
    return 'مشغلي المعدات';
  }
  if (
    /سائق|سواقه|قياده|مركب|سيار|شاحن|تريلا|ميني باص|اتوبيس|نقل|driver|driving|defensive|vehicle|truck|bus/.test(
      combined,
    )
  ) {
    return 'السائقين';
  }
  if (
    /ادوات كهرب|عدد كهرب|اداه كهرب|صاروخ|هيلتي|شنيور|جلخ|منشار|مثقاب|لحام|power\s*tool|grinder|drill|saw|cutting|welding/.test(
      combined,
    )
  ) {
    return 'مستخدمي الأدوات الكهربائية';
  }
  const cleanSpec = String(specialty || '').trim();
  if (cleanSpec && cleanSpec !== 'أخرى') return cleanSpec;
  if (/ارتفاع|سقال|work\s*at\s*height|wah|harness|scaffold/.test(combined)) {
    return 'الأعمال على ارتفاع';
  }
  if (/مغلق|confined\s*space/.test(combined)) {
    return 'العمل في الأماكن المغلقة';
  }
  if (/ساخن|حريق|اطفاء|hot\s*work|fire/.test(combined)) {
    return 'الأعمال الساخنة';
  }
  if (/رفع|تصبين|rigging|lifting|sling/.test(combined)) {
    return 'الرفع والتصبين';
  }
  return 'عام / توعية سلامة';
}

function readLocalTrainingSessions(): TrainingSessionRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_TRAINING_SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as TrainingSessionRecord[]).map((s) => ({
      ...s,
      trainees: Array.isArray(s.trainees) ? s.trainees : [],
      trainingImages: Array.isArray(s.trainingImages) ? s.trainingImages : [],
      attendanceSheetImages: Array.isArray(s.attendanceSheetImages) ? s.attendanceSheetImages : [],
      totalTrainingHours: computeTrainingTotalHours({
        totalTrainingHours: s.totalTrainingHours,
        trainees: s.trainees,
        durationHours: s.durationHours,
      }),
    }));
  } catch {
    return [];
  }
}

function writeLocalTrainingSessions(sessions: TrainingSessionRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_TRAINING_SESSIONS_KEY, JSON.stringify(sessions));
  } catch {
    // Handle storage quota gracefully
  }
}

function buildWorkerTrainingLinks(sessions: TrainingSessionRecord[], createdBy = 'local'): HseRecord[] {
  const links: HseRecord[] = [];
  for (const s of sessions) {
    const trainees = Array.isArray(s.trainees) ? s.trainees : [];
    for (const t of trainees) {
      const code = (t.workerCode || '').trim() || `NAME:${t.traineeName.trim()}`;
      const inductionTag = t.inductionAttended
        ? 'محاضرة التوعية: مسجل'
        : 'محاضرة التوعية: غير مسجل';
      const detailParts = [
        s.specialty ? `التخصص: ${s.specialty}` : '',
        s.trainingCode ? `الكود: ${s.trainingCode}` : '',
        t.companyName || s.companyName ? `الشركة: ${t.companyName || s.companyName}` : '',
        inductionTag,
        s.notes ? s.notes : '',
      ].filter(Boolean);
      links.push({
        id: `local-trlink-${s.id}-${t.id}`,
        workerCode: code,
        workerName: t.traineeName,
        kind: 'training',
        title: s.title || s.specialty || 'دورة تدريبية',
        subtitle: `المدرب: ${s.trainerName || '—'} · المدة: ${s.durationHours} ساعة · الحالة: ${t.passStatus || 'اجتاز'}`,
        location: s.location || '',
        quantity: Number(s.durationHours) || 1,
        date: s.trainingDateTime || s.trainingDate || '',
        notes: detailParts.join(' · '),
        createdBy,
      });
    }
  }
  return links;
}

function writeLocalWorkerTrainingLinks(links: HseRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_WORKER_TRAINING_LINKS_KEY, JSON.stringify(links));
  } catch {
    // Handle storage quota gracefully
  }
}

function readCachedSnapshotInduction(): Array<{ code?: string; name?: string; job?: string; company?: string; detail?: string }> {
  if (typeof window === 'undefined') return [];
  const results: Array<{ code?: string; name?: string; job?: string; company?: string; detail?: string }> = [];
  try {
    const raw = window.localStorage.getItem('rmed_v3_snapshot_v1');
    if (!raw) return results;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const scanArr = (arr: unknown, label: string) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const mod = String(rec.module || '').toLowerCase();
        const kind = String(rec.kind || '').toLowerCase();
        const id = String(rec.id || '').toLowerCase();
        const title = String(rec.title || '').toLowerCase();
        if (
          mod === 'induction' ||
          id.startsWith('mig-induction-') ||
          (kind === 'training' && (title.includes('induction') || title.includes('توعية')))
        ) {
          results.push({
            code: String(rec.workerCode || rec.code || ''),
            name: String(rec.workerName || rec.name || rec.operator || ''),
            job: String(rec.job || rec.jobTitle || ''),
            company: String(rec.company || rec.companyName || ''),
            detail: `${rec.title || label}${rec.date ? ` · ${rec.date}` : ''}`,
          });
        }
      }
    };
    scanArr(parsed.records, 'محاضرة التوعية');
    scanArr(parsed.portalEntries, 'محاضرة التوعية');
    scanArr(parsed.induction, 'محاضرة التوعية');
    if (parsed.data && typeof parsed.data === 'object') {
      const dataObj = parsed.data as Record<string, unknown>;
      scanArr(dataObj.records, 'محاضرة التوعية');
      scanArr(dataObj.portalEntries, 'محاضرة التوعية');
    }
  } catch {
    // Ignore malformed cache
  }
  return results;
}

const HIDDEN_INDUCTION_KEYS_STORAGE = 'rmed_v3_deleted_induction_keys_v1';

function readHiddenInductionKeys(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HIDDEN_INDUCTION_KEYS_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((v) => String(v || '').trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function writeHiddenInductionKeys(keys: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HIDDEN_INDUCTION_KEYS_STORAGE, JSON.stringify(keys));
  } catch {
    // Ignore storage quota issues
  }
}

async function compressTrainingImage(file: File, maxDim = 480, quality = 0.48): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('الملف المختار ليس صورة صالحة.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذّر قراءة الصورة.'));
      el.src = objectUrl;
    });
    const w0 = img.naturalWidth || img.width || 1;
    const h0 = img.naturalHeight || img.height || 1;
    const ratio = Math.min(1, maxDim / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * ratio));
    const h = Math.max(1, Math.round(h0 * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('المتصفح لا يدعم ضغط الصور.');
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function getTodayDateStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getCurrentTimeStr(): string {
  const d = new Date();
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function formatHoursArabic(hours: number): string {
  const clean = Math.round((Number(hours) || 0) * 10) / 10;
  return `${clean} ساعة تدريب`;
}

function createEmptyTrainingDraft(nextCode: string): TrainingDraftState {
  return {
    trainingCode: nextCode,
    title: '',
    specialty: 'مشغلي المعدات',
    customSpecialty: '',
    trainingDate: getTodayDateStr(),
    trainingTime: getCurrentTimeStr(),
    location: '',
    companyName: '',
    trainerName: '',
    durationHours: 1,
    trainees: [],
    trainingImages: [],
    attendanceSheetImages: [],
    notes: '',
  };
}

const SIDEBAR_GROUPS: SidebarGroup[] = [
  {
    title: 'MAIN',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'supervisors', label: 'لوحة المشرفين ونشاط اليوم', icon: UserCheck },
      { id: 'hse_teams', label: 'فرق السلامة والشركات (HSE Teams)', icon: Network },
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
      { id: 'weekly', label: 'المحاضرة الأسبوعية (Weekly Lecture)', icon: ClipboardCheck },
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
      { id: 'users_roles', label: 'المستخدمون ونقاط النشاط والصلاحيات', icon: ShieldCheck },
      { id: 'roles_permissions', label: 'إدارة الأدوار والصلاحيات', icon: UserCog },
      { id: 'legacy_analytics', label: 'الإحصائيات التاريخية (COUNT)', icon: BarChart3 },
      { id: 'legacy_explorer', label: 'مستكشف البيانات التاريخية', icon: Database },
      { id: 'legacy_migration', label: 'ترحيل البيانات التاريخية (Path A)', icon: FileSpreadsheet },
      { id: 'import', label: 'استيراد وتنظيف الداتا', icon: FileSpreadsheet },
    ],
  },
];

interface AdminDashboardProps {
  user: User;
  userRole?: AppUserRole;
  onMatrixChanged?: (matrix: PermissionsMatrix) => void;
  onOpenProfile: (code: string, worker?: Worker) => void;
  onQrSettingsChanged: (settings: QrSettings) => void;
}

export function AdminDashboard({
  user,
  userRole,
  onMatrixChanged,
  onOpenProfile,
  onQrSettingsChanged,
}: AdminDashboardProps) {
  const perms = usePermissions();
  const [activeView, setActiveView] = useState<NavViewId>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isOwnerOrAdmin, setIsOwnerOrAdmin] = useState<boolean>(
    () =>
      Boolean(user.emailVerified) &&
      user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase(),
  );
  const canRunSupabaseMigration =
    perms.isOwner ||
    isOwnerOrAdmin ||
    perms.canManageRolesAndDelete ||
    user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
  // Authenticated employees have View & Create All access across non-admin modules;
  // Edit/Delete of other users' records and admin-only pages stay strictly gated.
  const isEmployeeLiteMode = false;
  useEffect(() => {
    let active = true;
    void checkIsAdmin(user.uid, user.email, user.emailVerified).then((ok) => {
      if (active) setIsOwnerOrAdmin(ok);
    });
    return () => {
      active = false;
    };
  }, [user.uid, user.email, user.emailVerified]);
  const [rtNotifications, setRtNotifications] = useState<RealtimeHseNotification[]>(() => {
    try {
      const raw = localStorage.getItem('rmed_rt_notifications_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as RealtimeHseNotification[]).slice(0, 25) : [];
    } catch {
      return [];
    }
  });
  const [rtDropdownOpen, setRtDropdownOpen] = useState(false);
  const [rtToast, setRtToast] = useState<RealtimeHseNotification | null>(null);
  const [rtSoundMuted, setRtSoundMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem('rmed_rt_sound_muted_v1') === '1';
    } catch {
      return false;
    }
  });
  const [rtBrowserPerm, setRtBrowserPerm] = useState<'default' | 'granted' | 'denied' | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  });
  const rtBellRef = useRef<HTMLDivElement | null>(null);
  const rtSeenKeysRef = useRef<Set<string>>(new Set());
  const rtToastTimerRef = useRef<number | null>(null);
  const rtSoundMutedRef = useRef<boolean>(rtSoundMuted);
  useEffect(() => {
    rtSoundMutedRef.current = rtSoundMuted;
  }, [rtSoundMuted]);

  const rtUnreadCount = useMemo(
    () => rtNotifications.reduce((acc, n) => acc + (n.read ? 0 : 1), 0),
    [rtNotifications],
  );

  const playRealtimeChime = useCallback((isCritical: boolean) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const playTone = (freq: number, startOffset: number, duration: number, gainPeak: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = isCritical ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
        gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + startOffset);
        osc.stop(ctx.currentTime + startOffset + duration + 0.02);
      };
      if (isCritical) {
        // Clearer double chime for critical events (nearMiss, violations, ncr, observations)
        playTone(880, 0, 0.17, 0.18);
        playTone(1046.5, 0.21, 0.22, 0.2);
      } else {
        // Gentle short single chime for normal events
        playTone(659.25, 0, 0.18, 0.12);
      }
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 900);
    } catch {
      // Ignore autoplay / restricted audio context errors
    }
  }, []);

  const persistRtNotifications = useCallback((next: RealtimeHseNotification[]) => {
    try {
      localStorage.setItem('rmed_rt_notifications_v1', JSON.stringify(next.slice(0, 25)));
    } catch {
      // Ignore storage quota issues
    }
  }, []);

  const handleToggleRtSound = useCallback(() => {
    setRtSoundMuted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('rmed_rt_sound_muted_v1', next ? '1' : '0');
      } catch {
        // Ignore storage error
      }
      if (!next) {
        playRealtimeChime(false);
      }
      return next;
    });
  }, [playRealtimeChime]);

  const handleRequestBrowserNotifPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setRtBrowserPerm('unsupported');
      return;
    }
    try {
      const res = await Notification.requestPermission();
      setRtBrowserPerm(res);
    } catch {
      // Ignore blocked permission requests
    }
  }, []);

  const handleMarkAllRtRead = useCallback(() => {
    setRtNotifications((prev) => {
      const next = prev.map((n) => (n.read ? n : { ...n, read: true }));
      persistRtNotifications(next);
      return next;
    });
  }, [persistRtNotifications]);

  const handleClearAllRt = useCallback(() => {
    setRtNotifications([]);
    persistRtNotifications([]);
  }, [persistRtNotifications]);

  const formatRtTime = useCallback((iso: string): string => {
    try {
      const ts = new Date(iso).getTime();
      if (!Number.isFinite(ts)) return '';
      const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
      if (diffSec < 60) return 'الآن';
      const diffMin = Math.floor(diffSec / 60);
      if (diffMin < 60) return `منذ ${diffMin} د`;
      const diffHr = Math.floor(diffMin / 60);
      if (diffHr < 24) return `منذ ${diffHr} س`;
      return new Date(iso).toLocaleString('ar-EG', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }, []);

  // Close Bell dropdown on outside click
  useEffect(() => {
    if (!rtDropdownOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rtBellRef.current && !rtBellRef.current.contains(e.target as Node)) {
        setRtDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [rtDropdownOpen]);

  // Single lightweight Supabase Realtime subscription (INSERT only, zero polling)
  useEffect(() => {
    if (!USE_SUPABASE || !user.uid) return;
    const seen = rtSeenKeysRef.current;
    const unsubscribe = subscribeRealtimeHseNotifications({
      currentUserId: user.uid,
      currentUserEmail: user.email,
      onNotification: (item) => {
        if (seen.has(item.key)) return;
        seen.add(item.key);
        if (seen.size > 200) {
          const first = seen.values().next().value;
          if (first) seen.delete(first);
        }

        setRtNotifications((prev) => {
          if (prev.some((n) => n.key === item.key)) return prev;
          const next = [item, ...prev].slice(0, 25);
          persistRtNotifications(next);
          return next;
        });

        setRtToast(item);
        if (rtToastTimerRef.current !== null) {
          window.clearTimeout(rtToastTimerRef.current);
        }
        rtToastTimerRef.current = window.setTimeout(() => {
          setRtToast((cur) => (cur?.key === item.key ? null : cur));
          rtToastTimerRef.current = null;
        }, 6000);

        if (!rtSoundMutedRef.current) {
          playRealtimeChime(item.isCritical);
        }

        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          try {
            const notif = new Notification(`🔔 ${item.labelAr} — بواسطة: ${item.actorName}`, {
              body: item.title,
              tag: item.key,
            });
            notif.onclick = () => {
              try {
                window.focus();
                setRtNotifications((prev) => {
                  const next = prev.map((n) => (n.key === item.key ? { ...n, read: true } : n));
                  persistRtNotifications(next);
                  return next;
                });
                setActiveView(item.targetView as NavViewId);
                notif.close();
              } catch {
                // Ignore focus/close errors
              }
            };
          } catch {
            // Ignore restricted browser Notification contexts
          }
        }
      },
    });

    return () => {
      if (rtToastTimerRef.current !== null) {
        window.clearTimeout(rtToastTimerRef.current);
        rtToastTimerRef.current = null;
      }
      unsubscribe();
    };
  }, [user.uid, user.email, persistRtNotifications, playRealtimeChime]);

  const [publishedSafeManHours, setPublishedSafeManHours] = useState<number | null>(null);
  const [baselineValues, setBaselineValues] = useState<ProjectBaselineValues | null>(() =>
    peekCachedBaselineValues(),
  );
  const [showStatsPublisher, setShowStatsPublisher] = useState(false);
  const [compactSnapshot, setCompactSnapshot] = useState<CompactPublicSnapshot | null>(() =>
    peekCompactSnapshot(),
  );
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [sbMigrationBusy, setSbMigrationBusy] = useState(false);
  const [sbMigrationProgress, setSbMigrationProgress] =
    useState<MigrationProgressReport | null>(null);
  const [sbMigrationSummary, setSbMigrationSummary] =
    useState<MigrationSummary | null>(null);
  const [sbMigrationError, setSbMigrationError] = useState<string | null>(null);
  const [myReports, setMyReports] = useState<PortalEntry[]>(
    () => peekCache<PortalEntry[]>(myReportsCacheKey(user.uid)) || [],
  );
  const [loadingMyReports, setLoadingMyReports] = useState(false);

  const [workers, setWorkers] = useState<Worker[]>([]);
  const [hiddenInductionKeys, setHiddenInductionKeys] = useState<string[]>(() =>
    readHiddenInductionKeys(),
  );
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
  const [bgSyncing, setBgSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'warning';
    message: string;
    code: string;
  } | null>(null);

  const [globalSearch, setGlobalSearch] = useState('');
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [systemUserStatusFilter, setSystemUserStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [systemUserSearchLocal, setSystemUserSearchLocal] = useState('');
  const [systemUsersVisibleLimit, setSystemUsersVisibleLimit] = useState<number>(DEFAULT_TABLE_PAGE_SIZE);
  const [systemUsersRemote, setSystemUsersRemote] = useState<UserRoleRecord[]>([]);
  const [systemUsersLocal, setSystemUsersLocal] = useState<LocalSystemUserEntry[]>(() =>
    readLocalSystemUsers(),
  );
  const [systemUserOverrides, setSystemUserOverrides] = useState<Record<string, SystemUserOverride>>(() =>
    readLocalSystemUserOverrides(),
  );
  const [systemUsersLoading, setSystemUsersLoading] = useState(false);
  const [systemUsersLoadedOnce, setSystemUsersLoadedOnce] = useState(false);
  const [systemUsersRefreshing, setSystemUsersRefreshing] = useState(false);
  const [systemUsersError, setSystemUsersError] = useState<string | null>(null);
  const [viewingSystemUser, setViewingSystemUser] = useState<LocalSystemUserEntry | null>(null);
  const [addSystemUserOpen, setAddSystemUserOpen] = useState(false);
  const [newSysUserName, setNewSysUserName] = useState('');
  const [newSysUserEmail, setNewSysUserEmail] = useState('');
  const [newSysUserRoleLabel, setNewSysUserRoleLabel] = useState('مشرف سلامة');
  const [newSysUserActive, setNewSysUserActive] = useState(true);
  const [newSysUserCompany, setNewSysUserCompany] = useState('');
  const [newSysUserNotes, setNewSysUserNotes] = useState('');
  const [newSysUserError, setNewSysUserError] = useState<string | null>(null);
  const [savingSystemUser, setSavingSystemUser] = useState(false);

  const [workerModalOpen, setWorkerModalOpen] = useState(false);
  const [editingWorker, setEditingWorker] = useState<Worker | null>(null);
  const [recordModalState, setRecordModalState] = useState<{
    open: boolean;
    kind: RecordKind;
    workerCode: string;
  }>({ open: false, kind: 'training', workerCode: '' });
  const [focusedBadgeCode, setFocusedBadgeCode] = useState<string | null>(null);

  // Training Management (In-Place State)
  const [trainingSessions, setTrainingSessions] = useState<TrainingSessionRecord[]>(() =>
    readLocalTrainingSessions(),
  );
  const [trainingFormOpen, setTrainingFormOpen] = useState(false);
  const [editingTrainingId, setEditingTrainingId] = useState<string | null>(null);
  const [trainingDraft, setTrainingDraft] = useState<TrainingDraftState>(() =>
    createEmptyTrainingDraft('#TR-1001'),
  );
  const [trainingFormError, setTrainingFormError] = useState<string | null>(null);
  const [traineeSearchInput, setTraineeSearchInput] = useState('');
  const [traineeDropdownOpen, setTraineeDropdownOpen] = useState(false);
  const [traineeFeedback, setTraineeFeedback] = useState<{
    type: 'success' | 'warning';
    text: string;
  } | null>(null);
  const [isDraggingTrainImgs, setIsDraggingTrainImgs] = useState(false);
  const [isDraggingSheetImgs, setIsDraggingSheetImgs] = useState(false);
  const trainImgInputRef = useRef<HTMLInputElement | null>(null);
  const sheetImgInputRef = useRef<HTMLInputElement | null>(null);
  const trainingQrWrapRef = useRef<HTMLDivElement | null>(null);
  const [trainingSearchLocal, setTrainingSearchLocal] = useState('');
  const [trainingFilterSpecialty, setTrainingFilterSpecialty] = useState('all');
  const [qualifiedCategoryFilter, setQualifiedCategoryFilter] = useState<string>('مشغلي المعدات');
  const [qualifiedSearch, setQualifiedSearch] = useState('');
  const [viewingTrainingSession, setViewingTrainingSession] =
    useState<TrainingSessionRecord | null>(null);
  const [trainingLightbox, setTrainingLightbox] = useState<{
    images: string[];
    index: number;
    title: string;
  } | null>(null);
  const [trainingLightboxZoom, setTrainingLightboxZoom] = useState(1);

  const applyDashboardData = useCallback(
    (data: AdminDashboardResult) => {
      setWorkers(data.workers);
      setRecords(data.records);
      setPermits(data.permits);
      setPortalEntries(data.portalEntries);
      setDailyCounts(data.dailyCounts);
      setInventoryItems(data.inventoryItems);
      setQrSettings(data.qrSettings);
      onQrSettingsChanged(data.qrSettings);
      setSummaryCounts({
        workers: data.workers.length,
        records: data.records.length,
        permits: data.permits.length,
        portalEntries: data.portalEntries.length,
        dailyCounts: data.dailyCounts.length,
        inventoryItems: data.inventoryItems.length,
        migratedTotal:
          data.workers.length +
          data.records.length +
          data.permits.length +
          data.portalEntries.length,
        source: data.cacheSource,
        fetchedAt: data.fetchedAt,
      });
    },
    [onQrSettingsChanged],
  );

  const refreshAll = useCallback(
    async (forceRefresh = false) => {
      const cachedNow = !forceRefresh ? peekCachedAdminDashboard() : null;
      if (cachedNow) {
        // 0ms Stale-While-Revalidate: show cached Supabase snapshot immediately with ZERO blocking spinner
        applyDashboardData(cachedNow);
        setLoading(false);
        setBgSyncing(true);
        setError(null);
        try {
          const freshLight = await loadAdminDashboard({
            forceRefresh: true,
            deferHeavy: true,
            onHeavyReady: (fullData) => {
              applyDashboardData(fullData);
              setBgSyncing(false);
            },
            onHeavyError: () => {
              setBgSyncing(false);
            },
          });
          if (freshLight.workers.length > 0 || cachedNow.workers.length === 0) {
            applyDashboardData(freshLight);
          } else {
            // Update light collections immediately without clearing already-rendered cached workers/heavy items
            setPermits(freshLight.permits);
            setDailyCounts(freshLight.dailyCounts);
            setQrSettings(freshLight.qrSettings);
            onQrSettingsChanged(freshLight.qrSettings);
          }
          if (!USE_SUPABASE) setBgSyncing(false);
        } catch (bgErr) {
          console.warn('[SWR BG REFRESH WARNING]', bgErr);
          setBgSyncing(false);
        }
        return;
      }

      if (forceRefresh) {
        setBgSyncing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        let heavyDeferred = false;
        const data = await loadAdminDashboard({
          forceRefresh,
          deferHeavy: USE_SUPABASE,
          onHeavyReady: (fullData) => {
            applyDashboardData(fullData);
            setBgSyncing(false);
          },
          onHeavyError: () => {
            setBgSyncing(false);
          },
        });
        heavyDeferred = USE_SUPABASE;
        applyDashboardData(data);
        setLoading(false);
        if (heavyDeferred) {
          setBgSyncing(true);
        } else {
          setBgSyncing(false);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذّر تحميل بيانات البوابة.');
        setLoading(false);
        setBgSyncing(false);
      }
    },
    [applyDashboardData],
  );

  // 0-read sync from optimistic localStorage cache after inventory/store writes
  const syncDashboardFromCache = useCallback(async () => {
    const cached = peekCache<{
      workers?: Worker[];
      records?: HseRecord[];
      permits?: Permit[];
      portalEntries?: PortalEntry[];
      dailyCounts?: DailyCountRecord[];
      inventoryItems?: InventoryItem[];
      qrSettings?: QrSettings;
    }>('dashboard:initialSnapshot:v3');
    if (cached && Array.isArray(cached.portalEntries)) {
      setPortalEntries(cached.portalEntries);
      if (Array.isArray(cached.workers)) setWorkers(cached.workers);
      if (Array.isArray(cached.records)) setRecords(cached.records);
      if (Array.isArray(cached.permits)) setPermits(cached.permits);
      if (Array.isArray(cached.inventoryItems)) setInventoryItems(cached.inventoryItems);
      return;
    }
    const bundle = peekCache<{
      workers: Worker[];
      records: HseRecord[];
      permits: Permit[];
      portalEntries: PortalEntry[];
    }>('v3:migratedBundle:clinic:v2');
    if (bundle && Array.isArray(bundle.portalEntries)) {
      setPortalEntries(bundle.portalEntries);
    }
  }, []);

  const derivedInventoryItems = useMemo(() => {
    const storeDerived = deriveInventoryItemsFromLogs('store', portalEntries);
    const clinicDerived = deriveInventoryItemsFromLogs('clinic', portalEntries);
    return [...storeDerived, ...clinicDerived, ...inventoryItems];
  }, [portalEntries, inventoryItems]);

  const handleRefreshEmployeeLite = useCallback(
    async (forceRefresh = false) => {
      setLoadingMyReports(true);
      setLoading(true);
      try {
        if (forceRefresh) {
          const [snap, reports] = await Promise.all([
            loadCompactSnapshot({ forceRefresh: true }),
            loadMyReportsLowRead(user.uid, true),
          ]);
          if (snap) {
            setCompactSnapshot(snap);
            setWorkers(snap.workers.map(compactSnapshotWorkerToWorker));
          }
          setMyReports(reports);
          setPortalEntries(reports);
        } else {
          // 0 Firestore reads after optimistic local write
          const cachedReports = peekCache<PortalEntry[]>(myReportsCacheKey(user.uid)) || [];
          setMyReports(cachedReports);
          setPortalEntries(cachedReports);
        }
      } finally {
        setLoadingMyReports(false);
        setLoading(false);
      }
    },
    [user.uid],
  );

  const handleBuildSnapshot = useCallback(async () => {
    if (!isOwnerOrAdmin || snapshotBusy) return;
    setSnapshotBusy(true);
    setError(null);
    try {
      const res = await buildAndSaveCompactSnapshot({
        workers,
        stats: {
          workersCount: workers.length,
          permitsCount: permits.length,
          trainingCount: records.filter((r) => r.kind === 'training').length,
          observationsCount: portalEntries.filter((e) => e.module === 'observation').length,
          violationsCount: portalEntries.filter(
            (e) => e.module === 'employee_violation' || e.module === 'contractor_violation',
          ).length,
          incidentsCount: portalEntries.filter((e) => e.module === 'accident').length,
          safeManHours: publishedSafeManHours ?? baselineValues?.initialSafeManHours ?? 0,
          projectStatus: 'ACTIVE',
        },
        updatedBy: user.email || user.uid,
      });
      setCompactSnapshot(res.snapshot);
      setNotice(
        `تم تحديث النسخة السريعة (Snapshot): ${res.snapshot.totalWorkers} عامل · ${res.docsWritten} ${res.docsWritten === 1 ? 'مستند' : 'مستندات'} · ~${res.approxKb} KB`,
      );
      setTimeout(() => setNotice(null), 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحديث النسخة السريعة (Snapshot).');
    } finally {
      setSnapshotBusy(false);
    }
  }, [
    isOwnerOrAdmin,
    snapshotBusy,
    workers,
    permits.length,
    records,
    portalEntries,
    publishedSafeManHours,
    baselineValues?.initialSafeManHours,
    user.email,
    user.uid,
  ]);

  const handleMigrateToSupabase = useCallback(async () => {
    if (!canRunSupabaseMigration || sbMigrationBusy) return;
    if (!USE_SUPABASE) {
      setSbMigrationError(
        SUPABASE_KEY_CONFIG_ERROR ||
          'متغيرات Supabase غير مهيّأة حالياً (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).',
      );
      return;
    }
    setSbMigrationBusy(true);
    setSbMigrationError(null);
    setSbMigrationSummary(null);
    setSbMigrationProgress(null);
    setError(null);
    try {
      const summary = await migrateAllFirestoreToSupabase((report) => {
        setSbMigrationProgress(report);
      });
      setSbMigrationSummary(summary);
      if (summary.errors.length > 0) {
        setSbMigrationError(
          `اكتمل الترحيل مع ${summary.errors.length} أخطاء في: ${summary.errors.map((e) => e.collection).join('، ')}`,
        );
      } else {
        setNotice(
          `تم ترحيل ${summary.totalDocsUploaded.toLocaleString('en-US')} سجل من Firebase إلى Supabase وتحديث الكاش المحلي بنجاح.`,
        );
        setTimeout(() => setNotice(null), 7000);
      }
      if (summary.totalDocsUploaded > 0 || summary.errors.length === 0) {
        await refreshAll(true);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'تعذّر ترحيل البيانات من Firebase إلى Supabase.';
      setSbMigrationError(msg);
      setError(msg);
    } finally {
      setSbMigrationBusy(false);
    }
  }, [canRunSupabaseMigration, sbMigrationBusy, refreshAll]);

  const didInitDashboardRef = useRef(false);

  useEffect(() => {
    if (didInitDashboardRef.current) return;
    didInitDashboardRef.current = true;
    let active = true;

    if (isEmployeeLiteMode) {
      // Ultra Low-Read Mode: NEVER auto-load all dashboard collections for employees.
      setLoading(true);
      setLoadingMyReports(true);
      void Promise.all([
        loadCompactSnapshot({ forceRefresh: false }),
        loadMyReportsLowRead(user.uid, false),
      ])
        .then(([snap, reports]) => {
          if (!active) return;
          if (snap) {
            setCompactSnapshot(snap);
            setWorkers(snap.workers.map(compactSnapshotWorkerToWorker));
          }
          setMyReports(reports);
          setPortalEntries(reports);
        })
        .finally(() => {
          if (!active) return;
          setLoadingMyReports(false);
          setLoading(false);
        });
      return () => {
        active = false;
      };
    }

    void refreshAll(false);
    void loadPublicPortalStats(false).then((stats) => {
      if (active && stats) {
        setPublishedSafeManHours(stats.safeManHours);
      }
    });
    void loadBaselineValues(false).then((baseline) => {
      if (active && baseline) {
        setBaselineValues(baseline);
      }
    });
    return () => {
      active = false;
    };
  }, [isEmployeeLiteMode, refreshAll, user.uid]);

  // Sync training Lightbox ESC & arrow navigation
  useEffect(() => {
    if (!trainingLightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTrainingLightbox(null);
      } else if (e.key === 'ArrowLeft') {
        setTrainingLightbox((prev) =>
          prev ? { ...prev, index: (prev.index + 1) % prev.images.length } : null,
        );
        setTrainingLightboxZoom(1);
      } else if (e.key === 'ArrowRight') {
        setTrainingLightbox((prev) =>
          prev
            ? { ...prev, index: (prev.index - 1 + prev.images.length) % prev.images.length }
            : null,
        );
        setTrainingLightboxZoom(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [trainingLightbox]);

  // Keep worker training links synchronized in localStorage whenever trainingSessions change
  useEffect(() => {
    const links = buildWorkerTrainingLinks(trainingSessions, user.email || user.uid || 'local');
    writeLocalWorkerTrainingLinks(links);
  }, [trainingSessions, user.email, user.uid]);

  const syncedTrainingLinks = useMemo(
    () => buildWorkerTrainingLinks(trainingSessions, user.email || user.uid || 'local'),
    [trainingSessions, user.email, user.uid],
  );

  const mergedRecords = useMemo<HseRecord[]>(() => {
    if (syncedTrainingLinks.length === 0) return records;
    const map = new Map<string, HseRecord>();
    for (const r of records) map.set(r.id, r);
    for (const link of syncedTrainingLinks) map.set(link.id, link);
    return Array.from(map.values());
  }, [records, syncedTrainingLinks]);

  const loadSystemUsers = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setSystemUsersRefreshing(true);
    else setSystemUsersLoading(true);
    setSystemUsersError(null);
    try {
      const list = await listUserRolesForAdmin(200, forceRefresh);
      setSystemUsersRemote(list);
      setSystemUsersLoadedOnce(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذّر تحميل حسابات المستخدمين.';
      setSystemUsersError(
        msg.includes('Missing or insufficient permissions')
          ? 'صلاحيات القراءة مرفوضة على قائمة المستخدمين — يتم عرض الحسابات المحفوظة محلياً وحسابك الحالي فقط.'
          : msg.includes('Quota exceeded')
            ? 'تم الوصول للحد اليومي المجاني لقاعدة البيانات — يتم عرض البيانات المخزنة في الكاش المحلي.'
            : msg,
      );
      setSystemUsersLoadedOnce(true);
    } finally {
      setSystemUsersLoading(false);
      setSystemUsersRefreshing(false);
    }
  }, []);

  // Lazy-load registered system users ONLY when the Employees/Users view is opened (30-min cache, zero extra reads)
  useEffect(() => {
    if (activeView === 'workers' && !systemUsersLoadedOnce && !systemUsersLoading) {
      void loadSystemUsers(false);
    }
  }, [activeView, systemUsersLoadedOnce, systemUsersLoading, loadSystemUsers]);

  const isExecutiveDashboard = activeView === 'dashboard';
  const isDarkGlassView =
    isExecutiveDashboard ||
    activeView === 'supervisors' ||
    activeView === 'hse_teams' ||
    activeView === 'users_roles' ||
    activeView === 'roles_permissions' ||
    activeView === 'training' ||
    activeView === 'workers';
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
    originalDocId?: string,
  ): Promise<SaveWorkerResult> => {
    let result: SaveWorkerResult;
    try {
      result = await saveWorkerAtomic(input, isEdit, originalCode, originalDocId);
    } catch (err) {
      console.error('[SAVE ERROR]', err);
      throw err;
    }

    const cleanOrigDocId = String(originalDocId || '').trim();
    const cleanOrigCode = String(originalCode || '').trim();
    const savedDocId = String(result.docId || cleanOrigDocId || result.code).trim();

    const isSameWorkerEntry = (w: Worker): boolean => {
      if (savedDocId && w.docId && w.docId === savedDocId) return true;
      if (cleanOrigDocId && w.docId && w.docId === cleanOrigDocId) return true;
      if (cleanOrigCode && (w.code === cleanOrigCode || w.workerId === cleanOrigCode)) return true;
      if (!isEdit && w.code === result.code) return true;
      return false;
    };

    const buildUpdatedWorker = (existing?: Worker): Worker => {
      const preservedDocId = existing?.docId || savedDocId || result.code;
      const base: Worker = {
        docId: preservedDocId,
        legacyId: existing?.legacyId,
        workerId: result.code,
        qrCode: result.code,
        code: result.code,
        name: input.name,
        nameEn: input.nameEn || undefined,
        nationalId: input.nationalId || undefined,
        idType: input.idType || undefined,
        nationality: input.nationality || undefined,
        job: input.job,
        company: input.company || undefined,
        hireDate: input.hireDate || undefined,
        health: input.health || undefined,
        phone: input.phone || undefined,
        emergency: input.emergency || undefined,
        kin: input.kin || undefined,
        status: input.status,
        notes: input.notes || undefined,
        isRehab: input.isRehab,
        photoUrl: input.photoUrl || undefined,
        idCardFrontImage: input.idCardFrontImage || undefined,
        idCardBackImage: input.idCardBackImage || undefined,
        medicalQuestionnaireImages:
          Array.isArray(input.medicalQuestionnaireImages) &&
          input.medicalQuestionnaireImages.length > 0
            ? input.medicalQuestionnaireImages.slice(0, 2)
            : undefined,
        trainingCount: existing ? existing.trainingCount : result.status === 'created' ? 1 : 0,
        incidentCount: existing ? existing.incidentCount : 0,
        ppeCount: existing ? existing.ppeCount : 0,
        createdBy: existing?.createdBy || user.uid,
      };
      return base;
    };

    const applyWorkers = (prev: Worker[]): Worker[] => {
      const existing = prev.find(isSameWorkerEntry);
      const merged = buildUpdatedWorker(existing);
      if (isEdit) {
        let replaced = false;
        const next: Worker[] = [];
        for (const w of prev) {
          if (isSameWorkerEntry(w) || (w.code === result.code && w.docId === merged.docId)) {
            if (!replaced) {
              next.push(merged);
              replaced = true;
            }
            continue;
          }
          next.push(w);
        }
        if (!replaced) next.unshift(merged);
        return next;
      }
      const withoutDup = prev.filter((w) => !isSameWorkerEntry(w) && w.code !== result.code);
      return [merged, ...withoutDup];
    };

    const applyInductionRecords = (prev: HseRecord[]): HseRecord[] => {
      if (!isEdit) return prev;
      const targetIdentity = {
        code: cleanOrigCode || result.code,
        docId: savedDocId,
        workerId: cleanOrigDocId || cleanOrigCode || result.code,
        nationalId: input.nationalId,
      };
      return prev.map((r) => {
        if (!r.id.startsWith('mig-induction-')) return r;
        const owned = isRecordOwnedByWorker(
          {
            workerCode: r.workerCode,
            workerId: r.workerId,
            nationalId: r.nationalId,
            legacyId: r.legacyId,
            code: r.workerCode,
          },
          targetIdentity,
          { allowFullNameMatch: false },
        );
        if (!owned) return r;
        return {
          ...r,
          workerCode: result.code,
          workerId: savedDocId,
          workerName: input.name,
          nationalId: input.nationalId || r.nationalId,
          subtitle: input.company || r.subtitle,
          date: input.hireDate || r.date,
        };
      });
    };

    setWorkers((prev) => applyWorkers(prev));
    if (isEdit) {
      setRecords((prev) => applyInductionRecords(prev));
    }

    const restoreKeys = new Set(
      [result.code, originalCode, savedDocId]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean),
    );
    if (restoreKeys.size > 0 && hiddenInductionKeys.length > 0) {
      setHiddenInductionKeys((prev) => {
        const next = prev.filter((k) => !restoreKeys.has(k.toLowerCase()));
        if (next.length !== prev.length) writeHiddenInductionKeys(next);
        return next;
      });
    }
    updateCacheEntry<{ workers: Worker[]; records: HseRecord[]; [k: string]: unknown }>(
      'dashboard:initialSnapshot:v3',
      (cur) => ({
        ...cur,
        workers: applyWorkers(cur.workers || []),
        records: isEdit ? applyInductionRecords(cur.records || []) : cur.records || [],
      }),
    );
    setActionBanner({
      type: result.status === 'duplicate_rehab' ? 'warning' : 'success',
      message: result.message,
      code: result.code,
    });
    return result;
  };

  const handleDeleteWorker = async (
    worker: Worker,
    scope: InductionDeleteScope = 'full_worker',
  ): Promise<void> => {
    const res = await deleteWorkerFromInductionAtomic(worker, scope);
    const targetIdentity = {
      code: worker.code,
      docId: worker.docId,
      workerId: worker.workerId,
      employeeId: worker.employeeId,
      qrCode: worker.qrCode,
      legacyId: worker.legacyId,
      nationalId: worker.nationalId,
    };
    const indIdSet = new Set(res.deletedInductionIds);
    const workerIdSet = new Set(
      [...res.deletedWorkerIds, worker.code, worker.docId, worker.workerId, worker.legacyId]
        .map((v) => String(v || '').trim())
        .filter(Boolean),
    );

    const isMatchingInductionRecord = (r: HseRecord): boolean => {
      if (!r.id.startsWith('mig-induction-')) return false;
      const rawId = r.id.slice('mig-induction-'.length);
      if (indIdSet.has(rawId)) return true;
      return isRecordOwnedByWorker(
        {
          workerCode: r.workerCode,
          workerId: r.workerId,
          nationalId: r.nationalId,
          legacyId: r.legacyId,
          code: r.workerCode,
        },
        targetIdentity,
        { allowFullNameMatch: false },
      );
    };

    const isMatchingWorker = (w: Worker): boolean => {
      const keys = [w.docId, w.code, w.workerId, w.legacyId]
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      if (keys.some((k) => workerIdSet.has(k))) return true;
      return isRecordOwnedByWorker(
        {
          code: w.code,
          docId: w.docId,
          workerId: w.workerId,
          employeeId: w.employeeId,
          qrCode: w.qrCode,
          legacyId: w.legacyId,
          nationalId: w.nationalId,
        },
        targetIdentity,
        { allowFullNameMatch: false },
      );
    };

    setRecords((prev) => prev.filter((r) => !isMatchingInductionRecord(r)));

    if (scope === 'induction_only') {
      const addKeys = [worker.code, worker.docId, worker.workerId]
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      setHiddenInductionKeys((prev) => {
        const next = Array.from(new Set([...prev, ...addKeys]));
        writeHiddenInductionKeys(next);
        return next;
      });
      updateCacheEntry<{ records: HseRecord[]; [k: string]: unknown }>(
        'dashboard:initialSnapshot:v3',
        (cur) => ({
          ...cur,
          records: (cur.records || []).filter((r) => !isMatchingInductionRecord(r)),
        }),
      );
      showNotice(
        `تم حذف سجل المحاضرة الأولية للعامل "${worker.name}" (${worker.code}) مع الإبقاء على ملفه.`,
      );
      return;
    }

    setWorkers((prev) => prev.filter((w) => !isMatchingWorker(w)));
    updateCacheEntry<{ workers: Worker[]; records: HseRecord[]; [k: string]: unknown }>(
      'dashboard:initialSnapshot:v3',
      (cur) => ({
        ...cur,
        workers: (cur.workers || []).filter((w) => !isMatchingWorker(w)),
        records: (cur.records || []).filter((r) => !isMatchingInductionRecord(r)),
      }),
    );
    showNotice(`تم حذف العامل "${worker.name}" (${worker.code}) وسجل المحاضرة بالكامل.`);
  };

  const handleSaveRecord = async (input: RecordFormInput, workerName: string) => {
    const newId = await addRecordAtomic(input, workerName);
    const localRec: HseRecord = {
      id: newId || `local-${Date.now()}`,
      workerCode: input.workerCode,
      workerName,
      kind: input.kind,
      title: input.title,
      subtitle: input.subtitle || undefined,
      location: input.location || undefined,
      quantity: input.quantity,
      date: input.date,
      notes: input.notes || undefined,
      createdBy: user.uid,
    };
    setRecords((prev) => [localRec, ...prev]);
    updateCacheEntry<{ records: HseRecord[]; [k: string]: unknown }>(
      'dashboard:initialSnapshot:v3',
      (cur) => ({ ...cur, records: [localRec, ...(cur.records || [])] }),
    );
    showNotice('تمت إضافة السجل وربطه مباشرة بكود الـ QR الخاص بالعامل.');
  };

  const handleDeleteRecord = async (record: HseRecord) => {
    if (!perms.canEditRecord(record)) {
      setError(UNAUTHORIZED_MODIFY_MESSAGE);
      return;
    }
    const confirmed = window.confirm(`هل تريد حذف السجل "${record.title}"؟`);
    if (!confirmed) return;
    try {
      await deleteRecordAtomic(record);
      setRecords((prev) => prev.filter((r) => r.id !== record.id));
      updateCacheEntry<{ records: HseRecord[]; [k: string]: unknown }>(
        'dashboard:initialSnapshot:v3',
        (cur) => ({ ...cur, records: (cur.records || []).filter((r) => r.id !== record.id) }),
      );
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

  // Strictly Registered System Users Only (excludes workers, induction, daily counts, visitors, and non-account records)
  const registeredSystemUsers = useMemo<LocalSystemUserEntry[]>(() => {
    const byEmail = new Map<string, LocalSystemUserEntry>();

    // 1) Remote registered accounts from /userRoles and password-free /migratedLegacy/users/docs (30-min cache)
    for (const u of systemUsersRemote) {
      const emailClean = (u.email || '').trim();
      if (!emailClean || !emailClean.includes('@')) continue;
      const emailKey = emailClean.toLowerCase();
      const ov = systemUserOverrides[emailKey];
      const nextRole = ov?.role ?? u.role;
      const isMigrated = u.uid.startsWith('migrated-') || u.updatedBy === 'migrated';
      const nextActive = ov?.active !== undefined ? ov.active : Boolean(u.active && nextRole !== 'VISITOR');
      byEmail.set(emailKey, {
        ...u,
        email: emailClean,
        role: nextRole,
        active: nextActive,
        notes: ov?.notes !== undefined ? ov.notes : u.notes,
        roleLabelCustom: ov?.roleLabelCustom,
        source: isMigrated ? 'migrated_user' : 'system',
      });
    }

    // 2) Locally added system users (read-only safe mode)
    for (const lu of systemUsersLocal) {
      const emailClean = (lu.email || '').trim();
      if (!emailClean || !emailClean.includes('@')) continue;
      const emailKey = emailClean.toLowerCase();
      const ov = systemUserOverrides[emailKey];
      if (!byEmail.has(emailKey)) {
        byEmail.set(emailKey, {
          ...lu,
          email: emailClean,
          role: ov?.role ?? lu.role,
          active: ov?.active !== undefined ? ov.active : lu.active,
          roleLabelCustom: ov?.roleLabelCustom ?? lu.roleLabelCustom,
          notes: ov?.notes !== undefined ? ov.notes : lu.notes,
          source: 'local',
        });
      }
    }

    // 3) Ensure the currently authenticated admin account is always present
    const currentEmail = (user.email || '').trim();
    if (currentEmail && currentEmail.includes('@')) {
      const emailKey = currentEmail.toLowerCase();
      if (!byEmail.has(emailKey)) {
        byEmail.set(emailKey, {
          uid: user.uid,
          email: currentEmail,
          displayName: user.displayName || currentEmail.split('@')[0] || 'مدير النظام',
          company: 'NEWKAIRO · RMED',
          role: 'ADMIN',
          active: true,
          updatedBy: user.uid,
          roleLabelCustom: 'مدير النظام',
          source: 'system',
        });
      }
    }

    return Array.from(byEmail.values()).sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return (a.displayName || a.email).localeCompare(b.displayName || b.email, 'ar');
    });
  }, [systemUsersRemote, systemUsersLocal, systemUserOverrides, user.email, user.uid, user.displayName]);

  const systemUserStats = useMemo(() => {
    let activeCount = 0;
    let suspendedCount = 0;
    for (const u of registeredSystemUsers) {
      if (u.active) activeCount += 1;
      else suspendedCount += 1;
    }
    return { total: registeredSystemUsers.length, activeCount, suspendedCount };
  }, [registeredSystemUsers]);

  const filteredSystemUsers = useMemo(() => {
    const q = (systemUserSearchLocal || globalSearch).trim().toLowerCase();
    return registeredSystemUsers.filter((u) => {
      if (systemUserStatusFilter === 'active' && !u.active) return false;
      if (systemUserStatusFilter === 'suspended' && u.active) return false;
      if (!q) return true;
      const roleLabel = getSystemUserRoleLabel(u).toLowerCase();
      return (
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.company || '').toLowerCase().includes(q) ||
        (u.uid || '').toLowerCase().includes(q) ||
        roleLabel.includes(q)
      );
    });
  }, [registeredSystemUsers, systemUserSearchLocal, globalSearch, systemUserStatusFilter]);

  const handleToggleSystemUserActive = async (target: LocalSystemUserEntry) => {
    const nextActive = !target.active;
    const isSelf = target.uid === user.uid || target.email.toLowerCase() === (user.email || '').toLowerCase();
    if (isSelf && !nextActive) {
      showNotice('لا يمكنك إيقاف حسابك الحالي لمنع قفل لوحة الإدارة.');
      return;
    }
    const emailKey = target.email.trim().toLowerCase();
    const nextRole: ManagedRole = nextActive
      ? target.role === 'VISITOR' || target.role === 'EMPLOYEE'
        ? 'SUPERVISOR'
        : target.role
      : 'VISITOR';

    if (!READ_ONLY_MODE && target.source === 'system' && !target.uid.startsWith('local-')) {
      try {
        const updated = await setUserRoleAsAdmin({
          target,
          nextRole,
          currentAdmin: user,
        });
        setSystemUsersRemote((prev) => prev.map((u) => (u.uid === updated.uid ? updated : u)));
      } catch (err) {
        setSystemUsersError(err instanceof Error ? err.message : 'تعذّر تحديث حالة المستخدم.');
        return;
      }
    }

    const preservedManagedRole: ManagedRole =
      target.role === 'EMPLOYEE'
        ? 'SUPERVISOR'
        : nextActive && target.role === 'VISITOR'
          ? 'SUPERVISOR'
          : target.role;

    const nextOverrides: Record<string, SystemUserOverride> = {
      ...systemUserOverrides,
      [emailKey]: {
        ...(systemUserOverrides[emailKey] || {}),
        active: nextActive,
        role: preservedManagedRole,
      },
    };
    setSystemUserOverrides(nextOverrides);
    writeLocalSystemUserOverrides(nextOverrides);

    if (target.source === 'local') {
      const nextLocal = systemUsersLocal.map((lu) =>
        lu.email.trim().toLowerCase() === emailKey ? { ...lu, active: nextActive } : lu,
      );
      setSystemUsersLocal(nextLocal);
      writeLocalSystemUsers(nextLocal);
    }

    setViewingSystemUser((prev) =>
      prev && prev.email.trim().toLowerCase() === emailKey ? { ...prev, active: nextActive } : prev,
    );
    showNotice(
      nextActive
        ? `تم تفعيل حساب «${target.displayName}»${READ_ONLY_MODE ? ' (محلياً)' : ''}.`
        : `تم إيقاف حساب «${target.displayName}»${READ_ONLY_MODE ? ' (محلياً)' : ''}.`,
    );
  };

  const handleAddSystemUserSubmit = async () => {
    setNewSysUserError(null);
    const cleanName = newSysUserName.trim();
    const cleanEmail = newSysUserEmail.trim().toLowerCase();
    const cleanCompany = newSysUserCompany.trim();
    const cleanNotes = newSysUserNotes.trim();

    if (!cleanName) {
      setNewSysUserError('يرجى إدخال اسم المستخدم.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setNewSysUserError('يرجى إدخال بريد إلكتروني صحيح.');
      return;
    }
    if (registeredSystemUsers.some((u) => u.email.trim().toLowerCase() === cleanEmail)) {
      setNewSysUserError('هذا البريد الإلكتروني مسجل بالفعل في قائمة المستخدمين.');
      return;
    }

    const mappedOption =
      SYSTEM_ROLE_OPTIONS.find((opt) => opt.label === newSysUserRoleLabel) || SYSTEM_ROLE_OPTIONS[1];
    const finalRole: ManagedRole = newSysUserActive ? mappedOption.value : 'VISITOR';
    const localUid = `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    setSavingSystemUser(true);
    try {
      const mergedNotes = [
        newSysUserRoleLabel === 'مدرب' ? 'الدور: مدرب' : '',
        cleanNotes,
      ]
        .filter(Boolean)
        .join(' — ');

      if (!READ_ONLY_MODE) {
        const created = await createOrAssignUserRoleAsAdmin({
          uid: localUid,
          email: cleanEmail,
          displayName: cleanName,
          company: cleanCompany || undefined,
          notes: mergedNotes || undefined,
          role: finalRole,
          currentAdmin: user,
        });
        setSystemUsersRemote((prev) => [created, ...prev]);
      } else {
        const newEntry: LocalSystemUserEntry = {
          uid: localUid,
          email: cleanEmail,
          displayName: cleanName,
          company: cleanCompany || undefined,
          notes: mergedNotes || undefined,
          role: mappedOption.value,
          roleLabelCustom: newSysUserRoleLabel,
          active: newSysUserActive,
          updatedBy: user.uid,
          source: 'local',
        };
        const nextLocal = [newEntry, ...systemUsersLocal];
        setSystemUsersLocal(nextLocal);
        writeLocalSystemUsers(nextLocal);
      }

      setAddSystemUserOpen(false);
      setNewSysUserName('');
      setNewSysUserEmail('');
      setNewSysUserRoleLabel('مشرف سلامة');
      setNewSysUserActive(true);
      setNewSysUserCompany('');
      setNewSysUserNotes('');
      showNotice(
        READ_ONLY_MODE
          ? `تمت إضافة المستخدم «${cleanName}» وحفظه محلياً (وضع القراءة فقط مفعّل).`
          : `تمت إضافة المستخدم «${cleanName}» بنجاح.`,
      );
    } catch (err) {
      setNewSysUserError(err instanceof Error ? err.message : 'تعذّر حفظ المستخدم الجديد.');
    } finally {
      setSavingSystemUser(false);
    }
  };

  const filteredRecords = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    return mergedRecords.filter((r) => {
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
  }, [mergedRecords, activeView, globalSearch]);

  // ========================================================================
  // Training Management Derived Indexes & Handlers (0 Extra Firestore Reads)
  // ========================================================================
  const workerByCode = useMemo(() => {
    const map = new Map<string, Worker>();
    for (const w of workers) {
      map.set(w.code.trim().toLowerCase(), w);
    }
    return map;
  }, [workers]);

  const inductionIndex = useMemo(() => {
    const byCode = new Map<
      string,
      { workerCode: string; name: string; jobTitle: string; companyName: string; detail: string }
    >();
    const byName = new Map<
      string,
      { workerCode: string; name: string; jobTitle: string; companyName: string; detail: string }
    >();

    const register = (info: {
      code?: string;
      name?: string;
      job?: string;
      company?: string;
      detail?: string;
    }) => {
      const cleanCode = String(info.code || '').trim();
      const codeKey = cleanCode.toLowerCase();
      const cleanName = String(info.name || '').trim();
      const nameKey = normalizeArabicLookup(cleanName);
      const matchedWorker = codeKey ? workerByCode.get(codeKey) : undefined;
      const entry = {
        workerCode: cleanCode || matchedWorker?.code || '',
        name: cleanName || matchedWorker?.name || cleanCode,
        jobTitle: String(info.job || matchedWorker?.job || '').trim(),
        companyName: String(info.company || matchedWorker?.company || '').trim(),
        detail: String(info.detail || 'مسجل في محاضرة التوعية الأولية').trim(),
      };
      if (codeKey && codeKey !== 'site' && !codeKey.startsWith('name:')) {
        if (!byCode.has(codeKey)) byCode.set(codeKey, entry);
      }
      if (nameKey && nameKey.length >= 2) {
        if (!byName.has(nameKey)) byName.set(nameKey, entry);
      }
    };

    // 1. Cached snapshot induction records (0 extra Firestore reads)
    for (const snap of readCachedSnapshotInduction()) {
      register(snap);
    }

    // 2. Portal induction entries
    for (const e of portalEntries) {
      if (e.module === 'induction') {
        register({
          code: e.workerCode || '',
          name: e.workerName || e.operator || '',
          company: e.contractor || '',
          detail: `${e.title || 'محاضرة التوعية الأولية'}${e.date ? ` · ${e.date}` : ''}`,
        });
      }
    }

    // 3. Migrated / cached training records with induction markers
    for (const r of records) {
      if (r.kind !== 'training') continue;
      const isInd =
        r.id.startsWith('mig-induction-') ||
        r.title.toLowerCase().includes('induction') ||
        r.title.includes('توعية');
      if (isInd || r.workerCode || r.workerName) {
        register({
          code: r.workerCode,
          name: r.workerName,
          detail: `${r.title}${r.date ? ` · ${r.date}` : ''}`,
        });
      }
    }

    // 4. Workers who already have trainingCount > 0
    for (const w of workers) {
      if ((w.trainingCount || 0) > 0) {
        register({
          code: w.code,
          name: w.name,
          job: w.job,
          company: w.company,
          detail: `مسجل في سجل التدريب والتوعية (${w.trainingCount})`,
        });
        if (w.nameEn) {
          register({
            code: w.code,
            name: w.nameEn,
            job: w.job,
            company: w.company,
            detail: `مسجل في سجل التدريب والتوعية (${w.trainingCount})`,
          });
        }
      }
    }

    return { byCode, byName };
  }, [portalEntries, records, workers, workerByCode]);

  const checkTraineeInduction = useCallback(
    (code?: string, name?: string) => {
      const codeKey = String(code || '').trim().toLowerCase();
      const nameKey = normalizeArabicLookup(name);
      if (codeKey && inductionIndex.byCode.has(codeKey)) {
        const hit = inductionIndex.byCode.get(codeKey)!;
        return { attended: true, ...hit };
      }
      if (nameKey && inductionIndex.byName.has(nameKey)) {
        const hit = inductionIndex.byName.get(nameKey)!;
        return { attended: true, ...hit };
      }
      if (nameKey && nameKey.length >= 3) {
        for (const [storedName, hit] of inductionIndex.byName.entries()) {
          if (storedName.includes(nameKey) || nameKey.includes(storedName)) {
            return { attended: true, ...hit };
          }
        }
      }
      const w = codeKey ? workerByCode.get(codeKey) : undefined;
      return {
        attended: false,
        workerCode: String(code || w?.code || '').trim(),
        name: String(name || w?.name || '').trim(),
        jobTitle: w?.job || '',
        companyName: w?.company || '',
        detail: '',
      };
    },
    [inductionIndex, workerByCode],
  );

  const traineeSearchCandidates = useMemo(() => {
    const map = new Map<
      string,
      {
        workerCode: string;
        name: string;
        jobTitle: string;
        companyName: string;
        attended: boolean;
        detail: string;
      }
    >();

    for (const w of workers) {
      const key = w.code.trim().toLowerCase() || normalizeArabicLookup(w.name);
      if (!key) continue;
      const check = checkTraineeInduction(w.code, w.name);
      map.set(key, {
        workerCode: w.code,
        name: w.name,
        jobTitle: w.job || check.jobTitle || '',
        companyName: w.company || check.companyName || '',
        attended: check.attended,
        detail: check.detail || '',
      });
    }

    for (const hit of inductionIndex.byCode.values()) {
      const key = hit.workerCode.trim().toLowerCase();
      if (!key || map.has(key)) continue;
      map.set(key, {
        workerCode: hit.workerCode,
        name: hit.name,
        jobTitle: hit.jobTitle,
        companyName: hit.companyName,
        attended: true,
        detail: hit.detail,
      });
    }

    for (const hit of inductionIndex.byName.values()) {
      const key = (hit.workerCode || '').trim().toLowerCase() || `n:${normalizeArabicLookup(hit.name)}`;
      if (!key || map.has(key)) continue;
      map.set(key, {
        workerCode: hit.workerCode,
        name: hit.name,
        jobTitle: hit.jobTitle,
        companyName: hit.companyName,
        attended: true,
        detail: hit.detail,
      });
    }

    const q = traineeSearchInput.trim().toLowerCase();
    const qNorm = normalizeArabicLookup(traineeSearchInput);
    const list = Array.from(map.values());
    if (!q) return list.slice(0, 12);
    return list
      .filter(
        (c) =>
          c.workerCode.toLowerCase().includes(q) ||
          normalizeArabicLookup(c.name).includes(qNorm) ||
          normalizeArabicLookup(c.jobTitle).includes(qNorm) ||
          normalizeArabicLookup(c.companyName).includes(qNorm),
      )
      .slice(0, 16);
  }, [workers, inductionIndex, checkTraineeInduction, traineeSearchInput]);

  const generateNextTrainingCode = useCallback(() => {
    let maxNum = 1000;
    for (const s of trainingSessions) {
      const m = /TR[-_]?(\d+)/i.exec(s.trainingCode || '');
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    return `#TR-${maxNum + 1}`;
  }, [trainingSessions]);

  const duplicateTrainingCodeMatch = useMemo(() => {
    const key = normalizeTrainingCodeKey(trainingDraft.trainingCode);
    if (!key) return null;
    return (
      trainingSessions.find(
        (s) => s.id !== editingTrainingId && normalizeTrainingCodeKey(s.trainingCode) === key,
      ) || null
    );
  }, [trainingDraft.trainingCode, trainingSessions, editingTrainingId]);

  const resolvedDraftSpecialty = useMemo(() => {
    if (trainingDraft.specialty === 'أخرى') {
      return trainingDraft.customSpecialty.trim() || 'عام / توعية سلامة';
    }
    return trainingDraft.specialty.trim() || 'عام / توعية سلامة';
  }, [trainingDraft.specialty, trainingDraft.customSpecialty]);

  const draftTotalTrainingHours =
    trainingDraft.trainees.length * Number(trainingDraft.durationHours || 0);

  const openNewTrainingForm = () => {
    setEditingTrainingId(null);
    setTrainingDraft(createEmptyTrainingDraft(generateNextTrainingCode()));
    setTrainingFormError(null);
    setTraineeSearchInput('');
    setTraineeFeedback(null);
    setTrainingFormOpen(true);
  };

  const openEditTrainingForm = (session: TrainingSessionRecord) => {
    if (!perms.canEditRecord(session)) {
      setError(UNAUTHORIZED_MODIFY_MESSAGE);
      return;
    }
    const isPreset = SPECIALTY_PRESETS.includes(session.specialty);
    setEditingTrainingId(session.id);
    setTrainingDraft({
      trainingCode: session.trainingCode,
      title: session.title,
      specialty: isPreset ? session.specialty : 'أخرى',
      customSpecialty: isPreset ? '' : session.specialty,
      trainingDate: session.trainingDate || getTodayDateStr(),
      trainingTime: session.trainingTime || '09:00',
      location: session.location || '',
      companyName: session.companyName || '',
      trainerName: session.trainerName || '',
      durationHours: ([1, 2, 3].includes(session.durationHours) ? session.durationHours : 1) as TrainingDurationHours,
      trainees: [...session.trainees],
      trainingImages: [...session.trainingImages],
      attendanceSheetImages: [...session.attendanceSheetImages],
      notes: session.notes || '',
    });
    setTrainingFormError(null);
    setTraineeSearchInput('');
    setTraineeFeedback(null);
    setTrainingFormOpen(true);
    setViewingTrainingSession(null);
  };

  const handleAddTraineeCandidate = (candidate: {
    workerCode: string;
    name: string;
    jobTitle: string;
    companyName: string;
    attended: boolean;
    detail?: string;
  }) => {
    const dup = trainingDraft.trainees.some(
      (t) =>
        (candidate.workerCode &&
          t.workerCode &&
          t.workerCode.trim().toLowerCase() === candidate.workerCode.trim().toLowerCase()) ||
        normalizeArabicLookup(t.traineeName) === normalizeArabicLookup(candidate.name),
    );
    if (dup) {
      setTraineeFeedback({
        type: 'warning',
        text: `المتدرب "${candidate.name}" مضاف بالفعل في قائمة الحضور.`,
      });
      return;
    }
    const newItem: TrainingTraineeItem = {
      id: `tr-p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      workerCode: candidate.workerCode || '',
      traineeName: candidate.name || candidate.workerCode,
      jobTitle: candidate.jobTitle || 'غير محدد',
      companyName: candidate.companyName || '',
      inductionAttended: candidate.attended,
      inductionDetail: candidate.detail || '',
      passStatus: 'اجتاز',
    };
    setTrainingDraft((prev) => ({
      ...prev,
      trainees: [...prev.trainees, newItem],
      companyName: prev.companyName || newItem.companyName || '',
    }));
    setTraineeSearchInput('');
    setTraineeDropdownOpen(false);
    setTraineeFeedback(
      candidate.attended
        ? {
            type: 'success',
            text: `تمت إضافة "${newItem.traineeName}" — مسجل في محاضرة التوعية.`,
          }
        : {
            type: 'warning',
            text: `تنبيه: المتدرب "${newItem.traineeName}" غير مسجل في محاضرة التوعية.`,
          },
    );
  };

  const handleAddManualTrainee = () => {
    const raw = traineeSearchInput.trim();
    if (!raw) return;
    const isCodeLike = /^[a-z0-9#_-]+$/i.test(raw);
    const check = checkTraineeInduction(isCodeLike ? raw : '', isCodeLike ? '' : raw);
    handleAddTraineeCandidate({
      workerCode: check.workerCode || (isCodeLike ? raw.toUpperCase() : ''),
      name: check.name || raw,
      jobTitle: check.jobTitle || 'غير محدد',
      companyName: check.companyName || trainingDraft.companyName || '',
      attended: check.attended,
      detail: check.detail,
    });
  };

  const handleRemoveTrainee = (id: string) => {
    setTrainingDraft((prev) => ({
      ...prev,
      trainees: prev.trainees.filter((t) => t.id !== id),
    }));
  };

  const handleUpdateTraineePassStatus = (id: string, passStatus: TrainingPassStatus) => {
    setTrainingDraft((prev) => ({
      ...prev,
      trainees: prev.trainees.map((t) => (t.id === id ? { ...t, passStatus } : t)),
    }));
  };

  const handleUploadTrainingFiles = async (
    target: 'trainingImages' | 'attendanceSheetImages',
    fileList: FileList | File[] | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setTrainingFormError('يرجى اختيار ملفات صور صالحة (JPG / PNG / WebP).');
      return;
    }
    const existing = trainingDraft[target].length;
    const remaining = MAX_TRAINING_IMAGES - existing;
    if (remaining <= 0) {
      setTrainingFormError(`الحد الأقصى للصور في هذا المربع هو ${MAX_TRAINING_IMAGES} صور.`);
      return;
    }
    const slice = files.slice(0, remaining);
    try {
      const compressed = await Promise.all(slice.map((f) => compressTrainingImage(f, 480, 0.48)));
      setTrainingDraft((prev) => ({
        ...prev,
        [target]: [...prev[target], ...compressed].slice(0, MAX_TRAINING_IMAGES),
      }));
      setTrainingFormError(null);
    } catch (err) {
      setTrainingFormError(err instanceof Error ? err.message : 'تعذّر معالجة بعض الصور.');
    }
  };

  const handleDropTrainingFiles = (
    e: DragEvent<HTMLDivElement>,
    target: 'trainingImages' | 'attendanceSheetImages',
  ) => {
    e.preventDefault();
    if (target === 'trainingImages') setIsDraggingTrainImgs(false);
    else setIsDraggingSheetImgs(false);
    void handleUploadTrainingFiles(target, e.dataTransfer.files);
  };

  const handleSaveTrainingSession = () => {
    setTrainingFormError(null);
    if (!trainingDraft.trainingCode.trim()) {
      setTrainingFormError('يرجى إدخال كود التدريب.');
      return;
    }
    if (duplicateTrainingCodeMatch) {
      setTrainingFormError(
        `كود التدريب "${trainingDraft.trainingCode}" مسجّل مسبقاً لدورة أخرى.`,
      );
      return;
    }
    if (!trainingDraft.title.trim()) {
      setTrainingFormError('يرجى إدخال عنوان / موضوع التدريب.');
      return;
    }
    if (!trainingDraft.trainingDate) {
      setTrainingFormError('يرجى تحديد تاريخ التدريب.');
      return;
    }
    if (trainingDraft.trainees.length === 0) {
      setTrainingFormError('يرجى إضافة متدرب واحد على الأقل إلى قائمة الحضور.');
      return;
    }
    if (!trainingDraft.trainerName.trim()) {
      setTrainingFormError('يرجى إدخال اسم المدرب.');
      return;
    }

    const durationHours = ([1, 2, 3].includes(trainingDraft.durationHours)
      ? trainingDraft.durationHours
      : 1) as TrainingDurationHours;
    const totalTrainingHours = trainingDraft.trainees.length * Number(durationHours || 0);
    const trainingDateTime = `${trainingDraft.trainingDate}${
      trainingDraft.trainingTime ? ` ${trainingDraft.trainingTime}` : ''
    }`;
    const prevSession = editingTrainingId
      ? trainingSessions.find((s) => s.id === editingTrainingId)
      : undefined;
    if (prevSession && !perms.canEditRecord(prevSession)) {
      setTrainingFormError(UNAUTHORIZED_MODIFY_MESSAGE);
      return;
    }
    const newSession: TrainingSessionRecord = {
      id: editingTrainingId || `local-tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      trainingCode: trainingDraft.trainingCode.trim(),
      title: trainingDraft.title.trim(),
      specialty: resolvedDraftSpecialty,
      trainingDate: trainingDraft.trainingDate,
      trainingTime: trainingDraft.trainingTime || '09:00',
      trainingDateTime,
      location: trainingDraft.location.trim(),
      companyName: trainingDraft.companyName.trim(),
      trainerName: trainingDraft.trainerName.trim(),
      durationHours,
      totalTrainingHours,
      trainees: trainingDraft.trainees,
      trainingImages: trainingDraft.trainingImages,
      attendanceSheetImages: trainingDraft.attendanceSheetImages,
      notes: trainingDraft.notes.trim(),
      createdBy: prevSession?.createdBy || user.email || user.uid,
      createdByUid: prevSession?.createdByUid || user.uid,
      createdByEmail: prevSession?.createdByEmail || (user.email || '').trim().toLowerCase(),
      createdByName: prevSession?.createdByName || user.displayName || (user.email || '').split('@')[0],
      createdAt: prevSession?.createdAt || new Date().toISOString(),
    };

    const nextList = editingTrainingId
      ? trainingSessions.map((s) => (s.id === editingTrainingId ? newSession : s))
      : [newSession, ...trainingSessions];

    setTrainingSessions(nextList);
    writeLocalTrainingSessions(nextList);
    const links = buildWorkerTrainingLinks(nextList, user.email || user.uid || 'local');
    writeLocalWorkerTrainingLinks(links);

    setTrainingFormOpen(false);
    setEditingTrainingId(null);
    setTraineeFeedback(null);
    showNotice(
      editingTrainingId
        ? `تم تحديث التدريب ${newSession.trainingCode} ومزامنة ملفات ${newSession.trainees.length} متدرب.`
        : `تم حفظ التدريب ${newSession.trainingCode} (${totalTrainingHours} ساعة تدريب) وربطه تلقائياً بملف ${newSession.trainees.length} متدرب.`,
    );
  };

  const handleDeleteTrainingSession = (session: TrainingSessionRecord) => {
    if (!perms.canEditRecord(session)) {
      setError(UNAUTHORIZED_MODIFY_MESSAGE);
      return;
    }
    const confirmed = window.confirm(
      `هل أنت متأكد من حذف التدريب "${session.title}" (${session.trainingCode}) وإزالة ارتباطه من ملفات المتدربين؟`,
    );
    if (!confirmed) return;
    const nextList = trainingSessions.filter((s) => s.id !== session.id);
    setTrainingSessions(nextList);
    writeLocalTrainingSessions(nextList);
    const links = buildWorkerTrainingLinks(nextList, user.email || user.uid || 'local');
    writeLocalWorkerTrainingLinks(links);
    if (viewingTrainingSession?.id === session.id) setViewingTrainingSession(null);
    showNotice(`تم حذف التدريب ${session.trainingCode}.`);
  };

  const handleExportTrainingCsv = () => {
    const header = [
      'Code',
      'DateTime',
      'Title',
      'Specialty',
      'TraineesCount',
      'Trainees',
      'Company',
      'Location',
      'Trainer',
      'DurationHours',
      'TotalTrainingHours',
      'TrainingImagesCount',
      'AttendanceImagesCount',
    ];
    const rows = trainingSessions.map((s) => [
      s.trainingCode,
      s.trainingDateTime,
      s.title,
      s.specialty,
      String(s.trainees.length),
      s.trainees.map((t) => `${t.traineeName}${t.workerCode ? ` (${t.workerCode})` : ''}`).join(' | '),
      s.companyName,
      s.location,
      s.trainerName,
      String(s.durationHours),
      String(s.totalTrainingHours),
      String(s.trainingImages.length),
      String(s.attendanceSheetImages.length),
    ]);
    const csv = `\uFEFF${[header, ...rows]
      .map((row) => row.map((v) => `"${String(v || '').replace(/"/g, '""')}"`).join(','))
      .join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `newkairo-training-log-${getTodayDateStr()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadTrainingQrPng = (code: string) => {
    const svg = trainingQrWrapRef.current?.querySelector('svg');
    if (!svg) return;
    const svgData = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 24, 24, 432, 432);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `training-qr-${code.replace(/[^a-zA-Z0-9_-]/g, '')}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  // Filtered local training sessions
  const filteredTrainingSessions = useMemo(() => {
    const q = (trainingSearchLocal || globalSearch).trim().toLowerCase();
    const qNorm = normalizeArabicLookup(trainingSearchLocal || globalSearch);
    return trainingSessions.filter((s) => {
      const cat = classifyTrainingSpecialty(s.specialty, s.title);
      if (trainingFilterSpecialty !== 'all' && cat !== trainingFilterSpecialty) return false;
      if (!q) return true;
      return (
        s.trainingCode.toLowerCase().includes(q) ||
        normalizeArabicLookup(s.title).includes(qNorm) ||
        normalizeArabicLookup(s.specialty).includes(qNorm) ||
        normalizeArabicLookup(s.companyName).includes(qNorm) ||
        normalizeArabicLookup(s.location).includes(qNorm) ||
        normalizeArabicLookup(s.trainerName).includes(qNorm) ||
        s.trainees.some(
          (t) =>
            normalizeArabicLookup(t.traineeName).includes(qNorm) ||
            t.workerCode.toLowerCase().includes(q) ||
            normalizeArabicLookup(t.jobTitle).includes(qNorm),
        )
      );
    });
  }, [trainingSessions, trainingSearchLocal, globalSearch, trainingFilterSpecialty]);

  // Legacy/cached training records (excluding synced local links already shown via trainingSessions)
  const legacyTrainingRecords = useMemo(() => {
    const q = (trainingSearchLocal || globalSearch).trim().toLowerCase();
    const qNorm = normalizeArabicLookup(trainingSearchLocal || globalSearch);
    return records.filter((r) => {
      if (r.kind !== 'training') return false;
      const cat = classifyTrainingSpecialty('', r.title);
      if (trainingFilterSpecialty !== 'all' && cat !== trainingFilterSpecialty) return false;
      if (!q) return true;
      return (
        r.workerCode.toLowerCase().includes(q) ||
        normalizeArabicLookup(r.workerName).includes(qNorm) ||
        normalizeArabicLookup(r.title).includes(qNorm) ||
        normalizeArabicLookup(r.location).includes(qNorm) ||
        normalizeArabicLookup(r.subtitle).includes(qNorm)
      );
    });
  }, [records, trainingSearchLocal, globalSearch, trainingFilterSpecialty]);

  // Qualified Personnel Lists automatically generated from sessions + cached training records
  const qualifiedPersonnelGroups = useMemo(() => {
    const byCat = new Map<string, Map<string, QualifiedPersonItem>>();
    for (const core of CORE_SPECIALTIES) {
      byCat.set(core, new Map());
    }

    const addItem = (item: QualifiedPersonItem) => {
      if (!byCat.has(item.category)) byCat.set(item.category, new Map());
      const bucket = byCat.get(item.category)!;
      const existing = bucket.get(item.key);
      if (!existing || (item.lastDate || '') >= (existing.lastDate || '')) {
        bucket.set(item.key, item);
      }
    };

    for (const s of trainingSessions) {
      const cat = classifyTrainingSpecialty(s.specialty, s.title);
      for (const t of s.trainees) {
        if (t.passStatus === 'لم يجتز') continue;
        const personKey =
          (t.workerCode || '').trim().toLowerCase() || `n:${normalizeArabicLookup(t.traineeName)}`;
        addItem({
          key: personKey,
          category: cat,
          workerCode: t.workerCode || '—',
          name: t.traineeName,
          jobTitle: t.jobTitle || 'غير محدد',
          companyName: t.companyName || s.companyName || '—',
          courseTitle: s.title,
          lastDate: s.trainingDateTime || s.trainingDate,
          inductionAttended: t.inductionAttended,
          passStatus: t.passStatus || 'اجتاز',
        });
      }
    }

    for (const r of records) {
      if (r.kind !== 'training') continue;
      if (r.id.startsWith('mig-induction-') || r.title.toLowerCase().includes('induction')) {
        continue;
      }
      const cat = classifyTrainingSpecialty('', r.title);
      const w = workerByCode.get((r.workerCode || '').trim().toLowerCase());
      const personKey =
        (r.workerCode || '').trim().toLowerCase() || `n:${normalizeArabicLookup(r.workerName)}`;
      if (!personKey || personKey === 'n:') continue;
      addItem({
        key: personKey,
        category: cat,
        workerCode: r.workerCode || '—',
        name: r.workerName || w?.name || r.workerCode,
        jobTitle: w?.job || 'غير محدد',
        companyName: w?.company || '—',
        courseTitle: r.title,
        lastDate: r.date || '',
        inductionAttended: checkTraineeInduction(r.workerCode, r.workerName || w?.name).attended,
        passStatus: 'اجتاز',
      });
    }

    const categories: string[] = [
      ...CORE_SPECIALTIES,
      ...Array.from(byCat.keys()).filter(
        (k) => !(CORE_SPECIALTIES as readonly string[]).includes(k),
      ),
    ];

    const grouped: Record<string, QualifiedPersonItem[]> = {};
    for (const cat of categories) {
      grouped[cat] = Array.from(byCat.get(cat)?.values() || []).sort((a, b) =>
        (b.lastDate || '').localeCompare(a.lastDate || ''),
      );
    }

    return { categories, grouped };
  }, [trainingSessions, records, workerByCode, checkTraineeInduction]);

  const activeQualifiedList = useMemo(() => {
    const base =
      qualifiedCategoryFilter === 'all'
        ? qualifiedPersonnelGroups.categories.flatMap((c) => qualifiedPersonnelGroups.grouped[c] || [])
        : qualifiedPersonnelGroups.grouped[qualifiedCategoryFilter] || [];
    const q = qualifiedSearch.trim().toLowerCase();
    const qNorm = normalizeArabicLookup(qualifiedSearch);
    if (!q) return base;
    return base.filter(
      (p) =>
        p.workerCode.toLowerCase().includes(q) ||
        normalizeArabicLookup(p.name).includes(qNorm) ||
        normalizeArabicLookup(p.jobTitle).includes(qNorm) ||
        normalizeArabicLookup(p.companyName).includes(qNorm) ||
        normalizeArabicLookup(p.courseTitle).includes(qNorm),
    );
  }, [qualifiedPersonnelGroups, qualifiedCategoryFilter, qualifiedSearch]);

  const trainingStats = useMemo(() => {
    const totalSessions = trainingSessions.length;
    const totalTrainees = trainingSessions.reduce((acc, s) => acc + s.trainees.length, 0);
    const totalHours = trainingSessions.reduce(
      (acc, s) => acc + (Number(s.totalTrainingHours) || s.trainees.length * Number(s.durationHours || 0)),
      0,
    );
    const totalImages = trainingSessions.reduce(
      (acc, s) => acc + s.trainingImages.length + s.attendanceSheetImages.length,
      0,
    );
    const legacyCount = records.filter((r) => r.kind === 'training').length;
    return { totalSessions, totalTrainees, totalHours, totalImages, legacyCount };
  }, [trainingSessions, records]);

  const isPortalModuleView = activeView in PORTAL_MODULES;

  const renderMainContent = () => {
    if (loading && workers.length === 0 && permits.length === 0) {
      return (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
          جاري تحميل بيانات بوابة RMED...
        </div>
      );
    }

    const renderAdminOnlyBlocked = () => (
      <div className="bg-white border border-amber-200 rounded-xl p-10 text-center space-y-2">
        <div className="text-base font-extrabold text-[#0f223d]">هذه الصفحة مخصصة للمشرف العام (Admin) فقط</div>
        <div className="text-xs text-slate-600">
          يمكنك تصفح جميع أقسام السلامة الأخرى ورفع التقارير الجديدة وتعديل أو حذف سجلاتك الخاصة.
        </div>
      </div>
    );

    if (activeView === 'legacy_explorer') {
      return isOwnerOrAdmin ? <LegacyExplorerView /> : renderAdminOnlyBlocked();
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
      return isOwnerOrAdmin ? <LegacyMigrationToolView /> : renderAdminOnlyBlocked();
    }

    if (activeView === 'users_roles') {
      return isOwnerOrAdmin ? (
        <UsersRolesView
          currentUser={user}
          permits={permits}
          records={mergedRecords}
          portalEntries={portalEntries}
          globalSearch={globalSearch}
          onNavigate={navigate}
        />
      ) : (
        renderAdminOnlyBlocked()
      );
    }

    if (activeView === 'roles_permissions') {
      return isOwnerOrAdmin ? (
        <RolePermissionsView
          currentUser={user}
          isOwner={isOwnerOrAdmin}
          onMatrixChanged={onMatrixChanged}
        />
      ) : (
        renderAdminOnlyBlocked()
      );
    }

    if (activeView === 'hse_teams') {
      return (
        <HseTeamsView
          user={user}
          isAdmin={isOwnerOrAdmin}
          permits={permits}
          records={mergedRecords}
          portalEntries={portalEntries}
          globalSearch={globalSearch}
        />
      );
    }

    if (activeView === 'profile') {
      return (
        <MyProfileView
          user={user}
          role={userRole || (isOwnerOrAdmin ? 'ADMIN' : 'EMPLOYEE')}
          permits={permits}
          records={mergedRecords}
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
          onRefresh={isEmployeeLiteMode ? () => handleRefreshEmployeeLite(false) : refreshAll}
          onDailyCountsChanged={setDailyCounts}
        />
      );
    }

    if (activeView === 'dashboard') {
      if (isEmployeeLiteMode) {
        return (
          <EmployeeLiteHome
            snapshot={compactSnapshot}
            myReports={myReports}
            loadingReports={loadingMyReports}
            onRefreshMyReports={() => handleRefreshEmployeeLite(true)}
            onNavigateModule={navigate}
            onOpenProfile={onOpenProfile}
          />
        );
      }
      const snapshotMetaText = compactSnapshot
        ? `آخر نسخة: ${compactSnapshot.totalWorkers} عامل · ${compactSnapshot.partCount} ${compactSnapshot.partCount === 1 ? 'مستند' : 'مستندات'} · ~${Math.max(1, Math.round(compactSnapshot.approxBytes / 1024))} KB`
        : null;
      return (
        <div className="space-y-5">
          {canRunSupabaseMigration && (
            <div className="no-print space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2.5 bg-slate-900/80 border border-sky-400/35 rounded-xl px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs text-sky-100">
                  <Database className="w-4 h-4 text-sky-400 shrink-0" />
                  <span className="font-bold">
                    {USE_SUPABASE
                      ? 'Supabase متصل — يمكنك نقل البيانات من Firestore الآن:'
                      : 'متغيرات Supabase غير مهيّأة بعد'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={sbMigrationBusy || !USE_SUPABASE}
                  onClick={() => void handleMigrateToSupabase()}
                  title={
                    !USE_SUPABASE
                      ? 'متغيرات Supabase غير مهيّأة بعد'
                      : 'نقل المجموعات الـ 19 من migratedLegacy إلى public.hse_records'
                  }
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-sky-600 hover:bg-sky-500 disabled:opacity-50 border border-sky-400/40 rounded-xl px-4 py-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Database className={`w-3.5 h-3.5 ${sbMigrationBusy ? 'animate-pulse' : ''}`} />
                  {sbMigrationBusy
                    ? 'جاري الترحيل...'
                    : 'ترحيل البيانات من Firebase إلى Supabase'}
                </button>
              </div>
              {(sbMigrationBusy || sbMigrationProgress || sbMigrationSummary || sbMigrationError) && (
                <div className="bg-slate-900/90 border border-sky-400/30 rounded-xl p-4 space-y-2.5 text-right">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-sky-200 flex items-center gap-2">
                      <Database className="w-4 h-4 text-sky-400 shrink-0" />
                      {sbMigrationBusy && sbMigrationProgress
                        ? `(${sbMigrationProgress.index}/${sbMigrationProgress.totalCollections}) ${sbMigrationProgress.collection} — ${
                            sbMigrationProgress.status === 'reading'
                              ? 'جاري القراءة من Firebase...'
                              : sbMigrationProgress.status === 'uploading'
                                ? `جاري الرفع (${sbMigrationProgress.docsUploaded}/${sbMigrationProgress.docsRead})...`
                                : sbMigrationProgress.status === 'error'
                                  ? 'خطأ'
                                  : 'تم'
                          }`
                        : sbMigrationSummary
                          ? `انتهى الترحيل: ${sbMigrationSummary.totalDocsUploaded.toLocaleString('en-US')} / ${sbMigrationSummary.totalDocsRead.toLocaleString('en-US')} سجل (${Math.max(1, Math.round(sbMigrationSummary.durationMs / 1000))} ثانية)`
                          : 'حالة ترحيل البيانات إلى Supabase'}
                    </span>
                    <span className="font-mono text-[11px] text-slate-300" dir="ltr">
                      {sbMigrationProgress
                        ? `${sbMigrationProgress.totalDocsUploadedSoFar} docs`
                        : sbMigrationSummary
                          ? `${sbMigrationSummary.totalDocsUploaded} docs`
                          : ''}
                    </span>
                  </div>
                  {sbMigrationProgress && (
                    <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          sbMigrationError ? 'bg-amber-400' : 'bg-sky-400'
                        }`}
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              (sbMigrationProgress.index /
                                Math.max(1, sbMigrationProgress.totalCollections)) *
                                100,
                            ),
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                  {sbMigrationSummary && !sbMigrationBusy && (
                    <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-slate-300" dir="ltr">
                      {Object.entries(sbMigrationSummary.perCollectionCounts).map(([col, cnt]) => (
                        <span
                          key={col}
                          className="px-2 py-0.5 rounded bg-slate-800/90 border border-white/10"
                        >
                          {col}: {cnt}
                        </span>
                      ))}
                    </div>
                  )}
                  {sbMigrationError && (
                    <div className="text-xs font-semibold text-red-300 bg-red-950/50 border border-red-500/30 rounded-lg px-3 py-2">
                      {sbMigrationError}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          <ExecutiveDashboardView
            workers={workers}
            records={mergedRecords}
            permits={permits}
            portalEntries={portalEntries}
            dailyCounts={dailyCounts}
            dailyTotalHeadcount={qrSettings.dailyTotalHeadcount || 0}
            summaryCounts={summaryCounts}
            publishedSafeManHours={publishedSafeManHours}
            baselineValues={baselineValues}
            globalSearch={globalSearch}
            onNavigate={navigate}
          />
          <div className="no-print space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowStatsPublisher((v) => !v)}
                className="text-xs font-bold text-slate-300 hover:text-white bg-slate-900/60 hover:bg-slate-900/80 border border-white/10 rounded-xl px-4 py-2 transition-colors cursor-pointer"
              >
                {showStatsPublisher
                  ? 'إخفاء إدارة الأرصدة الافتتاحية وأرقام البوابة'
                  : 'إدارة الأرصدة الافتتاحية وأرقام البوابة (Safe Man Hours)'}
              </button>
              {isOwnerOrAdmin && (
                <button
                  type="button"
                  disabled={snapshotBusy}
                  onClick={() => void handleBuildSnapshot()}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 rounded-xl px-4 py-2 transition-colors cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  {snapshotBusy ? 'جاري التحديث...' : 'تحديث النسخة السريعة (Snapshot)'}
                </button>
              )}
              {isOwnerOrAdmin && snapshotMetaText && (
                <span className="text-[11px] text-emerald-200/90 font-semibold">
                  {snapshotMetaText}
                </span>
              )}
            </div>
            {showStatsPublisher && (
              <PublicStatsPublisherCard
                currentAdmin={user}
                summaryCounts={summaryCounts}
                fallbackTrainingCount={mergedRecords.filter((r) => r.kind === 'training').length}
                onBaselineUpdated={setBaselineValues}
                onBuildSnapshot={isOwnerOrAdmin ? handleBuildSnapshot : undefined}
                snapshotBusy={snapshotBusy}
                snapshotMetaText={snapshotMetaText}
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
          currentUser={user}
          workers={workers}
          records={mergedRecords}
          permits={permits}
          portalEntries={portalEntries}
          dailyCounts={dailyCounts}
          dailyTotalHeadcount={qrSettings.dailyTotalHeadcount || 0}
          summaryCounts={summaryCounts}
          baselineValues={baselineValues}
          onNavigate={navigate}
        />
      );
    }

    if (activeView === 'employee_file') {
      return (
        <EmployeeFileView
          workers={workers}
          records={mergedRecords}
          portalEntries={portalEntries}
          qrBaseUrl={(typeof window !== 'undefined' && window.location?.origin) || qrSettings.baseUrl || ''}
          companyLabel={qrSettings.companyLabel}
          onOpenProfile={onOpenProfile}
          onEditWorker={(worker) => {
            setEditingWorker(worker);
            setWorkerModalOpen(true);
          }}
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
          items={derivedInventoryItems}
          logs={portalEntries}
          workers={workers}
          globalSearch={globalSearch}
          onOpenProfile={onOpenProfile}
          onRefresh={syncDashboardFromCache}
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
          onBatchQrUpdated={() => {
            setWorkers((prev) =>
              prev.map((w) => ({
                ...w,
                qrCode: resolveWorkerQrId(w),
              })),
            );
          }}
        />
      );
    }

    if (activeView === 'import') {
      return isOwnerOrAdmin ? (
        <ImportMigrationTab
          existingWorkers={workers}
          onImportComplete={refreshAll}
          onGoToBadges={() => navigate('badges')}
        />
      ) : (
        renderAdminOnlyBlocked()
      );
    }

    if (activeView === 'induction') {
      const hiddenSet = new Set(hiddenInductionKeys.map((k) => k.trim().toLowerCase()).filter(Boolean));
      const inductionWorkers =
        hiddenSet.size === 0
          ? workers
          : workers.filter((w) => {
              const keys = [w.code, w.docId, w.workerId]
                .map((v) => String(v || '').trim().toLowerCase())
                .filter(Boolean);
              return !keys.some((k) => hiddenSet.has(k));
            });
      return (
        <InductionView
          workers={inductionWorkers}
          globalSearch={globalSearch}
          qrBaseUrl={(typeof window !== 'undefined' && window.location?.origin) || qrSettings.baseUrl || ''}
          companyLabel={qrSettings.companyLabel}
          onAddWorker={() => {
            setEditingWorker(null);
            setWorkerModalOpen(true);
          }}
          onEditWorker={(worker) => {
            setEditingWorker(worker);
            setWorkerModalOpen(true);
          }}
          onDeleteWorker={handleDeleteWorker}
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
          onRefresh={isEmployeeLiteMode ? () => handleRefreshEmployeeLite(false) : refreshAll}
        />
      );
    }

    if (activeView === 'workers') {
      return (
        <div className="space-y-5 text-white" dir="rtl">
          {/* Header Card */}
          <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xl">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl sm:text-2xl font-extrabold text-white">
                  ملفات المستخدمين <span className="text-amber-300 text-base sm:text-lg">• System Users Only</span>
                </h1>
                {READ_ONLY_MODE && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/35">
                    <Clock className="w-3 h-3" />
                    كاش محلي 30 دقيقة
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-200/90 leading-relaxed">
                تظهر هذه الصفحة بيانات المستخدمين المسجلين في النظام فقط — مع استبعاد أي سجلات أخرى بالموقع
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {perms.canDownloadReports && (
              <button
                type="button"
                disabled={filteredSystemUsers.length === 0}
                onClick={() => {
                  const headers = ['الاسم', 'البريد الإلكتروني', 'الصلاحية / الدور', 'الحالة', 'الشركة'];
                  const rows = filteredSystemUsers.map((u) => [
                    u.displayName || '',
                    u.email || '',
                    getSystemUserRoleLabel(u),
                    u.active ? 'نشط' : 'موقوف',
                    u.company || '',
                  ]);
                  const csv = [headers, ...rows]
                    .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
                    .join('\n');
                  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `system-users-${new Date().toISOString().slice(0, 10)}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl whitespace-nowrap cursor-pointer disabled:opacity-50 transition-colors"
                title="تصدير كامل قائمة المستخدمين CSV"
              >
                <Download className="w-3.5 h-3.5" />
                تصدير CSV
              </button>
              )}
              <button
                type="button"
                disabled={systemUsersRefreshing}
                onClick={() => void loadSystemUsers(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl whitespace-nowrap cursor-pointer disabled:opacity-60 transition-colors"
                title="تحديث يدوي لقائمة المستخدمين"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${systemUsersRefreshing ? 'animate-spin' : ''}`} />
                تحديث يدوي
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewSysUserError(null);
                  setAddSystemUserOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl whitespace-nowrap cursor-pointer shadow-lg shadow-amber-500/20 transition-colors"
              >
                <UserPlus className="w-4 h-4" />
                + إضافة مستخدم جديد
              </button>
            </div>
          </div>

          {systemUsersError && (
            <div className="bg-amber-500/15 backdrop-blur-md border border-amber-400/35 rounded-2xl px-4 py-3 text-xs font-semibold text-amber-100 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
              <span>{systemUsersError}</span>
            </div>
          )}

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-semibold text-slate-300">إجمالي المستخدمين المسجلين</div>
                <div className="text-2xl font-extrabold text-white font-mono tabular-nums mt-1">
                  {systemUserStats.total}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center text-sky-300">
                <Users className="w-5 h-5" />
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-semibold text-slate-300">الحسابات النشطة</div>
                <div className="text-2xl font-extrabold text-emerald-300 font-mono tabular-nums mt-1">
                  {systemUserStats.activeCount}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
                <UserCheck className="w-5 h-5" />
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-semibold text-slate-300">الحسابات الموقوفة</div>
                <div className="text-2xl font-extrabold text-rose-300 font-mono tabular-nums mt-1">
                  {systemUserStats.suspendedCount}
                </div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-400/30 flex items-center justify-center text-rose-300">
                <Ban className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Users Table Card */}
          <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl overflow-hidden shadow-xl">
            <div className="p-4 border-b border-white/15 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="text-xs font-bold text-slate-200">
                  النتائج:{' '}
                  <span className="font-mono tabular-nums text-amber-300 text-sm">
                    {filteredSystemUsers.length}
                  </span>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-300 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={systemUserSearchLocal}
                    onChange={(e) => setSystemUserSearchLocal(e.target.value)}
                    placeholder="بحث بالاسم أو البريد أو الدور..."
                    className="w-full pr-8 pl-3 py-1.5 text-xs bg-white/10 text-white placeholder:text-slate-300/80 border border-white/20 focus:border-amber-400/60 rounded-xl focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-950/50 border border-white/15 rounded-xl self-start md:self-auto">
                {(
                  [
                    { id: 'all', label: 'الكل' },
                    { id: 'active', label: 'نشط' },
                    { id: 'suspended', label: 'موقوف' },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setSystemUserStatusFilter(st.id)}
                    className={`px-3.5 py-1.5 text-xs font-bold rounded-lg cursor-pointer transition-colors ${
                      systemUserStatusFilter === st.id
                        ? 'bg-amber-400 text-slate-950 shadow'
                        : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {systemUsersLoading && registeredSystemUsers.length <= 1 ? (
              <div className="p-12 text-center text-sm text-slate-200">
                جاري تحميل حسابات المستخدمين المسجلين...
              </div>
            ) : filteredSystemUsers.length === 0 ? (
              <div className="p-12 text-center space-y-4">
                <div className="text-base font-bold text-white">لا توجد حسابات مستخدمين مطابقة</div>
                <p className="text-xs text-slate-300 max-w-md mx-auto">
                  تُعرض هنا حسابات المستخدمين المسجلين في النظام فقط مع استبعاد جميع السجلات الأخرى بالموقع.
                </p>
                <div className="flex items-center justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setNewSysUserError(null);
                      setAddSystemUserOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl cursor-pointer transition-colors"
                  >
                    <UserPlus className="w-4 h-4" />
                    + إضافة مستخدم جديد
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right" dir="rtl">
                  <thead className="bg-slate-950/45 border-b border-white/15 text-xs font-bold text-slate-200">
                    <tr>
                      <th className="py-3.5 px-4 whitespace-nowrap">الاسم / المستخدم</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">البريد الإلكتروني</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">الصلاحية / الدور</th>
                      <th className="py-3.5 px-4 whitespace-nowrap text-center">الحالة</th>
                      <th className="py-3.5 px-4 whitespace-nowrap text-center">الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {filteredSystemUsers.slice(0, systemUsersVisibleLimit).map((sysUser) => {
                      const initial = (sysUser.displayName || sysUser.email || 'U').trim().charAt(0).toUpperCase();
                      const roleLabel = getSystemUserRoleLabel(sysUser);
                      return (
                        <tr
                          key={`${sysUser.uid}-${sysUser.email}`}
                          className="hover:bg-white/10 transition-colors"
                        >
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-3">
                              <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/35 text-amber-200 font-extrabold text-sm flex items-center justify-center shrink-0">
                                {initial}
                              </div>
                              <div className="min-w-0">
                                <div className="font-bold text-white truncate">
                                  {sysUser.displayName || 'مستخدم مسجل'}
                                </div>
                                <div className="text-[11px] text-slate-300 truncate">
                                  {sysUser.company || (sysUser.source === 'local' ? 'مضاف محلياً' : sysUser.source === 'migrated_user' ? 'حساب مستخدم مُرحَّل' : 'حساب نظام')}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-slate-200 whitespace-nowrap" dir="ltr">
                            <div className="inline-flex items-center gap-1.5 justify-end">
                              <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span>{sysUser.email}</span>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-bold ${getSystemUserRoleBadgeCls(sysUser)}`}
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              {roleLabel}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-center">
                            {sysUser.active ? (
                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                نشط
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-500/20 text-rose-200 border border-rose-400/40">
                                <Ban className="w-3.5 h-3.5" />
                                موقوف
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-center">
                            <button
                              type="button"
                              onClick={() => setViewingSystemUser(sysUser)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-white/10 hover:bg-amber-400 hover:text-slate-950 border border-white/20 rounded-xl cursor-pointer transition-colors"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              عرض الملف
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {filteredSystemUsers.length > systemUsersVisibleLimit && (
                  <div className="p-3.5 border-t border-white/15 bg-slate-950/35 flex flex-wrap items-center justify-between gap-2.5">
                    <span className="text-[11px] text-slate-300 font-semibold">
                      معروض {Math.min(systemUsersVisibleLimit, filteredSystemUsers.length)} من أصل {filteredSystemUsers.length} مستخدم
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSystemUsersVisibleLimit((prev) => prev + DEFAULT_TABLE_PAGE_SIZE)}
                        className="px-3.5 py-1.5 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl cursor-pointer transition-colors"
                      >
                        عرض المزيد (+{DEFAULT_TABLE_PAGE_SIZE})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSystemUsersVisibleLimit(filteredSystemUsers.length)}
                        className="px-3.5 py-1.5 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl cursor-pointer transition-colors"
                      >
                        تحميل الكل ({filteredSystemUsers.length})
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      );
    }

    // Dedicated In-Place Training Management Module (NEWKAIRO Dark Glassmorphism)
    if (activeView === 'training') {
      return (
        <div className="space-y-5 text-white" dir="rtl">
          {/* Header Card */}
          <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[#f97316]/20 border border-[#f97316]/40 flex items-center justify-center shrink-0">
                <GraduationCap className="w-6 h-6 text-[#f97316]" />
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-extrabold text-white">
                  التدريب{' '}
                  <span className="text-[#f97316] text-sm sm:text-base font-bold">
                    · Training Management
                  </span>
                </h1>
                <p className="text-xs text-slate-300 mt-1">
                  ربط تلقائي بمحاضرة التوعية الأولية، حساب تلقائي لساعات التدريب (العدد × 1/2/3 ساعة)، مزامنة فورية لملف العامل، وقوائم المهن والتخصصات المؤهلة.
                </p>
              </div>
            </div>
            <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
              {perms.canDownloadReports && (
              <button
                type="button"
                onClick={handleExportTrainingCsv}
                disabled={trainingSessions.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-100 bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl disabled:opacity-40 cursor-pointer transition-colors"
              >
                <Download className="w-4 h-4" />
                تصدير CSV
              </button>
              )}
              {perms.canCreateReports && (
              <button
                type="button"
                onClick={() => (trainingFormOpen ? setTrainingFormOpen(false) : openNewTrainingForm())}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] hover:bg-[#ea580c] rounded-xl shadow-lg cursor-pointer transition-colors"
              >
                {trainingFormOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                {trainingFormOpen ? 'إغلاق النموذج' : 'إضافة تدريب جديد'}
              </button>
              )}
            </div>
          </div>

          {/* KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-300 font-semibold">
                <span>إجمالي الدورات المسجلة</span>
                <GraduationCap className="w-4 h-4 text-[#f97316]" />
              </div>
              <div className="text-2xl font-extrabold text-white mt-2 font-mono tabular-nums">
                {trainingStats.totalSessions}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                + {trainingStats.legacyCount} سجل مسبق مرتبط
              </div>
            </div>

            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-300 font-semibold">
                <span>إجمالي المتدربين</span>
                <Users className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-2xl font-extrabold text-emerald-300 mt-2 font-mono tabular-nums">
                {trainingStats.totalTrainees}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                تمت مزامنة ملفاتهم تلقائياً
              </div>
            </div>

            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-300 font-semibold">
                <span>إجمالي ساعات التدريب</span>
                <Clock className="w-4 h-4 text-amber-400" />
              </div>
              <div className="text-2xl font-extrabold text-amber-300 mt-2 font-mono tabular-nums">
                {trainingStats.totalHours}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                المعادلة: عدد المتدربين × (1 أو 2 أو 3 ساعة)
              </div>
            </div>

            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-300 font-semibold">
                <span>إجمالي الصور الموثقة</span>
                <ImageIcon className="w-4 h-4 text-sky-400" />
              </div>
              <div className="text-2xl font-extrabold text-sky-300 mt-2 font-mono tabular-nums">
                {trainingStats.totalImages}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                صور التدريب وكشوف الحضور
              </div>
            </div>
          </div>

          {/* Expandable Form: إضافة تدريب جديد */}
          {trainingFormOpen && (
            <section className="no-print bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 sm:p-6 space-y-5 shadow-2xl">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-3">
                <div>
                  <h2 className="text-lg font-extrabold text-white flex items-center gap-2">
                    <GraduationCap className="w-5 h-5 text-[#f97316]" />
                    {editingTrainingId ? 'تعديل سجل التدريب' : 'إضافة تدريب جديد'}
                  </h2>
                  <p className="text-xs text-slate-300 mt-0.5">
                    كل خانة داخل بوكس مستقل — تُربط الدورة تلقائياً بملف كل متدرب عند الحفظ.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setTrainingFormOpen(false);
                    setEditingTrainingId(null);
                  }}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                  aria-label="إغلاق النموذج"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {trainingFormError && (
                <div className="px-4 py-3 rounded-2xl bg-red-500/20 border border-red-400/50 text-red-100 text-xs font-bold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{trainingFormError}</span>
                </div>
              )}

              {/* Row 1: Code, Title, Date & Time */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                  <label className="text-xs font-bold text-slate-200 flex items-center justify-between">
                    <span>كود التدريب *</span>
                    {duplicateTrainingCodeMatch ? (
                      <span className="text-[10px] text-red-300">مكرر!</span>
                    ) : (
                      <span className="text-[10px] text-emerald-300">فريد</span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={trainingDraft.trainingCode}
                    onChange={(e) =>
                      setTrainingDraft((p) => ({ ...p, trainingCode: e.target.value }))
                    }
                    placeholder="#TR-1001"
                    dir="ltr"
                    className={`w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-900/70 border text-white focus:outline-none ${
                      duplicateTrainingCodeMatch
                        ? 'border-red-400 focus:border-red-300'
                        : 'border-white/20 focus:border-[#f97316]'
                    }`}
                  />
                  {duplicateTrainingCodeMatch && (
                    <div className="text-[11px] text-red-300 font-semibold">
                      مسجل مسبقاً: {duplicateTrainingCodeMatch.title}
                    </div>
                  )}
                </div>

                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2 lg:col-span-1">
                  <label className="block text-xs font-bold text-slate-200">
                    عنوان / موضوع التدريب *
                  </label>
                  <input
                    type="text"
                    value={trainingDraft.title}
                    onChange={(e) =>
                      setTrainingDraft((p) => ({ ...p, title: e.target.value }))
                    }
                    placeholder="مثال: تشغيل المعدات الثقيلة / العمل على ارتفاع"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/70 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316]"
                  />
                </div>

                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                    <Calendar className="w-3.5 h-3.5 text-[#f97316]" />
                    تاريخ التدريب *
                  </label>
                  <input
                    type="date"
                    value={trainingDraft.trainingDate}
                    onChange={(e) =>
                      setTrainingDraft((p) => ({ ...p, trainingDate: e.target.value }))
                    }
                    dir="ltr"
                    className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-900/70 border border-white/20 text-white focus:outline-none focus:border-[#f97316]"
                  />
                </div>

                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                    <Clock className="w-3.5 h-3.5 text-[#f97316]" />
                    وقت التدريب *
                  </label>
                  <input
                    type="time"
                    value={trainingDraft.trainingTime}
                    onChange={(e) =>
                      setTrainingDraft((p) => ({ ...p, trainingTime: e.target.value }))
                    }
                    dir="ltr"
                    className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-900/70 border border-white/20 text-white focus:outline-none focus:border-[#f97316]"
                  />
                </div>
              </div>

              {/* Row 2: Specialty / Qualified List Classification */}
              <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                <label className="block text-xs font-bold text-slate-200">
                  التخصص / قائمة المهنة المؤهلة (لتوليد قوائم المهن الخاصة تلقائياً)
                </label>
                <div className="flex flex-wrap gap-2">
                  {SPECIALTY_PRESETS.map((spec) => (
                    <button
                      key={spec}
                      type="button"
                      onClick={() =>
                        setTrainingDraft((p) => ({ ...p, specialty: spec, customSpecialty: '' }))
                      }
                      className={`px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
                        trainingDraft.specialty === spec
                          ? 'bg-[#f97316] border-[#f97316] text-white'
                          : 'bg-slate-900/60 border-white/15 text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      {spec}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setTrainingDraft((p) => ({ ...p, specialty: 'أخرى' }))}
                    className={`px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
                      trainingDraft.specialty === 'أخرى'
                        ? 'bg-[#f97316] border-[#f97316] text-white'
                        : 'bg-slate-900/60 border-white/15 text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    تخصص آخر...
                  </button>
                </div>
                {trainingDraft.specialty === 'أخرى' && (
                  <input
                    type="text"
                    value={trainingDraft.customSpecialty}
                    onChange={(e) =>
                      setTrainingDraft((p) => ({ ...p, customSpecialty: e.target.value }))
                    }
                    placeholder="اكتب اسم التخصص (مثال: فنيو الكهرباء / مشغلي السقالات)"
                    className="w-full max-w-md px-3 py-2 text-xs rounded-xl bg-slate-900/70 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316]"
                  />
                )}
              </div>

              {/* Row 3: Multi-Trainee Induction Check Box */}
              <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="text-xs font-bold text-white flex items-center gap-1.5">
                      <UserCheck className="w-4 h-4 text-emerald-400" />
                      المتدربون والربط التلقائي بمحاضرة التوعية (Induction Check) *
                    </label>
                    <p className="text-[11px] text-slate-300 mt-0.5">
                      ابحث بالاسم أو الكود لإضافة متدرب أو أكثر — يُتحقق تلقائياً من الكاش المحلي دون قراءات إضافية.
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/20 text-[11px] font-bold text-white font-mono tabular-nums">
                    عدد المتدربين: {trainingDraft.trainees.length}
                  </span>
                </div>

                <div className="relative flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={traineeSearchInput}
                      onFocus={() => setTraineeDropdownOpen(true)}
                      onChange={(e) => {
                        setTraineeSearchInput(e.target.value);
                        setTraineeDropdownOpen(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddManualTrainee();
                        }
                      }}
                      placeholder="ابحث باسم المتدرب أو كود العامل لإضافته..."
                      className="w-full pr-9 pl-3 py-2.5 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316]"
                    />

                    {traineeDropdownOpen && (traineeSearchCandidates.length > 0 || traineeSearchInput.trim()) && (
                      <div className="absolute z-40 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-slate-950/95 backdrop-blur-xl border border-white/20 rounded-2xl shadow-2xl divide-y divide-white/10">
                        {traineeSearchCandidates.map((cand) => (
                          <button
                            key={`${cand.workerCode}-${cand.name}`}
                            type="button"
                            onClick={() => handleAddTraineeCandidate(cand)}
                            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-right hover:bg-white/10 transition-colors cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-white truncate">
                                {cand.name}{' '}
                                {cand.workerCode && (
                                  <span className="font-mono text-[#f97316] text-[11px]" dir="ltr">
                                    ({cand.workerCode})
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-300 truncate">
                                {cand.jobTitle || 'مهنة غير مسجلة'}
                                {cand.companyName ? ` · ${cand.companyName}` : ''}
                              </div>
                            </div>
                            {cand.attended ? (
                              <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold">
                                <CheckCircle2 className="w-3 h-3" />
                                مسجل في التوعية
                              </span>
                            ) : (
                              <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/20 border border-red-400/40 text-red-200 text-[10px] font-bold">
                                <AlertTriangle className="w-3 h-3" />
                                غير مسجل بالتوعية
                              </span>
                            )}
                          </button>
                        ))}
                        {traineeSearchInput.trim() && (
                          <button
                            type="button"
                            onClick={handleAddManualTrainee}
                            className="w-full px-3.5 py-2.5 text-xs font-bold text-amber-200 hover:bg-amber-500/15 text-right cursor-pointer"
                          >
                            + إضافة «{traineeSearchInput.trim()}» يدوياً مع التحقق من التوعية
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleAddManualTrainee}
                    disabled={!traineeSearchInput.trim()}
                    className="px-4 py-2.5 text-xs font-bold rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    + إضافة متدرب
                  </button>
                  {traineeDropdownOpen && (
                    <button
                      type="button"
                      onClick={() => setTraineeDropdownOpen(false)}
                      className="px-3 py-2.5 text-xs font-bold rounded-xl bg-slate-800/80 border border-white/15 text-slate-300 hover:text-white cursor-pointer shrink-0"
                    >
                      إخفاء القائمة
                    </button>
                  )}
                </div>

                {traineeFeedback && (
                  <div
                    className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                      traineeFeedback.type === 'success'
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                        : 'bg-red-500/20 border-red-400/50 text-red-200'
                    }`}
                  >
                    {traineeFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{traineeFeedback.text}</span>
                  </div>
                )}

                {/* Selected trainees list */}
                {trainingDraft.trainees.length === 0 ? (
                  <div className="py-4 text-center text-xs text-slate-400 border border-dashed border-white/15 rounded-xl">
                    لم يتم إضافة متدربين بعد. ابحث أعلاه لإضافة متدرب واحد أو أكثر.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                    {trainingDraft.trainees.map((t) => (
                      <div
                        key={t.id}
                        className={`rounded-xl border p-3 flex flex-col gap-2 ${
                          t.inductionAttended
                            ? 'bg-emerald-950/25 border-emerald-400/35'
                            : 'bg-red-950/30 border-red-400/45'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-white flex flex-wrap items-center gap-1.5">
                              <span>{t.traineeName}</span>
                              {t.workerCode && (
                                <span
                                  className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white/10 text-amber-300"
                                  dir="ltr"
                                >
                                  {t.workerCode}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-300 mt-0.5">
                              المهنة: {t.jobTitle}
                              {t.companyName ? ` · الشركة: ${t.companyName}` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveTrainee(t.id)}
                            className="p-1 rounded-lg text-slate-300 hover:text-red-300 hover:bg-red-500/20 cursor-pointer shrink-0"
                            title="إزالة المتدرب"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {t.inductionAttended ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold">
                              <CheckCircle2 className="w-3 h-3" />
                              مسجل في محاضرة التوعية
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/25 border border-red-400/50 text-red-200 text-[10px] font-bold">
                              <AlertTriangle className="w-3 h-3" />
                              تنبيه: المتدرب غير مسجل في محاضرة التوعية
                            </span>
                          )}

                          <select
                            value={t.passStatus}
                            onChange={(e) =>
                              handleUpdateTraineePassStatus(
                                t.id,
                                e.target.value as TrainingPassStatus,
                              )
                            }
                            className="px-2 py-1 text-[10px] font-bold rounded-lg bg-slate-900/90 border border-white/20 text-white focus:outline-none"
                          >
                            <option value="اجتاز">اجتاز</option>
                            <option value="قيد التقييم">قيد التقييم</option>
                            <option value="لم يجتز">لم يجتز</option>
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Row 4: Location, Company, Trainer */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                  <label className="block text-xs font-bold text-slate-200">
                    مكان التدريب
                  </label>
                  <input
                    type="text"
                    value={trainingDraft.location}
                    onChange={(e) =>
                      setTrainingDraft((p) => ({ ...p, location: e.target.value }))
                    }
                    placeholder="مثال: قاعة التدريب / Zone A"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/70 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316]"
                  />
                </div>

                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                  <label className="block text-xs font-bold text-slate-200">
                    اسم الشركة
                  </label>
                  <input
                    type="text"
                    value={trainingDraft.companyName}
                    onChange={(e) =>
                      setTrainingDraft((p) => ({ ...p, companyName: e.target.value }))
                    }
                    placeholder="اسم الشركة / المقاول"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/70 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316]"
                  />
                </div>

                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                  <label className="block text-xs font-bold text-slate-200">
                    اسم المدرب *
                  </label>
                  <input
                    type="text"
                    value={trainingDraft.trainerName}
                    onChange={(e) =>
                      setTrainingDraft((p) => ({ ...p, trainerName: e.target.value }))
                    }
                    placeholder="اسم المدرب المسؤول"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/70 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316]"
                  />
                </div>
              </div>

              {/* Row 5: Duration (1/2/3 ONLY) + Auto-Calculated Total Hours */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                  <label className="block text-xs font-bold text-slate-200">
                    مدة التدريب — 3 خيارات فقط *
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    {([1, 2, 3] as TrainingDurationHours[]).map((hrs) => (
                      <button
                        key={hrs}
                        type="button"
                        onClick={() =>
                          setTrainingDraft((p) => ({ ...p, durationHours: hrs }))
                        }
                        className={`py-3 px-2 rounded-xl border text-center font-extrabold text-sm transition-all cursor-pointer ${
                          trainingDraft.durationHours === hrs
                            ? 'bg-[#f97316] border-[#f97316] text-white shadow-lg'
                            : 'bg-slate-900/70 border-white/20 text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        {hrs} ساعة
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-slate-950/45 border border-amber-400/40 rounded-2xl p-4 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-amber-200">
                      مجموع ساعات التدريب
                    </label>
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[10px] font-bold">
                      حساب تلقائي
                    </span>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="text-2xl font-extrabold text-amber-300 font-mono tabular-nums">
                      {formatHoursArabic(draftTotalTrainingHours)}
                    </div>
                    <div className="text-xs text-slate-300 font-mono tabular-nums">
                      {trainingDraft.trainees.length} متدرب × {trainingDraft.durationHours} ساعة ={' '}
                      <span className="font-bold text-white">{draftTotalTrainingHours}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Row 6: Dual Image Uploaders (صور التدريب & صور ورقة التدريب) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Training Images */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingTrainImgs(true);
                  }}
                  onDragLeave={() => setIsDraggingTrainImgs(false)}
                  onDrop={(e) => handleDropTrainingFiles(e, 'trainingImages')}
                  className={`bg-slate-950/45 border rounded-2xl p-4 space-y-3 transition-colors ${
                    isDraggingTrainImgs
                      ? 'border-[#f97316] bg-[#f97316]/10'
                      : 'border-white/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-white flex items-center gap-1.5">
                      <ImageIcon className="w-4 h-4 text-sky-400" />
                      صور التدريب
                    </label>
                    <span className="text-[11px] font-mono text-slate-300 tabular-nums">
                      {trainingDraft.trainingImages.length} / {MAX_TRAINING_IMAGES} صور
                    </span>
                  </div>

                  <input
                    ref={trainImgInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadTrainingFiles('trainingImages', e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => trainImgInputRef.current?.click()}
                    disabled={trainingDraft.trainingImages.length >= MAX_TRAINING_IMAGES}
                    className="w-full py-4 border border-dashed border-white/25 hover:border-[#f97316] rounded-xl bg-slate-900/50 hover:bg-white/5 text-xs font-bold text-slate-200 flex flex-col items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    <Upload className="w-5 h-5 text-sky-400" />
                    <span>اضغط أو اسحب صور التدريب هنا (متعدد)</span>
                  </button>

                  {trainingDraft.trainingImages.length > 0 && (
                    <div className="grid grid-cols-3 gap-2">
                      {trainingDraft.trainingImages.map((src, idx) => (
                        <div
                          key={idx}
                          className="relative group rounded-xl overflow-hidden border border-white/20 aspect-video bg-slate-900"
                        >
                          <img
                            src={src}
                            alt={`صورة تدريب ${idx + 1}`}
                            onClick={() => {
                              setTrainingLightboxZoom(1);
                              setTrainingLightbox({
                                images: trainingDraft.trainingImages,
                                index: idx,
                                title: 'صور التدريب',
                              });
                            }}
                            className="w-full h-full object-cover cursor-zoom-in"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setTrainingDraft((p) => ({
                                ...p,
                                trainingImages: p.trainingImages.filter((_, i) => i !== idx),
                              }))
                            }
                            className="absolute top-1 left-1 p-1 rounded-full bg-red-600/90 text-white hover:bg-red-700 cursor-pointer"
                            title="حذف الصورة"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Attendance Sheet Images */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingSheetImgs(true);
                  }}
                  onDragLeave={() => setIsDraggingSheetImgs(false)}
                  onDrop={(e) => handleDropTrainingFiles(e, 'attendanceSheetImages')}
                  className={`bg-slate-950/45 border rounded-2xl p-4 space-y-3 transition-colors ${
                    isDraggingSheetImgs
                      ? 'border-[#f97316] bg-[#f97316]/10'
                      : 'border-white/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-white flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-emerald-400" />
                      صور ورقة التدريب — كشوف الحضور
                    </label>
                    <span className="text-[11px] font-mono text-slate-300 tabular-nums">
                      {trainingDraft.attendanceSheetImages.length} / {MAX_TRAINING_IMAGES} صور
                    </span>
                  </div>

                  <input
                    ref={sheetImgInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadTrainingFiles('attendanceSheetImages', e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => sheetImgInputRef.current?.click()}
                    disabled={trainingDraft.attendanceSheetImages.length >= MAX_TRAINING_IMAGES}
                    className="w-full py-4 border border-dashed border-white/25 hover:border-emerald-400 rounded-xl bg-slate-900/50 hover:bg-white/5 text-xs font-bold text-slate-200 flex flex-col items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    <Upload className="w-5 h-5 text-emerald-400" />
                    <span>اضغط أو اسحب صور كشوف الحضور والورقيات (متعدد)</span>
                  </button>

                  {trainingDraft.attendanceSheetImages.length > 0 && (
                    <div className="grid grid-cols-3 gap-2">
                      {trainingDraft.attendanceSheetImages.map((src, idx) => (
                        <div
                          key={idx}
                          className="relative group rounded-xl overflow-hidden border border-white/20 aspect-video bg-slate-900"
                        >
                          <img
                            src={src}
                            alt={`كشف حضور ${idx + 1}`}
                            onClick={() => {
                              setTrainingLightboxZoom(1);
                              setTrainingLightbox({
                                images: trainingDraft.attendanceSheetImages,
                                index: idx,
                                title: 'صور ورقة التدريب — كشوف الحضور',
                              });
                            }}
                            className="w-full h-full object-cover cursor-zoom-in"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setTrainingDraft((p) => ({
                                ...p,
                                attendanceSheetImages: p.attendanceSheetImages.filter(
                                  (_, i) => i !== idx,
                                ),
                              }))
                            }
                            className="absolute top-1 left-1 p-1 rounded-full bg-red-600/90 text-white hover:bg-red-700 cursor-pointer"
                            title="حذف الصورة"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Row 7: Notes */}
              <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                <label className="block text-xs font-bold text-slate-200">
                  ملاحظات / محتوى التدريب (اختياري)
                </label>
                <textarea
                  rows={2}
                  value={trainingDraft.notes}
                  onChange={(e) => setTrainingDraft((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="أضف ملخص محاور التدريب أو أي توصيات..."
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/70 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316]"
                />
              </div>

              {/* Submit Actions */}
              <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-white/15">
                <button
                  type="button"
                  onClick={() => {
                    setTrainingFormOpen(false);
                    setEditingTrainingId(null);
                  }}
                  className="px-4 py-2.5 text-xs font-bold rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-slate-200 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={Boolean(duplicateTrainingCodeMatch)}
                  onClick={handleSaveTrainingSession}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white shadow-lg disabled:opacity-40 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {editingTrainingId
                    ? 'حفظ التعديلات ومزامنة ملفات المتدربين'
                    : 'حفظ التدريب وربطه بملفات المتدربين'}
                </button>
              </div>
            </section>
          )}

          {/* Qualified Personnel Lists Section (Inside Same Page — ZERO New Route/Tab) */}
          <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 space-y-4 shadow-xl">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                  قوائم المهن الخاصة والتخصصات{' '}
                  <span className="text-emerald-300 text-xs font-bold">
                    · Qualified Personnel Lists
                  </span>
                </h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  تُبنى القوائم تلقائياً من الدورات المسجلة والسجلات المسبقة (اضغط على اسم العامل لفتح ملفه).
                </p>
              </div>
              <div className="no-print flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={qualifiedSearch}
                    onChange={(e) => setQualifiedSearch(e.target.value)}
                    placeholder="تصفية الأسماء أو الكود أو الشركة..."
                    className="pr-8 pl-3 py-1.5 text-xs rounded-xl bg-slate-950/50 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-400 w-52"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  طباعة القائمة
                </button>
              </div>
            </div>

            {/* Category selector buttons */}
            <div className="no-print flex flex-wrap gap-2">
              {qualifiedPersonnelGroups.categories.map((cat) => {
                const count = (qualifiedPersonnelGroups.grouped[cat] || []).length;
                const active = qualifiedCategoryFilter === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setQualifiedCategoryFilter(cat)}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100'
                        : 'bg-slate-950/40 border-white/15 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <span>{cat}</span>
                    <span className="font-mono tabular-nums px-1.5 py-0.5 rounded-full bg-white/10 text-[10px]">
                      {count}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setQualifiedCategoryFilter('all')}
                className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
                  qualifiedCategoryFilter === 'all'
                    ? 'bg-[#f97316] border-[#f97316] text-white'
                    : 'bg-slate-950/40 border-white/15 text-slate-300 hover:bg-white/10'
                }`}
              >
                عرض الكل
              </button>
            </div>

            {activeQualifiedList.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-300 bg-slate-950/35 border border-dashed border-white/15 rounded-xl">
                لا يوجد أفراد مؤهلون مسجلون في قائمة «{qualifiedCategoryFilter === 'all' ? 'الكل' : qualifiedCategoryFilter}» حالياً.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-white/15">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-950/60 text-slate-300 font-bold border-b border-white/15">
                    <tr>
                      <th className="py-2.5 px-3">الاسم (افتح ملف العامل)</th>
                      <th className="py-2.5 px-3">الكود</th>
                      <th className="py-2.5 px-3">المهنة</th>
                      <th className="py-2.5 px-3">الشركة</th>
                      <th className="py-2.5 px-3">القائمة / التخصص</th>
                      <th className="py-2.5 px-3">آخر دورة</th>
                      <th className="py-2.5 px-3">التوعية</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {activeQualifiedList.slice(0, 60).map((p) => (
                      <tr
                        key={`${p.category}-${p.key}`}
                        className="hover:bg-white/5 transition-colors"
                      >
                        <td className="py-2.5 px-3 font-bold">
                          {p.workerCode && p.workerCode !== '—' ? (
                            <button
                              type="button"
                              onClick={() => onOpenProfile(p.workerCode)}
                              className="text-sky-300 hover:text-sky-200 hover:underline cursor-pointer text-right"
                            >
                              {p.name}
                            </button>
                          ) : (
                            <span className="text-white">{p.name}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-amber-300" dir="ltr">
                          {p.workerCode}
                        </td>
                        <td className="py-2.5 px-3 text-slate-200">{p.jobTitle}</td>
                        <td className="py-2.5 px-3 text-slate-300">{p.companyName}</td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-bold text-white">
                            {p.category}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-300">
                          <div className="font-semibold text-white/90">{p.courseTitle}</div>
                          <div className="font-mono text-[10px] text-slate-400" dir="ltr">
                            {p.lastDate || '—'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {p.inductionAttended ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold">
                              مسجل بالتوعية
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-red-500/20 border border-red-400/40 text-red-200 text-[10px] font-bold">
                              غير مسجل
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

          {/* Search & Filter Toolbar for Training Log Table */}
          <div className="no-print bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={trainingSearchLocal}
                onChange={(e) => setTrainingSearchLocal(e.target.value)}
                placeholder="بحث بالكود أو موضوع التدريب أو اسم المتدرب أو المدرب..."
                className="w-full pr-9 pl-3 py-2 text-xs rounded-xl bg-slate-950/50 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-[#f97316]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={trainingFilterSpecialty}
                onChange={(e) => setTrainingFilterSpecialty(e.target.value)}
                className="px-3 py-2 text-xs font-bold rounded-xl bg-slate-950/60 border border-white/20 text-white focus:outline-none focus:border-[#f97316]"
              >
                <option value="all">كل التخصصات</option>
                {qualifiedPersonnelGroups.categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 11-Column RTL Training Log Table */}
          <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-white/15 flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-white">
                سجل التدريبات ({filteredTrainingSessions.length + legacyTrainingRecords.length})
              </h2>
              <span className="text-[11px] text-slate-300">
                اضغط على أي صورة لفتحها بملء الشاشة (Lightbox)
              </span>
            </div>

            {filteredTrainingSessions.length === 0 && legacyTrainingRecords.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                <div className="text-sm font-bold text-slate-200">
                  لا توجد سجلات تدريبية مطابقة للبحث.
                </div>
                <button
                  type="button"
                  onClick={openNewTrainingForm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-xl hover:bg-[#ea580c] cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  إضافة أول تدريب
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-950/65 border-b border-white/15 font-bold text-slate-200">
                    <tr>
                      <th className="py-3 px-3 whitespace-nowrap">الكود</th>
                      <th className="py-3 px-3 whitespace-nowrap">التاريخ والوقت</th>
                      <th className="py-3 px-3 min-w-[200px]">المتدربون / المهنة</th>
                      <th className="py-3 px-3 whitespace-nowrap">الشركة</th>
                      <th className="py-3 px-3 whitespace-nowrap">مكان التدريب</th>
                      <th className="py-3 px-3 whitespace-nowrap">المدرب</th>
                      <th className="py-3 px-3 text-center whitespace-nowrap">المدة</th>
                      <th className="py-3 px-3 text-center whitespace-nowrap">إجمالي الساعات</th>
                      <th className="py-3 px-3 text-center whitespace-nowrap">صور التدريب</th>
                      <th className="py-3 px-3 text-center whitespace-nowrap">صور ورقة التدريب</th>
                      <th className="no-print py-3 px-3 text-left whitespace-nowrap">الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {filteredTrainingSessions.map((session) => {
                      const firstWithCode = session.trainees.find(
                        (t) => t.workerCode && t.workerCode.trim(),
                      );
                      const uninductedCount = session.trainees.filter(
                        (t) => !t.inductionAttended,
                      ).length;
                      return (
                        <tr
                          key={session.id}
                          className="hover:bg-white/5 transition-colors align-top"
                        >
                          <td className="py-3 px-3 font-mono font-bold text-amber-300 whitespace-nowrap" dir="ltr">
                            {session.trainingCode}
                            <div className="text-[10px] font-sans text-slate-400 mt-0.5">
                              {session.specialty}
                            </div>
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-slate-200 whitespace-nowrap" dir="ltr">
                            {session.trainingDateTime || session.trainingDate}
                          </td>
                          <td className="py-3 px-3 space-y-1">
                            <div className="font-bold text-white">{session.title}</div>
                            <div className="flex flex-wrap items-center gap-1">
                              {session.trainees.slice(0, 3).map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() => t.workerCode && onOpenProfile(t.workerCode)}
                                  className={`px-1.5 py-0.5 rounded-lg text-[10px] font-bold border ${
                                    t.workerCode ? 'cursor-pointer hover:underline' : 'cursor-default'
                                  } ${
                                    t.inductionAttended
                                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                                      : 'bg-red-500/20 border-red-400/45 text-red-200'
                                  }`}
                                  title={`${t.traineeName} · ${t.jobTitle}`}
                                >
                                  {t.traineeName} ({t.jobTitle})
                                </button>
                              ))}
                              {session.trainees.length > 3 && (
                                <span className="px-1.5 py-0.5 rounded-lg bg-white/10 text-[10px] font-bold text-slate-200">
                                  +{session.trainees.length - 3} آخرين
                                </span>
                              )}
                            </div>
                            {uninductedCount > 0 && (
                              <div className="text-[10px] font-bold text-red-300">
                                تنبيه: {uninductedCount} غير مسجل بالتوعية
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-200 whitespace-nowrap">
                            {session.companyName || '—'}
                          </td>
                          <td className="py-3 px-3 text-slate-200 whitespace-nowrap">
                            {session.location || '—'}
                          </td>
                          <td className="py-3 px-3 text-white font-semibold whitespace-nowrap">
                            {session.trainerName || '—'}
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-sky-200 font-bold">
                              {session.durationHours} ساعة
                            </span>
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            <span className="px-2.5 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 font-extrabold font-mono tabular-nums">
                              {session.totalTrainingHours} ساعة
                            </span>
                            <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                              {session.trainees.length} × {session.durationHours}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-center">
                            {session.trainingImages.length === 0 ? (
                              <span className="text-slate-500">—</span>
                            ) : (
                              <div className="flex items-center justify-center gap-1">
                                {session.trainingImages.slice(0, 2).map((src, idx) => (
                                  <img
                                    key={idx}
                                    src={src}
                                    alt={`تدريب ${idx + 1}`}
                                    onClick={() => {
                                      setTrainingLightboxZoom(1);
                                      setTrainingLightbox({
                                        images: session.trainingImages,
                                        index: idx,
                                        title: `${session.trainingCode} — صور التدريب`,
                                      });
                                    }}
                                    className="w-9 h-9 rounded-lg object-cover border border-white/20 cursor-zoom-in hover:scale-105 transition-transform"
                                  />
                                ))}
                                {session.trainingImages.length > 2 && (
                                  <span className="text-[10px] font-bold text-slate-300">
                                    +{session.trainingImages.length - 2}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-center">
                            {session.attendanceSheetImages.length === 0 ? (
                              <span className="text-slate-500">—</span>
                            ) : (
                              <div className="flex items-center justify-center gap-1">
                                {session.attendanceSheetImages.slice(0, 2).map((src, idx) => (
                                  <img
                                    key={idx}
                                    src={src}
                                    alt={`كشف حضور ${idx + 1}`}
                                    onClick={() => {
                                      setTrainingLightboxZoom(1);
                                      setTrainingLightbox({
                                        images: session.attendanceSheetImages,
                                        index: idx,
                                        title: `${session.trainingCode} — صور ورقة التدريب`,
                                      });
                                    }}
                                    className="w-9 h-9 rounded-lg object-cover border border-white/20 cursor-zoom-in hover:scale-105 transition-transform"
                                  />
                                ))}
                                {session.attendanceSheetImages.length > 2 && (
                                  <span className="text-[10px] font-bold text-slate-300">
                                    +{session.attendanceSheetImages.length - 2}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="no-print py-3 px-3 text-left whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setViewingTrainingSession(session)}
                                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-sky-300 cursor-pointer"
                                title="عرض التفاصيل"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              {firstWithCode && (
                                <button
                                  type="button"
                                  onClick={() => onOpenProfile(firstWithCode.workerCode)}
                                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-emerald-300 cursor-pointer"
                                  title="ملف العامل"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {perms.canEditRecord(session) ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditTrainingForm(session)}
                                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-300 cursor-pointer"
                                    title="تعديل"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteTrainingSession(session)}
                                    className="p-1.5 rounded-lg bg-white/10 hover:bg-red-500/25 text-red-300 cursor-pointer"
                                    title="حذف"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              ) : (
                                <span
                                  className="px-2 py-1 rounded-lg bg-white/5 border border-white/10 text-[10px] text-slate-300 whitespace-nowrap"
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

                    {/* Cached legacy records displayed cleanly inside the same table */}
                    {legacyTrainingRecords.map((rec) => {
                      const w = workerByCode.get((rec.workerCode || '').trim().toLowerCase());
                      const spec = classifyTrainingSpecialty('', rec.title);
                      return (
                        <tr
                          key={rec.id}
                          className="hover:bg-white/5 transition-colors bg-slate-950/20"
                        >
                          <td className="py-3 px-3 font-mono text-slate-400 whitespace-nowrap" dir="ltr">
                            {rec.workerCode || '—'}
                            <div className="text-[10px] font-sans text-slate-500 mt-0.5">
                              سجل مسبق · {spec}
                            </div>
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-slate-300 whitespace-nowrap" dir="ltr">
                            {rec.date || '—'}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-bold text-white/90">{rec.title}</div>
                            <div className="text-[11px] text-slate-300">
                              {rec.workerName || w?.name || rec.workerCode} · {w?.job || 'غير محدد'}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                            {w?.company || '—'}
                          </td>
                          <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                            {rec.location || '—'}
                          </td>
                          <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                            {rec.subtitle || '—'}
                          </td>
                          <td className="py-3 px-3 text-center text-slate-300 whitespace-nowrap">
                            {rec.quantity ? `${rec.quantity}` : '—'}
                          </td>
                          <td className="py-3 px-3 text-center text-slate-400 whitespace-nowrap">
                            —
                          </td>
                          <td className="py-3 px-3 text-center text-slate-500">—</td>
                          <td className="py-3 px-3 text-center text-slate-500">—</td>
                          <td className="no-print py-3 px-3 text-left whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {rec.workerCode && (
                                <button
                                  type="button"
                                  onClick={() => onOpenProfile(rec.workerCode)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-sky-300 text-[10px] font-bold cursor-pointer"
                                  title="ملف العامل"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  ملف العامل
                                </button>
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

          {/* Training Details Modal */}
          {viewingTrainingSession && (
            <div
              className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setViewingTrainingSession(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-slate-900/95 backdrop-blur-xl border border-white/20 rounded-2xl p-6 space-y-5 text-white shadow-2xl"
                dir="rtl"
              >
                <div className="flex items-start justify-between gap-4 border-b border-white/15 pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-lg bg-[#f97316]/25 border border-[#f97316]/50 text-[#f97316]" dir="ltr">
                        {viewingTrainingSession.trainingCode}
                      </span>
                      <span className="text-xs font-bold px-2 py-0.5 rounded-lg bg-white/10 border border-white/15 text-slate-200">
                        {viewingTrainingSession.specialty}
                      </span>
                    </div>
                    <h3 className="text-xl font-extrabold text-white mt-2">
                      {viewingTrainingSession.title}
                    </h3>
                    <div className="text-xs text-slate-300 mt-1 flex flex-wrap gap-3">
                      <span dir="ltr">{viewingTrainingSession.trainingDateTime}</span>
                      <span>المدرب: {viewingTrainingSession.trainerName}</span>
                      {viewingTrainingSession.companyName && (
                        <span>الشركة: {viewingTrainingSession.companyName}</span>
                      )}
                      {viewingTrainingSession.location && (
                        <span>المكان: {viewingTrainingSession.location}</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewingTrainingSession(null)}
                    className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Hours summary & QR */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2 bg-slate-950/45 border border-white/20 rounded-2xl p-4 grid grid-cols-3 gap-3 text-center">
                    <div>
                      <div className="text-[11px] text-slate-400 font-semibold">عدد المتدربين</div>
                      <div className="text-2xl font-extrabold text-emerald-300 font-mono mt-1">
                        {viewingTrainingSession.trainees.length}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400 font-semibold">مدة الدورة</div>
                      <div className="text-2xl font-extrabold text-sky-300 font-mono mt-1">
                        {viewingTrainingSession.durationHours} س
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400 font-semibold">إجمالي الساعات</div>
                      <div className="text-2xl font-extrabold text-amber-300 font-mono mt-1">
                        {viewingTrainingSession.totalTrainingHours} س
                      </div>
                    </div>
                  </div>

                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 flex items-center gap-3">
                    <div ref={trainingQrWrapRef} className="bg-white p-2 rounded-xl shrink-0">
                      <QRCodeSVG
                        value={`${(typeof window !== 'undefined' && window.location?.origin) || qrSettings.baseUrl || ''}/?training=${encodeURIComponent(viewingTrainingSession.trainingCode)}`}
                        size={74}
                      />
                    </div>
                    <div className="space-y-2 min-w-0">
                      <div className="text-xs font-bold text-white">رمز QR للتدريب</div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadTrainingQrPng(viewingTrainingSession.trainingCode)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[10px] font-bold cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          تحميل QR
                        </button>
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[10px] font-bold cursor-pointer"
                        >
                          <Printer className="w-3 h-3" />
                          طباعة
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Trainees table inside modal */}
                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                  <div className="text-xs font-extrabold text-white">
                    قائمة المتدربين (مرتبطة تلقائياً بملفات العمال)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-right">
                      <thead className="text-slate-300 border-b border-white/15">
                        <tr>
                          <th className="py-2 px-2">الاسم</th>
                          <th className="py-2 px-2">الكود</th>
                          <th className="py-2 px-2">المهنة</th>
                          <th className="py-2 px-2">الشركة</th>
                          <th className="py-2 px-2">محاضرة التوعية</th>
                          <th className="py-2 px-2">الاجتياز</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {viewingTrainingSession.trainees.map((t) => (
                          <tr key={t.id}>
                            <td className="py-2 px-2 font-bold">
                              {t.workerCode ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenProfile(t.workerCode)}
                                  className="text-sky-300 hover:underline cursor-pointer"
                                >
                                  {t.traineeName}
                                </button>
                              ) : (
                                t.traineeName
                              )}
                            </td>
                            <td className="py-2 px-2 font-mono text-amber-300" dir="ltr">
                              {t.workerCode || '—'}
                            </td>
                            <td className="py-2 px-2 text-slate-200">{t.jobTitle}</td>
                            <td className="py-2 px-2 text-slate-300">
                              {t.companyName || viewingTrainingSession.companyName || '—'}
                            </td>
                            <td className="py-2 px-2">
                              {t.inductionAttended ? (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 text-[10px] font-bold">
                                  مسجل
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-red-500/20 text-red-200 text-[10px] font-bold">
                                  غير مسجل
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2 font-bold text-emerald-200">
                              {t.passStatus}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Galleries inside modal */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <div className="text-xs font-bold text-sky-200">
                      صور التدريب ({viewingTrainingSession.trainingImages.length})
                    </div>
                    {viewingTrainingSession.trainingImages.length === 0 ? (
                      <div className="text-xs text-slate-400">لا توجد صور مرفوعة.</div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2">
                        {viewingTrainingSession.trainingImages.map((src, idx) => (
                          <img
                            key={idx}
                            src={src}
                            alt={`صورة تدريب ${idx + 1}`}
                            onClick={() => {
                              setTrainingLightboxZoom(1);
                              setTrainingLightbox({
                                images: viewingTrainingSession.trainingImages,
                                index: idx,
                                title: `${viewingTrainingSession.trainingCode} — صور التدريب`,
                              });
                            }}
                            className="w-full aspect-video rounded-xl object-cover border border-white/20 cursor-zoom-in"
                          />
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <div className="text-xs font-bold text-emerald-200">
                      صور ورقة التدريب — كشوف الحضور ({viewingTrainingSession.attendanceSheetImages.length})
                    </div>
                    {viewingTrainingSession.attendanceSheetImages.length === 0 ? (
                      <div className="text-xs text-slate-400">لا توجد كشوف حضور مرفوعة.</div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2">
                        {viewingTrainingSession.attendanceSheetImages.map((src, idx) => (
                          <img
                            key={idx}
                            src={src}
                            alt={`كشف حضور ${idx + 1}`}
                            onClick={() => {
                              setTrainingLightboxZoom(1);
                              setTrainingLightbox({
                                images: viewingTrainingSession.attendanceSheetImages,
                                index: idx,
                                title: `${viewingTrainingSession.trainingCode} — كشوف الحضور`,
                              });
                            }}
                            className="w-full aspect-video rounded-xl object-cover border border-white/20 cursor-zoom-in"
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {viewingTrainingSession.notes && (
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 text-xs text-slate-200">
                    <div className="font-bold text-white mb-1">ملاحظات</div>
                    {viewingTrainingSession.notes}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/15">
                  {perms.canEditRecord(viewingTrainingSession) ? (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditTrainingForm(viewingTrainingSession)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 text-xs font-bold cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        تعديل
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTrainingSession(viewingTrainingSession)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-red-200 text-xs font-bold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        حذف
                      </button>
                    </>
                  ) : (
                    <span
                      className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs text-slate-300"
                      title="للعرض فقط — خاص بموظف آخر"
                    >
                      للعرض فقط — خاص بموظف آخر
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Fullscreen Lightbox */}
          {trainingLightbox && (
            <div
              className="fixed inset-0 z-[70] bg-black/95 backdrop-blur-md flex flex-col p-4"
              onClick={() => setTrainingLightbox(null)}
            >
              <div
                className="flex items-center justify-between text-white pb-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="text-sm font-bold">
                  {trainingLightbox.title}{' '}
                  <span className="text-xs font-mono text-slate-300">
                    ({trainingLightbox.index + 1} / {trainingLightbox.images.length})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTrainingLightboxZoom((z) => Math.max(1, z - 0.25))}
                    className="p-2 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                    title="تصغير"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrainingLightboxZoom((z) => Math.min(3, z + 0.25))}
                    className="p-2 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                    title="تكبير"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrainingLightbox(null)}
                    className="p-2 rounded-lg bg-red-600/80 hover:bg-red-700 cursor-pointer"
                    title="إغلاق"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div
                className="flex-1 flex items-center justify-center relative overflow-auto"
                onClick={(e) => e.stopPropagation()}
              >
                {trainingLightbox.images.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setTrainingLightboxZoom(1);
                      setTrainingLightbox((p) =>
                        p
                          ? { ...p, index: (p.index - 1 + p.images.length) % p.images.length }
                          : null,
                      );
                    }}
                    className="absolute right-2 p-2.5 rounded-full bg-white/15 hover:bg-white/30 text-white cursor-pointer z-10"
                  >
                    <ChevronRight className="w-6 h-6" />
                  </button>
                )}

                <img
                  src={trainingLightbox.images[trainingLightbox.index]}
                  alt={trainingLightbox.title}
                  style={{ transform: `scale(${trainingLightboxZoom})` }}
                  className="max-h-[82vh] max-w-[92vw] object-contain rounded-xl transition-transform duration-150"
                />

                {trainingLightbox.images.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setTrainingLightboxZoom(1);
                      setTrainingLightbox((p) =>
                        p ? { ...p, index: (p.index + 1) % p.images.length } : null,
                      );
                    }}
                    className="absolute left-2 p-2.5 rounded-full bg-white/15 hover:bg-white/30 text-white cursor-pointer z-10"
                  >
                    <ChevronLeft className="w-6 h-6" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      );
    }

    // Worker-linked records: incident / ppe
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
          {perms.canCreateReports && (
            <button
              type="button"
              disabled={workers.length === 0}
              onClick={() => setRecordModalState({ open: true, kind, workerCode: '' })}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              إضافة {RECORD_KIND_LABELS[kind]}
            </button>
          )}
        </div>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {filteredRecords.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-700">
                لا توجد سجلات في قسم «{RECORD_KIND_LABELS[kind]}» بعد.
              </div>
              {perms.canCreateReports && (
                <button
                  type="button"
                  disabled={workers.length === 0}
                  onClick={() => setRecordModalState({ open: true, kind, workerCode: '' })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0f223d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  إضافة أول سجل
                </button>
              )}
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
                        {perms.canEditRecord(rec) ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteRecord(rec)}
                          className="p-2 text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                          title="حذف السجل"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        ) : (
                        <span
                          className="px-2 py-1 text-[10px] text-slate-400 bg-slate-100 rounded-md"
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
      </div>
    );
  };

  return (
    <div className="rmed-glass-theme relative isolate min-h-screen flex text-white print:bg-white print:text-slate-900">
      <NewKairoBackdrop variant="dashboardDark" />
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm lg:hidden no-print"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Right-hand Translucent Glass Sidebar */}
      <aside
        className={`no-print fixed lg:sticky top-0 right-0 z-50 h-screen w-[264px] shrink-0 bg-slate-900/60 backdrop-blur-lg border-l border-white/15 text-white flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Brand card (preserved exact white surface for official RMED logo) */}
        <div className="p-4 border-b border-white/15">
          <div className="rmed-keep-light bg-white rounded-xl px-3 py-2 flex items-center justify-between gap-2">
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
          {SIDEBAR_GROUPS.map((group) => {
            const visibleItems = group.items.filter((item) => {
              if (isEmployeeLiteMode) {
                return (
                  item.id === 'dashboard' ||
                  item.id === 'observation' ||
                  item.id === 'employee_violation' ||
                  item.id === 'accident' ||
                  item.id === 'permits' ||
                  item.id === 'profile'
                );
              }
              if (item.id === 'roles_permissions') return isOwnerOrAdmin;
              if (
                item.id === 'users_roles' ||
                item.id === 'legacy_migration' ||
                item.id === 'legacy_explorer' ||
                item.id === 'import'
              ) {
                return isOwnerOrAdmin;
              }
              return true;
            });
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.title} className="space-y-1">
                <div className="px-3 text-[10px] font-bold tracking-wider text-slate-400 uppercase mb-1">
                  {group.title}
                </div>
                {visibleItems.map((item) => {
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
            );
          })}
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
        {/* Unified Translucent Glass Top Header Bar */}
        <header
          className="no-print sticky top-0 z-30 backdrop-blur-lg bg-slate-900/60 border-b border-white/15 text-white px-4 sm:px-6 py-2.5 min-h-16 flex flex-wrap items-center justify-between gap-3"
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
            ) : activeView === 'supervisors' ? (
              <div className="min-w-0">
                <div className="text-sm sm:text-base font-extrabold text-white truncate">
                  لوحة المشرفين ونشاط اليوم • RMED V3
                </div>
                <div className="text-[11px] text-slate-300 truncate">
                  NEWKAIRO - حي الأعمال والتجزئة • G Developments
                </div>
              </div>
            ) : activeView === 'hse_teams' ? (
              <div className="min-w-0">
                <div className="text-sm sm:text-base font-extrabold text-white truncate">
                  فرق السلامة والشركات بالمشروع • RMED V3
                </div>
                <div className="text-[11px] text-slate-300 truncate">
                  NEWKAIRO - حي الأعمال والتجزئة • G Developments
                </div>
              </div>
            ) : activeView === 'roles_permissions' ? (
              <div className="min-w-0">
                <div className="text-sm sm:text-base font-extrabold text-white truncate">
                  إدارة الأدوار والصلاحيات • Role & Permissions
                </div>
                <div className="text-[11px] text-slate-300 truncate">
                  NEWKAIRO - حي الأعمال والتجزئة • G Developments
                </div>
              </div>
            ) : activeView === 'users_roles' ? (
              <div className="min-w-0">
                <div className="text-sm sm:text-base font-extrabold text-white truncate">
                  RMED V3 • المستخدمون ونقاط النشاط والصلاحيات
                </div>
                <div className="text-[11px] text-slate-300 truncate">
                  NEWKAIRO - حي الأعمال والتجزئة • G Developments
                </div>
              </div>
            ) : (
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-300 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="بحث شامل في البوابة..."
                  className="w-full pr-9 pl-3 py-2 text-xs bg-white/10 text-white placeholder:text-slate-300 border border-white/20 focus:border-amber-400/60 focus:bg-white/15 rounded-full focus:outline-none transition-colors"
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
              onClick={() => setQrScannerOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer bg-amber-400/20 text-amber-200 border-amber-300/40 hover:bg-amber-400/30 whitespace-nowrap"
              title="مسح كود QR لفتح ملف العامل"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">مسح QR</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('profile')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer bg-white/10 text-white border-white/20 hover:bg-white/20"
              title="الملف الشخصي"
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">الملف الشخصي</span>
            </button>
            <div className="relative" ref={rtBellRef}>
              <button
                type="button"
                onClick={() => {
                  setRtDropdownOpen((prev) => !prev);
                }}
                className="relative p-2 rounded-lg cursor-pointer bg-white/10 hover:bg-white/20 border border-white/20 text-slate-100 transition-colors"
                title="الإشعارات اللحظية"
                aria-label="الإشعارات اللحظية"
              >
                <Bell className="w-4 h-4" />
                {rtUnreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-extrabold leading-none flex items-center justify-center border border-slate-900 shadow">
                    {rtUnreadCount > 9 ? '9+' : rtUnreadCount}
                  </span>
                )}
              </button>

              {rtDropdownOpen && (
                <div
                  className="absolute left-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-2rem)] rounded-2xl border border-white/20 bg-slate-950/95 backdrop-blur-xl shadow-2xl overflow-hidden z-50 text-white"
                  dir="rtl"
                >
                  <div className="px-4 py-3 border-b border-white/15 flex items-center justify-between gap-2 bg-slate-900/70">
                    <div className="flex items-center gap-2 min-w-0">
                      <Bell className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="text-xs font-extrabold truncate">
                        الإشعارات اللحظية
                      </span>
                      {rtUnreadCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/40 text-rose-200 text-[10px] font-bold">
                          {rtUnreadCount} جديد
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleRtSound}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-bold cursor-pointer transition-colors ${
                        rtSoundMuted
                          ? 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                          : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200 hover:bg-emerald-500/25'
                      }`}
                      title={rtSoundMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
                    >
                      {rtSoundMuted ? (
                        <VolumeX className="w-3.5 h-3.5" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                      <span>{rtSoundMuted ? 'مكتوم' : 'الصوت'}</span>
                    </button>
                  </div>

                  <div className="px-3 py-2 border-b border-white/10 flex flex-wrap items-center gap-1.5 bg-slate-900/40">
                    <button
                      type="button"
                      onClick={handleMarkAllRtRead}
                      disabled={rtUnreadCount === 0}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 text-[10px] font-bold text-slate-100 cursor-pointer"
                    >
                      <CheckCheck className="w-3 h-3" />
                      تحديد الكل كمقروء
                    </button>
                    <button
                      type="button"
                      onClick={handleClearAllRt}
                      disabled={rtNotifications.length === 0}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-rose-500/25 disabled:opacity-40 text-[10px] font-bold text-rose-200 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      مسح الكل
                    </button>
                    {rtBrowserPerm !== 'granted' && rtBrowserPerm !== 'unsupported' && (
                      <button
                        type="button"
                        onClick={() => void handleRequestBrowserNotifPermission()}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/35 text-[10px] font-bold text-amber-200 cursor-pointer mr-auto"
                      >
                        <Bell className="w-3 h-3" />
                        {rtBrowserPerm === 'denied'
                          ? 'تم حظر إشعارات المتصفح'
                          : 'تفعيل إشعارات المتصفح'}
                      </button>
                    )}
                    {rtBrowserPerm === 'granted' && (
                      <span className="text-[10px] font-semibold text-emerald-300 mr-auto">
                        إشعارات المتصفح مفعّلة
                      </span>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-white/10">
                    {rtNotifications.length === 0 ? (
                      <div className="py-10 px-4 text-center text-xs text-slate-400">
                        لا توجد إشعارات جديدة حالياً.
                      </div>
                    ) : (
                      rtNotifications.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            setRtNotifications((prev) => {
                              const next = prev.map((n) =>
                                n.key === item.key ? { ...n, read: true } : n,
                              );
                              persistRtNotifications(next);
                              return next;
                            });
                            setRtDropdownOpen(false);
                            navigate(item.targetView as NavViewId);
                          }}
                          className={`w-full text-right px-4 py-3 flex items-start gap-2.5 transition-colors cursor-pointer ${
                            item.read
                              ? 'hover:bg-white/5 opacity-75'
                              : item.isCritical
                                ? 'bg-rose-500/10 hover:bg-rose-500/20'
                                : 'bg-amber-500/10 hover:bg-amber-500/15'
                          }`}
                        >
                          <span
                            className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                              item.read
                                ? 'bg-slate-600'
                                : item.isCritical
                                  ? 'bg-rose-400'
                                  : 'bg-amber-400'
                            }`}
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-[11px] font-extrabold truncate ${
                                  item.isCritical ? 'text-rose-200' : 'text-amber-200'
                                }`}
                              >
                                {item.labelAr}
                              </span>
                              <span className="text-[10px] text-slate-400 whitespace-nowrap shrink-0">
                                {formatRtTime(item.createdAt)}
                              </span>
                            </div>
                            <div className="text-xs text-slate-100 truncate">
                              {item.title}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              بواسطة: {item.actorName}
                            </div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                invalidateCache();
                void (isEmployeeLiteMode ? handleRefreshEmployeeLite(true) : refreshAll(true));
              }}
              className="p-2 rounded-lg cursor-pointer text-slate-200 hover:bg-white/10"
              title="تحديث البيانات"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <div className="shrink-0">
              <RmedLogo variant="dark" size="md" />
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
          {bgSyncing && (
            <div className="no-print flex items-center justify-center sm:justify-start">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900/5 border border-slate-200 text-slate-600 text-[11px] font-semibold">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#0f223d]" />
                <span>جاري مزامنة أحدث البيانات...</span>
              </div>
            </div>
          )}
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
        workers={workers}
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

      {/* In-Place System User Profile Modal (Zero New Route / Page) */}
      {viewingSystemUser && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          dir="rtl"
          onClick={() => setViewingSystemUser(null)}
        >
          <div
            className="w-full max-w-lg bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl text-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-white/15 flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-amber-400/20 border border-amber-300/35 text-amber-200 font-extrabold text-lg flex items-center justify-center shrink-0">
                  {(viewingSystemUser.displayName || viewingSystemUser.email || 'U').trim().charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <h2 className="text-lg font-extrabold text-white truncate">
                    {viewingSystemUser.displayName || 'مستخدم مسجل'}
                  </h2>
                  <p className="text-xs text-slate-300 truncate font-mono" dir="ltr">
                    {viewingSystemUser.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingSystemUser(null)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 mb-1">الصلاحية / الدور</div>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-xs font-bold ${getSystemUserRoleBadgeCls(viewingSystemUser)}`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {getSystemUserRoleLabel(viewingSystemUser)}
                  </span>
                </div>
                <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 mb-1">حالة الحساب</div>
                  {viewingSystemUser.active ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      نشط
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-500/20 text-rose-200 border border-rose-400/40">
                      <Ban className="w-3.5 h-3.5" />
                      موقوف
                    </span>
                  )}
                </div>
              </div>

              <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                <div className="text-[11px] text-slate-400 mb-1">الشركة / الجهة</div>
                <div className="text-xs font-semibold text-white">
                  {viewingSystemUser.company || 'غير محدد'}
                </div>
              </div>

              <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                <div className="text-[11px] text-slate-400 mb-1">معرّف المستخدم (UID)</div>
                <div className="text-xs font-mono text-slate-200 break-all" dir="ltr">
                  {viewingSystemUser.uid}
                </div>
              </div>

              <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                <div className="text-[11px] text-slate-400 mb-1">مصدر الحساب</div>
                <div className="text-xs font-semibold text-slate-200">
                  {viewingSystemUser.source === 'local'
                    ? 'حساب مستخدم مضاف محلياً'
                    : viewingSystemUser.source === 'migrated_user'
                      ? 'حساب مستخدم مُرحَّل من قاعدة المستخدمين'
                      : 'حساب دخول مسجل في النظام'}
                </div>
              </div>

              {viewingSystemUser.notes && (
                <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400 mb-1">ملاحظات</div>
                  <div className="text-xs text-slate-200 leading-relaxed">
                    {viewingSystemUser.notes}
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-white/15 flex flex-wrap items-center justify-between gap-2.5 bg-slate-950/35">
              <button
                type="button"
                onClick={() => void handleToggleSystemUserActive(viewingSystemUser)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl cursor-pointer transition-colors ${
                  viewingSystemUser.active
                    ? 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/35 border border-rose-400/35'
                    : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/35 border border-emerald-400/35'
                }`}
              >
                {viewingSystemUser.active ? (
                  <>
                    <Ban className="w-3.5 h-3.5" />
                    إيقاف الحساب
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    تفعيل الحساب
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setViewingSystemUser(null)}
                className="px-4 py-2 text-xs font-bold text-slate-200 bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-Place Add System User Modal (Zero New Route / Page) */}
      {addSystemUserOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          dir="rtl"
          onClick={() => setAddSystemUserOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl text-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-white/15 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-white">إضافة مستخدم جديد للنظام</h2>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  {READ_ONLY_MODE
                    ? 'وضع القراءة فقط مفعّل: يُحفظ المستخدم محلياً بدون تعديل قاعدة البيانات.'
                    : 'يُسجل الحساب في قائمة المستخدمين بالنظام.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddSystemUserOpen(false)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              {newSysUserError && (
                <div className="bg-rose-500/20 border border-rose-400/40 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-rose-100">
                  {newSysUserError}
                </div>
              )}

              <div className="bg-white/5 border border-white/15 rounded-xl p-3">
                <label className="block text-xs font-bold text-slate-200 mb-1.5">الاسم الكامل *</label>
                <input
                  type="text"
                  value={newSysUserName}
                  onChange={(e) => setNewSysUserName(e.target.value)}
                  placeholder="مثال: م. أحمد محمود"
                  className="w-full px-3 py-2 text-xs bg-slate-950/60 text-white placeholder:text-slate-400 border border-white/20 focus:border-amber-400/60 rounded-lg focus:outline-none"
                />
              </div>

              <div className="bg-white/5 border border-white/15 rounded-xl p-3">
                <label className="block text-xs font-bold text-slate-200 mb-1.5">البريد الإلكتروني *</label>
                <input
                  type="email"
                  dir="ltr"
                  value={newSysUserEmail}
                  onChange={(e) => setNewSysUserEmail(e.target.value)}
                  placeholder="user@company.com"
                  className="w-full px-3 py-2 text-xs bg-slate-950/60 text-white placeholder:text-slate-400 border border-white/20 focus:border-amber-400/60 rounded-lg focus:outline-none text-left"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-white/5 border border-white/15 rounded-xl p-3">
                  <label className="block text-xs font-bold text-slate-200 mb-1.5">الصلاحية / الدور *</label>
                  <select
                    value={newSysUserRoleLabel}
                    onChange={(e) => setNewSysUserRoleLabel(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-950/80 text-white border border-white/20 focus:border-amber-400/60 rounded-lg focus:outline-none"
                  >
                    {SYSTEM_ROLE_OPTIONS.map((opt) => (
                      <option key={opt.label} value={opt.label} className="bg-slate-900 text-white">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="bg-white/5 border border-white/15 rounded-xl p-3">
                  <label className="block text-xs font-bold text-slate-200 mb-1.5">الحالة *</label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setNewSysUserActive(true)}
                      className={`flex-1 py-2 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                        newSysUserActive
                          ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50'
                          : 'bg-white/5 text-slate-300 border-white/15 hover:bg-white/10'
                      }`}
                    >
                      نشط
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewSysUserActive(false)}
                      className={`flex-1 py-2 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                        !newSysUserActive
                          ? 'bg-rose-500/25 text-rose-200 border-rose-400/50'
                          : 'bg-white/5 text-slate-300 border-white/15 hover:bg-white/10'
                      }`}
                    >
                      موقوف
                    </button>
                  </div>
                </div>
              </div>

              <div className="bg-white/5 border border-white/15 rounded-xl p-3">
                <label className="block text-xs font-bold text-slate-200 mb-1.5">الشركة / القسم (اختياري)</label>
                <input
                  type="text"
                  value={newSysUserCompany}
                  onChange={(e) => setNewSysUserCompany(e.target.value)}
                  placeholder="مثال: RMED HSE"
                  className="w-full px-3 py-2 text-xs bg-slate-950/60 text-white placeholder:text-slate-400 border border-white/20 focus:border-amber-400/60 rounded-lg focus:outline-none"
                />
              </div>

              <div className="bg-white/5 border border-white/15 rounded-xl p-3">
                <label className="block text-xs font-bold text-slate-200 mb-1.5">ملاحظات (اختياري)</label>
                <textarea
                  rows={2}
                  value={newSysUserNotes}
                  onChange={(e) => setNewSysUserNotes(e.target.value)}
                  placeholder="تفاصيل إضافية عن الحساب..."
                  className="w-full px-3 py-2 text-xs bg-slate-950/60 text-white placeholder:text-slate-400 border border-white/20 focus:border-amber-400/60 rounded-lg focus:outline-none resize-none"
                />
              </div>
            </div>

            <div className="p-4 border-t border-white/15 flex items-center justify-end gap-2.5 bg-slate-950/35">
              <button
                type="button"
                onClick={() => setAddSystemUserOpen(false)}
                className="px-4 py-2 text-xs font-bold text-slate-200 bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={savingSystemUser}
                onClick={() => void handleAddSystemUserSubmit()}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl cursor-pointer disabled:opacity-60 transition-colors"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {savingSystemUser ? 'جاري الحفظ...' : 'حفظ المستخدم'}
              </button>
            </div>
          </div>
        </div>
      )}

      <QrScannerModal
        open={qrScannerOpen}
        onClose={() => setQrScannerOpen(false)}
        onScan={(token) => onOpenProfile(token)}
      />

      {rtToast && (
        <div
          role="status"
          dir="rtl"
          className={`no-print fixed bottom-5 left-5 z-[80] w-[calc(100vw-2.5rem)] max-w-sm rounded-2xl border backdrop-blur-xl shadow-2xl p-4 text-white transition-all ${
            rtToast.isCritical
              ? 'bg-rose-950/95 border-rose-400/50'
              : 'bg-slate-900/95 border-amber-400/45'
          }`}
        >
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => {
                const target = rtToast;
                setRtToast(null);
                if (rtToastTimerRef.current !== null) {
                  window.clearTimeout(rtToastTimerRef.current);
                  rtToastTimerRef.current = null;
                }
                setRtNotifications((prev) => {
                  const next = prev.map((n) => (n.key === target.key ? { ...n, read: true } : n));
                  persistRtNotifications(next);
                  return next;
                });
                navigate(target.targetView as NavViewId);
              }}
              className="flex-1 min-w-0 text-right space-y-1 cursor-pointer"
            >
              <div className="flex items-center gap-1.5 text-xs font-extrabold">
                <Bell
                  className={`w-4 h-4 shrink-0 ${
                    rtToast.isCritical ? 'text-rose-300' : 'text-amber-300'
                  }`}
                />
                <span className="truncate">
                  {rtToast.labelAr} — بواسطة: {rtToast.actorName}
                </span>
              </div>
              <div className="text-xs text-slate-200 line-clamp-2">
                {rtToast.title}
              </div>
              <div className="text-[10px] text-amber-200/90 font-semibold">
                اضغط للانتقال مباشرةً إلى القسم
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setRtToast(null);
                if (rtToastTimerRef.current !== null) {
                  window.clearTimeout(rtToastTimerRef.current);
                  rtToastTimerRef.current = null;
                }
              }}
              className="p-1 rounded-lg hover:bg-white/15 text-slate-300 shrink-0 cursor-pointer"
              aria-label="إغلاق الإشعار"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
