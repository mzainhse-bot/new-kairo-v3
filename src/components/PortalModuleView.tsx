import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellRing,
  Calendar,
  Car,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  Flame,
  HardHat,
  Image as ImageIcon,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Trash2,
  Trophy,
  Truck,
  Upload,
  UserCheck,
  Volume2,
  VolumeX,
  Warehouse,
  Wrench,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ACCIDENT_CLASSES,
  EMP_VIOLATION_ACTIONS,
  INJURY_NATURES,
  INSPECTION_MODULE_IDS,
  NCW_CHECKLIST_ITEMS,
  PORTAL_MODULES,
  PORTAL_STATUS_LABELS,
  SAFETY_COLOR_CODES,
  SCAFFOLD_LOADS,
  SCAFFOLD_TYPES,
  SEVERITY_LABELS,
  type HseRecord,
  type InventoryItem,
  type MomActionItem,
  type Permit,
  type PortalEntry,
  type PortalEntryStatus,
  type PortalModuleId,
  type PortalSeverity,
  type SafetyColorCode,
  type Worker,
} from '../types';
import {
  deletePortalEntry,
  dispenseInventoryItem,
  savePortalEntry,
  type PortalEntryInput,
} from '../lib/hseService';
import { loadMigratedDashboardBundle } from '../lib/v3MigratedAdapter';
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

function extractEntryImages(entry: PortalEntry): string[] {
  const out: string[] = [];
  const pushSafe = (val: unknown) => {
    if (typeof val !== 'string') return;
    const s = val.trim();
    if (!s || s.startsWith('[OVERSIZED_BASE64') || s.startsWith('[base64 image')) return;
    if (/^https?:\/\//i.test(s) || /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(s)) {
      if (!out.includes(s)) out.push(s);
    }
  };
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  if (Array.isArray(parsed.images)) parsed.images.forEach(pushSafe);
  if (Array.isArray(parsed.photos)) parsed.photos.forEach(pushSafe);
  const dynamicEntry = entry as PortalEntry & { images?: unknown; photos?: unknown };
  if (Array.isArray(dynamicEntry.images)) dynamicEntry.images.forEach(pushSafe);
  if (Array.isArray(dynamicEntry.photos)) dynamicEntry.photos.forEach(pushSafe);
  return out;
}

const VEHICLE_TYPE_OPTIONS = [
  'Double • دبل كابينة',
  'Single • سنجل',
  'Private • ملاكي',
  'Mini Bus • ميني باص',
  'Bus • باص',
  'Pickup / Half Truck • نصف نقل',
  'Van • فان',
  'Heavy Truck • نقل ثقيل',
];

const LOCAL_VEHICLE_MEDIA_KEY = 'rmed_vehicle_media_v1';

interface VehicleExtraData {
  driverName: string;
  vehicleType: string;
  driverLicenseExpiry: string;
  vehicleLicenseExpiry: string;
  driverPhoto: string;
  driverLicenseFront: string;
  driverLicenseBack: string;
  vehicleLicenseFront: string;
  vehicleLicenseBack: string;
  checklistPhotos: string[];
}

function isValidImageUrl(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  if (!s || s.startsWith('[OVERSIZED_BASE64') || s.startsWith('[base64 image')) return false;
  return /^https?:\/\//i.test(s) || /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(s);
}

function readLocalVehicleMediaMap(): Record<string, Partial<VehicleExtraData>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_VEHICLE_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, Partial<VehicleExtraData>>) : {};
  } catch {
    return {};
  }
}

function readLocalVehicleMedia(keys: string[]): Partial<VehicleExtraData> {
  const map = readLocalVehicleMediaMap();
  for (const k of keys) {
    const clean = k.trim();
    if (clean && map[clean]) return map[clean];
  }
  return {};
}

function writeLocalVehicleMedia(keys: string[], media: VehicleExtraData): void {
  try {
    const map = readLocalVehicleMediaMap();
    const compact: Partial<VehicleExtraData> = {
      driverName: media.driverName,
      vehicleType: media.vehicleType,
      driverLicenseExpiry: media.driverLicenseExpiry,
      vehicleLicenseExpiry: media.vehicleLicenseExpiry,
      driverPhoto: media.driverPhoto,
      driverLicenseFront: media.driverLicenseFront,
      driverLicenseBack: media.driverLicenseBack,
      vehicleLicenseFront: media.vehicleLicenseFront,
      vehicleLicenseBack: media.vehicleLicenseBack,
      checklistPhotos: media.checklistPhotos.slice(0, 5),
    };
    const validKeys = keys.map((k) => k.trim()).filter(Boolean);
    for (const k of validKeys) {
      map[k] = compact;
    }
    const entries = Object.entries(map);
    if (entries.length > 60) {
      const trimmed = Object.fromEntries(entries.slice(entries.length - 60));
      window.localStorage.setItem(LOCAL_VEHICLE_MEDIA_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(LOCAL_VEHICLE_MEDIA_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota overflow safely
  }
}

function extractVehicleData(entry: PortalEntry): VehicleExtraData {
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  const dyn = entry as PortalEntry & Record<string, unknown>;
  const local = readLocalVehicleMedia([
    entry.id,
    entry.reference || '',
    entry.itemCode || '',
  ]);

  const pickImg = (...candidates: unknown[]): string => {
    for (const c of candidates) {
      if (isValidImageUrl(c)) return c.trim();
    }
    return '';
  };

  const checklistList: string[] = [];
  const pushList = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (isValidImageUrl(item) && !checklistList.includes(item.trim())) {
        checklistList.push(item.trim());
      }
    }
  };
  pushList(parsed.checklistPhotos);
  pushList(local.checklistPhotos);
  pushList(dyn.checklistPhotos);
  pushList(dyn.checkImgs);
  pushList(dyn.checklistImgs);
  pushList(dyn.vehicleImgs);
  pushList(parsed.images);

  const legacyLicenseArr: string[] = [];
  if (Array.isArray(dyn.licenseImgs)) {
    for (const it of dyn.licenseImgs) {
      if (isValidImageUrl(it)) legacyLicenseArr.push(it.trim());
    }
  }

  return {
    driverName:
      String(parsed.driverName || local.driverName || entry.operator || entry.workerName || '').trim(),
    vehicleType: String(parsed.vehicleType || local.vehicleType || entry.subType || '').trim(),
    driverLicenseExpiry: String(
      parsed.driverLicenseExpiry || local.driverLicenseExpiry || entry.calExpiry || '',
    ).trim(),
    vehicleLicenseExpiry: String(
      parsed.vehicleLicenseExpiry || local.vehicleLicenseExpiry || entry.calExpiry || '',
    ).trim(),
    driverPhoto: pickImg(parsed.driverPhoto, local.driverPhoto, dyn.driverPhoto),
    driverLicenseFront: pickImg(
      parsed.driverLicenseFront,
      local.driverLicenseFront,
      dyn.driverLicenseFront,
      legacyLicenseArr[0],
    ),
    driverLicenseBack: pickImg(
      parsed.driverLicenseBack,
      local.driverLicenseBack,
      dyn.driverLicenseBack,
      legacyLicenseArr[1],
    ),
    vehicleLicenseFront: pickImg(
      parsed.vehicleLicenseFront,
      local.vehicleLicenseFront,
      dyn.vehicleLicenseFront,
      legacyLicenseArr[2],
    ),
    vehicleLicenseBack: pickImg(
      parsed.vehicleLicenseBack,
      local.vehicleLicenseBack,
      dyn.vehicleLicenseBack,
      legacyLicenseArr[3],
    ),
    checklistPhotos: checklistList.slice(0, 5),
  };
}

function buildSafeVehicleExtraJson(data: VehicleExtraData): string {
  const base: Record<string, unknown> = {
    driverName: data.driverName.trim(),
    vehicleType: data.vehicleType.trim(),
    driverLicenseExpiry: data.driverLicenseExpiry.trim(),
    vehicleLicenseExpiry: data.vehicleLicenseExpiry.trim(),
  };
  const tryAttach = (key: string, val: unknown) => {
    const candidate = { ...base, [key]: val };
    if (JSON.stringify(candidate).length <= 3900) {
      base[key] = val;
    }
  };
  if (data.driverPhoto) tryAttach('driverPhoto', data.driverPhoto);
  if (data.driverLicenseFront) tryAttach('driverLicenseFront', data.driverLicenseFront);
  if (data.driverLicenseBack) tryAttach('driverLicenseBack', data.driverLicenseBack);
  if (data.vehicleLicenseFront) tryAttach('vehicleLicenseFront', data.vehicleLicenseFront);
  if (data.vehicleLicenseBack) tryAttach('vehicleLicenseBack', data.vehicleLicenseBack);
  if (data.checklistPhotos.length > 0) tryAttach('checklistPhotos', data.checklistPhotos.slice(0, 5));
  return JSON.stringify(base);
}

function getLicenseExpiryBadge(dateStr?: string, isDarkGlass = true): {
  label: string;
  days: number | null;
  cls: string;
} {
  const d = daysUntil(dateStr);
  if (d === null) {
    return {
      label: 'غير محدد',
      days: null,
      cls: isDarkGlass
        ? 'bg-white/10 border border-white/20 text-slate-300'
        : 'bg-slate-100 border border-slate-200 text-slate-500',
    };
  }
  if (d < 0) {
    return {
      label: 'منتهي',
      days: d,
      cls: isDarkGlass
        ? 'bg-rose-500/25 border border-rose-400/55 text-rose-200'
        : 'bg-rose-100 border border-rose-300 text-rose-800',
    };
  }
  if (d <= 30) {
    return {
      label: 'ينتهي قريباً',
      days: d,
      cls: isDarkGlass
        ? 'bg-amber-500/25 border border-amber-400/55 text-amber-200'
        : 'bg-amber-100 border border-amber-300 text-amber-800',
    };
  }
  return {
    label: 'ساري',
    days: d,
    cls: isDarkGlass
      ? 'bg-emerald-500/25 border border-emerald-400/55 text-emerald-200'
      : 'bg-emerald-100 border border-emerald-300 text-emerald-800',
  };
}

const LOCAL_STORE_MEDIA_KEY = 'rmed_store_inspection_media_v1';

interface StoreInspectionExtraData {
  storekeeperName: string;
  nextInspectionDate: string;
  warehouseImages: string[];
  checklistImages: string[];
}

function readLocalStoreMediaMap(): Record<string, Partial<StoreInspectionExtraData>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORE_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, Partial<StoreInspectionExtraData>>)
      : {};
  } catch {
    return {};
  }
}

function readLocalStoreMedia(keys: string[]): Partial<StoreInspectionExtraData> {
  const map = readLocalStoreMediaMap();
  for (const k of keys) {
    const clean = k.trim();
    if (clean && map[clean]) return map[clean];
  }
  return {};
}

function writeLocalStoreMedia(keys: string[], media: StoreInspectionExtraData): void {
  try {
    const map = readLocalStoreMediaMap();
    const compact: Partial<StoreInspectionExtraData> = {
      storekeeperName: media.storekeeperName,
      nextInspectionDate: media.nextInspectionDate,
      warehouseImages: media.warehouseImages.slice(0, 4),
      checklistImages: media.checklistImages.slice(0, 4),
    };
    const validKeys = keys.map((k) => k.trim()).filter(Boolean);
    for (const k of validKeys) {
      map[k] = compact;
    }
    const entries = Object.entries(map);
    if (entries.length > 60) {
      const trimmed = Object.fromEntries(entries.slice(entries.length - 60));
      window.localStorage.setItem(LOCAL_STORE_MEDIA_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(LOCAL_STORE_MEDIA_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota overflow safely
  }
}

function extractStoreInspectionData(entry: PortalEntry): StoreInspectionExtraData {
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  const dyn = entry as PortalEntry & Record<string, unknown>;
  const local = readLocalStoreMedia([entry.id, entry.reference || '', entry.itemCode || '']);

  const collect = (candidates: unknown[]): string[] => {
    const out: string[] = [];
    for (const arr of candidates) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (isValidImageUrl(item) && !out.includes(item.trim())) {
          out.push(item.trim());
        }
      }
    }
    return out.slice(0, 4);
  };

  return {
    storekeeperName: String(
      parsed.storekeeperName ||
        local.storekeeperName ||
        dyn.storekeeperName ||
        entry.operator ||
        dyn.inspector ||
        entry.owner ||
        '',
    ).trim(),
    nextInspectionDate: String(
      parsed.nextInspectionDate ||
        local.nextInspectionDate ||
        dyn.nextInspectionDate ||
        entry.calExpiry ||
        '',
    ).trim(),
    warehouseImages: collect([
      parsed.warehouseImages,
      local.warehouseImages,
      dyn.warehouseImages,
      dyn.storeImgs,
      dyn.storeImages,
      parsed.images,
    ]),
    checklistImages: collect([
      parsed.checklistImages,
      local.checklistImages,
      dyn.checklistImages,
      dyn.checkImgs,
      dyn.checklistImgs,
    ]),
  };
}

function buildSafeStoreExtraJson(data: StoreInspectionExtraData): string {
  const base: Record<string, unknown> = {
    storekeeperName: data.storekeeperName.trim(),
    nextInspectionDate: data.nextInspectionDate.trim(),
  };
  const tryAttach = (key: string, val: unknown) => {
    const candidate = { ...base, [key]: val };
    if (JSON.stringify(candidate).length <= 3900) {
      base[key] = val;
    }
  };
  if (data.warehouseImages.length > 0) {
    tryAttach('warehouseImages', data.warehouseImages.slice(0, 4));
  }
  if (data.checklistImages.length > 0) {
    tryAttach('checklistImages', data.checklistImages.slice(0, 4));
  }
  return JSON.stringify(base);
}

const FIRE_EXTINGUISHER_TYPES = [
  'بودرة جافة',
  'ثاني أكسيد الكربون CO2',
  'فوم',
] as const;

const FIRE_EXTINGUISHER_SIZES = [
  '3 كجم',
  '6 كجم',
  '9 كجم',
  '12 كجم',
  '25 كجم',
  '45 لتر',
] as const;

const FIRE_MAINTENANCE_TYPES = [
  'إعادة تعبئة',
  'تغيير خرطوم',
  'تغيير صمام أو محبس',
  'ضبط ضغط',
  'تغيير ساعة ضغط',
  'صيانة شاملة',
  'أخرى',
] as const;

type FireTimelineEventType = 'entry' | 'inspection' | 'maintenance' | 'refill' | 'repair';
type FireEntryStatus = 'Pass' | 'Fail' | 'InProgress';

interface FireTimelineEvent {
  id: string;
  date: string;
  type: FireTimelineEventType;
  title: string;
  status?: FireEntryStatus;
  maintenanceType?: string;
  notes?: string;
  performedBy?: string;
}

interface FireExtinguisherExtraData {
  extinguisherType: string;
  size: string;
  location: string;
  company: string;
  maintenanceType: string;
  fireStatus?: FireEntryStatus;
  extinguisherImages: string[];
  checklistImages: string[];
  timeline: FireTimelineEvent[];
}

const FIRE_TIMELINE_LABELS: Record<FireTimelineEventType, string> = {
  entry: 'دخول الموقع',
  inspection: 'فحص دوري',
  maintenance: 'صيانة',
  refill: 'إعادة تعبئة',
  repair: 'إصلاح',
};

const LOCAL_FIRE_MEDIA_KEY = 'rmed_fire_extinguishers_media_v1';

function normalizeFireStatus(raw?: unknown): FireEntryStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (
    s === 'inprogress' ||
    s === 'maintenance' ||
    s.includes('صيانة') ||
    s.includes('maint')
  ) {
    return 'InProgress';
  }
  if (s === 'fail' || s === 'invalid' || s === 'rejected' || s.includes('مرفوض')) {
    return 'Fail';
  }
  return 'Pass';
}

function normalizeFireType(raw?: unknown): string {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('co2') || s.includes('ثاني')) return 'ثاني أكسيد الكربون CO2';
  if (s.includes('foam') || s.includes('فوم')) return 'فوم';
  if (s.includes('powder') || s.includes('بودر')) return 'بودرة جافة';
  return 'بودرة جافة';
}

function normalizeFireSize(raw?: unknown): string {
  const s = String(raw || '').trim();
  if (s.includes('45')) return '45 لتر';
  if (s.includes('25')) return '25 كجم';
  if (s.includes('12')) return '12 كجم';
  if (/(^|\D)9(\D|$)/.test(s)) return '9 كجم';
  if (/(^|\D)6(\D|$)/.test(s)) return '6 كجم';
  if (/(^|\D)3(\D|$)/.test(s)) return '3 كجم';
  return (FIRE_EXTINGUISHER_SIZES as readonly string[]).includes(s) ? s : '6 كجم';
}

function readLocalFireMediaMap(): Record<string, Partial<FireExtinguisherExtraData>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_FIRE_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, Partial<FireExtinguisherExtraData>>)
      : {};
  } catch {
    return {};
  }
}

function readLocalFireMedia(keys: string[]): Partial<FireExtinguisherExtraData> {
  const map = readLocalFireMediaMap();
  for (const k of keys) {
    const clean = k.trim();
    if (clean && map[clean]) return map[clean];
  }
  return {};
}

function writeLocalFireMedia(keys: string[], data: FireExtinguisherExtraData): void {
  try {
    const map = readLocalFireMediaMap();
    const compact: Partial<FireExtinguisherExtraData> = {
      extinguisherType: data.extinguisherType,
      size: data.size,
      location: data.location,
      company: data.company,
      maintenanceType: data.maintenanceType,
      fireStatus: data.fireStatus,
      extinguisherImages: data.extinguisherImages.slice(0, 2),
      checklistImages: data.checklistImages.slice(0, 4),
      timeline: data.timeline.slice(-30),
    };
    const validKeys = keys.map((k) => k.trim()).filter(Boolean);
    for (const k of validKeys) {
      map[k] = compact;
    }
    const entries = Object.entries(map);
    if (entries.length > 80) {
      const trimmed = Object.fromEntries(entries.slice(entries.length - 80));
      window.localStorage.setItem(LOCAL_FIRE_MEDIA_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(LOCAL_FIRE_MEDIA_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota overflow safely
  }
}

function extractFireExtinguisherData(entry: PortalEntry): FireExtinguisherExtraData {
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  const dyn = entry as PortalEntry & Record<string, unknown>;
  const local = readLocalFireMedia([entry.id, entry.reference || '', entry.itemCode || '']);

  const collect = (candidates: unknown[], cap: number): string[] => {
    const out: string[] = [];
    for (const arr of candidates) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (isValidImageUrl(item) && !out.includes(item.trim())) {
          out.push(item.trim());
        }
      }
    }
    return out.slice(0, cap);
  };

  const extinguisherType = normalizeFireType(
    local.extinguisherType ||
      parsed.extinguisherType ||
      dyn.extinguisherType ||
      entry.subType ||
      dyn.type ||
      entry.title,
  );
  const size = normalizeFireSize(
    local.size ||
      parsed.size ||
      dyn.size ||
      dyn.capacity ||
      entry.classification ||
      entry.title,
  );
  const location = String(
    local.location ||
      parsed.location ||
      entry.location ||
      dyn.siteLocation ||
      dyn.area ||
      '',
  ).trim();
  const company = String(
    local.company ||
      parsed.company ||
      entry.contractor ||
      dyn.company ||
      dyn.companyName ||
      '',
  ).trim();
  const maintenanceType = String(
    local.maintenanceType ||
      parsed.maintenanceType ||
      dyn.maintenanceType ||
      '',
  ).trim();
  const fireStatus = normalizeFireStatus(
    local.fireStatus || parsed.fireStatus || entry.status,
  );

  const extinguisherImages = collect(
    [
      local.extinguisherImages,
      parsed.extinguisherImages,
      dyn.extinguisherImages,
      dyn.extImgs,
      parsed.images,
      dyn.images,
    ],
    2,
  );
  const checklistImages = collect(
    [
      local.checklistImages,
      parsed.checklistImages,
      dyn.checklistImages,
      dyn.checkImgs,
      dyn.checklistImgs,
    ],
    4,
  );

  const rawTimeline = Array.isArray(local.timeline) && local.timeline.length > 0
    ? local.timeline
    : Array.isArray(parsed.timeline)
      ? (parsed.timeline as FireTimelineEvent[])
      : [];

  const baseDate = entry.date || getTodayIso();

  const timeline: FireTimelineEvent[] =
    rawTimeline.length > 0
      ? rawTimeline
          .map((ev, idx) => ({
            id: String(ev.id || `fe-ev-${idx}`),
            date: String(ev.date || baseDate).slice(0, 10),
            type: (['entry', 'inspection', 'maintenance', 'refill', 'repair'].includes(String(ev.type))
              ? ev.type
              : 'inspection') as FireTimelineEventType,
            title: String(ev.title || FIRE_TIMELINE_LABELS.inspection),
            status: ev.status ? normalizeFireStatus(ev.status) : undefined,
            maintenanceType: ev.maintenanceType ? String(ev.maintenanceType) : undefined,
            notes: ev.notes ? String(ev.notes) : undefined,
            performedBy: ev.performedBy ? String(ev.performedBy) : undefined,
          }))
          .sort((a, b) => a.date.localeCompare(b.date))
      : [
          {
            id: `seed-entry-${entry.id}`,
            date: baseDate,
            type: 'entry',
            title: 'تاريخ دخول الطفاية للموقع',
            status: fireStatus,
            notes: [
              `${extinguisherType} · ${size}`,
              location ? `المكان: ${location}` : '',
              company ? `الشركة: ${company}` : '',
            ]
              .filter(Boolean)
              .join(' — '),
          },
          ...(fireStatus === 'InProgress'
            ? [
                {
                  id: `seed-maint-${entry.id}`,
                  date: baseDate,
                  type: 'maintenance' as const,
                  title: maintenanceType ? `صيانة: ${maintenanceType}` : 'إحالة الطفاية للصيانة',
                  status: 'InProgress' as const,
                  maintenanceType: maintenanceType || undefined,
                  notes: maintenanceType
                    ? `الحالة: صيانة (${maintenanceType})`
                    : 'الحالة: الطفاية قيد الصيانة',
                },
              ]
            : [
                {
                  id: `seed-check-${entry.id}`,
                  date: baseDate,
                  type: 'inspection' as const,
                  title: 'آخر فحص مسجّل للطفاية',
                  status: fireStatus,
                  notes:
                    fireStatus === 'Fail'
                      ? 'نتيجة الفحص: مرفوض — تحتاج صيانة أو إعادة تعبئة'
                      : 'نتيجة الفحص: مقبول — جاهزة للاستخدام',
                },
              ]),
        ];

  return {
    extinguisherType,
    size,
    location,
    company,
    maintenanceType,
    fireStatus,
    extinguisherImages,
    checklistImages,
    timeline,
  };
}

function buildSafeFireExtraJson(data: FireExtinguisherExtraData): string {
  const base: Record<string, unknown> = {
    extinguisherType: data.extinguisherType,
    size: data.size,
    location: data.location,
    company: data.company,
    maintenanceType: data.maintenanceType,
    fireStatus: data.fireStatus || 'Pass',
    timeline: data.timeline.slice(-20),
  };
  const tryAttach = (key: string, val: unknown) => {
    const candidate = { ...base, [key]: val };
    if (JSON.stringify(candidate).length <= 3900) {
      base[key] = val;
    }
  };
  if (data.extinguisherImages.length > 0) {
    tryAttach('extinguisherImages', data.extinguisherImages.slice(0, 2));
  }
  if (data.checklistImages.length > 0) {
    tryAttach('checklistImages', data.checklistImages.slice(0, 4));
  }
  return JSON.stringify(base);
}

const ELECTRIC_PANEL_TYPES = ['رئيسية', 'فرعية'] as const;
type ElectricPanelType = (typeof ELECTRIC_PANEL_TYPES)[number];

interface ElectricPanelExtraData {
  panelType: ElectricPanelType;
  panelImages: string[];
  checklistImages: string[];
}

const LOCAL_ELECTRIC_MEDIA_KEY = 'rmed_electric_panels_media_v1';

function normalizePanelType(raw?: unknown): ElectricPanelType {
  const s = String(raw || '').trim().toLowerCase();
  if (
    s.includes('فرع') ||
    s.includes('sub') ||
    /\bdb\b/.test(s) ||
    s.includes('secondary')
  ) {
    return 'فرعية';
  }
  return 'رئيسية';
}

function readLocalElectricMediaMap(): Record<string, Partial<ElectricPanelExtraData>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_ELECTRIC_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, Partial<ElectricPanelExtraData>>)
      : {};
  } catch {
    return {};
  }
}

function readLocalElectricMedia(keys: string[]): Partial<ElectricPanelExtraData> {
  const map = readLocalElectricMediaMap();
  for (const k of keys) {
    const clean = k.trim();
    if (clean && map[clean]) return map[clean];
  }
  return {};
}

function writeLocalElectricMedia(keys: string[], media: ElectricPanelExtraData): void {
  try {
    const map = readLocalElectricMediaMap();
    const compact: Partial<ElectricPanelExtraData> = {
      panelType: media.panelType,
      panelImages: media.panelImages.slice(0, 8),
      checklistImages: media.checklistImages.slice(0, 8),
    };
    const validKeys = keys.map((k) => k.trim()).filter(Boolean);
    for (const k of validKeys) {
      map[k] = compact;
    }
    const entries = Object.entries(map);
    if (entries.length > 80) {
      const trimmed = Object.fromEntries(entries.slice(entries.length - 80));
      window.localStorage.setItem(LOCAL_ELECTRIC_MEDIA_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(LOCAL_ELECTRIC_MEDIA_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota overflow safely
  }
}

function extractElectricPanelData(entry: PortalEntry): ElectricPanelExtraData {
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  const dyn = entry as PortalEntry & Record<string, unknown>;
  const local = readLocalElectricMedia([entry.id, entry.reference || '', entry.itemCode || '']);

  const collect = (candidates: unknown[]): string[] => {
    const out: string[] = [];
    for (const arr of candidates) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (isValidImageUrl(item) && !out.includes(item.trim())) {
          out.push(item.trim());
        }
      }
    }
    return out.slice(0, 8);
  };

  return {
    panelType: normalizePanelType(
      local.panelType ||
        parsed.panelType ||
        dyn.panelType ||
        entry.subType ||
        entry.classification ||
        dyn.type ||
        entry.title,
    ),
    panelImages: collect([
      local.panelImages,
      parsed.panelImages,
      dyn.panelImages,
      dyn.panelImgs,
      parsed.images,
      dyn.images,
    ]),
    checklistImages: collect([
      local.checklistImages,
      parsed.checklistImages,
      dyn.checklistImages,
      dyn.checkImgs,
      dyn.checklistImgs,
    ]),
  };
}

function buildSafeElectricExtraJson(data: ElectricPanelExtraData): string {
  const base: Record<string, unknown> = {
    panelType: data.panelType,
  };
  const tryAttach = (key: string, val: unknown) => {
    const candidate = { ...base, [key]: val };
    if (JSON.stringify(candidate).length <= 3900) {
      base[key] = val;
    }
  };
  if (data.panelImages.length > 0) {
    tryAttach('panelImages', data.panelImages.slice(0, 8));
  }
  if (data.checklistImages.length > 0) {
    tryAttach('checklistImages', data.checklistImages.slice(0, 8));
  }
  return JSON.stringify(base);
}

type HarnessTimelineEventType = 'entry' | 'inspection' | 'maintenance' | 'replacement';

interface HarnessTimelineEvent {
  id: string;
  date: string;
  type: HarnessTimelineEventType;
  title: string;
  status?: 'Pass' | 'Fail';
  partReplaced?: string;
  notes?: string;
  performedBy?: string;
}

interface SafetyHarnessExtraData {
  harnessCode: string;
  company: string;
  inspectionDate: string;
  harnessImages: string[];
  checklistImages: string[];
  timeline: HarnessTimelineEvent[];
}

const HARNESS_TIMELINE_LABELS: Record<HarnessTimelineEventType, string> = {
  entry: 'دخول الموقع',
  inspection: 'فحص دوري',
  maintenance: 'صيانة',
  replacement: 'استبدال قطعة',
};

const LOCAL_HARNESS_MEDIA_KEY = 'rmed_safety_harness_media_v1';

function normalizeHarnessStatus(raw?: unknown): 'Pass' | 'Fail' {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'fail' || s === 'invalid' || s === 'rejected' || s.includes('مرفوض')) {
    return 'Fail';
  }
  return 'Pass';
}

function normalizeHarnessCodeKey(raw?: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

function readLocalHarnessMediaMap(): Record<string, Partial<SafetyHarnessExtraData>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_HARNESS_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, Partial<SafetyHarnessExtraData>>)
      : {};
  } catch {
    return {};
  }
}

function readLocalHarnessMedia(keys: string[]): Partial<SafetyHarnessExtraData> {
  const map = readLocalHarnessMediaMap();
  for (const k of keys) {
    const clean = k.trim();
    if (clean && map[clean]) return map[clean];
  }
  return {};
}

function writeLocalHarnessMedia(keys: string[], data: SafetyHarnessExtraData): void {
  try {
    const map = readLocalHarnessMediaMap();
    const compact: Partial<SafetyHarnessExtraData> = {
      harnessCode: data.harnessCode,
      company: data.company,
      inspectionDate: data.inspectionDate,
      harnessImages: data.harnessImages.slice(0, 4),
      checklistImages: data.checklistImages.slice(0, 4),
      timeline: data.timeline.slice(-30),
    };
    const validKeys = keys.map((k) => k.trim()).filter(Boolean);
    for (const k of validKeys) {
      map[k] = compact;
    }
    const entries = Object.entries(map);
    if (entries.length > 80) {
      const trimmed = Object.fromEntries(entries.slice(entries.length - 80));
      window.localStorage.setItem(LOCAL_HARNESS_MEDIA_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(LOCAL_HARNESS_MEDIA_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota overflow safely
  }
}

function extractSafetyHarnessData(entry: PortalEntry): SafetyHarnessExtraData {
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  const dyn = entry as PortalEntry & Record<string, unknown>;
  const local = readLocalHarnessMedia([
    entry.id,
    entry.reference || '',
    entry.itemCode || '',
    entry.serial || '',
  ]);

  const collect = (candidates: unknown[], cap: number): string[] => {
    const out: string[] = [];
    for (const arr of candidates) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (isValidImageUrl(item) && !out.includes(item.trim())) {
          out.push(item.trim());
        }
      }
    }
    return out.slice(0, cap);
  };

  const harnessCode = String(
    local.harnessCode ||
      parsed.harnessCode ||
      dyn.harnessCode ||
      entry.reference ||
      entry.itemCode ||
      entry.serial ||
      `#SH-${entry.id.slice(-4).toUpperCase()}`,
  ).trim();

  const company = String(
    local.company ||
      parsed.company ||
      entry.contractor ||
      dyn.company ||
      dyn.companyName ||
      '',
  ).trim();

  const inspectionDate = String(
    local.inspectionDate ||
      parsed.inspectionDate ||
      dyn.inspectionDate ||
      entry.date ||
      getTodayIso(),
  )
    .trim()
    .slice(0, 10);

  const harnessImages = collect(
    [
      local.harnessImages,
      parsed.harnessImages,
      dyn.harnessImages,
      dyn.harnessImgs,
      parsed.images,
      dyn.images,
    ],
    4,
  );

  const checklistImages = collect(
    [
      local.checklistImages,
      parsed.checklistImages,
      dyn.checklistImages,
      dyn.checkImgs,
      dyn.checklistImgs,
    ],
    4,
  );

  const rawTimeline =
    Array.isArray(local.timeline) && local.timeline.length > 0
      ? local.timeline
      : Array.isArray(parsed.timeline)
        ? (parsed.timeline as HarnessTimelineEvent[])
        : [];

  const hStatus = normalizeHarnessStatus(entry.status);

  const timeline: HarnessTimelineEvent[] =
    rawTimeline.length > 0
      ? rawTimeline
          .map((ev, idx) => ({
            id: String(ev.id || `sh-ev-${idx}`),
            date: String(ev.date || inspectionDate).slice(0, 10),
            type: (['entry', 'inspection', 'maintenance', 'replacement'].includes(String(ev.type))
              ? ev.type
              : 'inspection') as HarnessTimelineEventType,
            title: String(ev.title || HARNESS_TIMELINE_LABELS.inspection),
            status: ev.status ? normalizeHarnessStatus(ev.status) : undefined,
            partReplaced: ev.partReplaced ? String(ev.partReplaced) : undefined,
            notes: ev.notes ? String(ev.notes) : undefined,
            performedBy: ev.performedBy ? String(ev.performedBy) : undefined,
          }))
          .sort((a, b) => a.date.localeCompare(b.date))
      : [
          {
            id: `seed-sh-entry-${entry.id}`,
            date: entry.date || inspectionDate,
            type: 'entry',
            title: 'دخول حزام الأمان إلى الموقع',
            status: hStatus,
            notes: [
              `كود الحزام: ${harnessCode}`,
              company ? `الشركة: ${company}` : '',
            ]
              .filter(Boolean)
              .join(' — '),
          },
          {
            id: `seed-sh-check-${entry.id}`,
            date: inspectionDate,
            type: 'inspection',
            title: 'آخر فحص مسجّل لحزام الأمان',
            status: hStatus,
            notes:
              hStatus === 'Fail'
                ? 'نتيجة الفحص: مرفوض — يُمنع الاستخدام لحين الصيانة أو الاستبدال'
                : 'نتيجة الفحص: مقبول — صالح للعمل على المرتفعات',
          },
        ];

  return {
    harnessCode,
    company,
    inspectionDate,
    harnessImages,
    checklistImages,
    timeline,
  };
}

function buildSafeHarnessExtraJson(data: SafetyHarnessExtraData): string {
  const base: Record<string, unknown> = {
    harnessCode: data.harnessCode,
    company: data.company,
    inspectionDate: data.inspectionDate,
    timeline: data.timeline.slice(-20),
  };
  const tryAttach = (key: string, val: unknown) => {
    const candidate = { ...base, [key]: val };
    if (JSON.stringify(candidate).length <= 3900) {
      base[key] = val;
    }
  };
  if (data.harnessImages.length > 0) {
    tryAttach('harnessImages', data.harnessImages.slice(0, 4));
  }
  if (data.checklistImages.length > 0) {
    tryAttach('checklistImages', data.checklistImages.slice(0, 4));
  }
  return JSON.stringify(base);
}

const LIFTING_ACCESSORY_TYPES = [
  'واير قماش',
  'واير صلب',
  'سلسلة',
  'قفل (Shackle)',
] as const;

type LiftingAccessoryType = (typeof LIFTING_ACCESSORY_TYPES)[number];

interface LiftingAccessoryExtraData {
  toolCode: string;
  inspectorName: string;
  accessoryType: LiftingAccessoryType;
  serialNumber: string;
  calibrationCertificateNumber: string;
  calibrationDate: string;
  calibrationExpiryDate: string;
  toolImages: string[];
  checklistImages: string[];
}

const LOCAL_LIFTING_ACC_MEDIA_KEY = 'rmed_lifting_accessories_media_v1';
const LIFTING_ACC_AUDIO_MUTED_KEY = 'rmed_lifting_acc_audio_muted_v1';

function normalizeLiftingAccType(raw?: unknown): LiftingAccessoryType {
  const s = String(raw || '').trim();
  if (s === 'واير صلب' || s.toLowerCase().includes('steel') || s.includes('صلب')) {
    return 'واير صلب';
  }
  if (s === 'سلسلة' || s.toLowerCase().includes('chain')) {
    return 'سلسلة';
  }
  if (s === 'قفل (Shackle)' || s.toLowerCase().includes('shackle') || s.includes('قفل')) {
    return 'قفل (Shackle)';
  }
  return 'واير قماش';
}

function normalizeToolCodeKey(raw?: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

function playCalibrationAlertTone(): boolean {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;

    const scheduleNote = (freq: number, startOffset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.06, now + startOffset + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    scheduleNote(587.33, 0, 0.16);
    scheduleNote(880, 0.17, 0.24);

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

function readLocalLiftingAccMediaMap(): Record<string, Partial<LiftingAccessoryExtraData>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_LIFTING_ACC_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, Partial<LiftingAccessoryExtraData>>)
      : {};
  } catch {
    return {};
  }
}

function readLocalLiftingAccMedia(keys: string[]): Partial<LiftingAccessoryExtraData> {
  const map = readLocalLiftingAccMediaMap();
  for (const k of keys) {
    const clean = k.trim();
    if (clean && map[clean]) return map[clean];
  }
  return {};
}

function writeLocalLiftingAccMedia(keys: string[], data: LiftingAccessoryExtraData): void {
  try {
    const map = readLocalLiftingAccMediaMap();
    const compact: Partial<LiftingAccessoryExtraData> = {
      toolCode: data.toolCode,
      inspectorName: data.inspectorName,
      accessoryType: data.accessoryType,
      serialNumber: data.serialNumber,
      calibrationCertificateNumber: data.calibrationCertificateNumber,
      calibrationDate: data.calibrationDate,
      calibrationExpiryDate: data.calibrationExpiryDate,
      toolImages: data.toolImages.slice(0, 6),
      checklistImages: data.checklistImages.slice(0, 6),
    };
    const validKeys = keys.map((k) => k.trim()).filter(Boolean);
    for (const k of validKeys) {
      map[k] = compact;
    }
    const entries = Object.entries(map);
    if (entries.length > 80) {
      const trimmed = Object.fromEntries(entries.slice(entries.length - 80));
      window.localStorage.setItem(LOCAL_LIFTING_ACC_MEDIA_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(LOCAL_LIFTING_ACC_MEDIA_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota overflow safely
  }
}

function extractLiftingAccData(entry: PortalEntry): LiftingAccessoryExtraData {
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  const dyn = entry as PortalEntry & Record<string, unknown>;
  const local = readLocalLiftingAccMedia([
    entry.id,
    entry.reference || '',
    entry.itemCode || '',
    entry.serial || '',
  ]);

  const collect = (candidates: unknown[], cap: number): string[] => {
    const out: string[] = [];
    for (const arr of candidates) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (isValidImageUrl(item) && !out.includes(item.trim())) {
          out.push(item.trim());
        }
      }
    }
    return out.slice(0, cap);
  };

  const toolCode = String(
    local.toolCode ||
      parsed.toolCode ||
      dyn.toolCode ||
      entry.reference ||
      entry.itemCode ||
      `#LA-${entry.id.slice(-4).toUpperCase()}`,
  ).trim();

  const inspectorName = String(
    local.inspectorName ||
      parsed.inspectorName ||
      dyn.inspectorName ||
      entry.owner ||
      '',
  ).trim();

  const accessoryType = normalizeLiftingAccType(
    local.accessoryType || parsed.accessoryType || dyn.accessoryType || entry.subType,
  );

  const serialNumber = String(
    local.serialNumber ||
      parsed.serialNumber ||
      dyn.serialNumber ||
      entry.serial ||
      '',
  ).trim();

  const calibrationCertificateNumber = String(
    local.calibrationCertificateNumber ||
      parsed.calibrationCertificateNumber ||
      dyn.calibrationCertificateNumber ||
      dyn.certificateNumber ||
      entry.classification ||
      '',
  ).trim();

  const calibrationDate = String(
    local.calibrationDate ||
      parsed.calibrationDate ||
      dyn.calibrationDate ||
      entry.date ||
      '',
  )
    .trim()
    .slice(0, 10);

  const calibrationExpiryDate = String(
    local.calibrationExpiryDate ||
      parsed.calibrationExpiryDate ||
      dyn.calibrationExpiryDate ||
      entry.calExpiry ||
      '',
  )
    .trim()
    .slice(0, 10);

  const toolImages = collect(
    [
      local.toolImages,
      parsed.toolImages,
      dyn.toolImages,
      parsed.images,
      dyn.images,
    ],
    6,
  );

  const checklistImages = collect(
    [
      local.checklistImages,
      parsed.checklistImages,
      dyn.checklistImages,
      dyn.checklistImgs,
    ],
    6,
  );

  return {
    toolCode,
    inspectorName,
    accessoryType,
    serialNumber,
    calibrationCertificateNumber,
    calibrationDate,
    calibrationExpiryDate,
    toolImages,
    checklistImages,
  };
}

function buildSafeLiftingAccExtraJson(data: LiftingAccessoryExtraData): string {
  const base: Record<string, unknown> = {
    toolCode: data.toolCode,
    inspectorName: data.inspectorName,
    accessoryType: data.accessoryType,
    serialNumber: data.serialNumber,
    calibrationCertificateNumber: data.calibrationCertificateNumber,
    calibrationDate: data.calibrationDate,
    calibrationExpiryDate: data.calibrationExpiryDate,
  };
  const tryAttach = (key: string, val: unknown) => {
    const candidate = { ...base, [key]: val };
    if (JSON.stringify(candidate).length <= 3900) {
      base[key] = val;
    }
  };
  if (data.toolImages.length > 0) {
    tryAttach('toolImages', data.toolImages.slice(0, 6));
  }
  if (data.checklistImages.length > 0) {
    tryAttach('checklistImages', data.checklistImages.slice(0, 6));
  }
  return JSON.stringify(base);
}

const LIFTING_EQUIP_TYPES = [
  'ونش تليسكوبي (Telescopic Crane)',
  'مان ليفت (Manlift)',
  'فوركلفت تليسكوبي (Telehandler)',
  'فوركلفت (Forklift)',
  'سيزر ليفت (Scissor Lift)',
  'ونش كاتينة (Crawler Crane)',
] as const;
type LiftingEquipType = (typeof LIFTING_EQUIP_TYPES)[number];
type LiftingEquipStatus = 'Pass' | 'Fail' | 'InProgress';
type LiftingEquipTimelineEventType = 'entry' | 'inspection' | 'maintenance' | 'calibration';

interface LiftingEquipTimelineEvent {
  id: string;
  date: string;
  type: LiftingEquipTimelineEventType;
  title: string;
  status?: LiftingEquipStatus;
  performedBy?: string;
  notes?: string;
}

const LIFTING_EQUIP_TIMELINE_LABELS: Record<LiftingEquipTimelineEventType, string> = {
  entry: 'دخول المعدة للموقع',
  inspection: 'فحص دوري',
  maintenance: 'صيانة / إصلاح',
  calibration: 'شهادة معايرة',
};

interface LiftingEquipmentExtraData {
  equipmentCode: string;
  companyName: string;
  inspectorName: string;
  equipmentType: LiftingEquipType;
  tonnage: string;
  manufacturer: string;
  model: string;
  brand: string;
  operatorLicenseNumber: string;
  operatorLicenseExpiry: string;
  calibrationCertNumber: string;
  calibrationDate: string;
  calibrationExpiryDate: string;
  equipStatus: LiftingEquipStatus;
  equipmentImages: string[];
  operatorPhoto: string;
  operatorLicenseImages: string[];
  calibrationCertImages: string[];
  checklistImages: string[];
  timeline: LiftingEquipTimelineEvent[];
}

const LOCAL_LIFTING_EQUIP_MEDIA_KEY = 'rmed_lifting_equipment_media_v1';

function normalizeLiftingEquipType(raw?: unknown): LiftingEquipType {
  const txt = String(raw || '').trim();
  const low = txt.toLowerCase();
  const exact = LIFTING_EQUIP_TYPES.find((t) => t === txt);
  if (exact) return exact;
  if (low.includes('crawler') || txt.includes('كاتينة') || txt.includes('مجنزرة')) {
    return 'ونش كاتينة (Crawler Crane)';
  }
  if (low.includes('telehandler') || (txt.includes('فوركلفت') && txt.includes('تليسكوبي'))) {
    return 'فوركلفت تليسكوبي (Telehandler)';
  }
  if (low.includes('forklift') || txt.includes('فوركلفت')) {
    return 'فوركلفت (Forklift)';
  }
  if (low.includes('scissor') || txt.includes('سيزر')) {
    return 'سيزر ليفت (Scissor Lift)';
  }
  if (low.includes('manlift') || low.includes('man lift') || txt.includes('مان ليفت')) {
    return 'مان ليفت (Manlift)';
  }
  return 'ونش تليسكوبي (Telescopic Crane)';
}

function normalizeLiftingEquipStatus(raw?: unknown): LiftingEquipStatus {
  const s = String(raw || '').trim();
  const low = s.toLowerCase();
  if (s === 'Fail' || low === 'fail' || s.includes('مرفوض')) return 'Fail';
  if (
    s === 'InProgress' ||
    low === 'inprogress' ||
    low === 'maintenance' ||
    s.includes('صيانة')
  ) {
    return 'InProgress';
  }
  return 'Pass';
}

function normalizeEquipCodeKey(code?: string): string {
  return String(code || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/[\s_-]+/g, '')
    .toLowerCase();
}

function readLocalLiftingEquipMediaMap(): Record<string, Partial<LiftingEquipmentExtraData>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_LIFTING_EQUIP_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, Partial<LiftingEquipmentExtraData>>)
      : {};
  } catch {
    return {};
  }
}

function readLocalLiftingEquipMedia(keys: string[]): Partial<LiftingEquipmentExtraData> {
  const map = readLocalLiftingEquipMediaMap();
  for (const k of keys) {
    const clean = k.trim();
    if (clean && map[clean]) return map[clean];
  }
  return {};
}

function writeLocalLiftingEquipMedia(keys: string[], data: LiftingEquipmentExtraData): void {
  try {
    const map = readLocalLiftingEquipMediaMap();
    const compact: Partial<LiftingEquipmentExtraData> = {
      equipmentCode: data.equipmentCode,
      companyName: data.companyName,
      inspectorName: data.inspectorName,
      equipmentType: data.equipmentType,
      tonnage: data.tonnage,
      manufacturer: data.manufacturer,
      model: data.model,
      brand: data.brand,
      operatorLicenseNumber: data.operatorLicenseNumber,
      operatorLicenseExpiry: data.operatorLicenseExpiry,
      calibrationCertNumber: data.calibrationCertNumber,
      calibrationDate: data.calibrationDate,
      calibrationExpiryDate: data.calibrationExpiryDate,
      equipStatus: data.equipStatus,
      equipmentImages: data.equipmentImages.slice(0, 6),
      operatorPhoto: data.operatorPhoto || '',
      operatorLicenseImages: data.operatorLicenseImages.slice(0, 4),
      calibrationCertImages: data.calibrationCertImages.slice(0, 6),
      checklistImages: data.checklistImages.slice(0, 6),
      timeline: data.timeline.slice(-25),
    };
    const validKeys = keys.map((k) => k.trim()).filter(Boolean);
    for (const k of validKeys) {
      map[k] = compact;
    }
    const entries = Object.entries(map);
    if (entries.length > 80) {
      const trimmed = Object.fromEntries(entries.slice(entries.length - 80));
      window.localStorage.setItem(LOCAL_LIFTING_EQUIP_MEDIA_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(LOCAL_LIFTING_EQUIP_MEDIA_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota overflow safely
  }
}

function extractLiftingEquipData(entry: PortalEntry): LiftingEquipmentExtraData {
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  const dyn = entry as PortalEntry & Record<string, unknown>;
  const local = readLocalLiftingEquipMedia([
    entry.id,
    entry.reference || '',
    entry.itemCode || '',
    entry.serial || '',
  ]);

  const collect = (candidates: unknown[], cap: number): string[] => {
    const out: string[] = [];
    for (const arr of candidates) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (isValidImageUrl(item) && !out.includes(item.trim())) {
          out.push(item.trim());
        }
      }
    }
    return out.slice(0, cap);
  };

  const equipmentCode = String(
    local.equipmentCode ||
      parsed.equipmentCode ||
      dyn.equipmentCode ||
      entry.reference ||
      entry.itemCode ||
      `#LE-${entry.id.slice(-4).toUpperCase()}`,
  ).trim();

  const companyName = String(
    local.companyName ||
      parsed.companyName ||
      dyn.companyName ||
      entry.contractor ||
      '',
  ).trim();

  const inspectorName = String(
    local.inspectorName ||
      parsed.inspectorName ||
      dyn.inspectorName ||
      entry.owner ||
      '',
  ).trim();

  const equipmentType = normalizeLiftingEquipType(
    local.equipmentType || parsed.equipmentType || dyn.equipmentType || entry.subType || entry.title,
  );

  const tonnageRaw =
    local.tonnage ??
    parsed.tonnage ??
    dyn.tonnage ??
    dyn.capacity ??
    (entry.quantity && entry.quantity > 1 ? entry.quantity : '');
  const tonnage = String(tonnageRaw || '').trim();

  const manufacturer = String(
    local.manufacturer || parsed.manufacturer || dyn.manufacturer || '',
  ).trim();

  const model = String(local.model || parsed.model || dyn.model || '').trim();

  const brand = String(local.brand || parsed.brand || dyn.brand || '').trim();

  const operatorLicenseNumber = String(
    local.operatorLicenseNumber ||
      parsed.operatorLicenseNumber ||
      dyn.operatorLicenseNumber ||
      entry.operator ||
      '',
  ).trim();

  const operatorLicenseExpiry = String(
    local.operatorLicenseExpiry ||
      parsed.operatorLicenseExpiry ||
      dyn.operatorLicenseExpiry ||
      entry.dueDate ||
      '',
  )
    .trim()
    .slice(0, 10);

  const calibrationCertNumber = String(
    local.calibrationCertNumber ||
      parsed.calibrationCertNumber ||
      dyn.calibrationCertNumber ||
      entry.classification ||
      entry.serial ||
      '',
  ).trim();

  const calibrationDate = String(
    local.calibrationDate ||
      parsed.calibrationDate ||
      dyn.calibrationDate ||
      entry.date ||
      '',
  )
    .trim()
    .slice(0, 10);

  const calibrationExpiryDate = String(
    local.calibrationExpiryDate ||
      parsed.calibrationExpiryDate ||
      dyn.calibrationExpiryDate ||
      entry.calExpiry ||
      '',
  )
    .trim()
    .slice(0, 10);

  const equipStatus = normalizeLiftingEquipStatus(
    local.equipStatus || parsed.equipStatus || parsed.status || entry.status,
  );

  const equipmentImages = collect(
    [
      local.equipmentImages,
      parsed.equipmentImages,
      dyn.equipmentImages,
      parsed.images,
      dyn.images,
    ],
    6,
  );

  const opPhotoCandidate = [
    local.operatorPhoto,
    parsed.operatorPhoto,
    dyn.operatorPhoto,
  ].find((x) => isValidImageUrl(x));
  const operatorPhoto = opPhotoCandidate ? String(opPhotoCandidate).trim() : '';

  const operatorLicenseImages = collect(
    [
      local.operatorLicenseImages,
      parsed.operatorLicenseImages,
      dyn.operatorLicenseImages,
    ],
    4,
  );

  const calibrationCertImages = collect(
    [
      local.calibrationCertImages,
      parsed.calibrationCertImages,
      dyn.calibrationCertImages,
    ],
    6,
  );

  const checklistImages = collect(
    [
      local.checklistImages,
      parsed.checklistImages,
      dyn.checklistImages,
    ],
    6,
  );

  const rawTimeline =
    (Array.isArray(local.timeline) && local.timeline.length > 0
      ? local.timeline
      : Array.isArray(parsed.timeline)
        ? parsed.timeline
        : []) as unknown[];

  const timeline: LiftingEquipTimelineEvent[] = [];
  for (let i = 0; i < rawTimeline.length; i += 1) {
    const item = rawTimeline[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const evType = String(obj.type || 'inspection') as LiftingEquipTimelineEventType;
    const validType: LiftingEquipTimelineEventType =
      evType === 'entry' || evType === 'maintenance' || evType === 'calibration'
        ? evType
        : 'inspection';
    const evDate = String(obj.date || entry.date || getTodayIso()).slice(0, 10);
    const evTitle = String(obj.title || LIFTING_EQUIP_TIMELINE_LABELS[validType]).trim();
    timeline.push({
      id: String(obj.id || `le-ev-${i}-${evDate}`),
      date: evDate,
      type: validType,
      title: evTitle,
      status: obj.status ? normalizeLiftingEquipStatus(obj.status) : undefined,
      performedBy: obj.performedBy ? String(obj.performedBy).trim() : undefined,
      notes: obj.notes ? String(obj.notes).trim() : undefined,
    });
  }

  if (timeline.length === 0) {
    const baseDate = calibrationDate || entry.date || getTodayIso();
    timeline.push({
      id: `le-entry-${entry.id}`,
      date: baseDate,
      type: 'entry',
      title: 'دخول معدة الرفع إلى الموقع',
      status: equipStatus,
      performedBy: inspectorName || undefined,
      notes: [
        equipmentType,
        tonnage ? `الحمولة: ${tonnage} طن` : '',
        companyName ? `الشركة: ${companyName}` : '',
      ]
        .filter(Boolean)
        .join(' — '),
    });
    if (calibrationCertNumber || calibrationDate) {
      timeline.push({
        id: `le-cal-${entry.id}`,
        date: baseDate,
        type: 'calibration',
        title: calibrationCertNumber
          ? `شهادة المعايرة رقم ${calibrationCertNumber}`
          : 'فحص ومعايرة المعدة',
        status: equipStatus,
        performedBy: inspectorName || undefined,
        notes: calibrationExpiryDate ? `تنتهي المعايرة في: ${calibrationExpiryDate}` : undefined,
      });
    }
    if (equipStatus === 'InProgress') {
      timeline.push({
        id: `le-maint-${entry.id}`,
        date: baseDate,
        type: 'maintenance',
        title: 'تحويل المعدة إلى الصيانة',
        status: 'InProgress',
        performedBy: inspectorName || undefined,
        notes: 'تم تحويل حالة المعدة إلى صيانة وإيقاف التشغيل لحين الإصلاح.',
      });
    }
  }

  timeline.sort((a, b) => a.date.localeCompare(b.date));

  return {
    equipmentCode,
    companyName,
    inspectorName,
    equipmentType,
    tonnage,
    manufacturer,
    model,
    brand,
    operatorLicenseNumber,
    operatorLicenseExpiry,
    calibrationCertNumber,
    calibrationDate,
    calibrationExpiryDate,
    equipStatus,
    equipmentImages,
    operatorPhoto,
    operatorLicenseImages,
    calibrationCertImages,
    checklistImages,
    timeline,
  };
}

function buildSafeLiftingEquipExtraJson(data: LiftingEquipmentExtraData): string {
  const base: Record<string, unknown> = {
    equipmentCode: data.equipmentCode,
    companyName: data.companyName,
    inspectorName: data.inspectorName,
    equipmentType: data.equipmentType,
    tonnage: data.tonnage,
    manufacturer: data.manufacturer,
    model: data.model,
    brand: data.brand,
    operatorLicenseNumber: data.operatorLicenseNumber,
    operatorLicenseExpiry: data.operatorLicenseExpiry,
    calibrationCertNumber: data.calibrationCertNumber,
    calibrationDate: data.calibrationDate,
    calibrationExpiryDate: data.calibrationExpiryDate,
    equipStatus: data.equipStatus,
    timeline: data.timeline.slice(-20),
  };
  const tryAttach = (key: string, val: unknown) => {
    const candidate = { ...base, [key]: val };
    if (JSON.stringify(candidate).length <= 3900) {
      base[key] = val;
    }
  };
  if (data.equipmentImages.length > 0) tryAttach('equipmentImages', data.equipmentImages.slice(0, 4));
  if (data.operatorPhoto) tryAttach('operatorPhoto', data.operatorPhoto);
  if (data.operatorLicenseImages.length > 0) {
    tryAttach('operatorLicenseImages', data.operatorLicenseImages.slice(0, 2));
  }
  if (data.calibrationCertImages.length > 0) {
    tryAttach('calibrationCertImages', data.calibrationCertImages.slice(0, 4));
  }
  if (data.checklistImages.length > 0) tryAttach('checklistImages', data.checklistImages.slice(0, 4));
  return JSON.stringify(base);
}

const HEAVY_EQUIP_TYPES = [
  'لودر',
  'حفار',
  'هراس',
  'جريدر',
  'ماكينة خوازيق',
  'بلدوزر',
  'عربية مياه',
  'لودر بحفار',
  'بوبكات',
  'مضخة خرسانة',
  'بامب ثابت',
  'خلاطة',
  'شاحنة وقود',
] as const;
type HeavyEquipType = (typeof HEAVY_EQUIP_TYPES)[number];
type HeavyEquipStatus = 'Pass' | 'Fail' | 'InProgress';
type HeavyEquipTimelineEventType = 'entry' | 'inspection' | 'maintenance' | 'calibration';

interface HeavyEquipTimelineEvent {
  id: string;
  date: string;
  type: HeavyEquipTimelineEventType;
  title: string;
  status?: HeavyEquipStatus;
  performedBy?: string;
  notes?: string;
}

const HEAVY_EQUIP_TIMELINE_LABELS: Record<HeavyEquipTimelineEventType, string> = {
  entry: 'دخول الموقع',
  inspection: 'الفحوصات الدورية',
  maintenance: 'صيانة / إصلاح',
  calibration: 'آخر فحص ومعايرة',
};

interface HeavyEquipmentExtraData {
  equipmentCode: string;
  serialNumber: string;
  companyName: string;
  inspectorName: string;
  equipmentType: HeavyEquipType;
  brand: string;
  model: string;
  manufacturer: string;
  operatorLicenseNumber: string;
  operatorLicenseExpiry: string;
  calibrationCertNumber: string;
  calibrationDate: string;
  calibrationExpiryDate: string;
  equipStatus: HeavyEquipStatus;
  equipmentImages: string[];
  operatorPhoto: string;
  operatorLicenseImages: string[];
  calibrationCertImages: string[];
  checklistImages: string[];
  timeline: HeavyEquipTimelineEvent[];
}

const LOCAL_HEAVY_EQUIP_MEDIA_KEY = 'rmed_heavy_equipment_media_v1';

function normalizeHeavyEquipType(raw?: unknown): HeavyEquipType {
  const txt = String(raw || '').trim();
  const exact = HEAVY_EQUIP_TYPES.find((t) => t === txt);
  if (exact) return exact;
  const low = txt.toLowerCase();
  if (txt.includes('لودر بحفار') || low.includes('backhoe')) return 'لودر بحفار';
  if (txt.includes('حفار') || low.includes('excavator')) return 'حفار';
  if (txt.includes('هراس') || low.includes('roller') || low.includes('compactor')) return 'هراس';
  if (txt.includes('جريدر') || low.includes('grader')) return 'جريدر';
  if (txt.includes('خوازيق') || low.includes('piling')) return 'ماكينة خوازيق';
  if (txt.includes('بلدوزر') || low.includes('bulldozer') || low.includes('dozer')) return 'بلدوزر';
  if (txt.includes('مياه') || low.includes('water')) return 'عربية مياه';
  if (txt.includes('بوبكات') || low.includes('bobcat') || low.includes('skid')) return 'بوبكات';
  if (txt.includes('بامب') || low.includes('stationary pump')) return 'بامب ثابت';
  if (txt.includes('مضخة') || low.includes('concrete pump')) return 'مضخة خرسانة';
  if (txt.includes('خلاطة') || low.includes('mixer')) return 'خلاطة';
  if (txt.includes('وقود') || low.includes('fuel')) return 'شاحنة وقود';
  return 'لودر';
}

function normalizeHeavyEquipStatus(raw?: unknown): HeavyEquipStatus {
  const s = String(raw || '').trim();
  const low = s.toLowerCase();
  if (s === 'Fail' || low === 'fail' || s.includes('مرفوض')) return 'Fail';
  if (
    s === 'InProgress' ||
    low === 'inprogress' ||
    low === 'maintenance' ||
    s.includes('صيانة')
  ) {
    return 'InProgress';
  }
  return 'Pass';
}

function readLocalHeavyEquipMediaMap(): Record<string, Partial<HeavyEquipmentExtraData>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_HEAVY_EQUIP_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, Partial<HeavyEquipmentExtraData>>)
      : {};
  } catch {
    return {};
  }
}

function readLocalHeavyEquipMedia(keys: string[]): Partial<HeavyEquipmentExtraData> {
  const map = readLocalHeavyEquipMediaMap();
  for (const k of keys) {
    const clean = k.trim();
    if (clean && map[clean]) return map[clean];
  }
  return {};
}

function writeLocalHeavyEquipMedia(keys: string[], data: HeavyEquipmentExtraData): void {
  try {
    const map = readLocalHeavyEquipMediaMap();
    const compact: Partial<HeavyEquipmentExtraData> = {
      equipmentCode: data.equipmentCode,
      serialNumber: data.serialNumber,
      companyName: data.companyName,
      inspectorName: data.inspectorName,
      equipmentType: data.equipmentType,
      brand: data.brand,
      model: data.model,
      manufacturer: data.manufacturer,
      operatorLicenseNumber: data.operatorLicenseNumber,
      operatorLicenseExpiry: data.operatorLicenseExpiry,
      calibrationCertNumber: data.calibrationCertNumber,
      calibrationDate: data.calibrationDate,
      calibrationExpiryDate: data.calibrationExpiryDate,
      equipStatus: data.equipStatus,
      equipmentImages: data.equipmentImages.slice(0, 6),
      operatorPhoto: data.operatorPhoto || '',
      operatorLicenseImages: data.operatorLicenseImages.slice(0, 4),
      calibrationCertImages: data.calibrationCertImages.slice(0, 6),
      checklistImages: data.checklistImages.slice(0, 6),
      timeline: data.timeline.slice(-25),
    };
    const validKeys = keys.map((k) => k.trim()).filter(Boolean);
    for (const k of validKeys) {
      map[k] = compact;
    }
    const entries = Object.entries(map);
    if (entries.length > 80) {
      const trimmed = Object.fromEntries(entries.slice(entries.length - 80));
      window.localStorage.setItem(LOCAL_HEAVY_EQUIP_MEDIA_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(LOCAL_HEAVY_EQUIP_MEDIA_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota overflow safely
  }
}

function extractHeavyEquipData(entry: PortalEntry): HeavyEquipmentExtraData {
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  const dyn = entry as PortalEntry & Record<string, unknown>;
  const local = readLocalHeavyEquipMedia([
    entry.id,
    entry.reference || '',
    entry.itemCode || '',
    entry.serial || '',
  ]);

  const collect = (candidates: unknown[], cap: number): string[] => {
    const out: string[] = [];
    for (const arr of candidates) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (isValidImageUrl(item) && !out.includes(item.trim())) {
          out.push(item.trim());
        }
      }
    }
    return out.slice(0, cap);
  };

  const equipmentCode = String(
    local.equipmentCode ||
      parsed.equipmentCode ||
      dyn.equipmentCode ||
      entry.reference ||
      entry.itemCode ||
      `#HE-${entry.id.slice(-4).toUpperCase()}`,
  ).trim();

  const serialNumber = String(
    local.serialNumber ||
      parsed.serialNumber ||
      dyn.serialNumber ||
      entry.serial ||
      '',
  ).trim();

  const companyName = String(
    local.companyName ||
      parsed.companyName ||
      dyn.companyName ||
      entry.contractor ||
      '',
  ).trim();

  const inspectorName = String(
    local.inspectorName ||
      parsed.inspectorName ||
      dyn.inspectorName ||
      entry.owner ||
      '',
  ).trim();

  const equipmentType = normalizeHeavyEquipType(
    local.equipmentType || parsed.equipmentType || dyn.equipmentType || entry.subType || entry.title,
  );

  const brand = String(local.brand || parsed.brand || dyn.brand || '').trim();
  const model = String(local.model || parsed.model || dyn.model || '').trim();
  const manufacturer = String(
    local.manufacturer || parsed.manufacturer || dyn.manufacturer || '',
  ).trim();

  const operatorLicenseNumber = String(
    local.operatorLicenseNumber ||
      parsed.operatorLicenseNumber ||
      dyn.operatorLicenseNumber ||
      entry.operator ||
      '',
  ).trim();

  const operatorLicenseExpiry = String(
    local.operatorLicenseExpiry ||
      parsed.operatorLicenseExpiry ||
      dyn.operatorLicenseExpiry ||
      entry.dueDate ||
      '',
  )
    .trim()
    .slice(0, 10);

  const calibrationCertNumber = String(
    local.calibrationCertNumber ||
      parsed.calibrationCertNumber ||
      dyn.calibrationCertNumber ||
      entry.classification ||
      '',
  ).trim();

  const calibrationDate = String(
    local.calibrationDate ||
      parsed.calibrationDate ||
      dyn.calibrationDate ||
      entry.date ||
      '',
  )
    .trim()
    .slice(0, 10);

  const calibrationExpiryDate = String(
    local.calibrationExpiryDate ||
      parsed.calibrationExpiryDate ||
      dyn.calibrationExpiryDate ||
      entry.calExpiry ||
      '',
  )
    .trim()
    .slice(0, 10);

  const equipStatus = normalizeHeavyEquipStatus(
    local.equipStatus || parsed.equipStatus || parsed.status || entry.status,
  );

  const equipmentImages = collect(
    [
      local.equipmentImages,
      parsed.equipmentImages,
      dyn.equipmentImages,
      parsed.images,
      dyn.images,
    ],
    6,
  );

  const opPhotoCandidate = [
    local.operatorPhoto,
    parsed.operatorPhoto,
    dyn.operatorPhoto,
  ].find((x) => isValidImageUrl(x));
  const operatorPhoto = opPhotoCandidate ? String(opPhotoCandidate).trim() : '';

  const operatorLicenseImages = collect(
    [
      local.operatorLicenseImages,
      parsed.operatorLicenseImages,
      dyn.operatorLicenseImages,
    ],
    4,
  );

  const calibrationCertImages = collect(
    [
      local.calibrationCertImages,
      parsed.calibrationCertImages,
      dyn.calibrationCertImages,
    ],
    6,
  );

  const checklistImages = collect(
    [
      local.checklistImages,
      parsed.checklistImages,
      dyn.checklistImages,
    ],
    6,
  );

  const rawTimeline =
    (Array.isArray(local.timeline) && local.timeline.length > 0
      ? local.timeline
      : Array.isArray(parsed.timeline)
        ? parsed.timeline
        : []) as unknown[];

  const timeline: HeavyEquipTimelineEvent[] = [];
  for (let i = 0; i < rawTimeline.length; i += 1) {
    const item = rawTimeline[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const evType = String(obj.type || 'inspection') as HeavyEquipTimelineEventType;
    const validType: HeavyEquipTimelineEventType =
      evType === 'entry' || evType === 'maintenance' || evType === 'calibration'
        ? evType
        : 'inspection';
    const evDate = String(obj.date || entry.date || getTodayIso()).slice(0, 10);
    const evTitle = String(obj.title || HEAVY_EQUIP_TIMELINE_LABELS[validType]).trim();
    timeline.push({
      id: String(obj.id || `he-ev-${i}-${evDate}`),
      date: evDate,
      type: validType,
      title: evTitle,
      status: obj.status ? normalizeHeavyEquipStatus(obj.status) : undefined,
      performedBy: obj.performedBy ? String(obj.performedBy).trim() : undefined,
      notes: obj.notes ? String(obj.notes).trim() : undefined,
    });
  }

  if (timeline.length === 0) {
    const baseDate = calibrationDate || entry.date || getTodayIso();
    timeline.push({
      id: `he-entry-${entry.id}`,
      date: baseDate,
      type: 'entry',
      title: 'دخول المعدة الثقيلة إلى الموقع',
      status: equipStatus,
      performedBy: inspectorName || undefined,
      notes: [
        equipmentType,
        serialNumber ? `سيريال: ${serialNumber}` : '',
        companyName ? `الشركة: ${companyName}` : '',
      ]
        .filter(Boolean)
        .join(' — '),
    });
    if (calibrationCertNumber || calibrationDate) {
      timeline.push({
        id: `he-cal-${entry.id}`,
        date: baseDate,
        type: 'calibration',
        title: calibrationCertNumber
          ? `شهادة المعايرة رقم ${calibrationCertNumber}`
          : 'فحص ومعايرة المعدة',
        status: equipStatus,
        performedBy: inspectorName || undefined,
        notes: calibrationExpiryDate ? `تنتهي المعايرة في: ${calibrationExpiryDate}` : undefined,
      });
    }
    if (equipStatus === 'InProgress') {
      timeline.push({
        id: `he-maint-${entry.id}`,
        date: baseDate,
        type: 'maintenance',
        title: 'تحويل المعدة إلى الصيانة',
        status: 'InProgress',
        performedBy: inspectorName || undefined,
        notes: 'تم تحويل حالة المعدة إلى صيانة وإيقاف التشغيل لحين الإصلاح.',
      });
    }
  }

  timeline.sort((a, b) => a.date.localeCompare(b.date));

  return {
    equipmentCode,
    serialNumber,
    companyName,
    inspectorName,
    equipmentType,
    brand,
    model,
    manufacturer,
    operatorLicenseNumber,
    operatorLicenseExpiry,
    calibrationCertNumber,
    calibrationDate,
    calibrationExpiryDate,
    equipStatus,
    equipmentImages,
    operatorPhoto,
    operatorLicenseImages,
    calibrationCertImages,
    checklistImages,
    timeline,
  };
}

function buildSafeHeavyEquipExtraJson(data: HeavyEquipmentExtraData): string {
  const base: Record<string, unknown> = {
    equipmentCode: data.equipmentCode,
    serialNumber: data.serialNumber,
    companyName: data.companyName,
    inspectorName: data.inspectorName,
    equipmentType: data.equipmentType,
    brand: data.brand,
    model: data.model,
    manufacturer: data.manufacturer,
    operatorLicenseNumber: data.operatorLicenseNumber,
    operatorLicenseExpiry: data.operatorLicenseExpiry,
    calibrationCertNumber: data.calibrationCertNumber,
    calibrationDate: data.calibrationDate,
    calibrationExpiryDate: data.calibrationExpiryDate,
    equipStatus: data.equipStatus,
    timeline: data.timeline.slice(-20),
  };
  const tryAttach = (key: string, val: unknown) => {
    const candidate = { ...base, [key]: val };
    if (JSON.stringify(candidate).length <= 3900) {
      base[key] = val;
    }
  };
  if (data.equipmentImages.length > 0) tryAttach('equipmentImages', data.equipmentImages.slice(0, 4));
  if (data.operatorPhoto) tryAttach('operatorPhoto', data.operatorPhoto);
  if (data.operatorLicenseImages.length > 0) {
    tryAttach('operatorLicenseImages', data.operatorLicenseImages.slice(0, 2));
  }
  if (data.calibrationCertImages.length > 0) {
    tryAttach('calibrationCertImages', data.calibrationCertImages.slice(0, 4));
  }
  if (data.checklistImages.length > 0) tryAttach('checklistImages', data.checklistImages.slice(0, 4));
  return JSON.stringify(base);
}

const POWER_TOOL_TYPES = [
  'صاروخ تقطيع',
  'هيلتي تكسير وتخريم',
  'شنيور كهربائي',
  'منشار كهربائي',
  'دريل شحن',
  'ماكينة لحام',
  'صاروخ جلخ',
  'كمبريسور هواء',
] as const;

const POWER_TOOL_MAINTENANCE_REASONS = [
  'عطل في المحرك',
  'تغيير شربون',
  'تلف الكابل أو الفيشة',
  'مشكلة في مفتاح التشغيل',
  'صيانة دورية',
  'تلف الواقي / المقبض',
] as const;

type PowerToolStatus = 'Pass' | 'Fail' | 'InProgress';
type PowerToolTimelineEventType = 'entry' | 'inspection' | 'maintenance';

interface PowerToolTimelineEvent {
  id: string;
  date: string;
  type: PowerToolTimelineEventType;
  title: string;
  status?: PowerToolStatus;
  maintenanceReason?: string;
  partReplaced?: string;
  performedBy?: string;
  notes?: string;
}

const POWER_TOOL_TIMELINE_LABELS: Record<PowerToolTimelineEventType, string> = {
  entry: 'دخول الموقع',
  inspection: 'فحص دوري',
  maintenance: 'صيانة / تغيير قطع',
};

interface PowerToolExtraData {
  toolCode: string;
  serialNumber: string;
  companyName: string;
  toolType: string;
  inspectorName: string;
  toolStatus: PowerToolStatus;
  maintenanceReason: string;
  toolImages: string[];
  checklistImages: string[];
  timeline: PowerToolTimelineEvent[];
}

const LOCAL_POWER_TOOLS_MEDIA_KEY = 'rmed_power_tools_media_v1';

function normalizePowerToolStatus(raw?: unknown): PowerToolStatus {
  const s = String(raw || '').trim();
  const low = s.toLowerCase();
  if (s === 'Fail' || low === 'fail' || s.includes('مرفوض')) return 'Fail';
  if (
    s === 'InProgress' ||
    low === 'inprogress' ||
    low === 'maintenance' ||
    s.includes('صيانة')
  ) {
    return 'InProgress';
  }
  return 'Pass';
}

function readLocalPowerToolMediaMap(): Record<string, Partial<PowerToolExtraData>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_POWER_TOOLS_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, Partial<PowerToolExtraData>>)
      : {};
  } catch {
    return {};
  }
}

function readLocalPowerToolMedia(keys: string[]): Partial<PowerToolExtraData> {
  const map = readLocalPowerToolMediaMap();
  for (const k of keys) {
    const clean = k.trim();
    if (clean && map[clean]) return map[clean];
  }
  return {};
}

function writeLocalPowerToolMedia(keys: string[], data: PowerToolExtraData): void {
  try {
    const map = readLocalPowerToolMediaMap();
    const compact: Partial<PowerToolExtraData> = {
      toolCode: data.toolCode,
      serialNumber: data.serialNumber,
      companyName: data.companyName,
      toolType: data.toolType,
      inspectorName: data.inspectorName,
      toolStatus: data.toolStatus,
      maintenanceReason: data.maintenanceReason,
      toolImages: data.toolImages.slice(0, 6),
      checklistImages: data.checklistImages.slice(0, 6),
      timeline: data.timeline.slice(-25),
    };
    const validKeys = keys.map((k) => k.trim()).filter(Boolean);
    for (const k of validKeys) {
      map[k] = compact;
    }
    const entries = Object.entries(map);
    if (entries.length > 80) {
      const trimmed = Object.fromEntries(entries.slice(entries.length - 80));
      window.localStorage.setItem(LOCAL_POWER_TOOLS_MEDIA_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(LOCAL_POWER_TOOLS_MEDIA_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota overflow safely
  }
}

function extractPowerToolData(entry: PortalEntry): PowerToolExtraData {
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  const dyn = entry as PortalEntry & Record<string, unknown>;
  const local = readLocalPowerToolMedia([
    entry.id,
    entry.reference || '',
    entry.itemCode || '',
    entry.serial || '',
  ]);

  const collect = (candidates: unknown[], cap: number): string[] => {
    const out: string[] = [];
    for (const arr of candidates) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (isValidImageUrl(item) && !out.includes(item.trim())) {
          out.push(item.trim());
        }
      }
    }
    return out.slice(0, cap);
  };

  const toolCode = String(
    local.toolCode ||
      parsed.toolCode ||
      dyn.toolCode ||
      entry.reference ||
      entry.itemCode ||
      `#PT-${entry.id.slice(-4).toUpperCase()}`,
  ).trim();

  const serialNumber = String(
    local.serialNumber ||
      parsed.serialNumber ||
      dyn.serialNumber ||
      entry.serial ||
      '',
  ).trim();

  const companyName = String(
    local.companyName ||
      parsed.companyName ||
      dyn.companyName ||
      entry.contractor ||
      '',
  ).trim();

  const toolType = String(
    local.toolType ||
      parsed.toolType ||
      dyn.toolType ||
      entry.subType ||
      entry.title ||
      POWER_TOOL_TYPES[0],
  ).trim();

  const inspectorName = String(
    local.inspectorName ||
      parsed.inspectorName ||
      dyn.inspectorName ||
      entry.owner ||
      '',
  ).trim();

  const toolStatus = normalizePowerToolStatus(
    local.toolStatus || parsed.toolStatus || parsed.status || entry.status,
  );

  const maintenanceReason = String(
    local.maintenanceReason ||
      parsed.maintenanceReason ||
      dyn.maintenanceReason ||
      (toolStatus === 'InProgress' ? entry.notes : '') ||
      '',
  ).trim();

  const toolImages = collect(
    [local.toolImages, parsed.toolImages, dyn.toolImages, parsed.images, dyn.images],
    6,
  );

  const checklistImages = collect(
    [local.checklistImages, parsed.checklistImages, dyn.checklistImages],
    6,
  );

  const rawTimeline =
    (Array.isArray(local.timeline) && local.timeline.length > 0
      ? local.timeline
      : Array.isArray(parsed.timeline)
        ? parsed.timeline
        : []) as unknown[];

  const timeline: PowerToolTimelineEvent[] = [];
  for (let i = 0; i < rawTimeline.length; i += 1) {
    const item = rawTimeline[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const evType = String(obj.type || 'inspection') as PowerToolTimelineEventType;
    const validType: PowerToolTimelineEventType =
      evType === 'entry' || evType === 'maintenance' ? evType : 'inspection';
    const evDate = String(obj.date || entry.date || getTodayIso()).slice(0, 10);
    const evTitle = String(obj.title || POWER_TOOL_TIMELINE_LABELS[validType]).trim();
    timeline.push({
      id: String(obj.id || `pt-ev-${i}-${evDate}`),
      date: evDate,
      type: validType,
      title: evTitle,
      status: obj.status ? normalizePowerToolStatus(obj.status) : undefined,
      maintenanceReason: obj.maintenanceReason ? String(obj.maintenanceReason).trim() : undefined,
      partReplaced: obj.partReplaced ? String(obj.partReplaced).trim() : undefined,
      performedBy: obj.performedBy ? String(obj.performedBy).trim() : undefined,
      notes: obj.notes ? String(obj.notes).trim() : undefined,
    });
  }

  if (timeline.length === 0) {
    const baseDate = entry.date || getTodayIso();
    timeline.push({
      id: `pt-entry-${entry.id}`,
      date: baseDate,
      type: 'entry',
      title: 'دخول الأداة الكهربائية إلى الموقع',
      status: toolStatus,
      performedBy: inspectorName || undefined,
      notes: [
        toolType,
        companyName ? `الشركة: ${companyName}` : '',
        serialNumber ? `سيريال: ${serialNumber}` : '',
      ]
        .filter(Boolean)
        .join(' — '),
    });
    timeline.push(
      toolStatus === 'InProgress'
        ? {
            id: `pt-maint-${entry.id}`,
            date: baseDate,
            type: 'maintenance',
            title: maintenanceReason
              ? `تحويل الأداة إلى تحت الصيانة — ${maintenanceReason}`
              : 'تحويل الأداة إلى تحت الصيانة',
            status: 'InProgress',
            maintenanceReason: maintenanceReason || undefined,
            performedBy: inspectorName || undefined,
            notes: maintenanceReason
              ? `سبب الصيانة: ${maintenanceReason}`
              : 'الأداة قيد الصيانة وإيقاف التشغيل لحين الإصلاح وإعادة الفحص.',
          }
        : {
            id: `pt-check-${entry.id}`,
            date: baseDate,
            type: 'inspection',
            title: 'الفحص الدوري المسجّل للأداة',
            status: toolStatus,
            performedBy: inspectorName || undefined,
            notes:
              toolStatus === 'Fail'
                ? 'نتيجة الفحص: مرفوض — يُمنع استخدام الأداة بالموقع'
                : 'نتيجة الفحص: مقبول — الأداة صالحة وآمنة للتشغيل',
          },
    );
  }

  timeline.sort((a, b) => a.date.localeCompare(b.date));

  return {
    toolCode,
    serialNumber,
    companyName,
    toolType,
    inspectorName,
    toolStatus,
    maintenanceReason,
    toolImages,
    checklistImages,
    timeline,
  };
}

function buildSafePowerToolExtraJson(data: PowerToolExtraData): string {
  const base: Record<string, unknown> = {
    toolCode: data.toolCode,
    serialNumber: data.serialNumber,
    companyName: data.companyName,
    toolType: data.toolType,
    inspectorName: data.inspectorName,
    toolStatus: data.toolStatus,
    maintenanceReason: data.maintenanceReason,
    timeline: data.timeline.slice(-20),
  };
  const tryAttach = (key: string, val: unknown) => {
    const candidate = { ...base, [key]: val };
    if (JSON.stringify(candidate).length <= 3900) {
      base[key] = val;
    }
  };
  if (data.toolImages.length > 0) tryAttach('toolImages', data.toolImages.slice(0, 4));
  if (data.checklistImages.length > 0) tryAttach('checklistImages', data.checklistImages.slice(0, 4));
  return JSON.stringify(base);
}

const FIRST_AID_INJURY_TYPES = [
  'جرح',
  'حرق',
  'سقوط',
  'إصابة عين',
  'إصابة رأس',
  'التواء',
  'أخرى',
] as const;

const FIRST_AID_CLINIC_ACTIONS = [
  'علاج في العيادة',
  'إرسال إلى المستشفى',
  'راحة مع المتابعة',
] as const;

interface FirstAidExtraData {
  injuredName: string;
  workerCode: string;
  jobTitle: string;
  companyName: string;
  injuryTime: string;
  injuryType: string;
  injuredBodyPart: string;
  actionTaken: string;
  firstAiderName: string;
  dispensedMedId: string;
  dispensedMedication: string;
  dispensedQty: number;
  dispensedUnit: string;
  incidentDescription: string;
}

const LOCAL_FIRST_AID_KEY = 'rmed_first_aid_records_v1';
const LOCAL_CLINIC_STOCK_ADJUST_KEY = 'rmed_clinic_stock_adjust_v1';

function nowDateTimeLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatFirstAidDateTime(val?: string): string {
  const clean = String(val || '').trim();
  if (!clean) return '—';
  if (clean.includes('T')) {
    const [dPart, tPart] = clean.split('T');
    return `${dPart} · ${(tPart || '').slice(0, 5)}`;
  }
  return clean;
}

function readLocalFirstAidMap(): Record<string, Partial<FirstAidExtraData>> {
  try {
    const raw = window.localStorage.getItem(LOCAL_FIRST_AID_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, Partial<FirstAidExtraData>>)
      : {};
  } catch {
    return {};
  }
}

function readLocalFirstAidData(keys: string[]): Partial<FirstAidExtraData> {
  const map = readLocalFirstAidMap();
  for (const k of keys) {
    const clean = k.trim();
    if (clean && map[clean]) return map[clean];
  }
  return {};
}

function writeLocalFirstAidData(keys: string[], data: FirstAidExtraData): void {
  try {
    const map = readLocalFirstAidMap();
    const validKeys = keys.map((k) => k.trim()).filter(Boolean);
    for (const k of validKeys) {
      map[k] = { ...data };
    }
    const entries = Object.entries(map);
    if (entries.length > 120) {
      const trimmed = Object.fromEntries(entries.slice(entries.length - 120));
      window.localStorage.setItem(LOCAL_FIRST_AID_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(LOCAL_FIRST_AID_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota errors safely
  }
}

function readLocalClinicStockAdjustments(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(LOCAL_CLINIC_STOCK_ADJUST_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function applyLocalClinicStockDeduction(medId: string, medName: string, deductQty: number): void {
  if (deductQty <= 0) return;
  const cleanId = medId.trim();
  const cleanName = medName.trim();
  if (!cleanId && !cleanName) return;

  try {
    const adjMap = readLocalClinicStockAdjustments();
    const key = cleanId || `name:${cleanName.toLowerCase()}`;
    adjMap[key] = (Number(adjMap[key]) || 0) + deductQty;
    window.localStorage.setItem(LOCAL_CLINIC_STOCK_ADJUST_KEY, JSON.stringify(adjMap));
  } catch {
    // Ignore storage restriction
  }

  // Also reflect deduction immediately inside existing 30-min snapshot cache (0 extra reads)
  const updateSnapshotStorage = (storage: Storage | undefined, storageKey: string, rootProp: 'value' | 'data') => {
    try {
      if (!storage) return;
      const raw = storage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const container = parsed?.[rootProp] as { inventoryItems?: InventoryItem[] } | undefined;
      if (!container || !Array.isArray(container.inventoryItems)) return;
      let changed = false;
      container.inventoryItems = container.inventoryItems.map((it) => {
        if (it.scope !== 'clinic') return it;
        const matches =
          (cleanId && it.id === cleanId) ||
          (cleanName && it.name.trim().toLowerCase() === cleanName.toLowerCase());
        if (!matches) return it;
        changed = true;
        return { ...it, qty: Math.max(0, (Number(it.qty) || 0) - deductQty) };
      });
      if (changed) {
        storage.setItem(storageKey, JSON.stringify(parsed));
      }
    } catch {
      // Ignore storage write issue
    }
  };

  if (typeof sessionStorage !== 'undefined') {
    updateSnapshotStorage(sessionStorage, 'rmed_ro_cache_v2:dashboard:initialSnapshot:v3', 'value');
  }
  if (typeof localStorage !== 'undefined') {
    updateSnapshotStorage(localStorage, 'rmed_ro_cache_v2:dashboard:initialSnapshot:v3', 'value');
    updateSnapshotStorage(localStorage, 'rmed:cache:dashboard:initialSnapshot:v3', 'data');
  }
}

function loadCachedClinicInventoryItems(entries: PortalEntry[]): InventoryItem[] {
  const byId = new Map<string, InventoryItem>();
  const readSnapItems = (raw: string | null, rootProp: 'value' | 'data') => {
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const container = parsed?.[rootProp] as { inventoryItems?: InventoryItem[] } | undefined;
      const items = container?.inventoryItems;
      if (!Array.isArray(items)) return;
      for (const it of items) {
        if (!it || it.scope !== 'clinic') continue;
        if (!byId.has(it.id)) {
          byId.set(it.id, { ...it, qty: Math.max(0, Number(it.qty) || 0) });
        }
      }
    } catch {
      // Ignore malformed cache
    }
  };

  try {
    if (typeof sessionStorage !== 'undefined') {
      readSnapItems(sessionStorage.getItem('rmed_ro_cache_v2:dashboard:initialSnapshot:v3'), 'value');
    }
    if (typeof localStorage !== 'undefined') {
      readSnapItems(localStorage.getItem('rmed_ro_cache_v2:dashboard:initialSnapshot:v3'), 'value');
      readSnapItems(localStorage.getItem('rmed:cache:dashboard:initialSnapshot:v3'), 'data');
    }
  } catch {
    // Ignore storage read failure
  }

  // Fallback/Merge: derive net balances from clinic log entries when snapshot inventoryItems has none
  if (byId.size === 0) {
    const derived = new Map<string, InventoryItem>();
    for (const e of entries) {
      if (e.module !== 'clinic') continue;
      const rawTitle = (e.title || '').trim();
      const cleanedName = rawTitle
        .replace(/^وارد:\s*/i, '')
        .replace(/^صرف دواء:\s*/i, '')
        .trim();
      if (!cleanedName) continue;
      const key = cleanedName.toLowerCase();
      const isInbound =
        e.txType === 'inbound' || rawTitle.startsWith('وارد:');
      const delta = isInbound ? Math.max(0, Number(e.quantity) || 0) : -Math.max(0, Number(e.quantity) || 0);
      const existing = derived.get(key);
      if (existing) {
        existing.qty = Math.max(0, existing.qty + delta);
      } else {
        derived.set(key, {
          id: `clinic-log-${encodeURIComponent(key)}`,
          scope: 'clinic',
          name: cleanedName,
          category: e.subType || 'أدوية العيادة',
          unit: e.subType || 'وحدة',
          qty: Math.max(0, delta),
          minStock: 5,
          expiryDate: e.calExpiry || undefined,
          lastSupplier: e.contractor || undefined,
          lastInboundDate: e.date || undefined,
          createdBy: e.createdBy || '',
        });
      }
    }
    const adj = readLocalClinicStockAdjustments();
    for (const item of derived.values()) {
      const deducted = Number(adj[item.id] || adj[`name:${item.name.toLowerCase()}`] || 0);
      item.qty = Math.max(0, item.qty - deducted);
      byId.set(item.id, item);
    }
  }

  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

function extractFirstAidData(entry: PortalEntry): FirstAidExtraData {
  const parsed = safeParseJson<Record<string, unknown>>(entry.extraJson, {});
  const dyn = entry as PortalEntry & Record<string, unknown>;
  const local = readLocalFirstAidData([entry.id, entry.workerCode || '', entry.reference || '']);

  const injuredName = String(
    local.injuredName ||
      parsed.injuredName ||
      dyn.injuredName ||
      entry.workerName ||
      '',
  ).trim();

  const workerCode = String(
    local.workerCode ||
      parsed.workerCode ||
      dyn.workerCode ||
      entry.workerCode ||
      entry.reference ||
      '',
  ).trim();

  const jobTitle = String(
    local.jobTitle ||
      parsed.jobTitle ||
      dyn.jobTitle ||
      entry.classification ||
      '',
  ).trim();

  const companyName = String(
    local.companyName ||
      parsed.companyName ||
      dyn.companyName ||
      entry.contractor ||
      '',
  ).trim();

  const injuryTime = String(
    local.injuryTime ||
      parsed.injuryTime ||
      dyn.injuryTime ||
      entry.date ||
      '',
  ).trim();

  const injuryType = String(
    local.injuryType ||
      parsed.injuryType ||
      dyn.injuryType ||
      entry.injuryNature ||
      FIRST_AID_INJURY_TYPES[0],
  ).trim();

  const injuredBodyPart = String(
    local.injuredBodyPart ||
      parsed.injuredBodyPart ||
      dyn.injuredBodyPart ||
      entry.bodyPart ||
      '',
  ).trim();

  const rawAction = String(
    local.actionTaken ||
      parsed.actionTaken ||
      dyn.actionTaken ||
      entry.subType ||
      FIRST_AID_CLINIC_ACTIONS[0],
  ).trim();
  const actionTaken = rawAction.includes('مستشفى') || rawAction.toLowerCase().includes('hospital')
    ? 'إرسال إلى المستشفى'
    : rawAction.includes('راحة') || rawAction.toLowerCase().includes('rest')
      ? 'راحة مع المتابعة'
      : rawAction.includes('عيادة') || rawAction.includes('موقع') || rawAction.toLowerCase().includes('site')
        ? 'علاج في العيادة'
        : rawAction || FIRST_AID_CLINIC_ACTIONS[0];

  const firstAiderName = String(
    local.firstAiderName ||
      parsed.firstAiderName ||
      dyn.firstAiderName ||
      entry.owner ||
      '',
  ).trim();

  const dispensedMedId = String(
    local.dispensedMedId ||
      parsed.dispensedMedId ||
      dyn.dispensedMedId ||
      '',
  ).trim();

  const dispensedMedication = String(
    local.dispensedMedication ||
      parsed.dispensedMedication ||
      dyn.dispensedMedication ||
      '',
  ).trim();

  const rawDispQty =
    local.dispensedQty ?? parsed.dispensedQty ?? dyn.dispensedQty ?? (dispensedMedication ? entry.quantity : 0);
  const dispensedQty = Math.max(0, Math.round(Number(rawDispQty) || 0));

  const dispensedUnit = String(
    local.dispensedUnit ||
      parsed.dispensedUnit ||
      dyn.dispensedUnit ||
      '',
  ).trim();

  const incidentDescription = String(
    local.incidentDescription ||
      parsed.incidentDescription ||
      dyn.incidentDescription ||
      entry.notes ||
      entry.title ||
      '',
  ).trim();

  return {
    injuredName,
    workerCode,
    jobTitle,
    companyName,
    injuryTime,
    injuryType,
    injuredBodyPart,
    actionTaken,
    firstAiderName,
    dispensedMedId,
    dispensedMedication,
    dispensedQty,
    dispensedUnit,
    incidentDescription,
  };
}

function buildSafeFirstAidExtraJson(data: FirstAidExtraData): string {
  return JSON.stringify({
    injuredName: data.injuredName,
    workerCode: data.workerCode,
    jobTitle: data.jobTitle,
    companyName: data.companyName,
    injuryTime: data.injuryTime,
    injuryType: data.injuryType,
    injuredBodyPart: data.injuredBodyPart,
    actionTaken: data.actionTaken,
    firstAiderName: data.firstAiderName,
    dispensedMedId: data.dispensedMedId,
    dispensedMedication: data.dispensedMedication,
    dispensedQty: data.dispensedQty,
    dispensedUnit: data.dispensedUnit,
    incidentDescription: data.incidentDescription.slice(0, 1200),
  }).slice(0, 3900);
}

function normalizeArabicLookup(text?: string): string {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

function earliestIsoDate(a?: string, b?: string): string {
  const list = [a, b].filter((x): x is string => Boolean(x && /^\d{4}-\d{2}-\d{2}$/.test(x)));
  if (list.length === 0) return '';
  return list.sort()[0];
}

async function compressImageToDataUrl(file: File, maxDim = 640, quality = 0.55): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذّر قراءة ملف الصورة.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ملف الصورة غير صالح.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('تعذّر ضغط الصورة في المتصفح.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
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
  const isViolations = moduleId === 'contractor_violation';
  const isVehicles = moduleId === 'vehicles';
  const isStoreInspection = moduleId === 'store_inspection';
  const isFireExtinguisher = moduleId === 'fire_extinguishers';
  const isElectricPanel = moduleId === 'electric_panels';
  const isSafetyHarness = moduleId === 'safety_harness';
  const isLiftingAcc = moduleId === 'lifting_accessories';
  const isLiftingEquip = moduleId === 'lifting_equipment';
  const isHeavyEquip = moduleId === 'heavy_equipment';
  const isPowerTool = moduleId === 'power_tools';
  const isFirstAid = moduleId === 'first_aid';
  const isDarkGlass =
    isViolations ||
    isVehicles ||
    isStoreInspection ||
    isFireExtinguisher ||
    isElectricPanel ||
    isSafetyHarness ||
    isLiftingAcc ||
    isLiftingEquip ||
    isHeavyEquip ||
    isPowerTool ||
    isFirstAid;

  const [localSearch, setLocalSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PortalEntryStatus>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PortalEntry | null>(null);
  const [printingNcw, setPrintingNcw] = useState<PortalEntry | null>(null);
  const [qrScaffold, setQrScaffold] = useState<PortalEntry | null>(null);
  const [qrVehicleEntry, setQrVehicleEntry] = useState<PortalEntry | null>(null);
  const [viewingStoreEntry, setViewingStoreEntry] = useState<PortalEntry | null>(null);
  const [viewingFireEntry, setViewingFireEntry] = useState<PortalEntry | null>(null);
  const [viewingElectricEntry, setViewingElectricEntry] = useState<PortalEntry | null>(null);
  const [viewingHarnessEntry, setViewingHarnessEntry] = useState<PortalEntry | null>(null);
  const [viewingLiftingAccEntry, setViewingLiftingAccEntry] = useState<PortalEntry | null>(null);
  const [viewingLiftingEquipEntry, setViewingLiftingEquipEntry] = useState<PortalEntry | null>(null);
  const [viewingHeavyEquipEntry, setViewingHeavyEquipEntry] = useState<PortalEntry | null>(null);
  const [viewingPowerToolEntry, setViewingPowerToolEntry] = useState<PortalEntry | null>(null);
  const [viewingFirstAidEntry, setViewingFirstAidEntry] = useState<PortalEntry | null>(null);
  const [fireLocalVersion, setFireLocalVersion] = useState(0);
  const [electricLocalVersion, setElectricLocalVersion] = useState(0);
  const [harnessLocalVersion, setHarnessLocalVersion] = useState(0);
  const [liftingAccLocalVersion, setLiftingAccLocalVersion] = useState(0);
  const [liftingEquipLocalVersion, setLiftingEquipLocalVersion] = useState(0);
  const [heavyEquipLocalVersion, setHeavyEquipLocalVersion] = useState(0);
  const [powerToolLocalVersion, setPowerToolLocalVersion] = useState(0);
  const [firstAidLocalVersion, setFirstAidLocalVersion] = useState(0);
  const [firstAidData, setFirstAidData] = useState<FirstAidExtraData>({
    injuredName: '',
    workerCode: '',
    jobTitle: '',
    companyName: '',
    injuryTime: nowDateTimeLocal(),
    injuryType: FIRST_AID_INJURY_TYPES[0],
    injuredBodyPart: '',
    actionTaken: FIRST_AID_CLINIC_ACTIONS[0],
    firstAiderName: '',
    dispensedMedId: '',
    dispensedMedication: '',
    dispensedQty: 1,
    dispensedUnit: '',
    incidentDescription: '',
  });
  const [liftingAccAudioMuted, setLiftingAccAudioMuted] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(LIFTING_ACC_AUDIO_MUTED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cachedRecords, setCachedRecords] = useState<HseRecord[]>([]);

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
  const [violationImages, setViolationImages] = useState<string[]>([]);
  const [isDraggingImg, setIsDraggingImg] = useState(false);
  const [compressingImgs, setCompressingImgs] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    images: string[];
    labels?: string[];
    index: number;
    title: string;
    refCode?: string;
  } | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const checklistInputRef = useRef<HTMLInputElement | null>(null);
  const storeWarehouseInputRef = useRef<HTMLInputElement | null>(null);
  const storeChecklistInputRef = useRef<HTMLInputElement | null>(null);
  const fireExtInputRef = useRef<HTMLInputElement | null>(null);
  const fireChecklistInputRef = useRef<HTMLInputElement | null>(null);
  const electricPanelInputRef = useRef<HTMLInputElement | null>(null);
  const electricChecklistInputRef = useRef<HTMLInputElement | null>(null);
  const harnessImgInputRef = useRef<HTMLInputElement | null>(null);
  const harnessChecklistInputRef = useRef<HTMLInputElement | null>(null);
  const liftingToolImgInputRef = useRef<HTMLInputElement | null>(null);
  const liftingChecklistInputRef = useRef<HTMLInputElement | null>(null);
  const liftingEquipImgInputRef = useRef<HTMLInputElement | null>(null);
  const liftingOpPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const liftingOpLicInputRef = useRef<HTMLInputElement | null>(null);
  const liftingCalCertInputRef = useRef<HTMLInputElement | null>(null);
  const liftingEquipChkInputRef = useRef<HTMLInputElement | null>(null);
  const heavyEquipImgInputRef = useRef<HTMLInputElement | null>(null);
  const heavyOpPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const heavyOpLicInputRef = useRef<HTMLInputElement | null>(null);
  const heavyCalCertInputRef = useRef<HTMLInputElement | null>(null);
  const heavyEquipChkInputRef = useRef<HTMLInputElement | null>(null);
  const powerToolImgInputRef = useRef<HTMLInputElement | null>(null);
  const powerToolChkInputRef = useRef<HTMLInputElement | null>(null);
  const liftingAccAlertPlayedKeyRef = useRef<string>('');
  const vehicleQrWrapRef = useRef<HTMLDivElement | null>(null);
  const fireQrWrapRef = useRef<HTMLDivElement | null>(null);
  const harnessQrWrapRef = useRef<HTMLDivElement | null>(null);
  const liftingEquipQrWrapRef = useRef<HTMLDivElement | null>(null);
  const heavyEquipQrWrapRef = useRef<HTMLDivElement | null>(null);
  const powerToolQrWrapRef = useRef<HTMLDivElement | null>(null);
  const [newMomDesc, setNewMomDesc] = useState('');
  const [newMomResp, setNewMomResp] = useState('');
  const [newMomComp, setNewMomComp] = useState('');
  const [newMomDue, setNewMomDue] = useState(addDaysIso(getTodayIso(), 7));

  // Power Tools Inspection Dedicated State (In-Place)
  const [powerToolData, setPowerToolData] = useState<PowerToolExtraData>({
    toolCode: '',
    serialNumber: '',
    companyName: '',
    toolType: POWER_TOOL_TYPES[0],
    inspectorName: '',
    toolStatus: 'Pass',
    maintenanceReason: '',
    toolImages: [],
    checklistImages: [],
    timeline: [],
  });
  const [isDraggingPowerTool, setIsDraggingPowerTool] = useState(false);
  const [isDraggingPowerChk, setIsDraggingPowerChk] = useState(false);
  const [newPtTimelineType, setNewPtTimelineType] =
    useState<PowerToolTimelineEventType>('inspection');
  const [newPtTimelineDate, setNewPtTimelineDate] = useState<string>(getTodayIso());
  const [newPtTimelineStatus, setNewPtTimelineStatus] = useState<PowerToolStatus>('Pass');
  const [newPtTimelineReason, setNewPtTimelineReason] = useState<string>('');
  const [newPtTimelinePart, setNewPtTimelinePart] = useState<string>('');
  const [newPtTimelineTitle, setNewPtTimelineTitle] = useState<string>('');
  const [newPtTimelineBy, setNewPtTimelineBy] = useState<string>('');
  const [newPtTimelineNotes, setNewPtTimelineNotes] = useState<string>('');
  const [savingPtTimeline, setSavingPtTimeline] = useState(false);
  const [ptTimelineMsg, setPtTimelineMsg] = useState<string | null>(null);

  // Heavy Equipment Inspection Dedicated State (In-Place)
  const [heavyEquipData, setHeavyEquipData] = useState<HeavyEquipmentExtraData>({
    equipmentCode: '',
    serialNumber: '',
    companyName: '',
    inspectorName: '',
    equipmentType: HEAVY_EQUIP_TYPES[0],
    brand: '',
    model: '',
    manufacturer: '',
    operatorLicenseNumber: '',
    operatorLicenseExpiry: '',
    calibrationCertNumber: '',
    calibrationDate: getTodayIso(),
    calibrationExpiryDate: '',
    equipStatus: 'Pass',
    equipmentImages: [],
    operatorPhoto: '',
    operatorLicenseImages: [],
    calibrationCertImages: [],
    checklistImages: [],
    timeline: [],
  });
  const [isDraggingHeavyImg, setIsDraggingHeavyImg] = useState(false);
  const [isDraggingHeavyLic, setIsDraggingHeavyLic] = useState(false);
  const [isDraggingHeavyCal, setIsDraggingHeavyCal] = useState(false);
  const [isDraggingHeavyChk, setIsDraggingHeavyChk] = useState(false);
  const [newHeavyTimelineType, setNewHeavyTimelineType] =
    useState<HeavyEquipTimelineEventType>('inspection');
  const [newHeavyTimelineDate, setNewHeavyTimelineDate] = useState<string>(getTodayIso());
  const [newHeavyTimelineStatus, setNewHeavyTimelineStatus] = useState<HeavyEquipStatus>('Pass');
  const [newHeavyTimelineTitle, setNewHeavyTimelineTitle] = useState<string>('');
  const [newHeavyTimelineBy, setNewHeavyTimelineBy] = useState<string>('');
  const [newHeavyTimelineNotes, setNewHeavyTimelineNotes] = useState<string>('');
  const [savingHeavyTimeline, setSavingHeavyTimeline] = useState(false);
  const [heavyTimelineMsg, setHeavyTimelineMsg] = useState<string | null>(null);

  // Lifting Equipment Inspection Dedicated State (In-Place)
  const [liftingEquipData, setLiftingEquipData] = useState<LiftingEquipmentExtraData>({
    equipmentCode: '',
    companyName: '',
    inspectorName: '',
    equipmentType: LIFTING_EQUIP_TYPES[0],
    tonnage: '',
    manufacturer: '',
    model: '',
    brand: '',
    operatorLicenseNumber: '',
    operatorLicenseExpiry: '',
    calibrationCertNumber: '',
    calibrationDate: getTodayIso(),
    calibrationExpiryDate: '',
    equipStatus: 'Pass',
    equipmentImages: [],
    operatorPhoto: '',
    operatorLicenseImages: [],
    calibrationCertImages: [],
    checklistImages: [],
    timeline: [],
  });
  const [isDraggingEqImg, setIsDraggingEqImg] = useState(false);
  const [isDraggingEqLic, setIsDraggingEqLic] = useState(false);
  const [isDraggingEqCal, setIsDraggingEqCal] = useState(false);
  const [isDraggingEqChk, setIsDraggingEqChk] = useState(false);
  const [newEqTimelineType, setNewEqTimelineType] =
    useState<LiftingEquipTimelineEventType>('inspection');
  const [newEqTimelineDate, setNewEqTimelineDate] = useState<string>(getTodayIso());
  const [newEqTimelineStatus, setNewEqTimelineStatus] = useState<LiftingEquipStatus>('Pass');
  const [newEqTimelineTitle, setNewEqTimelineTitle] = useState<string>('');
  const [newEqTimelineBy, setNewEqTimelineBy] = useState<string>('');
  const [newEqTimelineNotes, setNewEqTimelineNotes] = useState<string>('');
  const [savingEqTimeline, setSavingEqTimeline] = useState(false);
  const [eqTimelineMsg, setEqTimelineMsg] = useState<string | null>(null);

  // Lifting Accessories Inspection Dedicated State (In-Place)
  const [liftingAccData, setLiftingAccData] = useState<LiftingAccessoryExtraData>({
    toolCode: '',
    inspectorName: '',
    accessoryType: LIFTING_ACCESSORY_TYPES[0],
    serialNumber: '',
    calibrationCertificateNumber: '',
    calibrationDate: getTodayIso(),
    calibrationExpiryDate: '',
    toolImages: [],
    checklistImages: [],
  });
  const [isDraggingLiftingTool, setIsDraggingLiftingTool] = useState(false);
  const [isDraggingLiftingChk, setIsDraggingLiftingChk] = useState(false);

  // Store Inspection Dedicated State (In-Place)
  const [storeData, setStoreData] = useState<StoreInspectionExtraData>({
    storekeeperName: '',
    nextInspectionDate: '',
    warehouseImages: [],
    checklistImages: [],
  });
  const [isDraggingStoreWh, setIsDraggingStoreWh] = useState(false);
  const [isDraggingStoreChk, setIsDraggingStoreChk] = useState(false);
  const [storeWhWarning, setStoreWhWarning] = useState<string | null>(null);
  const [storeChkWarning, setStoreChkWarning] = useState<string | null>(null);

  // Electrical Panels Inspection Dedicated State (In-Place)
  const [electricData, setElectricData] = useState<ElectricPanelExtraData>({
    panelType: 'رئيسية',
    panelImages: [],
    checklistImages: [],
  });
  const [isDraggingElectricPanel, setIsDraggingElectricPanel] = useState(false);
  const [isDraggingElectricChk, setIsDraggingElectricChk] = useState(false);

  // Safety Harness Inspection Dedicated State (In-Place)
  const [harnessData, setHarnessData] = useState<SafetyHarnessExtraData>({
    harnessCode: '',
    company: '',
    inspectionDate: getTodayIso(),
    harnessImages: [],
    checklistImages: [],
    timeline: [],
  });
  const [isDraggingHarnessImg, setIsDraggingHarnessImg] = useState(false);
  const [isDraggingHarnessChk, setIsDraggingHarnessChk] = useState(false);
  const [harnessImgWarning, setHarnessImgWarning] = useState<string | null>(null);
  const [harnessChkWarning, setHarnessChkWarning] = useState<string | null>(null);
  const [newHarnessTimelineType, setNewHarnessTimelineType] =
    useState<HarnessTimelineEventType>('inspection');
  const [newHarnessTimelineDate, setNewHarnessTimelineDate] = useState<string>(getTodayIso());
  const [newHarnessTimelineStatus, setNewHarnessTimelineStatus] = useState<'Pass' | 'Fail'>('Pass');
  const [newHarnessTimelinePart, setNewHarnessTimelinePart] = useState<string>('');
  const [newHarnessTimelineTitle, setNewHarnessTimelineTitle] = useState<string>('');
  const [newHarnessTimelineBy, setNewHarnessTimelineBy] = useState<string>('');
  const [newHarnessTimelineNotes, setNewHarnessTimelineNotes] = useState<string>('');
  const [savingHarnessTimeline, setSavingHarnessTimeline] = useState(false);
  const [harnessTimelineMsg, setHarnessTimelineMsg] = useState<string | null>(null);

  // Fire Extinguishers Dedicated State (In-Place)
  const [fireData, setFireData] = useState<FireExtinguisherExtraData>({
    extinguisherType: FIRE_EXTINGUISHER_TYPES[0],
    size: FIRE_EXTINGUISHER_SIZES[1],
    location: '',
    company: '',
    maintenanceType: '',
    fireStatus: 'Pass',
    extinguisherImages: [],
    checklistImages: [],
    timeline: [],
  });
  const [isDraggingFireExt, setIsDraggingFireExt] = useState(false);
  const [isDraggingFireChk, setIsDraggingFireChk] = useState(false);
  const [fireExtWarning, setFireExtWarning] = useState<string | null>(null);
  const [fireChkWarning, setFireChkWarning] = useState<string | null>(null);
  const [newTimelineType, setNewTimelineType] = useState<FireTimelineEventType>('inspection');
  const [newTimelineDate, setNewTimelineDate] = useState<string>(getTodayIso());
  const [newTimelineStatus, setNewTimelineStatus] = useState<FireEntryStatus>('Pass');
  const [newTimelineMaintenanceType, setNewTimelineMaintenanceType] = useState<string>('');
  const [newTimelineTitle, setNewTimelineTitle] = useState<string>('');
  const [newTimelineBy, setNewTimelineBy] = useState<string>('');
  const [newTimelineNotes, setNewTimelineNotes] = useState<string>('');
  const [savingTimeline, setSavingTimeline] = useState(false);
  const [timelineMsg, setTimelineMsg] = useState<string | null>(null);

  // Vehicle Inspection Dedicated State (In-Place)
  const [vehicleData, setVehicleData] = useState<VehicleExtraData>({
    driverName: '',
    vehicleType: '',
    driverLicenseExpiry: '',
    vehicleLicenseExpiry: '',
    driverPhoto: '',
    driverLicenseFront: '',
    driverLicenseBack: '',
    vehicleLicenseFront: '',
    vehicleLicenseBack: '',
    checklistPhotos: [],
  });
  const [isDraggingChecklist, setIsDraggingChecklist] = useState(false);
  const [checklistWarning, setChecklistWarning] = useState<string | null>(null);

  // Read V3 induction records from existing 30-min cache ONLY (0 extra Firestore reads)
  useEffect(() => {
    if (!isVehicles && !isHeavyEquip && !isFirstAid) return;
    let active = true;
    void loadMigratedDashboardBundle({ includeClinic: true })
      .then((bundle) => {
        if (active && Array.isArray(bundle.records)) {
          setCachedRecords(bundle.records);
        }
      })
      .catch(() => {
        // Ignore gracefully; induction lookup falls back to workers/entries
      });
    return () => {
      active = false;
    };
  }, [isVehicles, isHeavyEquip, isFirstAid]);

  // Reset lightbox zoom when changing slide or opening
  useEffect(() => {
    setLightboxZoom(1);
  }, [lightboxState?.index, lightboxState?.title]);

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
      const fExtra = isFireExtinguisher ? extractFireExtinguisherData(e) : null;
      const eExtra = isElectricPanel ? extractElectricPanelData(e) : null;
      const hExtra = isSafetyHarness ? extractSafetyHarnessData(e) : null;
      const laExtra = isLiftingAcc ? extractLiftingAccData(e) : null;
      const leExtra = isLiftingEquip ? extractLiftingEquipData(e) : null;
      const heExtra = isHeavyEquip ? extractHeavyEquipData(e) : null;
      const ptExtra = isPowerTool ? extractPowerToolData(e) : null;
      const faExtra = isFirstAid ? extractFirstAidData(e) : null;
      if (isFirstAid) {
        // Status field is removed from First Aid; never drop entries on statusFilter
      } else if (isFireExtinguisher && statusFilter !== 'all') {
        const effectiveFireStatus = fExtra?.fireStatus || normalizeFireStatus(e.status);
        if (effectiveFireStatus !== statusFilter) return false;
      } else if (isLiftingEquip && statusFilter !== 'all') {
        const effectiveEquipStatus = leExtra?.equipStatus || normalizeLiftingEquipStatus(e.status);
        if (effectiveEquipStatus !== statusFilter) return false;
      } else if (isHeavyEquip && statusFilter !== 'all') {
        const effectiveHeavyStatus = heExtra?.equipStatus || normalizeHeavyEquipStatus(e.status);
        if (effectiveHeavyStatus !== statusFilter) return false;
      } else if (isPowerTool && statusFilter !== 'all') {
        const effectivePtStatus = ptExtra?.toolStatus || normalizePowerToolStatus(e.status);
        if (effectivePtStatus !== statusFilter) return false;
      } else if (
        (isStoreInspection || isElectricPanel || isSafetyHarness || isLiftingAcc) &&
        statusFilter !== 'all'
      ) {
        const normalizedBinaryStatus: 'Pass' | 'Fail' = e.status === 'Fail' ? 'Fail' : 'Pass';
        if (normalizedBinaryStatus !== statusFilter) return false;
      } else if (statusFilter !== 'all' && e.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const vExtra = isVehicles ? extractVehicleData(e) : null;
      const sExtra = isStoreInspection ? extractStoreInspectionData(e) : null;
      return (
        e.title.toLowerCase().includes(q) ||
        (e.reference || '').toLowerCase().includes(q) ||
        (e.itemCode || '').toLowerCase().includes(q) ||
        (e.serial || '').toLowerCase().includes(q) ||
        (e.location || '').toLowerCase().includes(q) ||
        (e.contractor || '').toLowerCase().includes(q) ||
        (e.owner || '').toLowerCase().includes(q) ||
        (e.operator || '').toLowerCase().includes(q) ||
        (e.subType || '').toLowerCase().includes(q) ||
        (e.workerCode || '').toLowerCase().includes(q) ||
        (e.workerName || '').toLowerCase().includes(q) ||
        (e.date || '').toLowerCase().includes(q) ||
        (vExtra ? `${vExtra.driverName} ${vExtra.vehicleType}`.toLowerCase().includes(q) : false) ||
        (sExtra ? `${sExtra.storekeeperName} ${sExtra.nextInspectionDate}`.toLowerCase().includes(q) : false) ||
        (fExtra
          ? `${fExtra.extinguisherType} ${fExtra.size} ${fExtra.location} ${fExtra.company} ${fExtra.maintenanceType}`
              .toLowerCase()
              .includes(q)
          : false) ||
        (eExtra ? `${eExtra.panelType}`.toLowerCase().includes(q) : false) ||
        (hExtra ? `${hExtra.harnessCode} ${hExtra.company} ${hExtra.inspectionDate}`.toLowerCase().includes(q) : false) ||
        (laExtra
          ? `${laExtra.toolCode} ${laExtra.inspectorName} ${laExtra.accessoryType} ${laExtra.serialNumber} ${laExtra.calibrationCertificateNumber} ${laExtra.calibrationDate} ${laExtra.calibrationExpiryDate}`
              .toLowerCase()
              .includes(q)
          : false) ||
        (leExtra
          ? `${leExtra.equipmentCode} ${leExtra.companyName} ${leExtra.inspectorName} ${leExtra.equipmentType} ${leExtra.tonnage} ${leExtra.manufacturer} ${leExtra.model} ${leExtra.brand} ${leExtra.operatorLicenseNumber} ${leExtra.calibrationCertNumber} ${leExtra.calibrationExpiryDate}`
              .toLowerCase()
              .includes(q)
          : false) ||
        (heExtra
          ? `${heExtra.equipmentCode} ${heExtra.serialNumber} ${heExtra.companyName} ${heExtra.inspectorName} ${heExtra.equipmentType} ${heExtra.manufacturer} ${heExtra.model} ${heExtra.brand} ${heExtra.operatorLicenseNumber} ${heExtra.calibrationCertNumber} ${heExtra.calibrationExpiryDate}`
              .toLowerCase()
              .includes(q)
          : false) ||
        (ptExtra
          ? `${ptExtra.toolCode} ${ptExtra.serialNumber} ${ptExtra.companyName} ${ptExtra.toolType} ${ptExtra.inspectorName} ${ptExtra.maintenanceReason}`
              .toLowerCase()
              .includes(q)
          : false) ||
        (faExtra
          ? `${faExtra.injuredName} ${faExtra.workerCode} ${faExtra.jobTitle} ${faExtra.companyName} ${faExtra.injuryTime} ${faExtra.injuryType} ${faExtra.injuredBodyPart} ${faExtra.actionTaken} ${faExtra.firstAiderName} ${faExtra.dispensedMedication} ${faExtra.incidentDescription}`
              .toLowerCase()
              .includes(q)
          : false)
      );
    });
  }, [
    moduleEntries,
    statusFilter,
    localSearch,
    globalSearch,
    isVehicles,
    isStoreInspection,
    isFireExtinguisher,
    isElectricPanel,
    isSafetyHarness,
    isLiftingAcc,
    isLiftingEquip,
    isHeavyEquip,
    isPowerTool,
    isFirstAid,
    fireLocalVersion,
    electricLocalVersion,
    harnessLocalVersion,
    liftingAccLocalVersion,
    liftingEquipLocalVersion,
    heavyEquipLocalVersion,
    powerToolLocalVersion,
    firstAidLocalVersion,
  ]);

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

  // Cached Induction lookup index (uses 30-min cached V3 records + workers + entries)
  const inductionIndex = useMemo(() => {
    const codes = new Set<string>();
    const names = new Set<string>();
    const detailByKey = new Map<string, string>();

    const register = (code?: string, name?: string, detail?: string) => {
      const c = String(code || '').trim().toLowerCase();
      const n = normalizeArabicLookup(name);
      if (c && c !== 'site') {
        codes.add(c);
        if (detail && !detailByKey.has(`c:${c}`)) detailByKey.set(`c:${c}`, detail);
      }
      if (n && n.length >= 2) {
        names.add(n);
        if (detail && !detailByKey.has(`n:${n}`)) detailByKey.set(`n:${n}`, detail);
      }
    };

    for (const r of cachedRecords) {
      if (r.kind !== 'training') continue;
      const isInduction =
        r.id.startsWith('mig-induction-') ||
        r.title.toLowerCase().includes('induction') ||
        r.title.includes('توعية');
      if (isInduction || r.workerCode || r.workerName) {
        const label = `${r.title}${r.date ? ` · ${r.date}` : ''}`;
        register(r.workerCode, r.workerName, label);
      }
    }

    for (const e of entries) {
      if (e.module === 'induction') {
        const label = `${e.title}${e.date ? ` · ${e.date}` : ''}`;
        register(e.workerCode, e.workerName || e.operator, label);
        if (e.operator) register(e.operator, e.operator, label);
        if (e.reference) register(e.reference, e.workerName || e.operator, label);
      }
    }

    for (const w of workers) {
      if ((w.trainingCount || 0) > 0) {
        register(w.code, w.name, `مسجل بسجل تدريب العامل (${w.trainingCount})`);
        if (w.nameEn) register(w.code, w.nameEn, `مسجل بسجل تدريب العامل (${w.trainingCount})`);
      }
    }

    return { codes, names, detailByKey };
  }, [cachedRecords, entries, workers]);

  const checkDriverInduction = (
    driverName?: string,
    workerCode?: string,
  ): { checked: boolean; attended: boolean; detail?: string } => {
    const cleanCode = String(workerCode || '').trim().toLowerCase();
    const cleanName = normalizeArabicLookup(driverName);
    if (!cleanCode && !cleanName) {
      return { checked: false, attended: false };
    }
    if (cleanCode && inductionIndex.codes.has(cleanCode)) {
      return {
        checked: true,
        attended: true,
        detail: inductionIndex.detailByKey.get(`c:${cleanCode}`),
      };
    }
    if (cleanName) {
      if (inductionIndex.names.has(cleanName)) {
        return {
          checked: true,
          attended: true,
          detail: inductionIndex.detailByKey.get(`n:${cleanName}`),
        };
      }
      // Partial token match when full name matches stored induction workerName
      for (const n of inductionIndex.names) {
        if (n.length >= 4 && cleanName.length >= 4 && (n.includes(cleanName) || cleanName.includes(n))) {
          return {
            checked: true,
            attended: true,
            detail: inductionIndex.detailByKey.get(`n:${n}`),
          };
        }
      }
    }
    return { checked: true, attended: false };
  };

  const lookupFirstAidWorkerAndInduction = (
    nameQuery?: string,
    codeQuery?: string,
  ): {
    checked: boolean;
    attended: boolean;
    matchedWorker?: Worker;
    detail?: string;
    autoCode?: string;
    autoJob?: string;
    autoCompany?: string;
  } => {
    const rawCode = String(codeQuery || '').trim();
    const rawName = String(nameQuery || '').trim();
    const cleanCode = rawCode.toLowerCase();
    const cleanName = normalizeArabicLookup(rawName);
    // Treat rawName as potential code when searching in the single "اسم المصاب" search box
    const maybeCodeFromName = rawName.toLowerCase();

    if (!cleanCode && !cleanName) {
      return { checked: false, attended: false };
    }

    const matchedWorker = workers.find((w) => {
      const wCode = String(w.code || '').trim().toLowerCase();
      const wName = normalizeArabicLookup(w.name);
      const wNameEn = normalizeArabicLookup(w.nameEn);
      if (cleanCode && wCode === cleanCode) return true;
      if (maybeCodeFromName && wCode === maybeCodeFromName) return true;
      if (cleanName && (wName === cleanName || (wNameEn && wNameEn === cleanName))) return true;
      return false;
    });

    const effectiveCode = matchedWorker?.code || rawCode;
    const effectiveName = matchedWorker?.name || rawName;
    const codeKey = effectiveCode.trim().toLowerCase();
    const nameKey = normalizeArabicLookup(effectiveName);

    let attended = false;
    let detail: string | undefined;

    if (codeKey && inductionIndex.codes.has(codeKey)) {
      attended = true;
      detail = inductionIndex.detailByKey.get(`c:${codeKey}`);
    } else if (nameKey && inductionIndex.names.has(nameKey)) {
      attended = true;
      detail = inductionIndex.detailByKey.get(`n:${nameKey}`);
    } else if (nameKey && nameKey.length >= 4) {
      for (const n of inductionIndex.names) {
        if (n.length >= 4 && (n.includes(nameKey) || nameKey.includes(n))) {
          attended = true;
          detail = inductionIndex.detailByKey.get(`n:${n}`);
          break;
        }
      }
    }

    return {
      checked: true,
      attended,
      matchedWorker,
      detail,
      autoCode: matchedWorker?.code || '',
      autoJob: matchedWorker?.job || '',
      autoCompany: matchedWorker?.company || '',
    };
  };

  const firstAidClinicStock = useMemo(
    () => (isFirstAid ? loadCachedClinicInventoryItems(entries) : []),
    [isFirstAid, entries, firstAidLocalVersion],
  );

  const firstAidFormInduction = useMemo(() => {
    if (!isFirstAid || !modalOpen) return { checked: false, attended: false };
    return lookupFirstAidWorkerAndInduction(firstAidData.injuredName, firstAidData.workerCode);
  }, [isFirstAid, modalOpen, firstAidData.injuredName, firstAidData.workerCode, workers, inductionIndex]);

  const firstAidStats = useMemo(() => {
    if (!isFirstAid) {
      return { clinicCount: 0, hospitalCount: 0, restCount: 0, registeredCount: 0, unregisteredCount: 0 };
    }
    let clinicCount = 0;
    let hospitalCount = 0;
    let restCount = 0;
    let registeredCount = 0;
    let unregisteredCount = 0;
    for (const e of moduleEntries) {
      const fd = extractFirstAidData(e);
      if (fd.actionTaken === 'إرسال إلى المستشفى') hospitalCount += 1;
      else if (fd.actionTaken === 'راحة مع المتابعة') restCount += 1;
      else clinicCount += 1;
      const ind = lookupFirstAidWorkerAndInduction(fd.injuredName, fd.workerCode);
      if (ind.attended) registeredCount += 1;
      else unregisteredCount += 1;
    }
    return { clinicCount, hospitalCount, restCount, registeredCount, unregisteredCount };
  }, [isFirstAid, moduleEntries, firstAidLocalVersion, workers, inductionIndex]);

  const checkHeavyOperatorInduction = (
    operatorLicenseOrCode?: string,
    legacyWorkerCode?: string,
    legacyWorkerName?: string,
  ): { checked: boolean; attended: boolean; detail?: string } => {
    const codeCandidates = [operatorLicenseOrCode, legacyWorkerCode].filter(Boolean) as string[];
    for (const raw of codeCandidates) {
      const cleanCode = String(raw).trim().toLowerCase();
      if (cleanCode && inductionIndex.codes.has(cleanCode)) {
        return {
          checked: true,
          attended: true,
          detail: inductionIndex.detailByKey.get(`c:${cleanCode}`),
        };
      }
    }
    const nameCandidates = [operatorLicenseOrCode, legacyWorkerName].filter(Boolean) as string[];
    for (const raw of nameCandidates) {
      const cleanName = normalizeArabicLookup(raw);
      if (!cleanName) continue;
      if (inductionIndex.names.has(cleanName)) {
        return {
          checked: true,
          attended: true,
          detail: inductionIndex.detailByKey.get(`n:${cleanName}`),
        };
      }
      for (const n of inductionIndex.names) {
        if (n.length >= 4 && cleanName.length >= 4 && (n.includes(cleanName) || cleanName.includes(n))) {
          return {
            checked: true,
            attended: true,
            detail: inductionIndex.detailByKey.get(`n:${n}`),
          };
        }
      }
    }
    return {
      checked: Boolean(
        String(operatorLicenseOrCode || '').trim() ||
          String(legacyWorkerCode || '').trim() ||
          String(legacyWorkerName || '').trim(),
      ),
      attended: false,
    };
  };

  const vehicleStats = useMemo(() => {
    if (!isVehicles) {
      return {
        expiringLicenses: 0,
        inductionOk: 0,
        inductionMissing: 0,
      };
    }
    let expiringLicenses = 0;
    let inductionOk = 0;
    let inductionMissing = 0;
    for (const e of moduleEntries) {
      const vd = extractVehicleData(e);
      const dDays = daysUntil(vd.driverLicenseExpiry);
      const vDays = daysUntil(vd.vehicleLicenseExpiry);
      if ((dDays !== null && dDays <= 30) || (vDays !== null && vDays <= 30)) {
        expiringLicenses += 1;
      }
      const ind = checkDriverInduction(vd.driverName, e.workerCode);
      if (ind.checked && ind.attended) inductionOk += 1;
      else inductionMissing += 1;
    }
    return { expiringLicenses, inductionOk, inductionMissing };
  }, [isVehicles, moduleEntries, inductionIndex]);

  const storeStats = useMemo(() => {
    if (!isStoreInspection) {
      return { accepted: 0, rejected: 0, upcomingOrDue: 0, totalPhotos: 0 };
    }
    let accepted = 0;
    let rejected = 0;
    let upcomingOrDue = 0;
    let totalPhotos = 0;
    for (const e of moduleEntries) {
      if (e.status === 'Fail') rejected += 1;
      else accepted += 1;
      const sd = extractStoreInspectionData(e);
      const d = daysUntil(sd.nextInspectionDate);
      if (d !== null && d <= 30) upcomingOrDue += 1;
      totalPhotos += sd.warehouseImages.length + sd.checklistImages.length;
    }
    return { accepted, rejected, upcomingOrDue, totalPhotos };
  }, [isStoreInspection, moduleEntries]);

  const fireStats = useMemo(() => {
    if (!isFireExtinguisher) {
      return { accepted: 0, rejected: 0, maintenance: 0, powder: 0, co2: 0, foam: 0 };
    }
    let accepted = 0;
    let rejected = 0;
    let maintenance = 0;
    let powder = 0;
    let co2 = 0;
    let foam = 0;
    for (const e of moduleEntries) {
      const fd = extractFireExtinguisherData(e);
      const st = fd.fireStatus || normalizeFireStatus(e.status);
      if (st === 'Fail') rejected += 1;
      else if (st === 'InProgress') maintenance += 1;
      else accepted += 1;

      if (fd.extinguisherType.includes('CO2')) co2 += 1;
      else if (fd.extinguisherType === 'فوم') foam += 1;
      else powder += 1;
    }
    return { accepted, rejected, maintenance, powder, co2, foam };
  }, [isFireExtinguisher, moduleEntries, fireLocalVersion]);

  const electricStats = useMemo(() => {
    if (!isElectricPanel) {
      return { accepted: 0, rejected: 0, mainPanels: 0, subPanels: 0 };
    }
    let accepted = 0;
    let rejected = 0;
    let mainPanels = 0;
    let subPanels = 0;
    for (const e of moduleEntries) {
      if (e.status === 'Fail') rejected += 1;
      else accepted += 1;
      const ed = extractElectricPanelData(e);
      if (ed.panelType === 'فرعية') subPanels += 1;
      else mainPanels += 1;
    }
    return { accepted, rejected, mainPanels, subPanels };
  }, [isElectricPanel, moduleEntries, electricLocalVersion]);

  const harnessStats = useMemo(() => {
    if (!isSafetyHarness) {
      return { accepted: 0, rejected: 0, uniqueCompanies: 0, totalPhotos: 0 };
    }
    let accepted = 0;
    let rejected = 0;
    let totalPhotos = 0;
    const companies = new Set<string>();
    for (const e of moduleEntries) {
      if (e.status === 'Fail') rejected += 1;
      else accepted += 1;
      const hd = extractSafetyHarnessData(e);
      if (hd.company) companies.add(hd.company);
      totalPhotos += hd.harnessImages.length + hd.checklistImages.length;
    }
    return { accepted, rejected, uniqueCompanies: companies.size, totalPhotos };
  }, [isSafetyHarness, moduleEntries, harnessLocalVersion]);

  const harnessCompanyOptions = useMemo(() => {
    if (!isSafetyHarness) return [] as string[];
    const set = new Set<string>();
    for (const w of workers) {
      if (w.company && w.company.trim()) set.add(w.company.trim());
    }
    for (const e of moduleEntries) {
      const hd = extractSafetyHarnessData(e);
      if (hd.company) set.add(hd.company);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [isSafetyHarness, workers, moduleEntries, harnessLocalVersion]);

  const findDuplicateHarnessEntry = (
    candidateCode: string,
    excludeId?: string,
  ): PortalEntry | null => {
    const key = normalizeHarnessCodeKey(candidateCode);
    if (!key) return null;

    for (const item of moduleEntries) {
      if (excludeId && item.id === excludeId) continue;
      const hd = extractSafetyHarnessData(item);
      const itemKeys = [
        normalizeHarnessCodeKey(hd.harnessCode),
        normalizeHarnessCodeKey(item.reference),
        normalizeHarnessCodeKey(item.itemCode),
        normalizeHarnessCodeKey(item.serial),
      ].filter(Boolean);
      if (itemKeys.includes(key)) {
        return item;
      }
    }

    // Also inspect 30-min localStorage snapshot cache if populated (0 extra Firestore reads)
    try {
      const rawCache = window.localStorage.getItem('rmed:cache:dashboard:initialSnapshot:v3');
      if (rawCache) {
        const parsed = JSON.parse(rawCache) as { data?: { portalEntries?: PortalEntry[] } };
        const cachedPortal = parsed?.data?.portalEntries;
        if (Array.isArray(cachedPortal)) {
          for (const ce of cachedPortal) {
            if (ce.module !== 'safety_harness') continue;
            if (excludeId && ce.id === excludeId) continue;
            const hd = extractSafetyHarnessData(ce);
            const ceKeys = [
              normalizeHarnessCodeKey(hd.harnessCode),
              normalizeHarnessCodeKey(ce.reference),
              normalizeHarnessCodeKey(ce.itemCode),
              normalizeHarnessCodeKey(ce.serial),
            ].filter(Boolean);
            if (ceKeys.includes(key)) {
              return ce;
            }
          }
        }
      }
    } catch {
      // Ignore cache parse issues safely
    }

    return null;
  };

  const duplicateHarnessMatch = useMemo(() => {
    if (!isSafetyHarness || !modalOpen) return null;
    return findDuplicateHarnessEntry(harnessData.harnessCode, editing?.id);
  }, [isSafetyHarness, modalOpen, harnessData.harnessCode, editing?.id, moduleEntries, harnessLocalVersion]);

  const liftingAccStats = useMemo(() => {
    if (!isLiftingAcc) {
      return {
        accepted: 0,
        rejected: 0,
        expiringSoonItems: [] as Array<{
          entryId: string;
          toolCode: string;
          expiryDate: string;
          daysLeft: number;
          accessoryType: LiftingAccessoryType;
        }>,
        totalPhotos: 0,
      };
    }
    let accepted = 0;
    let rejected = 0;
    let totalPhotos = 0;
    const expiringSoonItems: Array<{
      entryId: string;
      toolCode: string;
      expiryDate: string;
      daysLeft: number;
      accessoryType: LiftingAccessoryType;
    }> = [];
    for (const e of moduleEntries) {
      if (e.status === 'Fail') rejected += 1;
      else accepted += 1;
      const ld = extractLiftingAccData(e);
      totalPhotos += ld.toolImages.length + ld.checklistImages.length;
      const daysLeft = daysUntil(ld.calibrationExpiryDate);
      if (daysLeft !== null && daysLeft <= 7) {
        expiringSoonItems.push({
          entryId: e.id,
          toolCode: ld.toolCode,
          expiryDate: ld.calibrationExpiryDate,
          daysLeft,
          accessoryType: ld.accessoryType,
        });
      }
    }
    expiringSoonItems.sort((a, b) => a.daysLeft - b.daysLeft);
    return { accepted, rejected, expiringSoonItems, totalPhotos };
  }, [isLiftingAcc, moduleEntries, liftingAccLocalVersion]);

  // Trigger subtle Web Audio API chime when lifting accessories calibration expires within <= 7 days (cached data, 0 extra reads)
  useEffect(() => {
    if (!isLiftingAcc || liftingAccAudioMuted) return;
    if (liftingAccStats.expiringSoonItems.length === 0) {
      liftingAccAlertPlayedKeyRef.current = '';
      return;
    }
    const signature = liftingAccStats.expiringSoonItems
      .map((item) => `${item.entryId}:${item.expiryDate}`)
      .join('|');
    if (liftingAccAlertPlayedKeyRef.current === signature) return;
    liftingAccAlertPlayedKeyRef.current = signature;

    const playedImmediately = playCalibrationAlertTone();
    if (playedImmediately) return;

    const unlockAndPlay = () => {
      if (!liftingAccAudioMuted) {
        playCalibrationAlertTone();
      }
      window.removeEventListener('pointerdown', unlockAndPlay);
      window.removeEventListener('keydown', unlockAndPlay);
    };
    window.addEventListener('pointerdown', unlockAndPlay, { once: true });
    window.addEventListener('keydown', unlockAndPlay, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAndPlay);
      window.removeEventListener('keydown', unlockAndPlay);
    };
  }, [isLiftingAcc, liftingAccAudioMuted, liftingAccStats.expiringSoonItems]);

  const toggleLiftingAccMute = () => {
    setLiftingAccAudioMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(LIFTING_ACC_AUDIO_MUTED_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage failure
      }
      if (!next && liftingAccStats.expiringSoonItems.length > 0) {
        playCalibrationAlertTone();
      }
      return next;
    });
  };

  const findDuplicateLiftingToolEntry = (
    candidateCode: string,
    excludeId?: string,
  ): PortalEntry | null => {
    const key = normalizeToolCodeKey(candidateCode);
    if (!key) return null;

    for (const item of moduleEntries) {
      if (excludeId && item.id === excludeId) continue;
      const ld = extractLiftingAccData(item);
      const itemKeys = [
        normalizeToolCodeKey(ld.toolCode),
        normalizeToolCodeKey(item.reference),
        normalizeToolCodeKey(item.itemCode),
      ].filter(Boolean);
      if (itemKeys.includes(key)) {
        return item;
      }
    }

    // Inspect 30-min localStorage snapshot cache (0 extra Firestore reads)
    try {
      const rawCache = window.localStorage.getItem('rmed:cache:dashboard:initialSnapshot:v3');
      if (rawCache) {
        const parsed = JSON.parse(rawCache) as { data?: { portalEntries?: PortalEntry[] } };
        const cachedPortal = parsed?.data?.portalEntries;
        if (Array.isArray(cachedPortal)) {
          for (const ce of cachedPortal) {
            if (ce.module !== 'lifting_accessories') continue;
            if (excludeId && ce.id === excludeId) continue;
            const ld = extractLiftingAccData(ce);
            const ceKeys = [
              normalizeToolCodeKey(ld.toolCode),
              normalizeToolCodeKey(ce.reference),
              normalizeToolCodeKey(ce.itemCode),
            ].filter(Boolean);
            if (ceKeys.includes(key)) {
              return ce;
            }
          }
        }
      }
    } catch {
      // Ignore cache parse issues safely
    }

    return null;
  };

  const duplicateLiftingToolMatch = useMemo(() => {
    if (!isLiftingAcc || !modalOpen) return null;
    return findDuplicateLiftingToolEntry(liftingAccData.toolCode, editing?.id);
  }, [isLiftingAcc, modalOpen, liftingAccData.toolCode, editing?.id, moduleEntries, liftingAccLocalVersion]);

  const liftingEquipStats = useMemo(() => {
    if (!isLiftingEquip) {
      return { accepted: 0, rejected: 0, maintenance: 0, expiringSoon: 0 };
    }
    let accepted = 0;
    let rejected = 0;
    let maintenance = 0;
    let expiringSoon = 0;
    for (const e of moduleEntries) {
      const ld = extractLiftingEquipData(e);
      const st = ld.equipStatus || normalizeLiftingEquipStatus(e.status);
      if (st === 'Fail') rejected += 1;
      else if (st === 'InProgress') maintenance += 1;
      else accepted += 1;
      const calD = daysUntil(ld.calibrationExpiryDate);
      const opD = daysUntil(ld.operatorLicenseExpiry);
      if ((calD !== null && calD <= 30) || (opD !== null && opD <= 30)) {
        expiringSoon += 1;
      }
    }
    return { accepted, rejected, maintenance, expiringSoon };
  }, [isLiftingEquip, moduleEntries, liftingEquipLocalVersion]);

  const findDuplicateLiftingEquipEntry = (
    candidateCode: string,
    excludeId?: string,
  ): PortalEntry | null => {
    const key = normalizeEquipCodeKey(candidateCode);
    if (!key) return null;

    for (const item of moduleEntries) {
      if (excludeId && item.id === excludeId) continue;
      const ld = extractLiftingEquipData(item);
      const itemKeys = [
        normalizeEquipCodeKey(ld.equipmentCode),
        normalizeEquipCodeKey(item.reference),
        normalizeEquipCodeKey(item.itemCode),
      ].filter(Boolean);
      if (itemKeys.includes(key)) {
        return item;
      }
    }

    // Inspect 30-min localStorage snapshot cache (0 extra Firestore reads)
    try {
      const rawCache = window.localStorage.getItem('rmed:cache:dashboard:initialSnapshot:v3');
      if (rawCache) {
        const parsed = JSON.parse(rawCache) as { data?: { portalEntries?: PortalEntry[] } };
        const cachedPortal = parsed?.data?.portalEntries;
        if (Array.isArray(cachedPortal)) {
          for (const ce of cachedPortal) {
            if (ce.module !== 'lifting_equipment') continue;
            if (excludeId && ce.id === excludeId) continue;
            const ld = extractLiftingEquipData(ce);
            const ceKeys = [
              normalizeEquipCodeKey(ld.equipmentCode),
              normalizeEquipCodeKey(ce.reference),
              normalizeEquipCodeKey(ce.itemCode),
            ].filter(Boolean);
            if (ceKeys.includes(key)) {
              return ce;
            }
          }
        }
      }
    } catch {
      // Ignore cache parse issues safely
    }

    return null;
  };

  const duplicateLiftingEquipMatch = useMemo(() => {
    if (!isLiftingEquip || !modalOpen) return null;
    return findDuplicateLiftingEquipEntry(liftingEquipData.equipmentCode, editing?.id);
  }, [isLiftingEquip, modalOpen, liftingEquipData.equipmentCode, editing?.id, moduleEntries, liftingEquipLocalVersion]);

  const heavyEquipStats = useMemo(() => {
    if (!isHeavyEquip) {
      return { accepted: 0, rejected: 0, maintenance: 0, inductionOk: 0, inductionMissing: 0 };
    }
    let accepted = 0;
    let rejected = 0;
    let maintenance = 0;
    let inductionOk = 0;
    let inductionMissing = 0;
    for (const e of moduleEntries) {
      const hd = extractHeavyEquipData(e);
      const st = hd.equipStatus || normalizeHeavyEquipStatus(e.status);
      if (st === 'Fail') rejected += 1;
      else if (st === 'InProgress') maintenance += 1;
      else accepted += 1;
      const ind = checkHeavyOperatorInduction(hd.operatorLicenseNumber, e.workerCode, e.workerName);
      if (ind.attended) inductionOk += 1;
      else inductionMissing += 1;
    }
    return { accepted, rejected, maintenance, inductionOk, inductionMissing };
  }, [isHeavyEquip, moduleEntries, heavyEquipLocalVersion, inductionIndex]);

  const findDuplicateHeavyEquipEntry = (
    candidateCode: string,
    excludeId?: string,
  ): PortalEntry | null => {
    const key = normalizeEquipCodeKey(candidateCode);
    if (!key) return null;

    for (const item of moduleEntries) {
      if (excludeId && item.id === excludeId) continue;
      const hd = extractHeavyEquipData(item);
      const itemKeys = [
        normalizeEquipCodeKey(hd.equipmentCode),
        normalizeEquipCodeKey(item.reference),
        normalizeEquipCodeKey(item.itemCode),
      ].filter(Boolean);
      if (itemKeys.includes(key)) {
        return item;
      }
    }

    // Inspect 30-min localStorage snapshot cache (0 extra Firestore reads)
    try {
      const rawCache = window.localStorage.getItem('rmed:cache:dashboard:initialSnapshot:v3');
      if (rawCache) {
        const parsed = JSON.parse(rawCache) as { data?: { portalEntries?: PortalEntry[] } };
        const cachedPortal = parsed?.data?.portalEntries;
        if (Array.isArray(cachedPortal)) {
          for (const ce of cachedPortal) {
            if (ce.module !== 'heavy_equipment') continue;
            if (excludeId && ce.id === excludeId) continue;
            const hd = extractHeavyEquipData(ce);
            const ceKeys = [
              normalizeEquipCodeKey(hd.equipmentCode),
              normalizeEquipCodeKey(ce.reference),
              normalizeEquipCodeKey(ce.itemCode),
            ].filter(Boolean);
            if (ceKeys.includes(key)) {
              return ce;
            }
          }
        }
      }
    } catch {
      // Ignore cache parse issues safely
    }

    return null;
  };

  const duplicateHeavyEquipMatch = useMemo(() => {
    if (!isHeavyEquip || !modalOpen) return null;
    return findDuplicateHeavyEquipEntry(heavyEquipData.equipmentCode, editing?.id);
  }, [isHeavyEquip, modalOpen, heavyEquipData.equipmentCode, editing?.id, moduleEntries, heavyEquipLocalVersion]);

  const powerToolStats = useMemo(() => {
    if (!isPowerTool) {
      return { accepted: 0, rejected: 0, maintenance: 0 };
    }
    let accepted = 0;
    let rejected = 0;
    let maintenance = 0;
    for (const e of moduleEntries) {
      const pd = extractPowerToolData(e);
      const st = pd.toolStatus || normalizePowerToolStatus(e.status);
      if (st === 'Fail') rejected += 1;
      else if (st === 'InProgress') maintenance += 1;
      else accepted += 1;
    }
    return { accepted, rejected, maintenance };
  }, [isPowerTool, moduleEntries, powerToolLocalVersion]);

  const findDuplicatePowerToolEntry = (
    candidateCode: string,
    excludeId?: string,
  ): PortalEntry | null => {
    const key = normalizeToolCodeKey(candidateCode);
    if (!key) return null;

    for (const item of moduleEntries) {
      if (excludeId && item.id === excludeId) continue;
      const pd = extractPowerToolData(item);
      const itemKeys = [
        normalizeToolCodeKey(pd.toolCode),
        normalizeToolCodeKey(item.reference),
        normalizeToolCodeKey(item.itemCode),
      ].filter(Boolean);
      if (itemKeys.includes(key)) {
        return item;
      }
    }

    // Inspect 30-min localStorage snapshot cache (0 extra Firestore reads)
    try {
      const rawCache = window.localStorage.getItem('rmed:cache:dashboard:initialSnapshot:v3');
      if (rawCache) {
        const parsed = JSON.parse(rawCache) as { data?: { portalEntries?: PortalEntry[] } };
        const cachedPortal = parsed?.data?.portalEntries;
        if (Array.isArray(cachedPortal)) {
          for (const ce of cachedPortal) {
            if (ce.module !== 'power_tools') continue;
            if (excludeId && ce.id === excludeId) continue;
            const pd = extractPowerToolData(ce);
            const ceKeys = [
              normalizeToolCodeKey(pd.toolCode),
              normalizeToolCodeKey(ce.reference),
              normalizeToolCodeKey(ce.itemCode),
            ].filter(Boolean);
            if (ceKeys.includes(key)) {
              return ce;
            }
          }
        }
      }
    } catch {
      // Ignore cache parse issues safely
    }

    return null;
  };

  const duplicatePowerToolMatch = useMemo(() => {
    if (!isPowerTool || !modalOpen) return null;
    return findDuplicatePowerToolEntry(powerToolData.toolCode, editing?.id);
  }, [isPowerTool, modalOpen, powerToolData.toolCode, editing?.id, moduleEntries, powerToolLocalVersion]);

  const violationStats = useMemo(() => {
    if (!isViolations) {
      return {
        top3: [] as Array<{ name: string; totalAmount: number; count: number; pctOfTop: number }>,
        uniqueCompanies: 0,
        totalImages: 0,
      };
    }
    const map = new Map<string, { name: string; totalAmount: number; count: number }>();
    let totalImages = 0;
    for (const e of moduleEntries) {
      const compName = (e.contractor || '').trim() || 'غير محدد';
      const amt = Number(e.amount) || 0;
      const prev = map.get(compName) || { name: compName, totalAmount: 0, count: 0 };
      prev.totalAmount += Math.max(0, amt);
      prev.count += 1;
      map.set(compName, prev);
      totalImages += extractEntryImages(e).length;
    }
    const sorted = Array.from(map.values()).sort(
      (a, b) => b.totalAmount - a.totalAmount || b.count - a.count,
    );
    const maxAmt = sorted[0]?.totalAmount || 0;
    const top3 = sorted.slice(0, 3).map((item) => ({
      ...item,
      pctOfTop: maxAmt > 0 ? Math.round((item.totalAmount / maxAmt) * 100) : item.count > 0 ? 100 : 0,
    }));
    return { top3, uniqueCompanies: sorted.length, totalImages };
  }, [isViolations, moduleEntries]);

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
    setViolationImages([]);
    setIsDraggingImg(false);
    setIsDraggingChecklist(false);
    setChecklistWarning(null);
    setIsDraggingStoreWh(false);
    setIsDraggingStoreChk(false);
    setStoreWhWarning(null);
    setStoreChkWarning(null);
    setIsDraggingFireExt(false);
    setIsDraggingFireChk(false);
    setFireExtWarning(null);
    setFireChkWarning(null);
    setIsDraggingElectricPanel(false);
    setIsDraggingElectricChk(false);
    setIsDraggingHarnessImg(false);
    setIsDraggingHarnessChk(false);
    setHarnessImgWarning(null);
    setHarnessChkWarning(null);
    setIsDraggingLiftingTool(false);
    setIsDraggingLiftingChk(false);
    setIsDraggingEqImg(false);
    setIsDraggingEqLic(false);
    setIsDraggingEqCal(false);
    setIsDraggingEqChk(false);
    setIsDraggingHeavyImg(false);
    setIsDraggingHeavyLic(false);
    setIsDraggingHeavyCal(false);
    setIsDraggingHeavyChk(false);
    setStoreData({
      storekeeperName: '',
      nextInspectionDate: '',
      warehouseImages: [],
      checklistImages: [],
    });
    setElectricData({
      panelType: 'رئيسية',
      panelImages: [],
      checklistImages: [],
    });
    // Generate non-colliding unique default code for safety_harness
    let nextHarnessCode = `#SH-${String(1041 + moduleEntries.length).padStart(4, '0')}`;
    if (isSafetyHarness) {
      let seq = 1041 + moduleEntries.length;
      while (findDuplicateHarnessEntry(`#SH-${seq}`)) {
        seq += 1;
      }
      nextHarnessCode = `#SH-${seq}`;
    }
    setHarnessData({
      harnessCode: nextHarnessCode,
      company: '',
      inspectionDate: getTodayIso(),
      harnessImages: [],
      checklistImages: [],
      timeline: [],
    });
    // Generate non-colliding unique default code for lifting_accessories
    let nextToolCode = `#LA-${String(101 + moduleEntries.length).padStart(4, '0')}`;
    if (isLiftingAcc) {
      let seq = 101 + moduleEntries.length;
      while (findDuplicateLiftingToolEntry(`#LA-${String(seq).padStart(4, '0')}`)) {
        seq += 1;
      }
      nextToolCode = `#LA-${String(seq).padStart(4, '0')}`;
    }
    setLiftingAccData({
      toolCode: nextToolCode,
      inspectorName: '',
      accessoryType: LIFTING_ACCESSORY_TYPES[0],
      serialNumber: '',
      calibrationCertificateNumber: '',
      calibrationDate: getTodayIso(),
      calibrationExpiryDate: '',
      toolImages: [],
      checklistImages: [],
    });
    // Generate non-colliding unique default code for lifting_equipment
    let nextEquipCode = `#LE-${String(101 + moduleEntries.length).padStart(4, '0')}`;
    if (isLiftingEquip) {
      let seq = 101 + moduleEntries.length;
      while (findDuplicateLiftingEquipEntry(`#LE-${String(seq).padStart(4, '0')}`)) {
        seq += 1;
      }
      nextEquipCode = `#LE-${String(seq).padStart(4, '0')}`;
    }
    setLiftingEquipData({
      equipmentCode: nextEquipCode,
      companyName: '',
      inspectorName: '',
      equipmentType: LIFTING_EQUIP_TYPES[0],
      tonnage: '',
      manufacturer: '',
      model: '',
      brand: '',
      operatorLicenseNumber: '',
      operatorLicenseExpiry: '',
      calibrationCertNumber: '',
      calibrationDate: getTodayIso(),
      calibrationExpiryDate: '',
      equipStatus: 'Pass',
      equipmentImages: [],
      operatorPhoto: '',
      operatorLicenseImages: [],
      calibrationCertImages: [],
      checklistImages: [],
      timeline: [],
    });
    // Generate non-colliding unique default code for heavy_equipment
    let nextHeavyCode = `#HE-${String(101 + moduleEntries.length).padStart(4, '0')}`;
    if (isHeavyEquip) {
      let seq = 101 + moduleEntries.length;
      while (findDuplicateHeavyEquipEntry(`#HE-${String(seq).padStart(4, '0')}`)) {
        seq += 1;
      }
      nextHeavyCode = `#HE-${String(seq).padStart(4, '0')}`;
    }
    setHeavyEquipData({
      equipmentCode: nextHeavyCode,
      serialNumber: '',
      companyName: '',
      inspectorName: '',
      equipmentType: HEAVY_EQUIP_TYPES[0],
      brand: '',
      model: '',
      manufacturer: '',
      operatorLicenseNumber: '',
      operatorLicenseExpiry: '',
      calibrationCertNumber: '',
      calibrationDate: getTodayIso(),
      calibrationExpiryDate: '',
      equipStatus: 'Pass',
      equipmentImages: [],
      operatorPhoto: '',
      operatorLicenseImages: [],
      calibrationCertImages: [],
      checklistImages: [],
      timeline: [],
    });
    // Generate non-colliding unique default code for power_tools
    let nextPowerToolCode = `#PT-${String(101 + moduleEntries.length).padStart(4, '0')}`;
    if (isPowerTool) {
      let seq = 101 + moduleEntries.length;
      while (findDuplicatePowerToolEntry(`#PT-${String(seq).padStart(4, '0')}`)) {
        seq += 1;
      }
      nextPowerToolCode = `#PT-${String(seq).padStart(4, '0')}`;
    }
    setPowerToolData({
      toolCode: nextPowerToolCode,
      serialNumber: '',
      companyName: '',
      toolType: POWER_TOOL_TYPES[0],
      inspectorName: '',
      toolStatus: 'Pass',
      maintenanceReason: '',
      toolImages: [],
      checklistImages: [],
      timeline: [],
    });
    setIsDraggingPowerTool(false);
    setIsDraggingPowerChk(false);
    setFirstAidData({
      injuredName: '',
      workerCode: '',
      jobTitle: '',
      companyName: '',
      injuryTime: nowDateTimeLocal(),
      injuryType: FIRST_AID_INJURY_TYPES[0],
      injuredBodyPart: '',
      actionTaken: FIRST_AID_CLINIC_ACTIONS[0],
      firstAiderName: '',
      dispensedMedId: '',
      dispensedMedication: '',
      dispensedQty: 1,
      dispensedUnit: '',
      incidentDescription: '',
    });
    setFireData({
      extinguisherType: FIRE_EXTINGUISHER_TYPES[0],
      size: FIRE_EXTINGUISHER_SIZES[1],
      location: '',
      company: '',
      maintenanceType: '',
      fireStatus: 'Pass',
      extinguisherImages: [],
      checklistImages: [],
      timeline: [],
    });
    setVehicleData({
      driverName: '',
      vehicleType: VEHICLE_TYPE_OPTIONS[0],
      driverLicenseExpiry: '',
      vehicleLicenseExpiry: '',
      driverPhoto: '',
      driverLicenseFront: '',
      driverLicenseBack: '',
      vehicleLicenseFront: '',
      vehicleLicenseBack: '',
      checklistPhotos: [],
    });
    const refCode = generateRef();
    setForm({
      module: moduleId,
      title: '',
      reference: isFireExtinguisher
        ? `#FE-${String(101 + moduleEntries.length).padStart(3, '0')}`
        : isElectricPanel
          ? `EP-${String(101 + moduleEntries.length).padStart(3, '0')}`
          : isSafetyHarness
            ? nextHarnessCode
            : isLiftingAcc
              ? nextToolCode
              : isLiftingEquip
                ? nextEquipCode
                : isHeavyEquip
                  ? nextHeavyCode
                  : isPowerTool
                    ? nextPowerToolCode
                    : isFirstAid
                      ? ''
                      : refCode,
      location: '',
      contractor: '',
      owner: '',
      workerCode: '',
      workerName: '',
      status:
        isStoreInspection ||
        isFireExtinguisher ||
        isElectricPanel ||
        isSafetyHarness ||
        isLiftingAcc ||
        isLiftingEquip ||
        isHeavyEquip ||
        isPowerTool
          ? 'Pass'
          : isFirstAid
            ? 'Closed'
            : meta.defaultStatus,
      severity: moduleId === 'accident' ? 'High' : 'Medium',
      quantity: 1,
      date: getTodayIso(),
      notes: '',
      dueDate: moduleId === 'ncr' ? addDaysIso(getTodayIso(), 7) : '',
      closeDate: '',
      closedByCompany: '',
      colorCode:
        isInspection &&
        !isStoreInspection &&
        !isFireExtinguisher &&
        !isElectricPanel &&
        !isSafetyHarness &&
        !isLiftingAcc &&
        !isLiftingEquip &&
        !isHeavyEquip &&
        !isPowerTool
          ? 'Green'
          : '',
      itemCode:
        isInspection &&
        !isStoreInspection &&
        !isFireExtinguisher &&
        !isElectricPanel &&
        !isSafetyHarness &&
        !isLiftingAcc &&
        !isLiftingEquip &&
        !isHeavyEquip &&
        !isPowerTool
          ? `${meta.codePrefix || 'EQ'}-${String(moduleEntries.length + 1).padStart(3, '0')}`
          : '',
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
        moduleId === 'vehicles'
          ? VEHICLE_TYPE_OPTIONS[0]
          : moduleId === 'scaffolds'
            ? SCAFFOLD_TYPES[0]
            : moduleId === 'employee_violation'
              ? EMP_VIOLATION_ACTIONS[0]
              : moduleId === 'first_aid'
                ? FIRST_AID_CLINIC_ACTIONS[0]
                : isFireExtinguisher
                  ? FIRE_EXTINGUISHER_TYPES[0]
                  : isElectricPanel
                    ? ELECTRIC_PANEL_TYPES[0]
                    : isLiftingAcc
                      ? LIFTING_ACCESSORY_TYPES[0]
                      : isLiftingEquip
                        ? LIFTING_EQUIP_TYPES[0]
                        : isHeavyEquip
                          ? HEAVY_EQUIP_TYPES[0]
                          : isPowerTool
                            ? POWER_TOOL_TYPES[0]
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
    setViolationImages(isViolations ? extractEntryImages(entry) : []);
    setIsDraggingImg(false);
    setIsDraggingChecklist(false);
    setChecklistWarning(null);
    setIsDraggingStoreWh(false);
    setIsDraggingStoreChk(false);
    setStoreWhWarning(null);
    setStoreChkWarning(null);
    setIsDraggingFireExt(false);
    setIsDraggingFireChk(false);
    setFireExtWarning(null);
    setFireChkWarning(null);
    setIsDraggingElectricPanel(false);
    setIsDraggingElectricChk(false);
    setIsDraggingHarnessImg(false);
    setIsDraggingHarnessChk(false);
    setHarnessImgWarning(null);
    setHarnessChkWarning(null);
    setIsDraggingLiftingTool(false);
    setIsDraggingLiftingChk(false);
    setIsDraggingEqImg(false);
    setIsDraggingEqLic(false);
    setIsDraggingEqCal(false);
    setIsDraggingEqChk(false);
    setIsDraggingHeavyImg(false);
    setIsDraggingHeavyLic(false);
    setIsDraggingHeavyCal(false);
    setIsDraggingHeavyChk(false);
    setIsDraggingPowerTool(false);
    setIsDraggingPowerChk(false);
    const extractedV = isVehicles ? extractVehicleData(entry) : null;
    if (extractedV) {
      setVehicleData(extractedV);
    }
    const extractedS = isStoreInspection ? extractStoreInspectionData(entry) : null;
    if (extractedS) {
      setStoreData(extractedS);
    }
    const extractedF = isFireExtinguisher ? extractFireExtinguisherData(entry) : null;
    if (extractedF) {
      setFireData(extractedF);
    }
    const extractedE = isElectricPanel ? extractElectricPanelData(entry) : null;
    if (extractedE) {
      setElectricData(extractedE);
    }
    const extractedH = isSafetyHarness ? extractSafetyHarnessData(entry) : null;
    if (extractedH) {
      setHarnessData(extractedH);
    }
    const extractedL = isLiftingAcc ? extractLiftingAccData(entry) : null;
    if (extractedL) {
      setLiftingAccData(extractedL);
    }
    const extractedLE = isLiftingEquip ? extractLiftingEquipData(entry) : null;
    if (extractedLE) {
      setLiftingEquipData(extractedLE);
    }
    const extractedHE = isHeavyEquip ? extractHeavyEquipData(entry) : null;
    if (extractedHE) {
      setHeavyEquipData(extractedHE);
    }
    const extractedPT = isPowerTool ? extractPowerToolData(entry) : null;
    if (extractedPT) {
      setPowerToolData(extractedPT);
    }
    const extractedFA = isFirstAid ? extractFirstAidData(entry) : null;
    if (extractedFA) {
      const indLookup = lookupFirstAidWorkerAndInduction(extractedFA.injuredName, extractedFA.workerCode);
      setFirstAidData({
        ...extractedFA,
        workerCode: extractedFA.workerCode || indLookup.autoCode || '',
        jobTitle: extractedFA.jobTitle || indLookup.autoJob || '',
        companyName: extractedFA.companyName || indLookup.autoCompany || '',
      });
    }
    setForm({
      module: moduleId,
      title: entry.title,
      reference:
        extractedPT?.toolCode ||
        extractedHE?.equipmentCode ||
        extractedLE?.equipmentCode ||
        extractedL?.toolCode ||
        extractedH?.harnessCode ||
        extractedFA?.workerCode ||
        entry.reference ||
        entry.itemCode ||
        '',
      location: extractedF
        ? extractedF.location
        : isSafetyHarness || isLiftingAcc || isLiftingEquip || isHeavyEquip || isPowerTool || isFirstAid
          ? ''
          : entry.location || '',
      contractor: extractedPT
        ? extractedPT.companyName
        : extractedHE
          ? extractedHE.companyName
          : extractedLE
            ? extractedLE.companyName
            : extractedH
              ? extractedH.company
              : extractedF
                ? extractedF.company
                : extractedFA
                  ? extractedFA.companyName
                  : isLiftingAcc
                    ? ''
                    : entry.contractor || '',
      owner: isSafetyHarness
        ? ''
        : extractedPT?.inspectorName ||
          extractedHE?.inspectorName ||
          extractedLE?.inspectorName ||
          extractedL?.inspectorName ||
          extractedFA?.firstAiderName ||
          entry.owner ||
          '',
      workerCode:
        isElectricPanel || isSafetyHarness || isLiftingAcc || isLiftingEquip || isHeavyEquip || isPowerTool
          ? ''
          : extractedFA?.workerCode || entry.workerCode || '',
      workerName:
        isElectricPanel || isSafetyHarness || isLiftingAcc || isLiftingEquip || isHeavyEquip || isPowerTool
          ? ''
          : extractedFA?.injuredName || entry.workerName || '',
      status: isFireExtinguisher
        ? extractedF?.fireStatus || normalizeFireStatus(entry.status)
        : isLiftingEquip
          ? extractedLE?.equipStatus || normalizeLiftingEquipStatus(entry.status)
          : isHeavyEquip
            ? extractedHE?.equipStatus || normalizeHeavyEquipStatus(entry.status)
            : isPowerTool
              ? extractedPT?.toolStatus || normalizePowerToolStatus(entry.status)
              : isStoreInspection || isElectricPanel || isSafetyHarness || isLiftingAcc
                ? entry.status === 'Fail'
                  ? 'Fail'
                  : 'Pass'
                : isFirstAid
                  ? 'Closed'
                  : entry.status,
      severity: entry.severity,
      quantity: entry.quantity,
      date:
        extractedHE?.calibrationDate ||
        extractedLE?.calibrationDate ||
        extractedL?.calibrationDate ||
        extractedH?.inspectionDate ||
        (extractedFA?.injuryTime ? extractedFA.injuryTime.slice(0, 10) : '') ||
        entry.date,
      notes:
        isSafetyHarness || isLiftingAcc || isLiftingEquip || isHeavyEquip || isPowerTool
          ? ''
          : extractedFA
            ? extractedFA.incidentDescription
            : entry.notes || '',
      dueDate:
        extractedHE?.operatorLicenseExpiry || extractedLE?.operatorLicenseExpiry || entry.dueDate || '',
      closeDate: entry.closeDate || '',
      closedByCompany: entry.closedByCompany || '',
      colorCode:
        isStoreInspection ||
        isFireExtinguisher ||
        isElectricPanel ||
        isSafetyHarness ||
        isLiftingAcc ||
        isLiftingEquip ||
        isHeavyEquip ||
        isPowerTool ||
        isFirstAid
          ? ''
          : entry.colorCode || '',
      itemCode:
        extractedPT?.toolCode ||
        extractedHE?.equipmentCode ||
        extractedLE?.equipmentCode ||
        extractedL?.toolCode ||
        extractedH?.harnessCode ||
        entry.itemCode ||
        '',
      serial:
        isStoreInspection || isFireExtinguisher || isElectricPanel || isSafetyHarness || isLiftingEquip
          ? ''
          : extractedPT?.serialNumber ||
            extractedHE?.serialNumber ||
            extractedL?.serialNumber ||
            entry.serial ||
            '',
      calExpiry:
        isElectricPanel || isSafetyHarness || isPowerTool
          ? ''
          : extractedHE?.calibrationExpiryDate ||
            extractedLE?.calibrationExpiryDate ||
            extractedL?.calibrationExpiryDate ||
            extractedS?.nextInspectionDate ||
            entry.calExpiry ||
            '',
      operator:
        isStoreInspection || isFireExtinguisher || isElectricPanel || isSafetyHarness || isLiftingAcc || isPowerTool
          ? ''
          : extractedHE?.operatorLicenseNumber ||
            extractedLE?.operatorLicenseNumber ||
            entry.operator ||
            extractedV?.driverName ||
            '',
      directCause: entry.directCause || '',
      rootCause: entry.rootCause || '',
      correctiveAction: entry.correctiveAction || '',
      preventiveAction: entry.preventiveAction || '',
      bodyPart: entry.bodyPart || '',
      injuryNature: entry.injuryNature || '',
      classification:
        extractedHE?.calibrationCertNumber ||
        extractedLE?.calibrationCertNumber ||
        extractedL?.calibrationCertificateNumber ||
        extractedF?.size ||
        entry.classification ||
        '',
      warningNo: entry.warningNo || 'إنذار #1',
      amount: entry.amount || 0,
      attendance: entry.attendance || entry.quantity || 0,
      hours: entry.hours || 0,
      subType:
        extractedPT?.toolType ||
        extractedHE?.equipmentType ||
        extractedLE?.equipmentType ||
        extractedL?.accessoryType ||
        extractedE?.panelType ||
        extractedF?.extinguisherType ||
        entry.subType ||
        extractedV?.vehicleType ||
        '',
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
      operator: isVehicles && found ? found.name : p.operator,
      contractor: found && !p.contractor ? found.company || '' : p.contractor,
    }));
    if (isVehicles && found) {
      setVehicleData((v) => ({ ...v, driverName: found.name }));
    }
  };

  const handleStatusSelect = (nextStatus: PortalEntryStatus) => {
    setForm((p) => ({
      ...p,
      status: nextStatus,
      // Auto-lock Red color code when rejected/fail in inspection modules
      colorCode:
        isInspection &&
        !isStoreInspection &&
        !isFireExtinguisher &&
        !isElectricPanel &&
        !isSafetyHarness &&
        !isLiftingAcc &&
        !isLiftingEquip &&
        !isHeavyEquip &&
        !isPowerTool &&
        nextStatus === 'Fail'
          ? 'Red'
          : p.colorCode,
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
    const resolvedTitle =
      isStoreInspection
        ? `تفتيش مخزن — ${storeData.storekeeperName.trim() || form.reference || 'سجل'}`
        : isFireExtinguisher
          ? `طفاية حريق ${fireData.extinguisherType} (${fireData.size}) — ${form.reference.trim() || 'FE'}`
      : isElectricPanel
        ? `لوحة كهرباء (${electricData.panelType}) — ${form.reference.trim() || 'EP'}`
        : isSafetyHarness
          ? `حزام أمان (${harnessData.harnessCode.trim() || 'SH'})${harnessData.company.trim() ? ` — ${harnessData.company.trim()}` : ''}`
          : isLiftingAcc
            ? `ملحق رفع (${liftingAccData.accessoryType}) — ${liftingAccData.toolCode.trim() || 'LA'}`
            : isLiftingEquip
              ? `معدة رفع (${liftingEquipData.equipmentType}) — ${liftingEquipData.equipmentCode.trim() || 'LE'}`
              : isHeavyEquip
                ? `معدة ثقيلة (${heavyEquipData.equipmentType}) — ${heavyEquipData.equipmentCode.trim() || 'HE'}`
                : isPowerTool
                  ? `أداة كهربائية (${powerToolData.toolType.trim() || 'أداة'}) — ${powerToolData.toolCode.trim() || 'PT'}`
                  : isFirstAid
                    ? `إسعاف أولي: ${firstAidData.injuredName.trim() || 'مصاب'} (${firstAidData.injuryType || 'إصابة'})`
                    : form.title.trim() ||
                      (isVehicles && (vehicleData.driverName.trim() || vehicleData.vehicleType.trim())
                        ? `${vehicleData.vehicleType.trim() || 'مركبة'} — ${vehicleData.driverName.trim() || 'سائق'}`
                        : '');

    if (!resolvedTitle) {
      setError('العنوان / الوصف مطلوب.');
      return;
    }

    if (isFirstAid) {
      if (!firstAidData.injuredName.trim()) {
        setError('يرجى إدخال اسم المصاب.');
        return;
      }
      if (!firstAidData.injuryTime.trim()) {
        setError('يرجى تحديد وقت الإصابة.');
        return;
      }
      if (!firstAidData.injuryType.trim()) {
        setError('يرجى اختيار نوع الإصابة.');
        return;
      }
      if (!firstAidData.injuredBodyPart.trim()) {
        setError('يرجى إدخال الجزء المصاب.');
        return;
      }
      if (!firstAidData.actionTaken.trim()) {
        setError('يرجى اختيار الإجراء المتخذ.');
        return;
      }
      if (!firstAidData.firstAiderName.trim()) {
        setError('يرجى إدخال اسم المسعف.');
        return;
      }
      if (
        firstAidData.dispensedMedId === '__custom__' &&
        !firstAidData.dispensedMedication.trim()
      ) {
        setError('يرجى كتابة اسم العلاج المنصرف يدوياً.');
        return;
      }
      if (firstAidData.dispensedMedId && firstAidData.dispensedMedId !== '__custom__') {
        const selectedStock = firstAidClinicStock.find((it) => it.id === firstAidData.dispensedMedId);
        const reqQty = Math.max(0, Math.round(Number(firstAidData.dispensedQty) || 0));
        if (reqQty <= 0) {
          setError('يرجى إدخال الكمية المنصرفة (1 فأكثر) عند اختيار دواء من العيادة.');
          return;
        }
        const prevFA = editing ? extractFirstAidData(editing) : null;
        const prevSameQty =
          prevFA && prevFA.dispensedMedId === firstAidData.dispensedMedId ? prevFA.dispensedQty : 0;
        const deltaNeeded = Math.max(0, reqQty - prevSameQty);
        if (selectedStock && deltaNeeded > selectedStock.qty) {
          setError(
            `الرصيد المتاح في العيادة لـ "${selectedStock.name}" هو (${selectedStock.qty} ${selectedStock.unit}) فقط ولا يكفي لصرف (${deltaNeeded}).`,
          );
          return;
        }
      }
      if (!firstAidData.incidentDescription.trim()) {
        setError('يرجى إدخال وصف الحادث.');
        return;
      }
    }

    if (isElectricPanel) {
      if (electricData.panelType !== 'رئيسية' && electricData.panelType !== 'فرعية') {
        setError('يرجى اختيار نوع اللوحة (رئيسية / فرعية).');
        return;
      }
    }

    if (isPowerTool) {
      const cleanPtCode = powerToolData.toolCode.trim();
      if (!cleanPtCode) {
        setError('يرجى إدخال كود الأداة.');
        return;
      }
      const dupPt = findDuplicatePowerToolEntry(cleanPtCode, editing?.id);
      if (dupPt) {
        setError('هذا الكود مسجّل بالفعل لأداة أخرى — لا يمكن تكرار الكود');
        return;
      }
      if (!powerToolData.serialNumber.trim()) {
        setError('يرجى إدخال الرقم المتسلسل للأداة.');
        return;
      }
      if (!powerToolData.companyName.trim()) {
        setError('يرجى إدخال اسم الشركة / المقاول.');
        return;
      }
      if (!powerToolData.toolType.trim()) {
        setError('يرجى اختيار أو إدخال نوع المعدة / الأداة.');
        return;
      }
      if (!powerToolData.inspectorName.trim()) {
        setError('يرجى إدخال اسم الفاحص.');
        return;
      }
      if (
        normalizePowerToolStatus(powerToolData.toolStatus || form.status) === 'InProgress' &&
        !powerToolData.maintenanceReason.trim()
      ) {
        setError('يرجى تحديد أو كتابة سبب الصيانة عند اختيار حالة «تحت الصيانة».');
        return;
      }
    }

    if (isHeavyEquip) {
      const cleanHeavyCode = heavyEquipData.equipmentCode.trim();
      if (!cleanHeavyCode) {
        setError('يرجى إدخال كود المعدة.');
        return;
      }
      const dupHeavy = findDuplicateHeavyEquipEntry(cleanHeavyCode, editing?.id);
      if (dupHeavy) {
        setError('هذا الكود مسجّل بالفعل لمعدة أخرى — لا يمكن تكرار الكود');
        return;
      }
      if (!heavyEquipData.serialNumber.trim()) {
        setError('يرجى إدخال الرقم التسلسلي للمعدة.');
        return;
      }
      if (!heavyEquipData.companyName.trim()) {
        setError('يرجى إدخال اسم الشركة / المقاول.');
        return;
      }
      if (!heavyEquipData.inspectorName.trim()) {
        setError('يرجى إدخال اسم الفاحص.');
        return;
      }
      if (!HEAVY_EQUIP_TYPES.includes(heavyEquipData.equipmentType)) {
        setError('يرجى اختيار نوع المعدة.');
        return;
      }
      if (!heavyEquipData.brand.trim()) {
        setError('يرجى إدخال الماركة.');
        return;
      }
      if (!heavyEquipData.model.trim()) {
        setError('يرجى إدخال الموديل.');
        return;
      }
      if (!heavyEquipData.manufacturer.trim()) {
        setError('يرجى إدخال الشركة المصنّعة.');
        return;
      }
      if (!heavyEquipData.calibrationDate.trim()) {
        setError('يرجى تحديد تاريخ المعايرة.');
        return;
      }
      if (!heavyEquipData.calibrationExpiryDate.trim()) {
        setError('يرجى تحديد تاريخ انتهاء المعايرة.');
        return;
      }
    }

    if (isLiftingEquip) {
      const cleanEquipCode = liftingEquipData.equipmentCode.trim();
      if (!cleanEquipCode) {
        setError('يرجى إدخال كود المعدة.');
        return;
      }
      const dupEquip = findDuplicateLiftingEquipEntry(cleanEquipCode, editing?.id);
      if (dupEquip) {
        setError('هذا الكود مسجّل بالفعل لمعدة أخرى — لا يمكن تكرار الكود');
        return;
      }
      if (!liftingEquipData.companyName.trim()) {
        setError('يرجى إدخال اسم الشركة / المقاول.');
        return;
      }
      if (!liftingEquipData.inspectorName.trim()) {
        setError('يرجى إدخال اسم الفاحص.');
        return;
      }
      if (!LIFTING_EQUIP_TYPES.includes(liftingEquipData.equipmentType)) {
        setError('يرجى اختيار نوع معدة الرفع.');
        return;
      }
      if (!liftingEquipData.tonnage.trim() || Number(liftingEquipData.tonnage) <= 0) {
        setError('يرجى إدخال الحمولة بالطن بشكل صحيح.');
        return;
      }
      if (!liftingEquipData.manufacturer.trim()) {
        setError('يرجى إدخال الشركة المصنّعة.');
        return;
      }
      if (!liftingEquipData.model.trim()) {
        setError('يرجى إدخال الموديل.');
        return;
      }
      if (!liftingEquipData.brand.trim()) {
        setError('يرجى إدخال الماركة.');
        return;
      }
      if (!liftingEquipData.calibrationDate.trim()) {
        setError('يرجى تحديد تاريخ المعايرة.');
        return;
      }
      if (!liftingEquipData.calibrationExpiryDate.trim()) {
        setError('يرجى تحديد تاريخ انتهاء المعايرة.');
        return;
      }
    }

    if (isLiftingAcc) {
      const cleanToolCode = liftingAccData.toolCode.trim();
      if (!cleanToolCode) {
        setError('يرجى إدخال كود الأداة.');
        return;
      }
      const dupTool = findDuplicateLiftingToolEntry(cleanToolCode, editing?.id);
      if (dupTool) {
        setError('هذا الكود مسجّل بالفعل لأداة أخرى — لا يمكن تكرار الكود');
        return;
      }
      if (!liftingAccData.inspectorName.trim()) {
        setError('يرجى إدخال اسم الفاحص.');
        return;
      }
      if (!LIFTING_ACCESSORY_TYPES.includes(liftingAccData.accessoryType)) {
        setError('يرجى اختيار نوع ملحق الرفع.');
        return;
      }
      if (!liftingAccData.serialNumber.trim()) {
        setError('يرجى إدخال الرقم المتسلسل للمصنع.');
        return;
      }
      if (!liftingAccData.calibrationCertificateNumber.trim()) {
        setError('يرجى إدخال رقم شهادة المعايرة.');
        return;
      }
      if (!liftingAccData.calibrationDate.trim()) {
        setError('يرجى تحديد تاريخ المعايرة.');
        return;
      }
      if (!liftingAccData.calibrationExpiryDate.trim()) {
        setError('يرجى تحديد تاريخ انتهاء المعايرة.');
        return;
      }
    }

    if (isSafetyHarness) {
      const cleanHarnessCode = harnessData.harnessCode.trim();
      if (!cleanHarnessCode) {
        setError('يرجى إدخال كود / الرقم التسلسلي لحزام الأمان.');
        return;
      }
      const dupMatch = findDuplicateHarnessEntry(cleanHarnessCode, editing?.id);
      if (dupMatch) {
        setError('هذا الكود مسجّل بالفعل لحزام آخر — لا يمكن تكرار الكود');
        return;
      }
      if (!harnessData.company.trim()) {
        setError('يرجى إدخال اسم الشركة / المقاول المسؤول عن الحزام.');
        return;
      }
      if (!harnessData.inspectionDate.trim()) {
        setError('يرجى تحديد تاريخ فحص الحزام.');
        return;
      }
      if (harnessData.harnessImages.length > 4) {
        setError('الحد الأقصى لصور حزام الأمان 4 صور (4 / 4) فقط.');
        return;
      }
      if (harnessData.checklistImages.length > 4) {
        setError('الحد الأقصى لصور قائمة الفحص 4 صور (4 / 4) فقط.');
        return;
      }
    }

    if (isStoreInspection) {
      if (!storeData.storekeeperName.trim()) {
        setError('يرجى إدخال اسم أمين المخزن في الحقل المخصص.');
        return;
      }
      if (!storeData.nextInspectionDate.trim()) {
        setError('يرجى تحديد تاريخ الفحص القادم.');
        return;
      }
      if (storeData.warehouseImages.length > 4 || storeData.checklistImages.length > 4) {
        setError('الحد الأقصى 4 صور في كل من صور المخزن وصور قائمة الفحص.');
        return;
      }
    }

    if (isFireExtinguisher) {
      if (!fireData.extinguisherType.trim()) {
        setError('يرجى اختيار نوع الطفاية.');
        return;
      }
      if (!fireData.size.trim()) {
        setError('يرجى اختيار حجم الطفاية.');
        return;
      }
      if (!fireData.location.trim()) {
        setError('يرجى إدخال مكان الطفاية في الموقع.');
        return;
      }
      if (!fireData.company.trim()) {
        setError('يرجى إدخال اسم الشركة المسؤولة عن الطفاية.');
        return;
      }
      if (form.status === 'InProgress' && !fireData.maintenanceType.trim()) {
        setError('يرجى تحديد نوع الصيانة عند اختيار حالة «صيانة».');
        return;
      }
      if (fireData.extinguisherImages.length > 2) {
        setError('الحد الأقصى لصور الطفاية صورتان (2 / 2) فقط.');
        return;
      }
      if (fireData.checklistImages.length > 4) {
        setError('الحد الأقصى لصور قائمة الفحص 4 صور (4 / 4) فقط.');
        return;
      }
    }

    if (isVehicles) {
      if (!vehicleData.driverName.trim()) {
        setError('يرجى إدخال اسم السائق في الحقل المخصص.');
        return;
      }
      if (!vehicleData.vehicleType.trim()) {
        setError('يرجى إدخال نوع المركبة في الحقل المخصص.');
        return;
      }
      if (vehicleData.checklistPhotos.length < 2) {
        setChecklistWarning('يجب إرفاق صورتين على الأقل لقائمة الفحص (من 2 إلى 5 صور).');
        setError('يجب إرفاق من 2 إلى 5 صور لقائمة الفحص قبل الحفظ.');
        return;
      }
      if (vehicleData.checklistPhotos.length > 5) {
        setChecklistWarning('الحد الأقصى لصور قائمة الفحص هو 5 صور فقط.');
        setError('الحد الأقصى لصور قائمة الفحص هو 5 صور فقط.');
        return;
      }
    }

    setSaving(true);
    setError(null);

    let extraObj: Record<string, unknown> = {};
    if (moduleId === 'accident') extraObj = { accClasses };
    if (moduleId === 'employee_violation') extraObj = { ncwChecks };
    if (moduleId === 'minutes') extraObj = { momItems };
    if (isViolations) {
      const existingExtra = safeParseJson<Record<string, unknown>>(form.extraJson, {});
      extraObj = { ...existingExtra, images: violationImages };
    }

    const computedQty =
      moduleId === 'minutes' && momItems.length > 0
        ? momItems.length
        : moduleId === 'weekly'
          ? form.attendance || form.quantity
          : isFireExtinguisher ||
              isElectricPanel ||
              isSafetyHarness ||
              isLiftingAcc ||
              isHeavyEquip ||
              isPowerTool
            ? 1
            : isLiftingEquip
              ? Math.max(1, Number(liftingEquipData.tonnage) || 1)
              : isFirstAid
                ? Math.max(0, Math.round(Number(firstAidData.dispensedQty) || 0))
                : form.quantity;

    const computedHours =
      moduleId === 'weekly'
        ? Math.round((form.attendance || 0) * 0.5 * 10) / 10
        : form.hours;

    const lockedColor: SafetyColorCode =
      isInspection &&
      !isStoreInspection &&
      !isFireExtinguisher &&
      !isElectricPanel &&
      !isSafetyHarness &&
      !isLiftingAcc &&
      !isLiftingEquip &&
      !isHeavyEquip &&
      !isPowerTool &&
      !isFirstAid &&
      form.status === 'Fail'
        ? 'Red'
        : form.colorCode || '';

    const finalStatus: PortalEntryStatus = isFireExtinguisher
      ? normalizeFireStatus(form.status)
      : isLiftingEquip
        ? normalizeLiftingEquipStatus(form.status)
        : isHeavyEquip
          ? normalizeHeavyEquipStatus(form.status)
          : isPowerTool
            ? normalizePowerToolStatus(form.status)
            : isStoreInspection || isElectricPanel || isSafetyHarness || isLiftingAcc
              ? form.status === 'Fail'
                ? 'Fail'
                : 'Pass'
              : isFirstAid
                ? 'Closed'
                : form.status;

    const fireStatusNormalized: FireEntryStatus = normalizeFireStatus(finalStatus);
    const cleanedMaintType = fireStatusNormalized === 'InProgress' ? fireData.maintenanceType.trim() : fireData.maintenanceType.trim();

    let normalizedFireTimeline: FireTimelineEvent[] = [];
    if (isFireExtinguisher) {
      const eventDate = getTodayIso();
      if (fireData.timeline.length > 0) {
        normalizedFireTimeline = [...fireData.timeline];
        if (fireStatusNormalized === 'InProgress') {
          const lastEv = normalizedFireTimeline[normalizedFireTimeline.length - 1];
          const alreadyLogged =
            lastEv &&
            lastEv.type === 'maintenance' &&
            lastEv.date === eventDate &&
            (lastEv.maintenanceType || '') === cleanedMaintType;
          if (!alreadyLogged) {
            normalizedFireTimeline.push({
              id: `fe-maint-${Date.now()}`,
              date: eventDate,
              type: 'maintenance',
              title: cleanedMaintType ? `صيانة: ${cleanedMaintType}` : 'تحويل الطفاية للصيانة',
              status: 'InProgress',
              maintenanceType: cleanedMaintType || undefined,
              notes: [
                cleanedMaintType ? `نوع الصيانة: ${cleanedMaintType}` : '',
                fireData.location.trim() ? `المكان: ${fireData.location.trim()}` : '',
                fireData.company.trim() ? `الشركة: ${fireData.company.trim()}` : '',
              ]
                .filter(Boolean)
                .join(' · '),
            });
          }
        }
      } else {
        normalizedFireTimeline = [
          {
            id: `fe-entry-${Date.now()}`,
            date: form.date || eventDate,
            type: 'entry',
            title: 'تاريخ دخول الطفاية للموقع',
            status: fireStatusNormalized,
            notes: [
              `${fireData.extinguisherType} · ${fireData.size}`,
              fireData.location.trim() ? `المكان: ${fireData.location.trim()}` : '',
              fireData.company.trim() ? `الشركة: ${fireData.company.trim()}` : '',
            ]
              .filter(Boolean)
              .join(' — '),
          },
          fireStatusNormalized === 'InProgress'
            ? {
                id: `fe-maint-${Date.now() + 1}`,
                date: form.date || eventDate,
                type: 'maintenance',
                title: cleanedMaintType ? `صيانة: ${cleanedMaintType}` : 'تسجيل الطفاية قيد الصيانة',
                status: 'InProgress',
                maintenanceType: cleanedMaintType || undefined,
                notes: cleanedMaintType
                  ? `الحالة: صيانة — نوع الصيانة: ${cleanedMaintType}`
                  : 'الحالة: صيانة',
              }
            : {
                id: `fe-check-${Date.now() + 1}`,
                date: form.date || eventDate,
                type: 'inspection',
                title: 'الفحص الدوري المسجّل',
                status: fireStatusNormalized,
                notes:
                  fireStatusNormalized === 'Fail'
                    ? 'الحالة: مرفوض — تحتاج صيانة أو إعادة تعبئة'
                    : 'الحالة: مقبول — جاهزة للاستخدام',
              },
        ];
      }
    }

    const firePayloadData: FireExtinguisherExtraData = {
      ...fireData,
      location: fireData.location.trim(),
      company: fireData.company.trim(),
      maintenanceType: cleanedMaintType,
      fireStatus: fireStatusNormalized,
      timeline: normalizedFireTimeline,
    };

    const harnessStatusNormalized: 'Pass' | 'Fail' = finalStatus === 'Fail' ? 'Fail' : 'Pass';
    let normalizedHarnessTimeline: HarnessTimelineEvent[] = [];
    if (isSafetyHarness) {
      const hDate = harnessData.inspectionDate.trim() || getTodayIso();
      if (harnessData.timeline.length > 0) {
        normalizedHarnessTimeline = [...harnessData.timeline];
      } else {
        normalizedHarnessTimeline = [
          {
            id: `sh-entry-${Date.now()}`,
            date: hDate,
            type: 'entry',
            title: 'دخول حزام الأمان إلى الموقع',
            status: harnessStatusNormalized,
            notes: [
              `كود الحزام: ${harnessData.harnessCode.trim()}`,
              harnessData.company.trim() ? `الشركة: ${harnessData.company.trim()}` : '',
            ]
              .filter(Boolean)
              .join(' — '),
          },
          {
            id: `sh-check-${Date.now() + 1}`,
            date: hDate,
            type: 'inspection',
            title: 'الفحص الدوري المسجّل لحزام الأمان',
            status: harnessStatusNormalized,
            notes:
              harnessStatusNormalized === 'Fail'
                ? 'نتيجة الفحص: مرفوض — يُمنع الاستخدام لحين الصيانة أو الاستبدال'
                : 'نتيجة الفحص: مقبول — صالح للعمل على المرتفعات',
          },
        ];
      }
    }

    const harnessPayloadData: SafetyHarnessExtraData = {
      harnessCode: harnessData.harnessCode.trim(),
      company: harnessData.company.trim(),
      inspectionDate: harnessData.inspectionDate.trim() || getTodayIso(),
      harnessImages: harnessData.harnessImages.slice(0, 4),
      checklistImages: harnessData.checklistImages.slice(0, 4),
      timeline: normalizedHarnessTimeline,
    };

    const liftingAccPayloadData: LiftingAccessoryExtraData = {
      toolCode: liftingAccData.toolCode.trim(),
      inspectorName: liftingAccData.inspectorName.trim(),
      accessoryType: liftingAccData.accessoryType,
      serialNumber: liftingAccData.serialNumber.trim(),
      calibrationCertificateNumber: liftingAccData.calibrationCertificateNumber.trim(),
      calibrationDate: liftingAccData.calibrationDate.trim(),
      calibrationExpiryDate: liftingAccData.calibrationExpiryDate.trim(),
      toolImages: liftingAccData.toolImages.slice(0, 6),
      checklistImages: liftingAccData.checklistImages.slice(0, 6),
    };

    const equipStatusNormalized = normalizeLiftingEquipStatus(finalStatus);
    let normalizedLiftingEquipTimeline: LiftingEquipTimelineEvent[] = [];
    if (isLiftingEquip) {
      const evToday = getTodayIso();
      const baseCalDate = liftingEquipData.calibrationDate.trim() || evToday;
      if (liftingEquipData.timeline.length > 0) {
        normalizedLiftingEquipTimeline = [...liftingEquipData.timeline];
        if (equipStatusNormalized === 'InProgress') {
          const lastEv = normalizedLiftingEquipTimeline[normalizedLiftingEquipTimeline.length - 1];
          const alreadyLogged =
            lastEv && lastEv.type === 'maintenance' && lastEv.date === evToday;
          if (!alreadyLogged) {
            normalizedLiftingEquipTimeline.push({
              id: `le-maint-${Date.now()}`,
              date: evToday,
              type: 'maintenance',
              title: 'تحويل المعدة إلى الصيانة',
              status: 'InProgress',
              performedBy: liftingEquipData.inspectorName.trim() || undefined,
              notes: [
                liftingEquipData.equipmentType,
                liftingEquipData.companyName.trim()
                  ? `الشركة: ${liftingEquipData.companyName.trim()}`
                  : '',
              ]
                .filter(Boolean)
                .join(' · '),
            });
          }
        }
      } else {
        normalizedLiftingEquipTimeline = [
          {
            id: `le-entry-${Date.now()}`,
            date: baseCalDate,
            type: 'entry',
            title: 'دخول معدة الرفع إلى الموقع',
            status: equipStatusNormalized,
            performedBy: liftingEquipData.inspectorName.trim() || undefined,
            notes: [
              liftingEquipData.equipmentType,
              liftingEquipData.tonnage.trim() ? `الحمولة: ${liftingEquipData.tonnage.trim()} طن` : '',
              liftingEquipData.companyName.trim()
                ? `الشركة: ${liftingEquipData.companyName.trim()}`
                : '',
            ]
              .filter(Boolean)
              .join(' — '),
          },
          equipStatusNormalized === 'InProgress'
            ? {
                id: `le-maint-${Date.now() + 1}`,
                date: evToday,
                type: 'maintenance',
                title: 'تسجيل المعدة قيد الصيانة',
                status: 'InProgress',
                performedBy: liftingEquipData.inspectorName.trim() || undefined,
                notes: 'الحالة: صيانة — متوقفة عن التشغيل لحين إتمام الإصلاح واعتماد الفحص.',
              }
            : {
                id: `le-cal-${Date.now() + 1}`,
                date: baseCalDate,
                type: 'calibration',
                title: liftingEquipData.calibrationCertNumber.trim()
                  ? `فحص ومعايرة — شهادة ${liftingEquipData.calibrationCertNumber.trim()}`
                  : 'الفحص الدوري والمعايرة الأولية',
                status: equipStatusNormalized,
                performedBy: liftingEquipData.inspectorName.trim() || undefined,
                notes: liftingEquipData.calibrationExpiryDate.trim()
                  ? `تنتهي المعايرة في: ${liftingEquipData.calibrationExpiryDate.trim()}`
                  : undefined,
              },
        ];
      }
    }

    const liftingEquipPayloadData: LiftingEquipmentExtraData = {
      equipmentCode: liftingEquipData.equipmentCode.trim(),
      companyName: liftingEquipData.companyName.trim(),
      inspectorName: liftingEquipData.inspectorName.trim(),
      equipmentType: liftingEquipData.equipmentType,
      tonnage: liftingEquipData.tonnage.trim(),
      manufacturer: liftingEquipData.manufacturer.trim(),
      model: liftingEquipData.model.trim(),
      brand: liftingEquipData.brand.trim(),
      operatorLicenseNumber: liftingEquipData.operatorLicenseNumber.trim(),
      operatorLicenseExpiry: liftingEquipData.operatorLicenseExpiry.trim(),
      calibrationCertNumber: liftingEquipData.calibrationCertNumber.trim(),
      calibrationDate: liftingEquipData.calibrationDate.trim(),
      calibrationExpiryDate: liftingEquipData.calibrationExpiryDate.trim(),
      equipStatus: equipStatusNormalized,
      equipmentImages: liftingEquipData.equipmentImages.slice(0, 6),
      operatorPhoto: liftingEquipData.operatorPhoto || '',
      operatorLicenseImages: liftingEquipData.operatorLicenseImages.slice(0, 4),
      calibrationCertImages: liftingEquipData.calibrationCertImages.slice(0, 6),
      checklistImages: liftingEquipData.checklistImages.slice(0, 6),
      timeline: normalizedLiftingEquipTimeline,
    };

    const heavyStatusNormalized = normalizeHeavyEquipStatus(finalStatus);
    let normalizedHeavyEquipTimeline: HeavyEquipTimelineEvent[] = [];
    if (isHeavyEquip) {
      const evToday = getTodayIso();
      const baseCalDate = heavyEquipData.calibrationDate.trim() || evToday;
      if (heavyEquipData.timeline.length > 0) {
        normalizedHeavyEquipTimeline = [...heavyEquipData.timeline];
        if (heavyStatusNormalized === 'InProgress') {
          const lastEv = normalizedHeavyEquipTimeline[normalizedHeavyEquipTimeline.length - 1];
          const alreadyLogged =
            lastEv && lastEv.type === 'maintenance' && lastEv.date === evToday;
          if (!alreadyLogged) {
            normalizedHeavyEquipTimeline.push({
              id: `he-maint-${Date.now()}`,
              date: evToday,
              type: 'maintenance',
              title: 'تحويل المعدة الثقيلة إلى الصيانة',
              status: 'InProgress',
              performedBy: heavyEquipData.inspectorName.trim() || undefined,
              notes: [
                heavyEquipData.equipmentType,
                heavyEquipData.companyName.trim()
                  ? `الشركة: ${heavyEquipData.companyName.trim()}`
                  : '',
              ]
                .filter(Boolean)
                .join(' · '),
            });
          }
        }
      } else {
        normalizedHeavyEquipTimeline = [
          {
            id: `he-entry-${Date.now()}`,
            date: baseCalDate,
            type: 'entry',
            title: 'دخول المعدة الثقيلة إلى الموقع',
            status: heavyStatusNormalized,
            performedBy: heavyEquipData.inspectorName.trim() || undefined,
            notes: [
              heavyEquipData.equipmentType,
              heavyEquipData.serialNumber.trim()
                ? `سيريال: ${heavyEquipData.serialNumber.trim()}`
                : '',
              heavyEquipData.companyName.trim()
                ? `الشركة: ${heavyEquipData.companyName.trim()}`
                : '',
            ]
              .filter(Boolean)
              .join(' — '),
          },
          heavyStatusNormalized === 'InProgress'
            ? {
                id: `he-maint-${Date.now() + 1}`,
                date: evToday,
                type: 'maintenance',
                title: 'تسجيل المعدة قيد الصيانة',
                status: 'InProgress',
                performedBy: heavyEquipData.inspectorName.trim() || undefined,
                notes: 'الحالة: صيانة — متوقفة عن التشغيل لحين إتمام الإصلاح واعتماد الفحص.',
              }
            : {
                id: `he-cal-${Date.now() + 1}`,
                date: baseCalDate,
                type: 'calibration',
                title: heavyEquipData.calibrationCertNumber.trim()
                  ? `فحص ومعايرة — شهادة ${heavyEquipData.calibrationCertNumber.trim()}`
                  : 'الفحص الدوري والمعايرة الأولية',
                status: heavyStatusNormalized,
                performedBy: heavyEquipData.inspectorName.trim() || undefined,
                notes: heavyEquipData.calibrationExpiryDate.trim()
                  ? `تنتهي المعايرة في: ${heavyEquipData.calibrationExpiryDate.trim()}`
                  : undefined,
              },
        ];
      }
    }

    const heavyEquipPayloadData: HeavyEquipmentExtraData = {
      equipmentCode: heavyEquipData.equipmentCode.trim(),
      serialNumber: heavyEquipData.serialNumber.trim(),
      companyName: heavyEquipData.companyName.trim(),
      inspectorName: heavyEquipData.inspectorName.trim(),
      equipmentType: heavyEquipData.equipmentType,
      brand: heavyEquipData.brand.trim(),
      model: heavyEquipData.model.trim(),
      manufacturer: heavyEquipData.manufacturer.trim(),
      operatorLicenseNumber: heavyEquipData.operatorLicenseNumber.trim(),
      operatorLicenseExpiry: heavyEquipData.operatorLicenseExpiry.trim(),
      calibrationCertNumber: heavyEquipData.calibrationCertNumber.trim(),
      calibrationDate: heavyEquipData.calibrationDate.trim(),
      calibrationExpiryDate: heavyEquipData.calibrationExpiryDate.trim(),
      equipStatus: heavyStatusNormalized,
      equipmentImages: heavyEquipData.equipmentImages.slice(0, 6),
      operatorPhoto: heavyEquipData.operatorPhoto || '',
      operatorLicenseImages: heavyEquipData.operatorLicenseImages.slice(0, 4),
      calibrationCertImages: heavyEquipData.calibrationCertImages.slice(0, 6),
      checklistImages: heavyEquipData.checklistImages.slice(0, 6),
      timeline: normalizedHeavyEquipTimeline,
    };

    const vehicleExtraJsonStr = isVehicles ? buildSafeVehicleExtraJson(vehicleData) : '';
    const storeExtraJsonStr = isStoreInspection ? buildSafeStoreExtraJson(storeData) : '';
    const fireExtraJsonStr = isFireExtinguisher ? buildSafeFireExtraJson(firePayloadData) : '';
    const electricExtraJsonStr = isElectricPanel ? buildSafeElectricExtraJson(electricData) : '';
    const harnessExtraJsonStr = isSafetyHarness ? buildSafeHarnessExtraJson(harnessPayloadData) : '';
    const liftingAccExtraJsonStr = isLiftingAcc ? buildSafeLiftingAccExtraJson(liftingAccPayloadData) : '';
    const liftingEquipExtraJsonStr = isLiftingEquip
      ? buildSafeLiftingEquipExtraJson(liftingEquipPayloadData)
      : '';
    const heavyEquipExtraJsonStr = isHeavyEquip
      ? buildSafeHeavyEquipExtraJson(heavyEquipPayloadData)
      : '';

    const ptStatusNormalized = normalizePowerToolStatus(finalStatus);
    const ptMaintReasonClean =
      ptStatusNormalized === 'InProgress' ? powerToolData.maintenanceReason.trim() : '';
    let normalizedPowerToolTimeline: PowerToolTimelineEvent[] = [];
    if (isPowerTool) {
      const evToday = getTodayIso();
      if (powerToolData.timeline.length > 0) {
        normalizedPowerToolTimeline = [...powerToolData.timeline];
        if (ptStatusNormalized === 'InProgress') {
          const lastEv = normalizedPowerToolTimeline[normalizedPowerToolTimeline.length - 1];
          const alreadyLogged =
            lastEv &&
            lastEv.type === 'maintenance' &&
            lastEv.date === evToday &&
            (lastEv.maintenanceReason || '') === ptMaintReasonClean;
          if (!alreadyLogged) {
            normalizedPowerToolTimeline.push({
              id: `pt-maint-${Date.now()}`,
              date: evToday,
              type: 'maintenance',
              title: ptMaintReasonClean
                ? `تحويل الأداة إلى تحت الصيانة — ${ptMaintReasonClean}`
                : 'تحويل الأداة إلى تحت الصيانة',
              status: 'InProgress',
              maintenanceReason: ptMaintReasonClean || undefined,
              performedBy: powerToolData.inspectorName.trim() || undefined,
              notes: [
                powerToolData.toolType.trim(),
                powerToolData.companyName.trim() ? `الشركة: ${powerToolData.companyName.trim()}` : '',
                ptMaintReasonClean ? `سبب الصيانة: ${ptMaintReasonClean}` : '',
              ]
                .filter(Boolean)
                .join(' · '),
            });
          }
        }
      } else {
        normalizedPowerToolTimeline = [
          {
            id: `pt-entry-${Date.now()}`,
            date: evToday,
            type: 'entry',
            title: 'دخول الأداة الكهربائية إلى الموقع',
            status: ptStatusNormalized,
            performedBy: powerToolData.inspectorName.trim() || undefined,
            notes: [
              powerToolData.toolType.trim(),
              powerToolData.companyName.trim() ? `الشركة: ${powerToolData.companyName.trim()}` : '',
              powerToolData.serialNumber.trim()
                ? `سيريال: ${powerToolData.serialNumber.trim()}`
                : '',
            ]
              .filter(Boolean)
              .join(' — '),
          },
          ptStatusNormalized === 'InProgress'
            ? {
                id: `pt-maint-${Date.now() + 1}`,
                date: evToday,
                type: 'maintenance',
                title: ptMaintReasonClean
                  ? `تسجيل الأداة تحت الصيانة — ${ptMaintReasonClean}`
                  : 'تسجيل الأداة تحت الصيانة',
                status: 'InProgress',
                maintenanceReason: ptMaintReasonClean || undefined,
                performedBy: powerToolData.inspectorName.trim() || undefined,
                notes: ptMaintReasonClean
                  ? `سبب الصيانة: ${ptMaintReasonClean} — متوقفة عن الاستخدام لحين الإصلاح.`
                  : 'الحالة: تحت الصيانة — متوقفة عن الاستخدام لحين الصيانة واعتماد الفحص.',
              }
            : {
                id: `pt-check-${Date.now() + 1}`,
                date: evToday,
                type: 'inspection',
                title: 'الفحص الدوري الأولي للأداة',
                status: ptStatusNormalized,
                performedBy: powerToolData.inspectorName.trim() || undefined,
                notes:
                  ptStatusNormalized === 'Fail'
                    ? 'نتيجة الفحص: مرفوض — يُمنع الاستخدام'
                    : 'نتيجة الفحص: مقبول — الأداة صالحة للتشغيل',
              },
        ];
      }
    }

    const powerToolPayloadData: PowerToolExtraData = {
      toolCode: powerToolData.toolCode.trim(),
      serialNumber: powerToolData.serialNumber.trim(),
      companyName: powerToolData.companyName.trim(),
      toolType: powerToolData.toolType.trim(),
      inspectorName: powerToolData.inspectorName.trim(),
      toolStatus: ptStatusNormalized,
      maintenanceReason: ptMaintReasonClean,
      toolImages: powerToolData.toolImages.slice(0, 6),
      checklistImages: powerToolData.checklistImages.slice(0, 6),
      timeline: normalizedPowerToolTimeline,
    };
    const powerToolExtraJsonStr = isPowerTool
      ? buildSafePowerToolExtraJson(powerToolPayloadData)
      : '';

    const firstAidPayloadData: FirstAidExtraData = {
      injuredName: firstAidData.injuredName.trim(),
      workerCode: firstAidData.workerCode.trim(),
      jobTitle: firstAidData.jobTitle.trim(),
      companyName: firstAidData.companyName.trim(),
      injuryTime: firstAidData.injuryTime.trim() || nowDateTimeLocal(),
      injuryType: firstAidData.injuryType.trim() || FIRST_AID_INJURY_TYPES[0],
      injuredBodyPart: firstAidData.injuredBodyPart.trim(),
      actionTaken: firstAidData.actionTaken.trim() || FIRST_AID_CLINIC_ACTIONS[0],
      firstAiderName: firstAidData.firstAiderName.trim(),
      dispensedMedId:
        firstAidData.dispensedMedId === '__custom__' ? '' : firstAidData.dispensedMedId.trim(),
      dispensedMedication: firstAidData.dispensedMedication.trim(),
      dispensedQty: firstAidData.dispensedMedication.trim()
        ? Math.max(0, Math.round(Number(firstAidData.dispensedQty) || 0))
        : 0,
      dispensedUnit: firstAidData.dispensedUnit.trim(),
      incidentDescription: firstAidData.incidentDescription.trim(),
    };
    const firstAidExtraJsonStr = isFirstAid
      ? buildSafeFirstAidExtraJson(firstAidPayloadData)
      : '';

    const vehicleEarliestExpiry = isVehicles
      ? earliestIsoDate(vehicleData.driverLicenseExpiry, vehicleData.vehicleLicenseExpiry) || form.calExpiry
      : isStoreInspection
        ? storeData.nextInspectionDate.trim()
        : form.calExpiry;

    try {
      if (isVehicles) {
        writeLocalVehicleMedia(
          [editing?.id || '', form.reference || '', form.itemCode || ''],
          vehicleData,
        );
      }
      if (isStoreInspection) {
        writeLocalStoreMedia(
          [editing?.id || '', form.reference || '', form.itemCode || ''],
          storeData,
        );
      }
      if (isFireExtinguisher) {
        writeLocalFireMedia(
          [editing?.id || '', form.reference || '', form.itemCode || ''],
          firePayloadData,
        );
        setFireLocalVersion((v) => v + 1);
      }
      if (isElectricPanel) {
        writeLocalElectricMedia(
          [editing?.id || '', form.reference || '', form.itemCode || ''],
          electricData,
        );
        setElectricLocalVersion((v) => v + 1);
      }
      if (isSafetyHarness) {
        writeLocalHarnessMedia(
          [editing?.id || '', harnessPayloadData.harnessCode],
          harnessPayloadData,
        );
        setHarnessLocalVersion((v) => v + 1);
      }
      if (isLiftingAcc) {
        writeLocalLiftingAccMedia(
          [editing?.id || '', liftingAccPayloadData.toolCode],
          liftingAccPayloadData,
        );
        setLiftingAccLocalVersion((v) => v + 1);
      }
      if (isLiftingEquip) {
        writeLocalLiftingEquipMedia(
          [editing?.id || '', liftingEquipPayloadData.equipmentCode],
          liftingEquipPayloadData,
        );
        setLiftingEquipLocalVersion((v) => v + 1);
      }
      if (isHeavyEquip) {
        writeLocalHeavyEquipMedia(
          [editing?.id || '', heavyEquipPayloadData.equipmentCode],
          heavyEquipPayloadData,
        );
        setHeavyEquipLocalVersion((v) => v + 1);
      }
      if (isPowerTool) {
        writeLocalPowerToolMedia(
          [editing?.id || '', powerToolPayloadData.toolCode],
          powerToolPayloadData,
        );
        setPowerToolLocalVersion((v) => v + 1);
      }
      if (isFirstAid) {
        writeLocalFirstAidData(
          [editing?.id || '', firstAidPayloadData.workerCode],
          firstAidPayloadData,
        );
      }
      const savedId = await savePortalEntry(
        {
          ...form,
          title: resolvedTitle,
          reference: isSafetyHarness
            ? harnessPayloadData.harnessCode
            : isLiftingAcc
              ? liftingAccPayloadData.toolCode
              : isLiftingEquip
                ? liftingEquipPayloadData.equipmentCode
                : isHeavyEquip
                  ? heavyEquipPayloadData.equipmentCode
                  : isPowerTool
                    ? powerToolPayloadData.toolCode
                    : isFirstAid
                      ? firstAidPayloadData.workerCode
                      : form.reference,
          itemCode: isSafetyHarness
            ? harnessPayloadData.harnessCode
            : isLiftingAcc
              ? liftingAccPayloadData.toolCode
              : isLiftingEquip
                ? liftingEquipPayloadData.equipmentCode
                : isHeavyEquip
                  ? heavyEquipPayloadData.equipmentCode
                  : isPowerTool
                    ? powerToolPayloadData.toolCode
                    : isFirstAid
                      ? firstAidPayloadData.workerCode
                      : form.itemCode,
          date: isSafetyHarness
            ? harnessPayloadData.inspectionDate
            : isLiftingAcc
              ? liftingAccPayloadData.calibrationDate || getTodayIso()
              : isLiftingEquip
                ? liftingEquipPayloadData.calibrationDate || getTodayIso()
                : isHeavyEquip
                  ? heavyEquipPayloadData.calibrationDate || getTodayIso()
                  : isPowerTool
                    ? getTodayIso()
                    : isFirstAid
                      ? firstAidPayloadData.injuryTime.slice(0, 10) || getTodayIso()
                      : form.date,
          location: isFireExtinguisher
            ? fireData.location.trim()
            : isElectricPanel ||
                isSafetyHarness ||
                isLiftingAcc ||
                isLiftingEquip ||
                isHeavyEquip ||
                isPowerTool ||
                isFirstAid
              ? ''
              : form.location,
          contractor: isSafetyHarness
            ? harnessPayloadData.company
            : isFireExtinguisher
              ? fireData.company.trim()
              : isLiftingEquip
                ? liftingEquipPayloadData.companyName
                : isHeavyEquip
                  ? heavyEquipPayloadData.companyName
                  : isPowerTool
                    ? powerToolPayloadData.companyName
                    : isFirstAid
                      ? firstAidPayloadData.companyName
                      : isElectricPanel || isLiftingAcc
                        ? ''
                        : form.contractor,
          owner: isSafetyHarness
            ? ''
            : isLiftingAcc
              ? liftingAccPayloadData.inspectorName
              : isLiftingEquip
                ? liftingEquipPayloadData.inspectorName
                : isHeavyEquip
                  ? heavyEquipPayloadData.inspectorName
                  : isPowerTool
                    ? powerToolPayloadData.inspectorName
                    : isFirstAid
                      ? firstAidPayloadData.firstAiderName
                      : form.owner,
          status: finalStatus,
          severity:
            isStoreInspection ||
            isFireExtinguisher ||
            isElectricPanel ||
            isSafetyHarness ||
            isLiftingAcc ||
            isLiftingEquip ||
            isHeavyEquip ||
            isPowerTool ||
            isFirstAid
              ? 'Medium'
              : form.severity,
          serial:
            isStoreInspection ||
            isFireExtinguisher ||
            isElectricPanel ||
            isSafetyHarness ||
            isLiftingEquip ||
            isFirstAid
              ? ''
              : isLiftingAcc
                ? liftingAccPayloadData.serialNumber
                : isHeavyEquip
                  ? heavyEquipPayloadData.serialNumber
                  : isPowerTool
                    ? powerToolPayloadData.serialNumber
                    : form.serial,
          workerCode:
            isFireExtinguisher ||
            isElectricPanel ||
            isSafetyHarness ||
            isLiftingAcc ||
            isLiftingEquip ||
            isHeavyEquip ||
            isPowerTool
              ? ''
              : isFirstAid
                ? firstAidPayloadData.workerCode
                : form.workerCode,
          workerName:
            isFireExtinguisher ||
            isElectricPanel ||
            isSafetyHarness ||
            isLiftingAcc ||
            isLiftingEquip ||
            isHeavyEquip ||
            isPowerTool
              ? ''
              : isFirstAid
                ? firstAidPayloadData.injuredName
                : form.workerName,
          notes:
            isSafetyHarness ||
            isLiftingAcc ||
            isLiftingEquip ||
            isHeavyEquip ||
            isPowerTool
              ? ''
              : isFirstAid
                ? firstAidPayloadData.incidentDescription
                : form.notes,
          operator: isVehicles
            ? vehicleData.driverName.trim()
            : isStoreInspection
              ? storeData.storekeeperName.trim()
              : isLiftingEquip
                ? liftingEquipPayloadData.operatorLicenseNumber
                : isHeavyEquip
                  ? heavyEquipPayloadData.operatorLicenseNumber
                  : isFireExtinguisher ||
                      isElectricPanel ||
                      isSafetyHarness ||
                      isLiftingAcc ||
                      isPowerTool ||
                      isFirstAid
                    ? ''
                    : form.operator,
          dueDate: isLiftingEquip
            ? liftingEquipPayloadData.operatorLicenseExpiry
            : isHeavyEquip
              ? heavyEquipPayloadData.operatorLicenseExpiry
              : form.dueDate,
          bodyPart: isFirstAid ? firstAidPayloadData.injuredBodyPart : form.bodyPart,
          injuryNature: isFirstAid ? firstAidPayloadData.injuryType : form.injuryNature,
          subType: isVehicles
            ? vehicleData.vehicleType.trim()
            : isFireExtinguisher
              ? fireData.extinguisherType
              : isElectricPanel
                ? electricData.panelType
                : isSafetyHarness
                  ? ''
                  : isLiftingAcc
                    ? liftingAccPayloadData.accessoryType
                    : isLiftingEquip
                      ? liftingEquipPayloadData.equipmentType
                      : isHeavyEquip
                        ? heavyEquipPayloadData.equipmentType
                        : isPowerTool
                          ? powerToolPayloadData.toolType
                          : isFirstAid
                            ? firstAidPayloadData.actionTaken
                            : form.subType,
          classification: isFireExtinguisher
            ? fireData.size
            : isLiftingAcc
              ? liftingAccPayloadData.calibrationCertificateNumber
              : isLiftingEquip
                ? liftingEquipPayloadData.calibrationCertNumber
                : isHeavyEquip
                  ? heavyEquipPayloadData.calibrationCertNumber
                  : isFirstAid
                    ? firstAidPayloadData.jobTitle
                    : form.classification,
          calExpiry:
            isFireExtinguisher || isElectricPanel || isSafetyHarness || isPowerTool || isFirstAid
              ? ''
              : isLiftingAcc
                ? liftingAccPayloadData.calibrationExpiryDate
                : isLiftingEquip
                  ? liftingEquipPayloadData.calibrationExpiryDate
                  : isHeavyEquip
                    ? heavyEquipPayloadData.calibrationExpiryDate
                    : vehicleEarliestExpiry,
          module: moduleId,
          quantity: computedQty,
          hours: computedHours,
          colorCode:
            isStoreInspection ||
            isFireExtinguisher ||
            isElectricPanel ||
            isSafetyHarness ||
            isLiftingAcc ||
            isLiftingEquip ||
            isHeavyEquip ||
            isPowerTool ||
            isFirstAid
              ? ''
              : lockedColor,
          extraJson: isVehicles
            ? vehicleExtraJsonStr
            : isStoreInspection
              ? storeExtraJsonStr
              : isFireExtinguisher
                ? fireExtraJsonStr
                : isElectricPanel
                  ? electricExtraJsonStr
                  : isSafetyHarness
                    ? harnessExtraJsonStr
                    : isLiftingAcc
                      ? liftingAccExtraJsonStr
                      : isLiftingEquip
                        ? liftingEquipExtraJsonStr
                        : isHeavyEquip
                          ? heavyEquipExtraJsonStr
                          : isPowerTool
                            ? powerToolExtraJsonStr
                            : isFirstAid
                              ? firstAidExtraJsonStr
                              : Object.keys(extraObj).length > 0
                                ? JSON.stringify(extraObj)
                                : form.extraJson || '',
        },
        editing?.id,
      );
      if (isVehicles && savedId) {
        writeLocalVehicleMedia(
          [savedId, form.reference || '', form.itemCode || ''],
          vehicleData,
        );
      }
      if (isStoreInspection && savedId) {
        writeLocalStoreMedia(
          [savedId, form.reference || '', form.itemCode || ''],
          storeData,
        );
      }
      if (isFireExtinguisher && savedId) {
        writeLocalFireMedia(
          [savedId, form.reference || '', form.itemCode || ''],
          firePayloadData,
        );
        setFireLocalVersion((v) => v + 1);
      }
      if (isElectricPanel && savedId) {
        writeLocalElectricMedia(
          [savedId, form.reference || '', form.itemCode || ''],
          electricData,
        );
        setElectricLocalVersion((v) => v + 1);
      }
      if (isSafetyHarness && savedId) {
        writeLocalHarnessMedia([savedId, harnessPayloadData.harnessCode], harnessPayloadData);
        setHarnessLocalVersion((v) => v + 1);
      }
      if (isLiftingAcc && savedId) {
        writeLocalLiftingAccMedia([savedId, liftingAccPayloadData.toolCode], liftingAccPayloadData);
        setLiftingAccLocalVersion((v) => v + 1);
      }
      if (isLiftingEquip && savedId) {
        writeLocalLiftingEquipMedia(
          [savedId, liftingEquipPayloadData.equipmentCode],
          liftingEquipPayloadData,
        );
        setLiftingEquipLocalVersion((v) => v + 1);
      }
      if (isHeavyEquip && savedId) {
        writeLocalHeavyEquipMedia(
          [savedId, heavyEquipPayloadData.equipmentCode],
          heavyEquipPayloadData,
        );
        setHeavyEquipLocalVersion((v) => v + 1);
      }
      if (isPowerTool && savedId) {
        writeLocalPowerToolMedia(
          [savedId, powerToolPayloadData.toolCode],
          powerToolPayloadData,
        );
        setPowerToolLocalVersion((v) => v + 1);
      }
      if (isFirstAid && savedId) {
        writeLocalFirstAidData([savedId, firstAidPayloadData.workerCode], firstAidPayloadData);
        // Auto-deduct dispensed medication quantity from clinic stock upon save
        const prevFA = editing ? extractFirstAidData(editing) : null;
        const prevSameQty =
          prevFA &&
          ((firstAidPayloadData.dispensedMedId &&
            prevFA.dispensedMedId === firstAidPayloadData.dispensedMedId) ||
            (!firstAidPayloadData.dispensedMedId &&
              prevFA.dispensedMedication === firstAidPayloadData.dispensedMedication))
            ? prevFA.dispensedQty
            : 0;
        const deductQty = Math.max(0, firstAidPayloadData.dispensedQty - prevSameQty);
        if (firstAidPayloadData.dispensedMedication && deductQty > 0) {
          if (
            firstAidPayloadData.dispensedMedId &&
            !firstAidPayloadData.dispensedMedId.startsWith('clinic-log-')
          ) {
            await dispenseInventoryItem({
              scope: 'clinic',
              itemId: firstAidPayloadData.dispensedMedId,
              qty: deductQty,
              workerCode: firstAidPayloadData.workerCode,
              workerName: firstAidPayloadData.injuredName,
              contractor: firstAidPayloadData.companyName,
              location: 'العيادة',
              diagnosis: `${firstAidPayloadData.injuryType} — ${firstAidPayloadData.injuredBodyPart}`,
              date: firstAidPayloadData.injuryTime.slice(0, 10) || getTodayIso(),
              notes: `صرف تلقائي من سجل الإسعافات الأولية: ${firstAidPayloadData.incidentDescription}`,
            });
          }
          applyLocalClinicStockDeduction(
            firstAidPayloadData.dispensedMedId,
            firstAidPayloadData.dispensedMedication,
            deductQty,
          );
        }
        setFirstAidLocalVersion((v) => v + 1);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ السجل.');
    } finally {
      setSaving(false);
    }
  };

  const handleElectricFiles = async (
    target: 'panelImages' | 'checklistImages',
    fileList: FileList | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('يرجى اختيار ملفات صور صالحة فقط (JPG / PNG / WebP).');
      return;
    }
    const remainingSlots = Math.max(0, 8 - electricData[target].length);
    if (remainingSlots === 0) {
      setError('تم بلوغ الحد الأقصى (8 صور) لهذا القسم.');
      return;
    }
    const accepted = files.slice(0, remainingSlots);
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed: string[] = [];
      for (const file of accepted) {
        const dataUrl = await compressImageToDataUrl(file, 520, 0.5);
        compressed.push(dataUrl);
      }
      setElectricData((prev) => ({
        ...prev,
        [target]: [...prev[target], ...compressed].slice(0, 8),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة الصور المختارة.');
    } finally {
      setCompressingImgs(false);
      if (target === 'panelImages' && electricPanelInputRef.current) {
        electricPanelInputRef.current.value = '';
      }
      if (target === 'checklistImages' && electricChecklistInputRef.current) {
        electricChecklistInputRef.current.value = '';
      }
    }
  };

  const openElectricLightbox = (
    entry: PortalEntry,
    eData: ElectricPanelExtraData,
    targetSrc: string,
  ) => {
    const items: Array<{ src: string; label: string }> = [];
    eData.panelImages.forEach((src, i) => {
      items.push({ src, label: `صورة اللوحة (${i + 1} / ${eData.panelImages.length})` });
    });
    eData.checklistImages.forEach((src, i) => {
      items.push({ src, label: `صورة قائمة الفحص (${i + 1} / ${eData.checklistImages.length})` });
    });
    if (items.length === 0) return;
    const idx = Math.max(0, items.findIndex((it) => it.src === targetSrc));
    setLightboxZoom(1);
    setLightboxState({
      images: items.map((i) => i.src),
      labels: items.map((i) => i.label),
      index: idx,
      title: `لوحة كهرباء (${eData.panelType})`,
      refCode: entry.reference || entry.itemCode || entry.id.slice(0, 10),
    });
  };

  const handleHarnessFiles = async (
    target: 'harnessImages' | 'checklistImages',
    fileList: FileList | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('يرجى اختيار ملفات صور صالحة فقط (JPG / PNG / WebP).');
      return;
    }
    const currentLen = harnessData[target].length;
    const setWarn = target === 'harnessImages' ? setHarnessImgWarning : setHarnessChkWarning;
    const remainingSlots = Math.max(0, 4 - currentLen);
    if (remainingSlots === 0) {
      setWarn('الحد الأقصى 4 صور لهذا القسم (4 / 4) — احذف صورة أولاً لإضافة صورة أخرى.');
      return;
    }
    const accepted = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      setWarn(`تمت إضافة ${accepted.length} صور فقط لأن الحد الأقصى لهذا القسم 4 صور.`);
    } else {
      setWarn(null);
    }
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed: string[] = [];
      for (const file of accepted) {
        const dataUrl = await compressImageToDataUrl(file, 480, 0.48);
        compressed.push(dataUrl);
      }
      setHarnessData((prev) => ({
        ...prev,
        [target]: [...prev[target], ...compressed].slice(0, 4),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة الصور المختارة.');
    } finally {
      setCompressingImgs(false);
      if (target === 'harnessImages' && harnessImgInputRef.current) {
        harnessImgInputRef.current.value = '';
      }
      if (target === 'checklistImages' && harnessChecklistInputRef.current) {
        harnessChecklistInputRef.current.value = '';
      }
    }
  };

  const openHarnessLightbox = (
    entry: PortalEntry,
    hData: SafetyHarnessExtraData,
    targetSrc: string,
  ) => {
    const items: Array<{ src: string; label: string }> = [];
    hData.harnessImages.forEach((src, i) => {
      items.push({ src, label: `صورة حزام الأمان (${i + 1} / ${hData.harnessImages.length})` });
    });
    hData.checklistImages.forEach((src, i) => {
      items.push({ src, label: `صورة قائمة الفحص (${i + 1} / ${hData.checklistImages.length})` });
    });
    if (items.length === 0) return;
    const idx = Math.max(0, items.findIndex((it) => it.src === targetSrc));
    setLightboxZoom(1);
    setLightboxState({
      images: items.map((i) => i.src),
      labels: items.map((i) => i.label),
      index: idx,
      title: `حزام أمان ${hData.harnessCode}${hData.company ? ` — ${hData.company}` : ''}`,
      refCode: hData.harnessCode,
    });
  };

  const handleLiftingAccFiles = async (
    target: 'toolImages' | 'checklistImages',
    fileList: FileList | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('يرجى اختيار ملفات صور صالحة فقط (JPG / PNG / WebP).');
      return;
    }
    const remainingSlots = Math.max(0, 6 - liftingAccData[target].length);
    if (remainingSlots === 0) {
      setError('تم بلوغ الحد الأقصى (6 صور) لهذا القسم.');
      return;
    }
    const accepted = files.slice(0, remainingSlots);
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed: string[] = [];
      for (const file of accepted) {
        const dataUrl = await compressImageToDataUrl(file, 480, 0.48);
        compressed.push(dataUrl);
      }
      setLiftingAccData((prev) => ({
        ...prev,
        [target]: [...prev[target], ...compressed].slice(0, 6),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة الصور المختارة.');
    } finally {
      setCompressingImgs(false);
      if (target === 'toolImages' && liftingToolImgInputRef.current) {
        liftingToolImgInputRef.current.value = '';
      }
      if (target === 'checklistImages' && liftingChecklistInputRef.current) {
        liftingChecklistInputRef.current.value = '';
      }
    }
  };

  const openLiftingAccLightbox = (
    entry: PortalEntry,
    laData: LiftingAccessoryExtraData,
    targetSrc: string,
  ) => {
    const items: Array<{ src: string; label: string }> = [];
    laData.toolImages.forEach((src, i) => {
      items.push({ src, label: `صورة الأداة (${i + 1} / ${laData.toolImages.length})` });
    });
    laData.checklistImages.forEach((src, i) => {
      items.push({ src, label: `صورة قائمة الفحص (${i + 1} / ${laData.checklistImages.length})` });
    });
    if (items.length === 0) return;
    const idx = Math.max(0, items.findIndex((it) => it.src === targetSrc));
    setLightboxZoom(1);
    setLightboxState({
      images: items.map((i) => i.src),
      labels: items.map((i) => i.label),
      index: idx,
      title: `ملحق رفع ${laData.toolCode} — ${laData.accessoryType}`,
      refCode: laData.toolCode || entry.reference || entry.id.slice(0, 10),
    });
  };

  const handlePowerToolFiles = async (
    target: 'toolImages' | 'checklistImages',
    fileList: FileList | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('يرجى اختيار ملفات صور صالحة فقط (JPG / PNG / WebP).');
      return;
    }
    const remainingSlots = Math.max(0, 6 - powerToolData[target].length);
    if (remainingSlots === 0) {
      setError('تم بلوغ الحد الأقصى (6 صور) لهذا القسم.');
      return;
    }
    const accepted = files.slice(0, remainingSlots);
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed: string[] = [];
      for (const file of accepted) {
        const dataUrl = await compressImageToDataUrl(file, 480, 0.48);
        compressed.push(dataUrl);
      }
      setPowerToolData((prev) => ({
        ...prev,
        [target]: [...prev[target], ...compressed].slice(0, 6),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة الصور المختارة.');
    } finally {
      setCompressingImgs(false);
      if (target === 'toolImages' && powerToolImgInputRef.current) {
        powerToolImgInputRef.current.value = '';
      }
      if (target === 'checklistImages' && powerToolChkInputRef.current) {
        powerToolChkInputRef.current.value = '';
      }
    }
  };

  const openPowerToolLightbox = (
    entry: PortalEntry,
    ptData: PowerToolExtraData,
    targetSrc: string,
  ) => {
    const items: Array<{ src: string; label: string }> = [];
    ptData.toolImages.forEach((src, i) => {
      items.push({ src, label: `صورة المعدة / الأداة (${i + 1} / ${ptData.toolImages.length})` });
    });
    ptData.checklistImages.forEach((src, i) => {
      items.push({ src, label: `صورة قائمة الفحص (${i + 1} / ${ptData.checklistImages.length})` });
    });
    if (items.length === 0) return;
    const idx = Math.max(0, items.findIndex((it) => it.src === targetSrc));
    setLightboxZoom(1);
    setLightboxState({
      images: items.map((i) => i.src),
      labels: items.map((i) => i.label),
      index: idx,
      title: `أداة كهربائية ${ptData.toolCode} — ${ptData.toolType}`,
      refCode: ptData.toolCode || entry.reference || entry.id.slice(0, 10),
    });
  };

  const handleOpenPowerToolProfile = (entry: PortalEntry) => {
    const pd = extractPowerToolData(entry);
    const currentStatus = pd.toolStatus || normalizePowerToolStatus(entry.status);
    setPtTimelineMsg(null);
    setNewPtTimelineType(currentStatus === 'InProgress' ? 'maintenance' : 'inspection');
    setNewPtTimelineDate(getTodayIso());
    setNewPtTimelineStatus(currentStatus);
    setNewPtTimelineReason(currentStatus === 'InProgress' ? pd.maintenanceReason : '');
    setNewPtTimelinePart('');
    setNewPtTimelineTitle('');
    setNewPtTimelineBy(pd.inspectorName || '');
    setNewPtTimelineNotes('');
    setViewingPowerToolEntry(entry);
  };

  const handleAddPowerToolTimelineEvent = async (e: FormEvent, targetEntry: PortalEntry) => {
    e.preventDefault();
    const currentData = extractPowerToolData(targetEntry);
    const reasonText = newPtTimelineReason.trim();
    const partText = newPtTimelinePart.trim();
    const resolvedTitle =
      newPtTimelineTitle.trim() ||
      (reasonText
        ? `${POWER_TOOL_TIMELINE_LABELS[newPtTimelineType]} — ${reasonText}`
        : partText
          ? `${POWER_TOOL_TIMELINE_LABELS[newPtTimelineType]}: ${partText}`
          : `${POWER_TOOL_TIMELINE_LABELS[newPtTimelineType]} — ${currentData.toolCode}`);

    const newEv: PowerToolTimelineEvent = {
      id: `pt-ev-${Date.now()}`,
      date: newPtTimelineDate || getTodayIso(),
      type: newPtTimelineType,
      title: resolvedTitle,
      status: newPtTimelineStatus,
      maintenanceReason: reasonText || undefined,
      partReplaced: partText || undefined,
      performedBy: newPtTimelineBy.trim() || undefined,
      notes: newPtTimelineNotes.trim() || undefined,
    };

    const nextMaintReason =
      newPtTimelineStatus === 'InProgress'
        ? reasonText || currentData.maintenanceReason
        : '';

    const updatedData: PowerToolExtraData = {
      ...currentData,
      toolStatus: newPtTimelineStatus,
      maintenanceReason: nextMaintReason,
      timeline: [...currentData.timeline, newEv].sort((a, b) => a.date.localeCompare(b.date)),
    };

    setSavingPtTimeline(true);
    setPtTimelineMsg(null);

    const keys = [targetEntry.id, currentData.toolCode, targetEntry.reference || ''];
    writeLocalPowerToolMedia(keys, updatedData);
    setPowerToolLocalVersion((v) => v + 1);

    const nextExtraJson = buildSafePowerToolExtraJson(updatedData);
    setViewingPowerToolEntry({
      ...targetEntry,
      contractor: currentData.companyName,
      status: newPtTimelineStatus,
      extraJson: nextExtraJson,
    });

    try {
      if (!targetEntry.id.startsWith('mig-')) {
        await savePortalEntry(
          {
            module: 'power_tools',
            title: targetEntry.title,
            reference: currentData.toolCode,
            itemCode: currentData.toolCode,
            location: '',
            contractor: currentData.companyName,
            owner: currentData.inspectorName,
            workerCode: '',
            workerName: '',
            status: newPtTimelineStatus,
            severity: 'Medium',
            quantity: 1,
            date: newPtTimelineDate || targetEntry.date || getTodayIso(),
            notes: '',
            dueDate: '',
            closeDate: '',
            closedByCompany: '',
            colorCode: '',
            serial: currentData.serialNumber,
            calExpiry: '',
            operator: '',
            subType: currentData.toolType,
            classification: '',
            extraJson: nextExtraJson,
          },
          targetEntry.id,
        );
        await onRefresh();
      }
      setPtTimelineMsg('تمت إضافة الحدث إلى المخطط الزمني للأداة بنجاح.');
    } catch {
      setPtTimelineMsg('تم حفظ الحدث محلياً في المخطط الزمني (وضع القراءة فقط مفعّل على قاعدة البيانات).');
    } finally {
      setNewPtTimelineReason('');
      setNewPtTimelinePart('');
      setNewPtTimelineTitle('');
      setNewPtTimelineNotes('');
      setSavingPtTimeline(false);
    }
  };

  const handleDownloadPowerToolQrPng = (entry: PortalEntry, ptData: PowerToolExtraData) => {
    const svgEl = powerToolQrWrapRef.current?.querySelector('svg');
    if (!svgEl) return;
    const svgXml = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 560;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(svgUrl);
        return;
      }
      ctx.fillStyle = '#0c2342';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(40, 40, 400, 400);
      ctx.drawImage(img, 58, 58, 364, 364);
      ctx.fillStyle = '#e8c65c';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(ptData.toolCode || entry.reference || '#PT', 240, 478);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '14px sans-serif';
      ctx.fillText(
        `${ptData.toolType}${ptData.companyName ? ` · ${ptData.companyName}` : ''}`,
        240,
        510,
      );
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px sans-serif';
      ctx.fillText('RMED V3 • NEWKAIRO POWER TOOLS QR', 240, 538);

      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      const fileCode = (ptData.toolCode || entry.reference || 'power-tool').replace(
        /[^a-zA-Z0-9-_]/g,
        '_',
      );
      a.download = `rmed-power-tool-qr-${fileCode}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(svgUrl);
    };
    img.src = svgUrl;
  };

  const handleLiftingEquipMultiFiles = async (
    target:
      | 'equipmentImages'
      | 'operatorLicenseImages'
      | 'calibrationCertImages'
      | 'checklistImages',
    fileList: FileList | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('يرجى اختيار ملفات صور صالحة فقط (JPG / PNG / WebP).');
      return;
    }
    const maxCap = target === 'operatorLicenseImages' ? 4 : 6;
    const remainingSlots = Math.max(0, maxCap - liftingEquipData[target].length);
    if (remainingSlots === 0) {
      setError(`تم بلوغ الحد الأقصى (${maxCap} صور) لهذا القسم.`);
      return;
    }
    const accepted = files.slice(0, remainingSlots);
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed: string[] = [];
      for (const file of accepted) {
        const dataUrl = await compressImageToDataUrl(file, 480, 0.48);
        compressed.push(dataUrl);
      }
      setLiftingEquipData((prev) => ({
        ...prev,
        [target]: [...prev[target], ...compressed].slice(0, maxCap),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة الصور المختارة.');
    } finally {
      setCompressingImgs(false);
      if (target === 'equipmentImages' && liftingEquipImgInputRef.current) {
        liftingEquipImgInputRef.current.value = '';
      }
      if (target === 'operatorLicenseImages' && liftingOpLicInputRef.current) {
        liftingOpLicInputRef.current.value = '';
      }
      if (target === 'calibrationCertImages' && liftingCalCertInputRef.current) {
        liftingCalCertInputRef.current.value = '';
      }
      if (target === 'checklistImages' && liftingEquipChkInputRef.current) {
        liftingEquipChkInputRef.current.value = '';
      }
    }
  };

  const handleLiftingOpPhotoFile = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('يرجى اختيار صورة صالحة للمشغل (JPG / PNG / WebP).');
      return;
    }
    setCompressingImgs(true);
    setError(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, 420, 0.5);
      setLiftingEquipData((prev) => ({ ...prev, operatorPhoto: dataUrl }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة صورة المشغل.');
    } finally {
      setCompressingImgs(false);
      if (liftingOpPhotoInputRef.current) liftingOpPhotoInputRef.current.value = '';
    }
  };

  const openLiftingEquipLightbox = (
    entry: PortalEntry,
    leData: LiftingEquipmentExtraData,
    targetSrc: string,
  ) => {
    const items: Array<{ src: string; label: string }> = [];
    leData.equipmentImages.forEach((src, i) => {
      items.push({ src, label: `صور المعدة (${i + 1} / ${leData.equipmentImages.length})` });
    });
    if (leData.operatorPhoto) {
      items.push({ src: leData.operatorPhoto, label: 'صورة المشغل' });
    }
    leData.operatorLicenseImages.forEach((src, i) => {
      items.push({
        src,
        label: `رخصة المشغل (${i === 0 ? 'وش' : i === 1 ? 'ظهر' : `${i + 1}`})`,
      });
    });
    leData.calibrationCertImages.forEach((src, i) => {
      items.push({
        src,
        label: `شهادة المعايرة (${i + 1} / ${leData.calibrationCertImages.length})`,
      });
    });
    leData.checklistImages.forEach((src, i) => {
      items.push({ src, label: `قائمة الفحص (${i + 1} / ${leData.checklistImages.length})` });
    });
    if (items.length === 0) return;
    const idx = Math.max(0, items.findIndex((it) => it.src === targetSrc));
    setLightboxZoom(1);
    setLightboxState({
      images: items.map((i) => i.src),
      labels: items.map((i) => i.label),
      index: idx,
      title: `معدة رفع ${leData.equipmentCode} — ${leData.equipmentType}`,
      refCode: leData.equipmentCode || entry.reference || entry.id.slice(0, 10),
    });
  };

  const handleOpenLiftingEquipProfile = (entry: PortalEntry) => {
    const ld = extractLiftingEquipData(entry);
    const currentStatus = ld.equipStatus || normalizeLiftingEquipStatus(entry.status);
    setEqTimelineMsg(null);
    setNewEqTimelineType(currentStatus === 'InProgress' ? 'maintenance' : 'inspection');
    setNewEqTimelineDate(getTodayIso());
    setNewEqTimelineStatus(currentStatus);
    setNewEqTimelineTitle('');
    setNewEqTimelineBy(ld.inspectorName || '');
    setNewEqTimelineNotes('');
    setViewingLiftingEquipEntry(entry);
  };

  const handleAddLiftingEquipTimelineEvent = async (e: FormEvent, targetEntry: PortalEntry) => {
    e.preventDefault();
    const currentData = extractLiftingEquipData(targetEntry);
    const resolvedTitle =
      newEqTimelineTitle.trim() ||
      `${LIFTING_EQUIP_TIMELINE_LABELS[newEqTimelineType]} — ${currentData.equipmentCode}`;

    const newEv: LiftingEquipTimelineEvent = {
      id: `le-ev-${Date.now()}`,
      date: newEqTimelineDate || getTodayIso(),
      type: newEqTimelineType,
      title: resolvedTitle,
      status: newEqTimelineStatus,
      performedBy: newEqTimelineBy.trim() || undefined,
      notes: newEqTimelineNotes.trim() || undefined,
    };

    const updatedData: LiftingEquipmentExtraData = {
      ...currentData,
      equipStatus: newEqTimelineStatus,
      timeline: [...currentData.timeline, newEv].sort((a, b) => a.date.localeCompare(b.date)),
    };

    setSavingEqTimeline(true);
    setEqTimelineMsg(null);

    const keys = [targetEntry.id, currentData.equipmentCode, targetEntry.reference || ''];
    writeLocalLiftingEquipMedia(keys, updatedData);
    setLiftingEquipLocalVersion((v) => v + 1);

    const nextExtraJson = buildSafeLiftingEquipExtraJson(updatedData);
    setViewingLiftingEquipEntry({
      ...targetEntry,
      status: newEqTimelineStatus,
      extraJson: nextExtraJson,
    });

    try {
      if (!targetEntry.id.startsWith('mig-')) {
        await savePortalEntry(
          {
            module: 'lifting_equipment',
            title: targetEntry.title,
            reference: currentData.equipmentCode,
            itemCode: currentData.equipmentCode,
            location: '',
            contractor: currentData.companyName,
            owner: currentData.inspectorName,
            workerCode: '',
            workerName: '',
            status: newEqTimelineStatus,
            severity: 'Medium',
            quantity: Math.max(1, Number(currentData.tonnage) || 1),
            date: currentData.calibrationDate || getTodayIso(),
            notes: '',
            dueDate: currentData.operatorLicenseExpiry,
            closeDate: '',
            closedByCompany: '',
            colorCode: '',
            serial: '',
            calExpiry: currentData.calibrationExpiryDate,
            operator: currentData.operatorLicenseNumber,
            subType: currentData.equipmentType,
            classification: currentData.calibrationCertNumber,
            extraJson: nextExtraJson,
          },
          targetEntry.id,
        );
        await onRefresh();
      }
      setEqTimelineMsg('تمت إضافة الحدث إلى المخطط الزمني للمعدة بنجاح.');
    } catch {
      setEqTimelineMsg('تم حفظ الحدث محلياً في المخطط الزمني (وضع القراءة فقط مفعّل على قاعدة البيانات).');
    } finally {
      setNewEqTimelineTitle('');
      setNewEqTimelineNotes('');
      setSavingEqTimeline(false);
    }
  };

  const handleDownloadLiftingEquipQrPng = (
    entry: PortalEntry,
    leData: LiftingEquipmentExtraData,
  ) => {
    const svgEl = liftingEquipQrWrapRef.current?.querySelector('svg');
    if (!svgEl) return;
    const svgXml = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 560;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(svgUrl);
        return;
      }
      ctx.fillStyle = '#0c2342';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(40, 40, 400, 400);
      ctx.drawImage(img, 58, 58, 364, 364);
      ctx.fillStyle = '#e8c65c';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(leData.equipmentCode || entry.reference || '#LE', 240, 478);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '14px sans-serif';
      ctx.fillText(
        `${leData.equipmentType}${leData.companyName ? ` · ${leData.companyName}` : ''}`,
        240,
        510,
      );
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px sans-serif';
      ctx.fillText('RMED V3 • NEWKAIRO LIFTING EQUIPMENT QR', 240, 538);

      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      const fileCode = (leData.equipmentCode || entry.reference || 'lifting-equipment').replace(
        /[^a-zA-Z0-9-_]/g,
        '_',
      );
      a.download = `rmed-lifting-equipment-qr-${fileCode}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(svgUrl);
    };
    img.src = svgUrl;
  };

  const handleHeavyEquipMultiFiles = async (
    target:
      | 'equipmentImages'
      | 'operatorLicenseImages'
      | 'calibrationCertImages'
      | 'checklistImages',
    fileList: FileList | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('يرجى اختيار ملفات صور صالحة فقط (JPG / PNG / WebP).');
      return;
    }
    const maxCap = target === 'operatorLicenseImages' ? 4 : 6;
    const remainingSlots = Math.max(0, maxCap - heavyEquipData[target].length);
    if (remainingSlots === 0) {
      setError(`تم بلوغ الحد الأقصى (${maxCap} صور) لهذا القسم.`);
      return;
    }
    const accepted = files.slice(0, remainingSlots);
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed: string[] = [];
      for (const file of accepted) {
        const dataUrl = await compressImageToDataUrl(file, 480, 0.48);
        compressed.push(dataUrl);
      }
      setHeavyEquipData((prev) => ({
        ...prev,
        [target]: [...prev[target], ...compressed].slice(0, maxCap),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة الصور المختارة.');
    } finally {
      setCompressingImgs(false);
      if (target === 'equipmentImages' && heavyEquipImgInputRef.current) {
        heavyEquipImgInputRef.current.value = '';
      }
      if (target === 'operatorLicenseImages' && heavyOpLicInputRef.current) {
        heavyOpLicInputRef.current.value = '';
      }
      if (target === 'calibrationCertImages' && heavyCalCertInputRef.current) {
        heavyCalCertInputRef.current.value = '';
      }
      if (target === 'checklistImages' && heavyEquipChkInputRef.current) {
        heavyEquipChkInputRef.current.value = '';
      }
    }
  };

  const handleHeavyOpPhotoFile = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('يرجى اختيار صورة صالحة للمشغل (JPG / PNG / WebP).');
      return;
    }
    setCompressingImgs(true);
    setError(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, 420, 0.5);
      setHeavyEquipData((prev) => ({ ...prev, operatorPhoto: dataUrl }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة صورة المشغل.');
    } finally {
      setCompressingImgs(false);
      if (heavyOpPhotoInputRef.current) heavyOpPhotoInputRef.current.value = '';
    }
  };

  const openHeavyEquipLightbox = (
    entry: PortalEntry,
    heData: HeavyEquipmentExtraData,
    targetSrc: string,
  ) => {
    const items: Array<{ src: string; label: string }> = [];
    heData.equipmentImages.forEach((src, i) => {
      items.push({ src, label: `صور المعدة (${i + 1} / ${heData.equipmentImages.length})` });
    });
    if (heData.operatorPhoto) {
      items.push({ src: heData.operatorPhoto, label: 'صورة المشغل' });
    }
    heData.operatorLicenseImages.forEach((src, i) => {
      items.push({
        src,
        label: `رخصة المشغل (${i === 0 ? 'وش' : i === 1 ? 'ظهر' : `${i + 1}`})`,
      });
    });
    heData.calibrationCertImages.forEach((src, i) => {
      items.push({
        src,
        label: `شهادة المعايرة (${i + 1} / ${heData.calibrationCertImages.length})`,
      });
    });
    heData.checklistImages.forEach((src, i) => {
      items.push({ src, label: `قائمة الفحص (${i + 1} / ${heData.checklistImages.length})` });
    });
    if (items.length === 0) return;
    const idx = Math.max(0, items.findIndex((it) => it.src === targetSrc));
    setLightboxZoom(1);
    setLightboxState({
      images: items.map((i) => i.src),
      labels: items.map((i) => i.label),
      index: idx,
      title: `معدة ثقيلة ${heData.equipmentCode} — ${heData.equipmentType}`,
      refCode: heData.equipmentCode || entry.reference || entry.id.slice(0, 10),
    });
  };

  const handleOpenHeavyEquipProfile = (entry: PortalEntry) => {
    const hd = extractHeavyEquipData(entry);
    const currentStatus = hd.equipStatus || normalizeHeavyEquipStatus(entry.status);
    setHeavyTimelineMsg(null);
    setNewHeavyTimelineType(currentStatus === 'InProgress' ? 'maintenance' : 'inspection');
    setNewHeavyTimelineDate(getTodayIso());
    setNewHeavyTimelineStatus(currentStatus);
    setNewHeavyTimelineTitle('');
    setNewHeavyTimelineBy(hd.inspectorName || '');
    setNewHeavyTimelineNotes('');
    setViewingHeavyEquipEntry(entry);
  };

  const handleAddHeavyEquipTimelineEvent = async (e: FormEvent, targetEntry: PortalEntry) => {
    e.preventDefault();
    const currentData = extractHeavyEquipData(targetEntry);
    const resolvedTitle =
      newHeavyTimelineTitle.trim() ||
      `${HEAVY_EQUIP_TIMELINE_LABELS[newHeavyTimelineType]} — ${currentData.equipmentCode}`;

    const newEv: HeavyEquipTimelineEvent = {
      id: `he-ev-${Date.now()}`,
      date: newHeavyTimelineDate || getTodayIso(),
      type: newHeavyTimelineType,
      title: resolvedTitle,
      status: newHeavyTimelineStatus,
      performedBy: newHeavyTimelineBy.trim() || undefined,
      notes: newHeavyTimelineNotes.trim() || undefined,
    };

    const updatedData: HeavyEquipmentExtraData = {
      ...currentData,
      equipStatus: newHeavyTimelineStatus,
      timeline: [...currentData.timeline, newEv].sort((a, b) => a.date.localeCompare(b.date)),
    };

    setSavingHeavyTimeline(true);
    setHeavyTimelineMsg(null);

    const keys = [targetEntry.id, currentData.equipmentCode, targetEntry.reference || ''];
    writeLocalHeavyEquipMedia(keys, updatedData);
    setHeavyEquipLocalVersion((v) => v + 1);

    const nextExtraJson = buildSafeHeavyEquipExtraJson(updatedData);
    setViewingHeavyEquipEntry({
      ...targetEntry,
      status: newHeavyTimelineStatus,
      extraJson: nextExtraJson,
    });

    try {
      if (!targetEntry.id.startsWith('mig-')) {
        await savePortalEntry(
          {
            module: 'heavy_equipment',
            title: targetEntry.title,
            reference: currentData.equipmentCode,
            itemCode: currentData.equipmentCode,
            location: '',
            contractor: currentData.companyName,
            owner: currentData.inspectorName,
            workerCode: '',
            workerName: '',
            status: newHeavyTimelineStatus,
            severity: 'Medium',
            quantity: 1,
            date: currentData.calibrationDate || getTodayIso(),
            notes: '',
            dueDate: currentData.operatorLicenseExpiry,
            closeDate: '',
            closedByCompany: '',
            colorCode: '',
            serial: currentData.serialNumber,
            calExpiry: currentData.calibrationExpiryDate,
            operator: currentData.operatorLicenseNumber,
            subType: currentData.equipmentType,
            classification: currentData.calibrationCertNumber,
            extraJson: nextExtraJson,
          },
          targetEntry.id,
        );
        await onRefresh();
      }
      setHeavyTimelineMsg('تمت إضافة الحدث إلى الخط الزمني للمعدة بنجاح.');
    } catch {
      setHeavyTimelineMsg('تم حفظ الحدث محلياً في الخط الزمني (وضع القراءة فقط مفعّل على قاعدة البيانات).');
    } finally {
      setNewHeavyTimelineTitle('');
      setNewHeavyTimelineNotes('');
      setSavingHeavyTimeline(false);
    }
  };

  const handleDownloadHeavyEquipQrPng = (
    entry: PortalEntry,
    heData: HeavyEquipmentExtraData,
  ) => {
    const svgEl = heavyEquipQrWrapRef.current?.querySelector('svg');
    if (!svgEl) return;
    const svgXml = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 560;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(svgUrl);
        return;
      }
      ctx.fillStyle = '#0c2342';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(40, 40, 400, 400);
      ctx.drawImage(img, 58, 58, 364, 364);
      ctx.fillStyle = '#e8c65c';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(heData.equipmentCode || entry.reference || '#HE', 240, 478);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '14px sans-serif';
      ctx.fillText(
        `${heData.equipmentType}${heData.companyName ? ` · ${heData.companyName}` : ''}`,
        240,
        510,
      );
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px sans-serif';
      ctx.fillText('RMED V3 • NEWKAIRO HEAVY EQUIPMENT QR', 240, 538);

      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      const fileCode = (heData.equipmentCode || entry.reference || 'heavy-equipment').replace(
        /[^a-zA-Z0-9-_]/g,
        '_',
      );
      a.download = `rmed-heavy-equipment-qr-${fileCode}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(svgUrl);
    };
    img.src = svgUrl;
  };

  const handleOpenHarnessProfile = (entry: PortalEntry) => {
    const hd = extractSafetyHarnessData(entry);
    const currentStatus = normalizeHarnessStatus(entry.status);
    setHarnessTimelineMsg(null);
    setNewHarnessTimelineType('inspection');
    setNewHarnessTimelineDate(getTodayIso());
    setNewHarnessTimelineStatus(currentStatus);
    setNewHarnessTimelinePart('');
    setNewHarnessTimelineTitle('');
    setNewHarnessTimelineBy('');
    setNewHarnessTimelineNotes('');
    setViewingHarnessEntry(entry);
  };

  const handleAddHarnessTimelineEvent = async (e: FormEvent, targetEntry: PortalEntry) => {
    e.preventDefault();
    const currentData = extractSafetyHarnessData(targetEntry);
    const partText = newHarnessTimelinePart.trim();
    const resolvedTitle =
      newHarnessTimelineTitle.trim() ||
      (partText
        ? `${HARNESS_TIMELINE_LABELS[newHarnessTimelineType]}: ${partText}`
        : `${HARNESS_TIMELINE_LABELS[newHarnessTimelineType]} لحزام الأمان`);

    const newEv: HarnessTimelineEvent = {
      id: `sh-ev-${Date.now()}`,
      date: newHarnessTimelineDate || getTodayIso(),
      type: newHarnessTimelineType,
      title: resolvedTitle,
      status: newHarnessTimelineStatus,
      partReplaced: partText || undefined,
      performedBy: newHarnessTimelineBy.trim() || undefined,
      notes: newHarnessTimelineNotes.trim() || undefined,
    };

    const updatedData: SafetyHarnessExtraData = {
      ...currentData,
      inspectionDate: newHarnessTimelineDate || currentData.inspectionDate,
      timeline: [...currentData.timeline, newEv].sort((a, b) => a.date.localeCompare(b.date)),
    };

    setSavingHarnessTimeline(true);
    setHarnessTimelineMsg(null);

    const keys = [targetEntry.id, currentData.harnessCode, targetEntry.reference || ''];
    writeLocalHarnessMedia(keys, updatedData);
    setHarnessLocalVersion((v) => v + 1);

    const nextExtraJson = buildSafeHarnessExtraJson(updatedData);
    const updatedEntryView: PortalEntry = {
      ...targetEntry,
      status: newHarnessTimelineStatus,
      date: updatedData.inspectionDate,
      extraJson: nextExtraJson,
    };
    setViewingHarnessEntry(updatedEntryView);

    try {
      if (!targetEntry.id.startsWith('mig-')) {
        await savePortalEntry(
          {
            module: 'safety_harness',
            title: targetEntry.title,
            reference: currentData.harnessCode,
            itemCode: currentData.harnessCode,
            location: '',
            contractor: currentData.company,
            owner: '',
            workerCode: '',
            workerName: '',
            status: newHarnessTimelineStatus,
            severity: 'Medium',
            quantity: 1,
            date: updatedData.inspectionDate,
            notes: '',
            dueDate: '',
            closeDate: '',
            closedByCompany: '',
            colorCode: '',
            serial: '',
            calExpiry: '',
            operator: '',
            subType: '',
            classification: '',
            extraJson: nextExtraJson,
          },
          targetEntry.id,
        );
        await onRefresh();
      }
      setHarnessTimelineMsg('تمت إضافة الحدث إلى المخطط الزمني لحزام الأمان بنجاح.');
    } catch {
      setHarnessTimelineMsg('تم حفظ الحدث محلياً في المخطط الزمني (وضع القراءة فقط مفعّل على قاعدة البيانات).');
    } finally {
      setNewHarnessTimelinePart('');
      setNewHarnessTimelineTitle('');
      setNewHarnessTimelineBy('');
      setNewHarnessTimelineNotes('');
      setSavingHarnessTimeline(false);
    }
  };

  const handleDownloadHarnessQrPng = (entry: PortalEntry, hData: SafetyHarnessExtraData) => {
    const svgEl = harnessQrWrapRef.current?.querySelector('svg');
    if (!svgEl) return;
    const svgXml = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 560;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(svgUrl);
        return;
      }
      ctx.fillStyle = '#0c2342';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(40, 40, 400, 400);
      ctx.drawImage(img, 58, 58, 364, 364);
      ctx.fillStyle = '#e8c65c';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(hData.harnessCode || entry.reference || '#SH', 240, 478);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '15px sans-serif';
      ctx.fillText(hData.company || 'Safety Harness', 240, 510);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px sans-serif';
      ctx.fillText('RMED V3 • NEWKAIRO SAFETY HARNESS QR', 240, 538);

      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      const fileCode = (hData.harnessCode || entry.reference || 'safety-harness').replace(/[^a-zA-Z0-9-_]/g, '_');
      a.download = `rmed-harness-qr-${fileCode}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(svgUrl);
    };
    img.src = svgUrl;
  };

  const handleStoreFiles = async (
    target: 'warehouseImages' | 'checklistImages',
    fileList: FileList | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('يرجى اختيار ملفات صور صالحة فقط (JPG / PNG / WebP).');
      return;
    }
    const currentLen = storeData[target].length;
    const setWarn = target === 'warehouseImages' ? setStoreWhWarning : setStoreChkWarning;
    const remainingSlots = Math.max(0, 4 - currentLen);
    if (remainingSlots === 0) {
      setWarn('الحد الأقصى 4 صور لهذا القسم فقط — احذف صورة أولاً لإضافة صورة أخرى.');
      return;
    }
    const accepted = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      setWarn(`تمت إضافة ${accepted.length} صور فقط لأن الحد الأقصى لهذا القسم 4 صور.`);
    } else {
      setWarn(null);
    }
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed: string[] = [];
      for (const file of accepted) {
        const dataUrl = await compressImageToDataUrl(file, 560, 0.5);
        compressed.push(dataUrl);
      }
      setStoreData((prev) => ({
        ...prev,
        [target]: [...prev[target], ...compressed].slice(0, 4),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة الصور المختارة.');
    } finally {
      setCompressingImgs(false);
      if (target === 'warehouseImages' && storeWarehouseInputRef.current) {
        storeWarehouseInputRef.current.value = '';
      }
      if (target === 'checklistImages' && storeChecklistInputRef.current) {
        storeChecklistInputRef.current.value = '';
      }
    }
  };

  const openStoreLightbox = (
    entry: PortalEntry,
    sData: StoreInspectionExtraData,
    targetSrc: string,
  ) => {
    const items: Array<{ src: string; label: string }> = [];
    sData.warehouseImages.forEach((src, i) => {
      items.push({ src, label: `صورة المخزن (${i + 1} / ${sData.warehouseImages.length})` });
    });
    sData.checklistImages.forEach((src, i) => {
      items.push({ src, label: `صورة قائمة الفحص (${i + 1} / ${sData.checklistImages.length})` });
    });
    if (items.length === 0) return;
    const idx = Math.max(0, items.findIndex((it) => it.src === targetSrc));
    setLightboxZoom(1);
    setLightboxState({
      images: items.map((i) => i.src),
      labels: items.map((i) => i.label),
      index: idx,
      title: `تفتيش المخزن — ${sData.storekeeperName || entry.reference || ''}`,
      refCode: entry.reference || entry.itemCode || entry.id.slice(0, 10),
    });
  };

  const handleFireFiles = async (
    target: 'extinguisherImages' | 'checklistImages',
    fileList: FileList | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('يرجى اختيار ملفات صور صالحة فقط (JPG / PNG / WebP).');
      return;
    }
    const maxAllowed = target === 'extinguisherImages' ? 2 : 4;
    const currentLen = fireData[target].length;
    const setWarn = target === 'extinguisherImages' ? setFireExtWarning : setFireChkWarning;
    const remainingSlots = Math.max(0, maxAllowed - currentLen);
    if (remainingSlots === 0) {
      setWarn(
        target === 'extinguisherImages'
          ? 'الحد الأقصى صورتان للطفاية (2 / 2) — احذف صورة أولاً لإضافة صورة أخرى.'
          : 'الحد الأقصى 4 صور لقائمة الفحص (4 / 4) — احذف صورة أولاً لإضافة صورة أخرى.',
      );
      return;
    }
    const accepted = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      setWarn(`تمت إضافة ${accepted.length} صور فقط لأن الحد الأقصى لهذا القسم ${maxAllowed} صور.`);
    } else {
      setWarn(null);
    }
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed: string[] = [];
      for (const file of accepted) {
        const dataUrl = await compressImageToDataUrl(file, 480, 0.48);
        compressed.push(dataUrl);
      }
      setFireData((prev) => ({
        ...prev,
        [target]: [...prev[target], ...compressed].slice(0, maxAllowed),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة الصور المختارة.');
    } finally {
      setCompressingImgs(false);
      if (target === 'extinguisherImages' && fireExtInputRef.current) {
        fireExtInputRef.current.value = '';
      }
      if (target === 'checklistImages' && fireChecklistInputRef.current) {
        fireChecklistInputRef.current.value = '';
      }
    }
  };

  const openFireLightbox = (
    entry: PortalEntry,
    fData: FireExtinguisherExtraData,
    targetSrc: string,
  ) => {
    const items: Array<{ src: string; label: string }> = [];
    fData.extinguisherImages.forEach((src, i) => {
      items.push({ src, label: `صورة الطفاية (${i + 1} / ${fData.extinguisherImages.length})` });
    });
    fData.checklistImages.forEach((src, i) => {
      items.push({ src, label: `صورة قائمة الفحص (${i + 1} / ${fData.checklistImages.length})` });
    });
    if (items.length === 0) return;
    const idx = Math.max(0, items.findIndex((it) => it.src === targetSrc));
    setLightboxZoom(1);
    setLightboxState({
      images: items.map((i) => i.src),
      labels: items.map((i) => i.label),
      index: idx,
      title: `طفاية حريق — ${fData.extinguisherType} (${fData.size})`,
      refCode: entry.reference || entry.itemCode || entry.id.slice(0, 10),
    });
  };

  const handleOpenFireProfile = (entry: PortalEntry) => {
    const fd = extractFireExtinguisherData(entry);
    const currentStatus = fd.fireStatus || normalizeFireStatus(entry.status);
    setTimelineMsg(null);
    setNewTimelineType(currentStatus === 'InProgress' ? 'maintenance' : 'inspection');
    setNewTimelineDate(getTodayIso());
    setNewTimelineStatus(currentStatus);
    setNewTimelineMaintenanceType(fd.maintenanceType || '');
    setNewTimelineTitle('');
    setNewTimelineBy('');
    setNewTimelineNotes('');
    setViewingFireEntry(entry);
  };

  const handleAddFireTimelineEvent = async (e: FormEvent, targetEntry: PortalEntry) => {
    e.preventDefault();
    const currentData = extractFireExtinguisherData(targetEntry);
    const isMaintAction = newTimelineType === 'maintenance' || newTimelineStatus === 'InProgress';
    const maintLabel = isMaintAction ? newTimelineMaintenanceType.trim() : '';

    if (newTimelineStatus === 'InProgress' && !maintLabel) {
      setTimelineMsg('يرجى تحديد نوع الصيانة عند اختيار حالة «صيانة».');
      return;
    }

    const resolvedTitle =
      newTimelineTitle.trim() ||
      (maintLabel
        ? `${FIRE_TIMELINE_LABELS[newTimelineType]}: ${maintLabel}`
        : `${FIRE_TIMELINE_LABELS[newTimelineType]} للطفاية`);

    const newEv: FireTimelineEvent = {
      id: `fe-ev-${Date.now()}`,
      date: newTimelineDate || getTodayIso(),
      type: newTimelineType,
      title: resolvedTitle,
      status: newTimelineStatus,
      maintenanceType: maintLabel || undefined,
      performedBy: newTimelineBy.trim() || undefined,
      notes: newTimelineNotes.trim() || undefined,
    };

    const updatedData: FireExtinguisherExtraData = {
      ...currentData,
      fireStatus: newTimelineStatus,
      maintenanceType: maintLabel || (newTimelineStatus === 'InProgress' ? currentData.maintenanceType : currentData.maintenanceType),
      timeline: [...currentData.timeline, newEv].sort((a, b) => a.date.localeCompare(b.date)),
    };

    setSavingTimeline(true);
    setTimelineMsg(null);

    const keys = [targetEntry.id, targetEntry.reference || '', targetEntry.itemCode || ''];
    writeLocalFireMedia(keys, updatedData);
    setFireLocalVersion((v) => v + 1);

    const nextExtraJson = buildSafeFireExtraJson(updatedData);
    const updatedStatus: PortalEntryStatus = newTimelineStatus;
    const updatedEntryView: PortalEntry = {
      ...targetEntry,
      status: updatedStatus,
      extraJson: nextExtraJson,
    };
    setViewingFireEntry(updatedEntryView);

    try {
      if (!targetEntry.id.startsWith('mig-')) {
        await savePortalEntry(
          {
            module: 'fire_extinguishers',
            title: targetEntry.title,
            reference: targetEntry.reference || '',
            location: updatedData.location || targetEntry.location || '',
            contractor: updatedData.company || targetEntry.contractor || '',
            owner: targetEntry.owner || '',
            workerCode: '',
            workerName: '',
            status: updatedStatus,
            severity: 'Medium',
            quantity: 1,
            date: targetEntry.date || getTodayIso(),
            notes: targetEntry.notes || '',
            dueDate: targetEntry.dueDate || '',
            closeDate: targetEntry.closeDate || '',
            closedByCompany: targetEntry.closedByCompany || '',
            colorCode: '',
            itemCode: targetEntry.itemCode || '',
            serial: '',
            calExpiry: '',
            operator: '',
            subType: updatedData.extinguisherType,
            classification: updatedData.size,
            extraJson: nextExtraJson,
          },
          targetEntry.id,
        );
        await onRefresh();
      }
      setTimelineMsg('تمت إضافة الحدث إلى المخطط الزمني بنجاح.');
    } catch {
      setTimelineMsg('تم حفظ الحدث محلياً في المخطط الزمني (وضع القراءة فقط مفعّل على قاعدة البيانات).');
    } finally {
      setNewTimelineTitle('');
      setNewTimelineBy('');
      setNewTimelineNotes('');
      setSavingTimeline(false);
    }
  };

  const handleDownloadFireQrPng = (entry: PortalEntry, fData: FireExtinguisherExtraData) => {
    const svgEl = fireQrWrapRef.current?.querySelector('svg');
    if (!svgEl) return;
    const svgXml = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 560;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(svgUrl);
        return;
      }
      ctx.fillStyle = '#0c2342';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(40, 40, 400, 400);
      ctx.drawImage(img, 58, 58, 364, 364);
      ctx.fillStyle = '#e8c65c';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(entry.reference || entry.itemCode || '#FE', 240, 478);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '15px sans-serif';
      ctx.fillText(`${fData.extinguisherType} · ${fData.size}`, 240, 510);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px sans-serif';
      ctx.fillText('RMED V3 • NEWKAIRO FIRE EXTINGUISHER QR', 240, 538);

      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      const fileCode = (entry.reference || entry.itemCode || 'fire-extinguisher').replace(/[^a-zA-Z0-9-_]/g, '_');
      a.download = `rmed-fire-qr-${fileCode}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(svgUrl);
    };
    img.src = svgUrl;
  };

  const handleVehicleSinglePhoto = async (
    field:
      | 'driverPhoto'
      | 'driverLicenseFront'
      | 'driverLicenseBack'
      | 'vehicleLicenseFront'
      | 'vehicleLicenseBack',
    file: File | undefined,
  ) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('يرجى اختيار ملف صورة صالح (JPG / PNG / WebP).');
      return;
    }
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed = await compressImageToDataUrl(file, 560, 0.52);
      setVehicleData((prev) => ({ ...prev, [field]: compressed }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر ضغط الصورة.');
    } finally {
      setCompressingImgs(false);
    }
  };

  const handleChecklistFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('يرجى اختيار ملفات صور صالحة فقط لقائمة الفحص.');
      return;
    }
    const remainingSlots = Math.max(0, 5 - vehicleData.checklistPhotos.length);
    if (remainingSlots === 0) {
      setChecklistWarning('الحد الأقصى 5 صور لقائمة الفحص — احذف صورة أولاً لإضافة أخرى.');
      return;
    }
    const accepted = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      setChecklistWarning(`تم اختيار ${accepted.length} صور فقط لأن الحد الأقصى لقائمة الفحص 5 صور.`);
    } else {
      setChecklistWarning(null);
    }
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed: string[] = [];
      for (const file of accepted) {
        const dataUrl = await compressImageToDataUrl(file, 560, 0.5);
        compressed.push(dataUrl);
      }
      setVehicleData((prev) => ({
        ...prev,
        checklistPhotos: [...prev.checklistPhotos, ...compressed].slice(0, 5),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة صور قائمة الفحص.');
    } finally {
      setCompressingImgs(false);
      if (checklistInputRef.current) checklistInputRef.current.value = '';
    }
  };

  const handleChecklistDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingChecklist(false);
    void handleChecklistFiles(e.dataTransfer.files);
  };

  const handleDownloadVehicleQrPng = (entry: PortalEntry, vData: VehicleExtraData) => {
    const svgEl = vehicleQrWrapRef.current?.querySelector('svg');
    if (!svgEl) return;
    const svgXml = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 560;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(svgUrl);
        return;
      }
      ctx.fillStyle = '#0c2342';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(40, 40, 400, 400);
      ctx.drawImage(img, 58, 58, 364, 364);
      ctx.fillStyle = '#e8c65c';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(vData.driverName || entry.operator || 'RMED Vehicle Permit', 240, 478);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '15px monospace';
      ctx.fillText(
        `${entry.reference || entry.itemCode || entry.id.slice(0, 10)} · ${vData.vehicleType || 'Vehicle'}`,
        240,
        510,
      );
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px sans-serif';
      ctx.fillText('RMED V3 • NEWKAIRO HSE SYSTEM', 240, 538);

      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      const fileCode = (entry.reference || entry.itemCode || 'vehicle').replace(/[^a-zA-Z0-9-_]/g, '_');
      a.download = `rmed-vehicle-qr-${fileCode}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(svgUrl);
    };
    img.src = svgUrl;
  };

  const openVehicleLightbox = (
    entry: PortalEntry,
    vData: VehicleExtraData,
    targetSrc: string,
  ) => {
    const items: Array<{ src: string; label: string }> = [];
    if (vData.driverPhoto) items.push({ src: vData.driverPhoto, label: 'صورة السائق' });
    if (vData.driverLicenseFront) items.push({ src: vData.driverLicenseFront, label: 'رخصة القيادة (وش)' });
    if (vData.driverLicenseBack) items.push({ src: vData.driverLicenseBack, label: 'رخصة القيادة (ظهر)' });
    if (vData.vehicleLicenseFront) items.push({ src: vData.vehicleLicenseFront, label: 'رخصة المركبة (وش)' });
    if (vData.vehicleLicenseBack) items.push({ src: vData.vehicleLicenseBack, label: 'رخصة المركبة (ظهر)' });
    vData.checklistPhotos.forEach((src, i) => {
      items.push({ src, label: `صورة قائمة الفحص (${i + 1} / ${vData.checklistPhotos.length})` });
    });
    const idx = Math.max(0, items.findIndex((it) => it.src === targetSrc));
    setLightboxZoom(1);
    setLightboxState({
      images: items.map((i) => i.src),
      labels: items.map((i) => i.label),
      index: idx,
      title: `${vData.driverName || entry.title} — ${vData.vehicleType || 'مركبة'}`,
      refCode: entry.reference || entry.itemCode || entry.id.slice(0, 10),
    });
  };

  const openSingleOrGroupLightbox = (
    images: string[],
    labels: string[],
    index: number,
    title: string,
    refCode?: string,
  ) => {
    if (images.length === 0) return;
    setLightboxZoom(1);
    setLightboxState({
      images,
      labels,
      index: Math.max(0, Math.min(index, images.length - 1)),
      title,
      refCode,
    });
  };

  const handleViolationFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('يرجى اختيار ملفات صور صالحة فقط (JPG / PNG / WebP).');
      return;
    }
    setCompressingImgs(true);
    setError(null);
    try {
      const compressed: string[] = [];
      for (const file of files) {
        const dataUrl = await compressImageToDataUrl(file, 480, 0.5);
        compressed.push(dataUrl);
      }
      setViolationImages((prev) => [...prev, ...compressed].slice(0, 6));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر معالجة الصور المختارة.');
    } finally {
      setCompressingImgs(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  const handleViolationDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingImg(false);
    void handleViolationFiles(e.dataTransfer.files);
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
    const header = isFirstAid
      ? 'WorkerCode,InjuredName,JobTitle,Company,InjuryTime,InjuryType,BodyPart,ActionTaken,FirstAider,DispensedMedication,DispensedQty,InductionStatus,IncidentDescription'
      : 'Ref,Title,WorkerCode,WorkerName,Location,Contractor,Owner,Date,DueDate,Status,Severity,Color,Amount,Qty,Notes';
    const rows = filtered.map((e) => {
      if (isFirstAid) {
        const faCsv = extractFirstAidData(e);
        const indCsv = lookupFirstAidWorkerAndInduction(faCsv.injuredName, faCsv.workerCode);
        return [
          faCsv.workerCode || '',
          faCsv.injuredName || '',
          faCsv.jobTitle || '',
          faCsv.companyName || '',
          formatFirstAidDateTime(faCsv.injuryTime),
          faCsv.injuryType || '',
          faCsv.injuredBodyPart || '',
          faCsv.actionTaken || '',
          faCsv.firstAiderName || '',
          faCsv.dispensedMedication || '',
          faCsv.dispensedQty || 0,
          indCsv.attended
            ? 'تم حضور محاضرة التوعية'
            : 'تنبيه: المصاب غير مسجل في محاضرة التوعية والسلامة',
          faCsv.incidentDescription || '',
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',');
      }
      const ptCsv = isPowerTool ? extractPowerToolData(e) : null;
      return [
        e.reference || '',
        e.title,
        e.workerCode || '',
        e.workerName || '',
        e.location || '',
        ptCsv ? ptCsv.companyName : e.contractor || '',
        ptCsv ? ptCsv.inspectorName : e.owner || '',
        e.date,
        e.dueDate || '',
        isPowerTool
          ? e.status === 'InProgress'
            ? 'تحت الصيانة'
            : e.status === 'Fail'
              ? 'مرفوض'
              : 'مقبول'
          : PORTAL_STATUS_LABELS[e.status],
        SEVERITY_LABELS[e.severity],
        e.colorCode || '',
        e.amount || 0,
        e.quantity,
        ptCsv ? ptCsv.maintenanceReason : e.notes || '',
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',');
    });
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
      <div
        className={`no-print flex flex-col sm:flex-row sm:items-end justify-between gap-4 ${
          isDarkGlass
            ? 'bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 text-white shadow-xl'
            : ''
        }`}
      >
        <div>
          <h1
            className={`text-2xl font-extrabold flex flex-wrap items-center gap-2 ${
              isDarkGlass ? 'text-white' : 'text-[#0f223d]'
            }`}
          >
            {isVehicles && <Car className="w-6 h-6 text-[#f97316]" />}
            {isStoreInspection && <Warehouse className="w-6 h-6 text-[#f97316]" />}
            {isFireExtinguisher && <Flame className="w-6 h-6 text-[#f97316]" />}
            {isElectricPanel && <Zap className="w-6 h-6 text-[#f97316]" />}
            {isSafetyHarness && <HardHat className="w-6 h-6 text-[#f97316]" />}
            {(isLiftingAcc || isPowerTool) && <Wrench className="w-6 h-6 text-[#f97316]" />}
            {(isLiftingEquip || isHeavyEquip) && <Truck className="w-6 h-6 text-[#f97316]" />}
            {isFirstAid && <Stethoscope className="w-6 h-6 text-[#f97316]" />}
            <span>{isFirstAid ? 'سجل الإسعافات الأولية والعيادة' : meta.titleAr}</span>
            <span className="text-[#f97316] text-base font-bold">· {meta.titleEn}</span>
          </h1>
          <p className={`text-xs mt-1 ${isDarkGlass ? 'text-slate-300' : 'text-slate-500'}`}>
            {isVehicles
              ? 'NEWKAIRO • فحص المركبات والسائقين ورخص القيادة والمركبة وربط محاضرات التوعية وبطاقات QR'
              : isStoreInspection
                ? 'NEWKAIRO • تفتيش المخازن: أمين المخزن، حالة التفتيش (مقبول / مرفوض)، تاريخ الفحص القادم، وتوثيق الصور'
                : isFireExtinguisher
                  ? 'NEWKAIRO • سجل وفحص طفايات الحريق: النوع، الحجم، المكان، الشركة، الحالة (مقبول / مرفوض / صيانة)، نوع الصيانة، الصور، والمخطط الزمني وQR'
                  : isElectricPanel
                    ? 'NEWKAIRO • فحص لوحات الكهرباء: نوع اللوحة (رئيسية / فرعية)، الحالة (مقبول / مرفوض)، صور اللوحة وصور قائمة الفحص'
                    : isSafetyHarness
                      ? 'NEWKAIRO • فحص أحزمة الأمان: كود فريد غير مكرر، اسم الشركة، تاريخ الفحص، الحالة (مقبول / مرفوض)، الصور، والمخطط الزمني وQR'
                      : isLiftingAcc
                        ? 'NEWKAIRO • فحص ملحقات الرفع: كود فريد، اسم الفاحص، النوع، الرقم المتسلسل، شهادة المعايرة، تنبيهات الانتهاء ≤ 7 أيام، والصور'
                        : isLiftingEquip
                          ? 'NEWKAIRO • فحص معدات الرفع: كود فريد، المواصفات، شهادة المعايرة ورخصة المشغل، 5 أقسام صور، الحالة (مقبول / مرفوض / صيانة)، الخط الزمني وQR'
                          : isHeavyEquip
                            ? 'NEWKAIRO • فحص المعدات الثقيلة: كود فريد، 13 نوع معدة، التحقق من التوعية، شهادة المعايرة ورخصة المشغل، 5 أقسام صور، الحالة (مقبول / مرفوض / صيانة)، الخط الزمني وQR'
                            : isPowerTool
                              ? 'NEWKAIRO • فحص العدد والأدوات الكهربائية: كود فريد، السيريال، اسم الشركة، النوع، الفاحص، الحالة وسبب الصيانة، الصور، الخط الزمني وQR'
                              : isFirstAid
                                ? 'NEWKAIRO • سجل الإسعافات الأولية والعيادة: ربط تلقائي بالتوعية والسلامة، تعبئة بيانات المصاب، وصرف العلاج مع الخصم التلقائي من رصيد العيادة'
                                : meta.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl disabled:opacity-50 cursor-pointer ${
              isDarkGlass
                ? 'bg-white/10 border border-white/20 text-white hover:bg-white/15'
                : 'text-[#0f223d] bg-white border border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Download className="w-4 h-4" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl cursor-pointer ${
              isDarkGlass
                ? 'bg-white/10 border border-white/20 text-white hover:bg-white/15'
                : 'text-[#0f223d] bg-white border border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Printer className="w-4 h-4" />
            طباعة
          </button>
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-xl hover:bg-[#ea580c] whitespace-nowrap cursor-pointer shadow-lg"
          >
            <Plus className="w-4 h-4" />
            {isVehicles
              ? 'تسجيل فحص مركبة جديدة'
              : isStoreInspection
                ? 'تسجيل تفتيش مخزن جديد'
                : isFireExtinguisher
                  ? 'تسجيل طفاية حريق جديدة'
                  : isElectricPanel
                    ? 'تسجيل فحص لوحة كهرباء'
                    : isSafetyHarness
                      ? 'تسجيل حزام أمان جديد'
                      : isLiftingAcc
                        ? 'تسجيل ملحق رفع جديد'
                        : isLiftingEquip
                          ? 'تسجيل معدة رفع جديدة'
                          : isHeavyEquip
                            ? 'تسجيل معدة ثقيلة جديدة'
                            : isPowerTool
                              ? 'تسجيل أداة كهربائية جديدة'
                              : isFirstAid
                                ? 'تسجيل حالة إسعافات أولية جديدة'
                                : 'إضافة سجل جديد'}
          </button>
        </div>
      </div>

      {/* KPI Strip tailored per module */}
      <section
        className={`no-print grid grid-cols-2 gap-4 ${
          isFireExtinguisher || isLiftingEquip || isHeavyEquip ? 'lg:grid-cols-5' : 'lg:grid-cols-4'
        }`}
      >
        <div
          className={
            isDarkGlass
              ? 'bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 text-white shadow-xl'
              : 'bg-white border border-slate-200 rounded-xl p-4'
          }
        >
          <div className={`text-xs font-semibold ${isDarkGlass ? 'text-slate-300' : 'text-slate-500'}`}>
            {isViolations
              ? 'إجمالي المخالفات'
              : isVehicles
                ? 'إجمالي المركبات المفحوصة'
                : isStoreInspection
                  ? 'إجمالي فحوصات المخازن'
                  : isFireExtinguisher
                    ? 'إجمالي طفايات الحريق'
                    : isElectricPanel
                      ? 'إجمالي لوحات الكهرباء'
                      : isSafetyHarness
                        ? 'إجمالي أحزمة الأمان'
                        : isLiftingAcc
                          ? 'إجمالي ملحقات الرفع'
                          : isLiftingEquip
                            ? 'إجمالي معدات الرفع'
                            : isHeavyEquip
                              ? 'إجمالي المعدات الثقيلة'
                              : isPowerTool
                                ? 'إجمالي العدد والأدوات الكهربائية'
                                : isFirstAid
                                  ? 'إجمالي حالات الإسعافات الأولية'
                                  : 'إجمالي السجلات'}
          </div>
          <div className={`text-2xl font-extrabold font-mono mt-1 ${isDarkGlass ? 'text-white' : 'text-[#0f223d]'}`}>
            {kpis.total}
          </div>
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
        ) : isViolations ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">إجمالي المبالغ المخصومة (ج.م)</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {kpis.totalFines.toLocaleString()}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-slate-300">شركات مقاولات مسجّلة</div>
              <div className="text-2xl font-extrabold font-mono text-amber-300 mt-1">
                {violationStats.uniqueCompanies}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-slate-300">إجمالي الصور المرفقة</div>
              <div className="text-2xl font-extrabold font-mono text-sky-300 mt-1">
                {violationStats.totalImages}
              </div>
            </div>
          </>
        ) : isVehicles ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-emerald-200">مقبول / مطابق</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300 mt-1">{kpis.closed}</div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-amber-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-amber-200">رخص منتهية أو ≤ 30 يوم</div>
              <div className="text-2xl font-extrabold font-mono text-amber-300 mt-1">
                {vehicleStats.expiringLicenses}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">بدون محاضرة توعية</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {vehicleStats.inductionMissing}
              </div>
              <div className="text-[11px] text-emerald-300 mt-0.5">
                حضر التوعية: {vehicleStats.inductionOk}
              </div>
            </div>
          </>
        ) : isStoreInspection ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-emerald-200">مقبول</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300 mt-1">
                {storeStats.accepted}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">مرفوض</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {storeStats.rejected}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-amber-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-amber-200">موعد الفحص القادم ≤ 30 يوم</div>
              <div className="text-2xl font-extrabold font-mono text-amber-300 mt-1">
                {storeStats.upcomingOrDue}
              </div>
            </div>
          </>
        ) : isFireExtinguisher ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-emerald-200">مقبول</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300 mt-1">
                {fireStats.accepted}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-amber-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-amber-200">صيانة</div>
              <div className="text-2xl font-extrabold font-mono text-amber-300 mt-1">
                {fireStats.maintenance}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">مرفوض</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {fireStats.rejected}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 text-white shadow-xl col-span-2 lg:col-span-1">
              <div className="text-xs font-semibold text-slate-300">التوزيع حسب النوع</div>
              <div className="text-xs font-bold text-white mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono">
                <span className="text-amber-300">بودرة: {fireStats.powder}</span>
                <span className="text-sky-300">CO2: {fireStats.co2}</span>
                <span className="text-emerald-300">فوم: {fireStats.foam}</span>
              </div>
            </div>
          </>
        ) : isElectricPanel ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-emerald-200">مقبول</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300 mt-1">
                {electricStats.accepted}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">مرفوض</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {electricStats.rejected}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-slate-300">التوزيع حسب النوع</div>
              <div className="text-xs font-bold text-white mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                <span className="text-amber-300">رئيسية: {electricStats.mainPanels}</span>
                <span className="text-sky-300">فرعية: {electricStats.subPanels}</span>
              </div>
            </div>
          </>
        ) : isSafetyHarness ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-emerald-200">مقبول</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300 mt-1">
                {harnessStats.accepted}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">مرفوض</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {harnessStats.rejected}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-slate-300">الشركات والصور الموثّقة</div>
              <div className="text-xs font-bold text-white mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                <span className="text-sky-300">شركات: {harnessStats.uniqueCompanies}</span>
                <span className="text-amber-300">صور: {harnessStats.totalPhotos}</span>
              </div>
            </div>
          </>
        ) : isLiftingAcc ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-emerald-200">مقبول</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300 mt-1">
                {liftingAccStats.accepted}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">مرفوض</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {liftingAccStats.rejected}
              </div>
            </div>
            <div
              className={`backdrop-blur-md border rounded-2xl p-4 text-white shadow-xl ${
                liftingAccStats.expiringSoonItems.length > 0
                  ? 'bg-rose-950/55 border-amber-400/60'
                  : 'bg-slate-900/55 border-white/20'
              }`}
            >
              <div className="text-xs font-semibold text-amber-200">معايرة تنتهي ≤ 7 أيام</div>
              <div className="text-2xl font-extrabold font-mono text-amber-300 mt-1">
                {liftingAccStats.expiringSoonItems.length}
              </div>
            </div>
          </>
        ) : isLiftingEquip ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-emerald-200">مقبول</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300 mt-1">
                {liftingEquipStats.accepted}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-amber-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-amber-200">صيانة</div>
              <div className="text-2xl font-extrabold font-mono text-amber-300 mt-1">
                {liftingEquipStats.maintenance}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">مرفوض</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {liftingEquipStats.rejected}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 text-white shadow-xl col-span-2 lg:col-span-1">
              <div className="text-xs font-semibold text-slate-300">معايرة / رخصة ≤ 30 يوم</div>
              <div className="text-2xl font-extrabold font-mono text-sky-300 mt-1">
                {liftingEquipStats.expiringSoon}
              </div>
            </div>
          </>
        ) : isHeavyEquip ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-emerald-200">مقبول</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300 mt-1">
                {heavyEquipStats.accepted}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-amber-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-amber-200">صيانة</div>
              <div className="text-2xl font-extrabold font-mono text-amber-300 mt-1">
                {heavyEquipStats.maintenance}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">مرفوض</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {heavyEquipStats.rejected}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl col-span-2 lg:col-span-1">
              <div className="text-xs font-semibold text-rose-200">توعية غير مسجلة</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {heavyEquipStats.inductionMissing}
              </div>
              <div className="text-[11px] text-emerald-300 mt-0.5">
                تم الحضور: {heavyEquipStats.inductionOk}
              </div>
            </div>
          </>
        ) : isPowerTool ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-emerald-200">مقبول</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300 mt-1">
                {powerToolStats.accepted}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-amber-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-amber-200">تحت الصيانة</div>
              <div className="text-2xl font-extrabold font-mono text-amber-300 mt-1">
                {powerToolStats.maintenance}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">مرفوض</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {powerToolStats.rejected}
              </div>
            </div>
          </>
        ) : isFirstAid ? (
          <>
            <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-emerald-200">علاج في العيادة</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-300 mt-1">
                {firstAidStats.clinicCount}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-amber-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-amber-200">إرسال إلى المستشفى</div>
              <div className="text-2xl font-extrabold font-mono text-amber-300 mt-1">
                {firstAidStats.hospitalCount}
              </div>
              <div className="text-[11px] text-sky-300 mt-0.5">
                راحة مع المتابعة: {firstAidStats.restCount}
              </div>
            </div>
            <div className="bg-slate-900/55 backdrop-blur-md border border-rose-400/35 rounded-2xl p-4 text-white shadow-xl">
              <div className="text-xs font-semibold text-rose-200">غير مسجل بالتوعية</div>
              <div className="text-2xl font-extrabold font-mono text-rose-300 mt-1">
                {firstAidStats.unregisteredCount}
              </div>
              <div className="text-[11px] text-emerald-300 mt-0.5">
                تم حضور التوعية: {firstAidStats.registeredCount}
              </div>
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

      {/* Lifting Accessories Calibration Expiry Alert Banner (≤ 7 days + Web Audio API chime + Mute toggle) */}
      {isLiftingAcc && liftingAccStats.expiringSoonItems.length > 0 && (
        <section className="no-print bg-gradient-to-l from-rose-950/70 via-amber-950/60 to-slate-900/75 backdrop-blur-md border border-amber-400/60 rounded-2xl p-5 text-white shadow-xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/25 border border-amber-400/55 flex items-center justify-center text-amber-300 shrink-0 animate-pulse">
                <BellRing className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-amber-200">
                  تنبيهات انتهاء شهادات المعايرة (7 أيام فأقل)
                </h2>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  يتم فحص تواريخ الانتهاء من السجلات المحمّلة فورياً مع تنبيه صوتي خفيف قابل للكتم.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => playCalibrationAlertTone()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 text-xs font-bold cursor-pointer"
              >
                <BellRing className="w-3.5 h-3.5" />
                إعادة تشغيل التنبيه الصوتي
              </button>
              <button
                type="button"
                onClick={toggleLiftingAccMute}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                  liftingAccAudioMuted
                    ? 'bg-slate-800/80 border-white/25 text-slate-200 hover:bg-white/10'
                    : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/30'
                }`}
              >
                {liftingAccAudioMuted ? (
                  <>
                    <VolumeX className="w-3.5 h-3.5 text-rose-300" />
                    تفعيل الصوت (مكتوم حالياً)
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-emerald-300" />
                    كتم التنبيه الصوتي
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {liftingAccStats.expiringSoonItems.map((item) => (
              <div
                key={`la-exp-banner-${item.entryId}`}
                className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border ${
                  item.daysLeft < 0
                    ? 'bg-rose-500/25 border-rose-400/60 text-rose-100'
                    : 'bg-amber-500/20 border-amber-400/50 text-amber-100'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" />
                  <span className="text-xs font-extrabold">
                    تنبيه: شهادة المعايرة للأداة {item.toolCode} ستنتهي قريباً
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] font-mono shrink-0" dir="ltr">
                  <span className="text-slate-200">{item.expiryDate}</span>
                  <span
                    className={`px-2 py-0.5 rounded-md font-bold ${
                      item.daysLeft < 0
                        ? 'bg-rose-600/60 text-white'
                        : 'bg-amber-400/30 text-amber-200'
                    }`}
                  >
                    {item.daysLeft < 0
                      ? `منتهي منذ ${Math.abs(item.daysLeft)} يوم`
                      : item.daysLeft === 0
                        ? 'ينتهي اليوم'
                        : `متبقي ${item.daysLeft} يوم`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Top 3 Deducted Subcontractors (contractor_violation only) */}
      {isViolations && (
        <section className="no-print bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 text-white shadow-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
                <Trophy className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-white">
                  أعلى 3 شركات من حيث المبالغ المخصومة
                </h2>
                <p className="text-[11px] text-slate-300">
                  مرتّبة تلقائياً من الأعلى فالأقل من بيانات <code dir="ltr" className="font-mono text-amber-200">migratedLegacy/violations/docs</code> وسجلات V3
                </p>
              </div>
            </div>
          </div>

          {violationStats.top3.length === 0 ? (
            <div className="rounded-xl border border-white/15 bg-slate-950/35 px-4 py-6 text-center text-xs text-slate-300">
              لا توجد مخالفات مقاولين مسجّلة حتى الآن لحساب الترتيب.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {violationStats.top3.map((comp, idx) => {
                const rank = idx + 1;
                const cardCls =
                  rank === 1
                    ? 'border-amber-400/55 bg-gradient-to-br from-rose-600/30 via-amber-500/20 to-slate-950/55 shadow-lg shadow-rose-950/30'
                    : rank === 2
                      ? 'border-slate-300/35 bg-slate-950/45'
                      : 'border-orange-400/35 bg-slate-950/45';
                const badgeCls =
                  rank === 1
                    ? 'bg-gradient-to-br from-amber-400 to-rose-500 text-slate-950 border-amber-200/70'
                    : rank === 2
                      ? 'bg-slate-200/20 text-slate-100 border-slate-300/40'
                      : 'bg-orange-500/25 text-orange-200 border-orange-400/45';
                const barCls =
                  rank === 1
                    ? 'bg-gradient-to-l from-rose-500 via-amber-400 to-amber-300'
                    : rank === 2
                      ? 'bg-gradient-to-l from-slate-300 to-sky-300'
                      : 'bg-gradient-to-l from-orange-500 to-amber-300';
                const amountCls =
                  rank === 1 ? 'text-amber-300' : rank === 2 ? 'text-slate-100' : 'text-orange-200';

                return (
                  <div
                    key={comp.name}
                    className={`rounded-2xl border p-4 space-y-3 backdrop-blur-md transition-transform hover:-translate-y-0.5 ${cardCls}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-300">
                          {rank === 1 ? 'الأعلى خصماً' : rank === 2 ? 'المركز الثاني' : 'المركز الثالث'}
                        </div>
                        <div className="text-base font-extrabold text-white truncate mt-0.5" title={comp.name}>
                          {comp.name}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 inline-flex items-center justify-center w-9 h-9 rounded-xl border font-mono font-black text-sm ${badgeCls}`}
                      >
                        #{rank}
                      </span>
                    </div>

                    <div className="flex items-end justify-between gap-2">
                      <div>
                        <div className="text-[10px] text-slate-300">إجمالي المبلغ المخصوم</div>
                        <div className={`text-xl font-black font-mono tabular-nums ${amountCls}`}>
                          {comp.totalAmount.toLocaleString()} <span className="text-xs font-bold">ج.م</span>
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-[11px] font-bold text-slate-100 whitespace-nowrap">
                        {comp.count} {comp.count === 1 ? 'مخالفة' : 'مخالفات'}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-slate-300">
                        <span>المقارنة النسبية بالأعلى</span>
                        <span className="font-mono font-bold text-white">{comp.pctOfTop}%</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${barCls}`}
                          style={{ width: `${Math.max(4, Math.min(100, comp.pctOfTop))}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {error && (
        <div
          className={`no-print px-4 py-3 text-sm rounded-xl border ${
            isDarkGlass
              ? 'text-rose-100 bg-rose-500/20 backdrop-blur-md border-rose-400/40'
              : 'text-red-800 bg-red-50 border-red-200'
          }`}
        >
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
      <section
        className={`no-print overflow-hidden ${
          isDarkGlass
            ? 'bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl text-white shadow-xl'
            : 'bg-white border border-slate-200 rounded-xl'
        }`}
      >
        <div
          className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            isDarkGlass ? 'border-b border-white/15' : 'border-b border-slate-200'
          }`}
        >
          <div className="relative flex-1 max-w-md">
            <Search
              className={`w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none ${
                isDarkGlass ? 'text-slate-300' : 'text-slate-400'
              }`}
            />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder={
                isVehicles
                  ? 'بحث بالكود، اسم السائق، نوع المركبة، المقاول، الموقع...'
                  : isStoreInspection
                    ? 'بحث بالكود، اسم أمين المخزن، تاريخ الفحص القادم...'
                    : isFireExtinguisher
                      ? 'بحث بالكود، النوع، الحجم، المكان، الشركة، نوع الصيانة...'
                      : isElectricPanel
                        ? 'بحث بكود اللوحة، النوع (رئيسية / فرعية)، التاريخ...'
                        : isSafetyHarness
                          ? 'بحث بكود الحزام، اسم الشركة، تاريخ الفحص...'
                          : isLiftingAcc
                            ? 'بحث بكود الأداة، اسم الفاحص، النوع، الرقم المتسلسل، رقم شهادة المعايرة...'
                            : isLiftingEquip
                              ? 'بحث بكود المعدة، الشركة، الفاحص، النوع، الماركة، الموديل، شهادة المعايرة...'
                              : isHeavyEquip
                                ? 'بحث بكود المعدة، السيريال، الشركة، الفاحص، النوع، الماركة، الموديل، رخصة المشغل...'
                                : isPowerTool
                                  ? 'بحث بكود الأداة، الرقم المتسلسل، اسم الشركة، نوع المعدة، الفاحص، سبب الصيانة...'
                                  : isFirstAid
                                    ? 'بحث باسم المصاب، الكود، المهنة، الشركة، نوع الإصابة، الجزء المصاب، المسعف، العلاج...'
                                    : 'بحث بالعنوان، الكود، الموقع، المقاول، العامل...'
              }
              className={`w-full pr-9 pl-3 py-2 text-xs rounded-xl focus:outline-none focus:ring-2 ${
                isDarkGlass
                  ? 'bg-slate-950/45 border border-white/20 text-white placeholder:text-slate-400 focus:ring-amber-400/60'
                  : 'border border-slate-300 focus:ring-[#0f223d]'
              }`}
            />
          </div>

          {!isViolations && !isFirstAid && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | PortalEntryStatus)}
              className={`px-3 py-2 text-xs rounded-xl ${
                isDarkGlass
                  ? 'bg-slate-950/55 border border-white/20 text-white'
                  : 'border border-slate-300 bg-white text-slate-700'
              }`}
            >
              <option value="all" className="bg-slate-900 text-white">كل الحالات</option>
              {isFireExtinguisher || isLiftingEquip || isHeavyEquip || isPowerTool ? (
                <>
                  <option value="Pass" className="bg-slate-900 text-white">مقبول</option>
                  <option value="InProgress" className="bg-slate-900 text-white">
                    {isPowerTool ? 'تحت الصيانة' : 'صيانة'}
                  </option>
                  <option value="Fail" className="bg-slate-900 text-white">مرفوض</option>
                </>
              ) : isStoreInspection || isElectricPanel || isSafetyHarness || isLiftingAcc ? (
                <>
                  <option value="Pass" className="bg-slate-900 text-white">مقبول</option>
                  <option value="Fail" className="bg-slate-900 text-white">مرفوض</option>
                </>
              ) : (
                (Object.keys(PORTAL_STATUS_LABELS) as PortalEntryStatus[]).map((st) => (
                  <option key={st} value={st} className="bg-slate-900 text-white">
                    {PORTAL_STATUS_LABELS[st]}
                  </option>
                ))
              )}
            </select>
          )}
        </div>

        {moduleEntries.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className={`text-sm font-bold ${isDarkGlass ? 'text-white' : 'text-[#0f223d]'}`}>
              لا توجد سجلات في هذا القسم بعد
            </div>
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-xl hover:bg-[#ea580c] cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              إضافة أول سجل
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className={`p-10 text-center text-sm ${isDarkGlass ? 'text-slate-300' : 'text-slate-500'}`}>
            لا توجد نتائج مطابقة للبحث.
          </div>
        ) : isSafetyHarness ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-4 whitespace-nowrap">اسم الشركة</th>
                  <th className="py-3 px-4 whitespace-nowrap">تاريخ الفحص</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور حزام الأمان</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور قائمة الفحص</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const hd = extractSafetyHarnessData(item);
                  const isRejected = item.status === 'Fail';

                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors align-middle">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-extrabold text-amber-300" dir="ltr">
                          {hd.harnessCode}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-bold text-sky-200 max-w-[200px] truncate" title={hd.company}>
                          {hd.company || 'غير محدد'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono text-xs text-slate-200" dir="ltr">
                          {hd.inspectionDate || '—'}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {isRejected ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {hd.harnessImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[190px]">
                            {hd.harnessImages.slice(0, 4).map((src, idx) => (
                              <button
                                key={`${item.id}-sh-img-${idx}`}
                                type="button"
                                onClick={() => openHarnessLightbox(item, hd, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة حزام الأمان ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`حزام أمان ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {hd.checklistImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[190px]">
                            {hd.checklistImages.slice(0, 4).map((src, idx) => (
                              <button
                                key={`${item.id}-sh-chk-${idx}`}
                                type="button"
                                onClick={() => openHarnessLightbox(item, hd, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-sky-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة قائمة الفحص ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`قائمة فحص ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenHarnessProfile(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 text-xs font-bold cursor-pointer whitespace-nowrap"
                            title="عرض الملف والخط الزمني لحزام الأمان"
                          >
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            عرض الملف والخط الزمني
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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
        ) : isLiftingAcc ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-4 whitespace-nowrap">اسم الفاحص</th>
                  <th className="py-3 px-4 whitespace-nowrap">النوع</th>
                  <th className="py-3 px-4 whitespace-nowrap">الرقم المتسلسل</th>
                  <th className="py-3 px-4 whitespace-nowrap">رقم شهادة المعايرة</th>
                  <th className="py-3 px-4 whitespace-nowrap">تاريخ انتهاء المعايرة</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور الأداة</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور قائمة الفحص</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const ld = extractLiftingAccData(item);
                  const isRejected = item.status === 'Fail';
                  const daysLeft = daysUntil(ld.calibrationExpiryDate);
                  const isExpiringOrExpired = daysLeft !== null && daysLeft <= 7;

                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors align-middle">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-extrabold text-amber-300" dir="ltr">
                          {ld.toolCode}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-bold text-white max-w-[160px] truncate" title={ld.inspectorName}>
                          {ld.inspectorName || 'غير محدد'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-sky-500/20 border border-sky-400/45 text-sky-200 text-xs font-bold">
                          {ld.accessoryType}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono text-xs text-slate-200" dir="ltr">
                          {ld.serialNumber || '—'}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono text-xs text-amber-200" dir="ltr">
                          {ld.calibrationCertificateNumber || '—'}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`font-mono text-xs font-bold ${
                              isExpiringOrExpired ? 'text-rose-300' : 'text-slate-200'
                            }`}
                            dir="ltr"
                          >
                            {ld.calibrationExpiryDate || '—'}
                          </span>
                          {isExpiringOrExpired && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/25 border border-amber-400/55 text-amber-100 text-[10px] font-extrabold whitespace-normal max-w-[240px]">
                              <AlertTriangle className="w-3 h-3 shrink-0 text-amber-300" />
                              تنبيه: شهادة المعايرة للأداة {ld.toolCode} ستنتهي قريباً
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {isRejected ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {ld.toolImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[180px]">
                            {ld.toolImages.slice(0, 4).map((src, idx) => (
                              <button
                                key={`${item.id}-la-tool-${idx}`}
                                type="button"
                                onClick={() => openLiftingAccLightbox(item, ld, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة الأداة ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`صورة الأداة ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                            {ld.toolImages.length > 4 && (
                              <button
                                type="button"
                                onClick={() => openLiftingAccLightbox(item, ld, ld.toolImages[4])}
                                className="w-10 h-10 rounded-lg border border-white/25 bg-white/10 text-[11px] font-bold text-amber-200 hover:bg-white/20 cursor-pointer shrink-0"
                              >
                                +{ld.toolImages.length - 4}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {ld.checklistImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[180px]">
                            {ld.checklistImages.slice(0, 4).map((src, idx) => (
                              <button
                                key={`${item.id}-la-chk-${idx}`}
                                type="button"
                                onClick={() => openLiftingAccLightbox(item, ld, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-sky-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة قائمة الفحص ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`قائمة فحص ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                            {ld.checklistImages.length > 4 && (
                              <button
                                type="button"
                                onClick={() => openLiftingAccLightbox(item, ld, ld.checklistImages[4])}
                                className="w-10 h-10 rounded-lg border border-white/25 bg-white/10 text-[11px] font-bold text-sky-200 hover:bg-white/20 cursor-pointer shrink-0"
                              >
                                +{ld.checklistImages.length - 4}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setViewingLiftingAccEntry(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 text-xs font-bold cursor-pointer whitespace-nowrap"
                            title="عرض تفاصيل الفحص والشهادة"
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            عرض
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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
        ) : isLiftingEquip ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-4 whitespace-nowrap">الشركة</th>
                  <th className="py-3 px-4 whitespace-nowrap">الفاحص</th>
                  <th className="py-3 px-4 whitespace-nowrap">النوع</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحمولة</th>
                  <th className="py-3 px-4 whitespace-nowrap">الماركة / الموديل</th>
                  <th className="py-3 px-4 whitespace-nowrap">رخصة المشغل</th>
                  <th className="py-3 px-4 whitespace-nowrap">انتهاء المعايرة</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-3 px-4 whitespace-nowrap">الصور المرفقة</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const ld = extractLiftingEquipData(item);
                  const eqStatus = ld.equipStatus || normalizeLiftingEquipStatus(item.status);
                  const calDays = daysUntil(ld.calibrationExpiryDate);
                  const opDays = daysUntil(ld.operatorLicenseExpiry);
                  const combinedPhotos = [
                    ...ld.equipmentImages,
                    ...(ld.operatorPhoto ? [ld.operatorPhoto] : []),
                    ...ld.operatorLicenseImages,
                    ...ld.calibrationCertImages,
                    ...ld.checklistImages,
                  ];

                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors align-middle">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-extrabold text-amber-300" dir="ltr">
                          {ld.equipmentCode}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-bold text-white max-w-[150px] truncate" title={ld.companyName}>
                          {ld.companyName || 'غير محدد'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-semibold text-slate-200 max-w-[140px] truncate" title={ld.inspectorName}>
                          {ld.inspectorName || 'غير محدد'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-sky-500/20 border border-sky-400/45 text-sky-200 text-xs font-bold">
                          {ld.equipmentType}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono text-xs font-extrabold text-amber-200">
                          {ld.tonnage ? `${ld.tonnage} طن` : '—'}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-bold text-white">
                          {[ld.brand, ld.model].filter(Boolean).join(' / ') || '—'}
                        </div>
                        {ld.manufacturer && (
                          <div className="text-[11px] text-slate-400">{ld.manufacturer}</div>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs text-slate-200" dir="ltr">
                          {ld.operatorLicenseNumber || '—'}
                        </div>
                        {ld.operatorLicenseExpiry && (
                          <div
                            className={`text-[10px] font-mono mt-0.5 ${
                              opDays !== null && opDays <= 30 ? 'text-rose-300 font-bold' : 'text-slate-400'
                            }`}
                            dir="ltr"
                          >
                            {ld.operatorLicenseExpiry}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {ld.calibrationExpiryDate ? (
                          <div className="flex flex-col gap-0.5">
                            <span
                              className={`font-mono text-xs font-bold ${
                                calDays !== null && calDays <= 30 ? 'text-rose-300' : 'text-emerald-200'
                              }`}
                              dir="ltr"
                            >
                              {ld.calibrationExpiryDate}
                            </span>
                            {calDays !== null && calDays <= 30 && (
                              <span className="text-[10px] font-bold text-amber-300">
                                {calDays < 0
                                  ? `منتهي منذ ${Math.abs(calDays)} يوم`
                                  : calDays === 0
                                    ? 'ينتهي اليوم'
                                    : `متبقي ${calDays} يوم`}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {eqStatus === 'Fail' ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : eqStatus === 'InProgress' ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-500/25 border border-amber-400/55 text-amber-200 text-xs font-bold">
                            صيانة
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {combinedPhotos.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[190px]">
                            {combinedPhotos.slice(0, 4).map((src, idx) => (
                              <button
                                key={`${item.id}-le-thumb-${idx}`}
                                type="button"
                                onClick={() => openLiftingEquipLightbox(item, ld, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض الصورة ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`مرفق ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                            {combinedPhotos.length > 4 && (
                              <button
                                type="button"
                                onClick={() => openLiftingEquipLightbox(item, ld, combinedPhotos[4])}
                                className="w-10 h-10 rounded-lg border border-white/25 bg-white/10 text-[11px] font-bold text-amber-200 hover:bg-white/20 cursor-pointer shrink-0"
                                title="عرض باقي الصور بملء الشاشة"
                              >
                                +{combinedPhotos.length - 4}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenLiftingEquipProfile(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 text-xs font-bold cursor-pointer whitespace-nowrap"
                            title="عرض الملف والخط الزمني وQR"
                          >
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            عرض الملف والخط الزمني وQR
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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
        ) : isHeavyEquip ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-4 whitespace-nowrap">الرقم التسلسلي</th>
                  <th className="py-3 px-4 whitespace-nowrap">الشركة</th>
                  <th className="py-3 px-4 whitespace-nowrap">الفاحص</th>
                  <th className="py-3 px-4 whitespace-nowrap">النوع</th>
                  <th className="py-3 px-4 whitespace-nowrap">الماركة / الموديل</th>
                  <th className="py-3 px-4 whitespace-nowrap">رخصة المشغل</th>
                  <th className="py-3 px-4 whitespace-nowrap">انتهاء المعايرة</th>
                  <th className="py-3 px-4 whitespace-nowrap">حالة التوعية</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-3 px-4 whitespace-nowrap">الصور المرفقة</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const hd = extractHeavyEquipData(item);
                  const eqStatus = hd.equipStatus || normalizeHeavyEquipStatus(item.status);
                  const calDays = daysUntil(hd.calibrationExpiryDate);
                  const opDays = daysUntil(hd.operatorLicenseExpiry);
                  const opInduction = checkHeavyOperatorInduction(
                    hd.operatorLicenseNumber,
                    item.workerCode,
                    item.workerName,
                  );
                  const combinedPhotos = [
                    ...hd.equipmentImages,
                    ...(hd.operatorPhoto ? [hd.operatorPhoto] : []),
                    ...hd.operatorLicenseImages,
                    ...hd.calibrationCertImages,
                    ...hd.checklistImages,
                  ];

                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors align-middle">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-extrabold text-amber-300" dir="ltr">
                          {hd.equipmentCode}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono text-xs text-slate-200" dir="ltr">
                          {hd.serialNumber || '—'}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-bold text-white max-w-[150px] truncate" title={hd.companyName}>
                          {hd.companyName || 'غير محدد'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-semibold text-slate-200 max-w-[140px] truncate" title={hd.inspectorName}>
                          {hd.inspectorName || 'غير محدد'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-sky-500/20 border border-sky-400/45 text-sky-200 text-xs font-bold">
                          {hd.equipmentType}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-bold text-white">
                          {[hd.brand, hd.model].filter(Boolean).join(' / ') || '—'}
                        </div>
                        {hd.manufacturer && (
                          <div className="text-[11px] text-slate-400">{hd.manufacturer}</div>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs text-slate-200" dir="ltr">
                          {hd.operatorLicenseNumber || '—'}
                        </div>
                        {hd.operatorLicenseExpiry && (
                          <div
                            className={`text-[10px] font-mono mt-0.5 ${
                              opDays !== null && opDays <= 30 ? 'text-rose-300 font-bold' : 'text-slate-400'
                            }`}
                            dir="ltr"
                          >
                            {hd.operatorLicenseExpiry}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {hd.calibrationExpiryDate ? (
                          <div className="flex flex-col gap-0.5">
                            <span
                              className={`font-mono text-xs font-bold ${
                                calDays !== null && calDays <= 30 ? 'text-rose-300' : 'text-emerald-200'
                              }`}
                              dir="ltr"
                            >
                              {hd.calibrationExpiryDate}
                            </span>
                            {calDays !== null && calDays <= 30 && (
                              <span className="text-[10px] font-bold text-amber-300">
                                {calDays < 0
                                  ? `منتهي منذ ${Math.abs(calDays)} يوم`
                                  : calDays === 0
                                    ? 'ينتهي اليوم'
                                    : `متبقي ${calDays} يوم`}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {opInduction.attended ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-[11px] font-bold">
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            تم حضور محاضرة التوعية
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-[11px] font-bold whitespace-normal max-w-[240px]">
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                            تنبيه: المشغل غير مسجل في محاضرة التوعية والسلامة
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {eqStatus === 'Fail' ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : eqStatus === 'InProgress' ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-500/25 border border-amber-400/55 text-amber-200 text-xs font-bold">
                            صيانة
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {combinedPhotos.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[190px]">
                            {combinedPhotos.slice(0, 4).map((src, idx) => (
                              <button
                                key={`${item.id}-he-thumb-${idx}`}
                                type="button"
                                onClick={() => openHeavyEquipLightbox(item, hd, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض الصورة ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`مرفق ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                            {combinedPhotos.length > 4 && (
                              <button
                                type="button"
                                onClick={() => openHeavyEquipLightbox(item, hd, combinedPhotos[4])}
                                className="w-10 h-10 rounded-lg border border-white/25 bg-white/10 text-[11px] font-bold text-amber-200 hover:bg-white/20 cursor-pointer shrink-0"
                                title="عرض باقي الصور بملء الشاشة"
                              >
                                +{combinedPhotos.length - 4}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenHeavyEquipProfile(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 text-xs font-bold cursor-pointer whitespace-nowrap"
                            title="عرض الملف والخط الزمني وQR"
                          >
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            عرض الملف والخط الزمني وQR
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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
        ) : isPowerTool ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-4 whitespace-nowrap">الرقم المتسلسل</th>
                  <th className="py-3 px-4 whitespace-nowrap">اسم الشركة</th>
                  <th className="py-3 px-4 whitespace-nowrap">نوع المعدة</th>
                  <th className="py-3 px-4 whitespace-nowrap">اسم الفاحص</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-3 px-4 whitespace-nowrap">سبب الصيانة</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور المعدة</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور قائمة الفحص</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const pd = extractPowerToolData(item);
                  const ptStatus = pd.toolStatus || normalizePowerToolStatus(item.status);
                  const isRejected = ptStatus === 'Fail';
                  const isMaintenance = ptStatus === 'InProgress';

                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors align-middle">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-extrabold text-amber-300" dir="ltr">
                          {pd.toolCode}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono text-xs text-slate-200" dir="ltr">
                          {pd.serialNumber || '—'}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap text-xs font-bold text-slate-100">
                        {pd.companyName || 'غير محدد'}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-sky-400/35 bg-sky-500/15 text-sky-100 text-xs font-bold">
                          <Wrench className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                          <span>{pd.toolType}</span>
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold text-white">
                        {pd.inspectorName || 'غير محدد'}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {isRejected ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/25 border border-rose-400/50 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : isMaintenance ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/25 border border-amber-400/50 text-amber-200 text-xs font-bold">
                            تحت الصيانة
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {pd.maintenanceReason ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-200 text-xs font-bold">
                            {pd.maintenanceReason}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {pd.toolImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400">لا توجد صور</span>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            {pd.toolImages.slice(0, 3).map((src, idx) => (
                              <button
                                key={`pt-tbl-img-${item.id}-${idx}`}
                                type="button"
                                onClick={() => openPowerToolLightbox(item, pd, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة المعدة ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`صورة المعدة ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                            {pd.toolImages.length > 3 && (
                              <button
                                type="button"
                                onClick={() => openPowerToolLightbox(item, pd, pd.toolImages[3])}
                                className="w-10 h-10 rounded-lg border border-white/25 bg-white/10 text-[11px] font-bold text-amber-200 hover:bg-white/20 cursor-pointer shrink-0"
                                title="عرض باقي الصور بملء الشاشة"
                              >
                                +{pd.toolImages.length - 3}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {pd.checklistImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400">لا توجد صور</span>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            {pd.checklistImages.slice(0, 3).map((src, idx) => (
                              <button
                                key={`pt-tbl-chk-${item.id}-${idx}`}
                                type="button"
                                onClick={() => openPowerToolLightbox(item, pd, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-sky-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض قائمة الفحص ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                            {pd.checklistImages.length > 3 && (
                              <button
                                type="button"
                                onClick={() => openPowerToolLightbox(item, pd, pd.checklistImages[3])}
                                className="w-10 h-10 rounded-lg border border-white/25 bg-white/10 text-[11px] font-bold text-sky-200 hover:bg-white/20 cursor-pointer shrink-0"
                                title="عرض باقي الصور بملء الشاشة"
                              >
                                +{pd.checklistImages.length - 3}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenPowerToolProfile(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 text-xs font-bold cursor-pointer whitespace-nowrap"
                            title="عرض الملف والخط الزمني"
                          >
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            عرض الملف والخط الزمني
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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
        ) : isFirstAid ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-4 whitespace-nowrap">اسم المصاب</th>
                  <th className="py-3 px-4 whitespace-nowrap">المهنة / الشركة</th>
                  <th className="py-3 px-4 whitespace-nowrap">وقت الإصابة</th>
                  <th className="py-3 px-4 whitespace-nowrap">نوع الإصابة</th>
                  <th className="py-3 px-4 whitespace-nowrap">الجزء المصاب</th>
                  <th className="py-3 px-4 whitespace-nowrap">الإجراء المتخذ</th>
                  <th className="py-3 px-4 whitespace-nowrap">اسم المسعف</th>
                  <th className="py-3 px-4 whitespace-nowrap">العلاج المنصرف</th>
                  <th className="py-3 px-4 whitespace-nowrap">حالة التوعية</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const fa = extractFirstAidData(item);
                  const ind = lookupFirstAidWorkerAndInduction(fa.injuredName, fa.workerCode);
                  const displayCode = fa.workerCode || ind.autoCode || '—';
                  const displayJob = fa.jobTitle || ind.autoJob || 'غير محدد';
                  const displayCompany = fa.companyName || ind.autoCompany || 'غير محدد';

                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors align-middle">
                      <td className="py-3 px-4 whitespace-nowrap">
                        {displayCode !== '—' && ind.matchedWorker ? (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(ind.matchedWorker!.code)}
                            className="font-mono text-xs font-extrabold text-amber-300 hover:underline cursor-pointer"
                            dir="ltr"
                          >
                            {displayCode}
                          </button>
                        ) : (
                          <span className="font-mono text-xs font-extrabold text-amber-300" dir="ltr">
                            {displayCode}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-extrabold text-white">
                          {fa.injuredName || 'غير محدد'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-bold text-slate-100">{displayJob}</div>
                        <div className="text-[11px] text-slate-300 mt-0.5">{displayCompany}</div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap font-mono text-xs text-slate-200" dir="ltr">
                        {formatFirstAidDateTime(fa.injuryTime)}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg border border-sky-400/35 bg-sky-500/15 text-sky-100 text-xs font-bold">
                          {fa.injuryType || '—'}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold text-slate-100">
                        {fa.injuredBodyPart || '—'}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold border ${
                            fa.actionTaken === 'إرسال إلى المستشفى'
                              ? 'bg-rose-500/20 border-rose-400/50 text-rose-100'
                              : fa.actionTaken === 'راحة مع المتابعة'
                                ? 'bg-amber-500/20 border-amber-400/50 text-amber-100'
                                : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-100'
                          }`}
                        >
                          {fa.actionTaken || '—'}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold text-white">
                        {fa.firstAiderName || '—'}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {fa.dispensedMedication ? (
                          <div className="text-xs font-bold text-amber-200">
                            {fa.dispensedMedication}
                            {fa.dispensedQty > 0 && (
                              <span className="text-[11px] font-mono text-slate-300 mr-1.5">
                                ({fa.dispensedQty} {fa.dispensedUnit || 'وحدة'})
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">لم يُصرف دواء</span>
                        )}
                      </td>

                      <td className="py-3 px-4 min-w-[210px]">
                        {ind.attended ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-[11px] font-bold whitespace-nowrap">
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            تم حضور محاضرة التوعية
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-rose-500/30 border border-rose-400/70 text-rose-100 text-[11px] font-extrabold leading-snug">
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-rose-300" />
                            تنبيه: المصاب غير مسجل في محاضرة التوعية والسلامة
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setViewingFirstAidEntry(item)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 text-xs font-bold cursor-pointer whitespace-nowrap"
                            title="عرض تفاصيل الحالة"
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            عرض
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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
        ) : isElectricPanel ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-4 whitespace-nowrap">النوع</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور اللوحة</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور قائمة الفحص</th>
                  <th className="py-3 px-4 whitespace-nowrap">التاريخ</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const ed = extractElectricPanelData(item);
                  const displayCode =
                    item.reference || item.itemCode || `EP-${item.id.slice(-4).toUpperCase()}`;
                  const isRejected = item.status === 'Fail';

                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors align-middle">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-extrabold text-amber-300" dir="ltr">
                          {displayCode}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-bold ${
                            ed.panelType === 'رئيسية'
                              ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                              : 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                          }`}
                        >
                          <Zap className="w-3.5 h-3.5 shrink-0" />
                          <span>{ed.panelType}</span>
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {isRejected ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {ed.panelImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[190px]">
                            {ed.panelImages.map((src, idx) => (
                              <button
                                key={`${item.id}-ep-pnl-${idx}`}
                                type="button"
                                onClick={() => openElectricLightbox(item, ed, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة اللوحة ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`لوحة كهرباء ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {ed.checklistImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[190px]">
                            {ed.checklistImages.map((src, idx) => (
                              <button
                                key={`${item.id}-ep-chk-${idx}`}
                                type="button"
                                onClick={() => openElectricLightbox(item, ed, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-sky-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة قائمة الفحص ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`قائمة فحص ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono text-xs text-slate-200" dir="ltr">
                          {item.date || '—'}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setViewingElectricEntry(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 text-white hover:bg-white/20 text-xs font-bold cursor-pointer"
                            title="عرض تفاصيل الفحص"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            عرض
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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
        ) : isFireExtinguisher ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-4 whitespace-nowrap">النوع</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحجم</th>
                  <th className="py-3 px-4 whitespace-nowrap">المكان</th>
                  <th className="py-3 px-4 whitespace-nowrap">الشركة</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-3 px-4 whitespace-nowrap">نوع الصيانة</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور الطفاية</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور قائمة الفحص</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const fd = extractFireExtinguisherData(item);
                  const displayCode = item.reference || item.itemCode || `#FE-${item.id.slice(-4).toUpperCase()}`;
                  const fStatus = fd.fireStatus || normalizeFireStatus(item.status);

                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors align-middle">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-extrabold text-amber-300" dir="ltr">
                          {displayCode}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5" dir="ltr">
                          {item.date || '—'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-xs font-bold text-white">
                          <Flame className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                          <span>{fd.extinguisherType}</span>
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="px-2.5 py-1 rounded-lg bg-slate-950/50 border border-white/15 text-xs font-bold font-mono text-slate-100">
                          {fd.size}
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        <div className="text-xs font-bold text-white max-w-[180px] truncate" title={fd.location}>
                          {fd.location || '—'}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="text-xs font-semibold text-sky-200 max-w-[160px] truncate" title={fd.company}>
                          {fd.company || '—'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {fStatus === 'Fail' ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : fStatus === 'InProgress' ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-500/25 border border-amber-400/55 text-amber-200 text-xs font-bold">
                            صيانة
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {fd.maintenanceType ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-200 text-xs font-bold">
                            <Wrench className="w-3 h-3 shrink-0" />
                            <span>{fd.maintenanceType}</span>
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {fd.extinguisherImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {fd.extinguisherImages.slice(0, 2).map((src, idx) => (
                              <button
                                key={`${item.id}-fe-ext-${idx}`}
                                type="button"
                                onClick={() => openFireLightbox(item, fd, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة الطفاية ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`طفاية ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {fd.checklistImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[190px]">
                            {fd.checklistImages.slice(0, 4).map((src, idx) => (
                              <button
                                key={`${item.id}-fe-chk-${idx}`}
                                type="button"
                                onClick={() => openFireLightbox(item, fd, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-sky-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة قائمة الفحص ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`قائمة فحص ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenFireProfile(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 text-xs font-bold cursor-pointer whitespace-nowrap"
                            title="عرض ملف الطفاية والمخطط الزمني"
                          >
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            عرض الملف والخط الزمني
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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
        ) : isStoreInspection ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-4 whitespace-nowrap">اسم أمين المخزن</th>
                  <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-3 px-4 whitespace-nowrap">تاريخ الفحص القادم</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور المخزن</th>
                  <th className="py-3 px-4 whitespace-nowrap">صور قائمة الفحص</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const sd = extractStoreInspectionData(item);
                  const displayCode = item.reference || item.itemCode || item.id.slice(0, 10);
                  const isRejected = item.status === 'Fail';
                  const nextBadge = getLicenseExpiryBadge(sd.nextInspectionDate, true);

                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors align-middle">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-extrabold text-amber-300" dir="ltr">
                          {displayCode}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5" dir="ltr">
                          {item.date || '—'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-extrabold text-white">
                          {sd.storekeeperName || 'غير محدد'}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {isRejected ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-white" dir="ltr">
                            {sd.nextInspectionDate || '—'}
                          </span>
                          {sd.nextInspectionDate && (
                            <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${nextBadge.cls}`}>
                              {nextBadge.label}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        {sd.warehouseImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[190px]">
                            {sd.warehouseImages.map((src, idx) => (
                              <button
                                key={`${item.id}-wh-${idx}`}
                                type="button"
                                onClick={() => openStoreLightbox(item, sd, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة المخزن ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`مخزن ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {sd.checklistImages.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap max-w-[190px]">
                            {sd.checklistImages.map((src, idx) => (
                              <button
                                key={`${item.id}-stchk-${idx}`}
                                type="button"
                                onClick={() => openStoreLightbox(item, sd, src)}
                                className="w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-sky-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`عرض صورة قائمة الفحص ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`قائمة فحص ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setViewingStoreEntry(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 text-white hover:bg-white/20 text-xs font-bold cursor-pointer"
                            title="عرض التقرير"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            عرض
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setViewingStoreEntry(item);
                              window.setTimeout(() => window.print(), 180);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/45 text-amber-200 hover:bg-amber-500/30 text-xs font-bold cursor-pointer"
                            title="طباعة التقرير"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            طباعة
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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
        ) : isVehicles ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-3 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-3 whitespace-nowrap">السائق وصورته</th>
                  <th className="py-3 px-3 whitespace-nowrap">نوع المركبة</th>
                  <th className="py-3 px-3 whitespace-nowrap">رخصة القيادة (وش / ظهر)</th>
                  <th className="py-3 px-3 whitespace-nowrap">رخصة المركبة (وش / ظهر)</th>
                  <th className="py-3 px-3 whitespace-nowrap">قائمة الفحص (مصغرات قابلة للفتح بملء الشاشة)</th>
                  <th className="py-3 px-3 whitespace-nowrap">انتهاء الرخصتين</th>
                  <th className="py-3 px-3 whitespace-nowrap">حالة التوعية (أخضر/أحمر)</th>
                  <th className="py-3 px-3 text-left whitespace-nowrap">رمز QR وإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const vd = extractVehicleData(item);
                  const displayCode = item.reference || item.itemCode || item.id.slice(0, 10);
                  const driverBadge = getLicenseExpiryBadge(vd.driverLicenseExpiry, true);
                  const vehicleBadge = getLicenseExpiryBadge(vd.vehicleLicenseExpiry, true);
                  const induction = checkDriverInduction(vd.driverName, item.workerCode);

                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors align-middle">
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-mono text-xs font-extrabold text-amber-300" dir="ltr">
                          {displayCode}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5" dir="ltr">
                          {item.date || '—'}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          {vd.driverPhoto ? (
                            <button
                              type="button"
                              onClick={() => openVehicleLightbox(item, vd, vd.driverPhoto)}
                              className="w-11 h-11 rounded-full overflow-hidden border-2 border-amber-400/70 hover:scale-105 transition-transform cursor-pointer shrink-0 bg-slate-950/60"
                              title="اضغط لعرض صورة السائق بملء الشاشة"
                            >
                              <img
                                src={vd.driverPhoto}
                                alt={vd.driverName || 'صورة السائق'}
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : (
                            <div className="w-11 h-11 rounded-full border border-white/20 bg-white/10 flex items-center justify-center text-slate-300 shrink-0">
                              <UserCheck className="w-5 h-5 opacity-70" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-white truncate max-w-[150px]">
                              {vd.driverName || 'غير محدد'}
                            </div>
                            {item.contractor && (
                              <div className="text-[11px] text-slate-300 truncate max-w-[150px]">
                                {item.contractor}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-xs font-bold text-white">
                          <Car className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                          <span>{vd.vehicleType || '—'}</span>
                        </div>
                        {item.location && (
                          <div className="text-[10px] text-slate-300 mt-1">{item.location}</div>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {vd.driverLicenseFront ? (
                            <button
                              type="button"
                              onClick={() => openVehicleLightbox(item, vd, vd.driverLicenseFront)}
                              className="relative w-12 h-9 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer bg-slate-950/60"
                              title="رخصة القيادة (وش)"
                            >
                              <img src={vd.driverLicenseFront} alt="رخصة القيادة وش" className="w-full h-full object-cover" />
                              <span className="absolute bottom-0 inset-x-0 bg-slate-950/75 text-[8px] text-center text-amber-200">وش</span>
                            </button>
                          ) : (
                            <span className="w-12 h-9 rounded-lg border border-dashed border-white/20 bg-white/5 flex items-center justify-center text-[9px] text-slate-400">
                              وش —
                            </span>
                          )}
                          {vd.driverLicenseBack ? (
                            <button
                              type="button"
                              onClick={() => openVehicleLightbox(item, vd, vd.driverLicenseBack)}
                              className="relative w-12 h-9 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer bg-slate-950/60"
                              title="رخصة القيادة (ظهر)"
                            >
                              <img src={vd.driverLicenseBack} alt="رخصة القيادة ظهر" className="w-full h-full object-cover" />
                              <span className="absolute bottom-0 inset-x-0 bg-slate-950/75 text-[8px] text-center text-amber-200">ظهر</span>
                            </button>
                          ) : (
                            <span className="w-12 h-9 rounded-lg border border-dashed border-white/20 bg-white/5 flex items-center justify-center text-[9px] text-slate-400">
                              ظهر —
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {vd.vehicleLicenseFront ? (
                            <button
                              type="button"
                              onClick={() => openVehicleLightbox(item, vd, vd.vehicleLicenseFront)}
                              className="relative w-12 h-9 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer bg-slate-950/60"
                              title="رخصة المركبة (وش)"
                            >
                              <img src={vd.vehicleLicenseFront} alt="رخصة المركبة وش" className="w-full h-full object-cover" />
                              <span className="absolute bottom-0 inset-x-0 bg-slate-950/75 text-[8px] text-center text-sky-200">وش</span>
                            </button>
                          ) : (
                            <span className="w-12 h-9 rounded-lg border border-dashed border-white/20 bg-white/5 flex items-center justify-center text-[9px] text-slate-400">
                              وش —
                            </span>
                          )}
                          {vd.vehicleLicenseBack ? (
                            <button
                              type="button"
                              onClick={() => openVehicleLightbox(item, vd, vd.vehicleLicenseBack)}
                              className="relative w-12 h-9 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer bg-slate-950/60"
                              title="رخصة المركبة (ظهر)"
                            >
                              <img src={vd.vehicleLicenseBack} alt="رخصة المركبة ظهر" className="w-full h-full object-cover" />
                              <span className="absolute bottom-0 inset-x-0 bg-slate-950/75 text-[8px] text-center text-sky-200">ظهر</span>
                            </button>
                          ) : (
                            <span className="w-12 h-9 rounded-lg border border-dashed border-white/20 bg-white/5 flex items-center justify-center text-[9px] text-slate-400">
                              ظهر —
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        {vd.checklistPhotos.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور فحص
                          </span>
                        ) : (
                          <div className="flex items-center gap-1 flex-wrap max-w-[190px]">
                            {vd.checklistPhotos.map((src, idx) => (
                              <button
                                key={`${item.id}-chk-${idx}`}
                                type="button"
                                onClick={() => openVehicleLightbox(item, vd, src)}
                                className="w-9 h-9 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 cursor-pointer shrink-0 bg-slate-950/60"
                                title={`فتح صورة الفحص ${idx + 1} بملء الشاشة`}
                              >
                                <img src={src} alt={`فحص ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex flex-col gap-1.5 text-[11px]">
                          <div className="flex items-center gap-1.5">
                            <span className="text-slate-300">قيادة:</span>
                            <span className="font-mono text-white" dir="ltr">
                              {vd.driverLicenseExpiry || '—'}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${driverBadge.cls}`}>
                              {driverBadge.label}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-slate-300">مركبة:</span>
                            <span className="font-mono text-white" dir="ltr">
                              {vd.vehicleLicenseExpiry || '—'}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${vehicleBadge.cls}`}>
                              {vehicleBadge.label}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {induction.checked && induction.attended ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-[11px] font-bold">
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            تم حضور محاضرة التوعية
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-[11px] font-bold">
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                            السائق غير مسجل في محاضرة التوعية والسلامة
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setQrVehicleEntry(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/45 text-amber-200 hover:bg-amber-500/30 text-xs font-bold cursor-pointer"
                            title="عرض بطاقة التصريح ورمز QR"
                          >
                            <QrCode className="w-4 h-4" />
                            QR
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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
        ) : isViolations ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-white/10 border-b border-white/15 text-xs font-bold text-slate-200">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">الكود</th>
                  <th className="py-3 px-4 whitespace-nowrap">المقاول</th>
                  <th className="py-3 px-4">الوصف</th>
                  <th className="py-3 px-4 whitespace-nowrap">المبلغ المخصوم</th>
                  <th className="py-3 px-4 whitespace-nowrap">التاريخ</th>
                  <th className="py-3 px-4 whitespace-nowrap">الصور المرفقة</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {filtered.map((item) => {
                  const imgs = extractEntryImages(item);
                  const displayCode = item.reference || item.itemCode || item.id.slice(0, 10);
                  return (
                    <tr key={item.id} className="hover:bg-white/5 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs font-bold text-amber-200 whitespace-nowrap" dir="ltr">
                        {displayCode}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="font-bold text-white">{item.contractor || 'غير محدد'}</div>
                        {item.location && <div className="text-[11px] text-slate-300">{item.location}</div>}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-100 max-w-sm">
                        <div className="font-semibold text-white">{item.title}</div>
                        {item.notes && <div className="text-[11px] text-slate-300 line-clamp-1 mt-0.5">{item.notes}</div>}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-rose-500/20 border border-rose-400/35 font-mono font-extrabold text-xs text-rose-200">
                          {(item.amount || 0).toLocaleString()} ج.م
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-200 whitespace-nowrap" dir="ltr">
                        {item.date || '—'}
                      </td>
                      <td className="py-3 px-4">
                        {imgs.length === 0 ? (
                          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                            <ImageIcon className="w-3.5 h-3.5 opacity-60" />
                            بدون صور
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {imgs.slice(0, 3).map((src, idx) => (
                              <button
                                key={`${item.id}-img-${idx}`}
                                type="button"
                                onClick={() =>
                                  setLightboxState({
                                    images: imgs,
                                    index: idx,
                                    title: item.title,
                                    refCode: displayCode,
                                  })
                                }
                                className="relative w-10 h-10 rounded-lg overflow-hidden border border-white/25 hover:border-amber-400 transition-colors cursor-pointer shrink-0 bg-slate-950/60"
                                title="اضغط لتكبير الصورة"
                              >
                                <img src={src} alt={`دليل مخالفة ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                            ))}
                            {imgs.length > 3 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxState({
                                    images: imgs,
                                    index: 3,
                                    title: item.title,
                                    refCode: displayCode,
                                  })
                                }
                                className="w-10 h-10 rounded-lg border border-white/25 bg-white/10 text-[11px] font-bold text-amber-200 hover:bg-white/20 cursor-pointer"
                              >
                                +{imgs.length - 3}
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 text-slate-200 hover:bg-white/15 rounded-lg cursor-pointer"
                            title="تعديل"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item)}
                            className="p-1.5 text-rose-300 hover:bg-rose-500/20 rounded-lg cursor-pointer"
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

      {/* Digital Vehicle & Driver QR Permit Card Modal (vehicles only) */}
      {qrVehicleEntry && (() => {
        const vd = extractVehicleData(qrVehicleEntry);
        const displayCode = qrVehicleEntry.reference || qrVehicleEntry.itemCode || qrVehicleEntry.id.slice(0, 10);
        const driverBadge = getLicenseExpiryBadge(vd.driverLicenseExpiry, true);
        const vehicleBadge = getLicenseExpiryBadge(vd.vehicleLicenseExpiry, true);
        const induction = checkDriverInduction(vd.driverName, qrVehicleEntry.workerCode);
        const qrPayload = `${window.location.origin}/?vehicle=${encodeURIComponent(displayCode)}&driver=${encodeURIComponent(vd.driverName || '')}&type=${encodeURIComponent(vd.vehicleType || '')}&dlExp=${encodeURIComponent(vd.driverLicenseExpiry || '')}&vlExp=${encodeURIComponent(vd.vehicleLicenseExpiry || '')}`;

        return (
          <div
            className="fixed inset-0 z-[55] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setQrVehicleEntry(null)}
          >
            <div
              className="bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl max-w-2xl w-full p-5 space-y-4 text-white shadow-2xl my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="no-print flex items-center justify-between border-b border-white/15 pb-3">
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    بطاقة تصريح المركبة والسائق الرقمية (QR)
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    {displayCode} · {vd.driverName || 'سائق'} · {vd.vehicleType || 'مركبة'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQrVehicleEntry(null)}
                  className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Horizontal Digital Permit Card */}
              <div
                className="rmed-keep-light badge-print-card w-full rounded-2xl overflow-hidden border-2 border-[#e2bc4b] bg-[#0c2342] text-white shadow-xl"
                style={{
                  backgroundImage: 'linear-gradient(145deg, #102d54 0%, #0a1e39 60%, #08182e 100%)',
                }}
              >
                <div className="px-4 py-2.5 flex items-center justify-between border-b border-[#e2bc4b]/35">
                  <div className="bg-white border border-[#e2bc4b] rounded-lg px-2.5 py-1 shrink-0">
                    <RmedLogo variant="light" size="badgeSm" />
                  </div>
                  <div className="text-left" dir="ltr">
                    <div className="text-[10px] font-extrabold tracking-[0.18em] text-[#e8c65c] uppercase">
                      NEWKAIRO • VEHICLE SAFETY PERMIT
                    </div>
                    <div className="text-[11px] font-mono font-bold text-white">
                      CODE: {displayCode}
                    </div>
                  </div>
                </div>

                <div className="p-4 flex flex-col sm:flex-row items-stretch gap-4">
                  {/* Driver Photo + Scannable QR */}
                  <div className="flex sm:flex-col items-center justify-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => vd.driverPhoto && openVehicleLightbox(qrVehicleEntry, vd, vd.driverPhoto)}
                      className={`w-24 h-24 rounded-xl overflow-hidden border-2 border-[#e2bc4b] bg-[#123057] flex items-center justify-center ${
                        vd.driverPhoto ? 'cursor-pointer hover:scale-105 transition-transform' : ''
                      }`}
                    >
                      {vd.driverPhoto ? (
                        <img
                          src={vd.driverPhoto}
                          alt={vd.driverName || 'صورة السائق'}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <UserCheck className="w-10 h-10 text-[#e8c65c]" />
                      )}
                    </button>

                    <div
                      ref={vehicleQrWrapRef}
                      className="bg-white rounded-xl p-2 flex flex-col items-center justify-center border border-[#e2bc4b]"
                    >
                      <QRCodeSVG
                        value={qrPayload}
                        size={96}
                        level="M"
                        includeMargin={false}
                        bgColor="#ffffff"
                        fgColor="#0b1f3b"
                      />
                      <span className="text-[9px] font-mono font-extrabold text-[#0b1f3b] mt-1">
                        {displayCode}
                      </span>
                    </div>
                  </div>

                  {/* Separated Vehicle & License Details */}
                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="text-[11px] text-[#e8c65c] font-bold">اسم السائق</div>
                      <div className="text-lg font-extrabold text-white truncate">
                        {vd.driverName || 'غير محدد'}
                      </div>
                      <div className="mt-1 inline-flex items-center gap-1.5 rounded-lg px-3 py-1 bg-[#e5be49] text-[#0a1f3c] text-xs font-extrabold">
                        <Car className="w-3.5 h-3.5" />
                        <span>{vd.vehicleType || 'غير محدد'}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="rounded-xl border border-[#e2bc4b]/45 bg-[#123057]/75 p-2.5">
                        <div className="text-[10px] text-[#e8c65c] font-bold">انتهاء رخصة القيادة</div>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <span className="font-mono text-xs font-extrabold text-white" dir="ltr">
                            {vd.driverLicenseExpiry || '—'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${driverBadge.cls}`}>
                            {driverBadge.label}
                          </span>
                        </div>
                      </div>

                      <div className="rounded-xl border border-[#e2bc4b]/45 bg-[#123057]/75 p-2.5">
                        <div className="text-[10px] text-[#e8c65c] font-bold">انتهاء رخصة المركبة</div>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <span className="font-mono text-xs font-extrabold text-white" dir="ltr">
                            {vd.vehicleLicenseExpiry || '—'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${vehicleBadge.cls}`}>
                            {vehicleBadge.label}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {induction.checked && induction.attended ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          تم حضور محاضرة التوعية
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          السائق غير مسجل في محاضرة التوعية والسلامة
                        </span>
                      )}
                      {qrVehicleEntry.contractor && (
                        <span className="px-2.5 py-1 rounded-xl bg-white/10 border border-white/15 text-xs text-slate-100">
                          {qrVehicleEntry.contractor}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div
                  className="px-3 py-1.5 text-center text-[9px] font-extrabold tracking-wider text-[#0a1f3c] uppercase"
                  style={{
                    background: 'linear-gradient(90deg, #d8ab2f 0%, #f5d878 50%, #d8ab2f 100%)',
                  }}
                  dir="ltr"
                >
                  RMED V3 HSE MANAGEMENT SYSTEM • NEWKAIRO PROJECT
                </div>
              </div>

              <div className="no-print flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleDownloadVehicleQrPng(qrVehicleEntry, vd)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  تحميل QR (PNG)
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  طباعة بطاقة QR
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* View & Print Warehouse Inspection Report Modal (store_inspection only) */}
      {viewingStoreEntry && (() => {
        const sd = extractStoreInspectionData(viewingStoreEntry);
        const displayCode = viewingStoreEntry.reference || viewingStoreEntry.itemCode || viewingStoreEntry.id.slice(0, 10);
        const isRejected = viewingStoreEntry.status === 'Fail';
        const nextBadge = getLicenseExpiryBadge(sd.nextInspectionDate, true);

        return (
          <div
            className="fixed inset-0 z-[55] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setViewingStoreEntry(null)}
          >
            <div
              className="bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl max-w-3xl w-full p-6 space-y-5 text-white shadow-2xl my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-white/15 pb-3">
                <div className="flex items-center gap-3">
                  <div className="bg-white border border-[#e2bc4b] rounded-lg px-2.5 py-1 shrink-0">
                    <RmedLogo variant="light" size="badgeSm" />
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold text-white">تقرير تفتيش المخزن</h3>
                    <p className="text-[11px] font-mono text-amber-300" dir="ltr">
                      NEWKAIRO • {displayCode} · {viewingStoreEntry.date || '—'}
                    </p>
                  </div>
                </div>
                <div className="no-print flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingStoreEntry(null)}
                    className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-3.5">
                  <div className="text-[11px] text-amber-300 font-bold">اسم أمين المخزن</div>
                  <div className="text-sm font-extrabold text-white mt-1">
                    {sd.storekeeperName || 'غير محدد'}
                  </div>
                </div>
                <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-3.5">
                  <div className="text-[11px] text-amber-300 font-bold">الحالة</div>
                  <div className="mt-1.5">
                    {isRejected ? (
                      <span className="inline-flex items-center px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                        مرفوض
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                        مقبول
                      </span>
                    )}
                  </div>
                </div>
                <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-3.5">
                  <div className="text-[11px] text-amber-300 font-bold">تاريخ الفحص القادم</div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="font-mono text-sm font-extrabold text-white" dir="ltr">
                      {sd.nextInspectionDate || '—'}
                    </span>
                    {sd.nextInspectionDate && (
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${nextBadge.cls}`}>
                        {nextBadge.label}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-300">صور المخزن</span>
                    <span className="text-[11px] font-mono text-slate-300">{sd.warehouseImages.length} / 4</span>
                  </div>
                  {sd.warehouseImages.length === 0 ? (
                    <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور مرفقة للمخزن</div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {sd.warehouseImages.map((src, idx) => (
                        <button
                          key={`view-wh-${idx}`}
                          type="button"
                          onClick={() => openStoreLightbox(viewingStoreEntry, sd, src)}
                          className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-amber-400 cursor-pointer bg-slate-900"
                        >
                          <img src={src} alt={`صورة المخزن ${idx + 1}`} className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-sky-300">صور قائمة الفحص</span>
                    <span className="text-[11px] font-mono text-slate-300">{sd.checklistImages.length} / 4</span>
                  </div>
                  {sd.checklistImages.length === 0 ? (
                    <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور مرفقة لقائمة الفحص</div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {sd.checklistImages.map((src, idx) => (
                        <button
                          key={`view-chk-${idx}`}
                          type="button"
                          onClick={() => openStoreLightbox(viewingStoreEntry, sd, src)}
                          className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-sky-400 cursor-pointer bg-slate-900"
                        >
                          <img src={src} alt={`صورة قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* View & Print Electrical Panel Inspection Report Modal (electric_panels only — In-Place) */}
      {viewingElectricEntry && (() => {
        const ed = extractElectricPanelData(viewingElectricEntry);
        const displayCode =
          viewingElectricEntry.reference ||
          viewingElectricEntry.itemCode ||
          `EP-${viewingElectricEntry.id.slice(-4).toUpperCase()}`;
        const isRejected = viewingElectricEntry.status === 'Fail';

        return (
          <div
            className="fixed inset-0 z-[55] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setViewingElectricEntry(null)}
          >
            <div
              className="bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl max-w-3xl w-full p-6 space-y-5 text-white shadow-2xl my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-white/15 pb-3">
                <div className="flex items-center gap-3">
                  <div className="bg-white border border-[#e2bc4b] rounded-lg px-2.5 py-1 shrink-0">
                    <RmedLogo variant="light" size="badgeSm" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <Zap className="w-4 h-4 text-[#f97316]" />
                      <h3 className="text-base font-extrabold text-white">تقرير فحص لوحة الكهرباء</h3>
                    </div>
                    <p className="text-[11px] font-mono text-amber-300" dir="ltr">
                      NEWKAIRO • {displayCode} · {viewingElectricEntry.date || '—'}
                    </p>
                  </div>
                </div>
                <div className="no-print flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingElectricEntry(null)}
                    className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-3.5">
                  <div className="text-[11px] text-amber-300 font-bold">الكود والتاريخ</div>
                  <div className="text-sm font-extrabold font-mono text-white mt-1" dir="ltr">
                    {displayCode}
                  </div>
                  <div className="text-[11px] font-mono text-slate-300 mt-1" dir="ltr">
                    {viewingElectricEntry.date || '—'}
                  </div>
                </div>

                <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-3.5">
                  <div className="text-[11px] text-amber-300 font-bold">نوع اللوحة</div>
                  <div className="mt-1.5">
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border text-xs font-bold ${
                        ed.panelType === 'رئيسية'
                          ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                          : 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                      }`}
                    >
                      <Zap className="w-3.5 h-3.5" />
                      {ed.panelType}
                    </span>
                  </div>
                </div>

                <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-3.5">
                  <div className="text-[11px] text-amber-300 font-bold">الحالة</div>
                  <div className="mt-1.5">
                    {isRejected ? (
                      <span className="inline-flex items-center px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                        مرفوض
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                        مقبول
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-300">صور اللوحة</span>
                    <span className="text-[11px] font-mono text-slate-300">{ed.panelImages.length} صور</span>
                  </div>
                  {ed.panelImages.length === 0 ? (
                    <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور مرفقة للوحة</div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {ed.panelImages.map((src, idx) => (
                        <button
                          key={`view-ep-pnl-${idx}`}
                          type="button"
                          onClick={() => openElectricLightbox(viewingElectricEntry, ed, src)}
                          className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-amber-400 cursor-pointer bg-slate-900"
                        >
                          <img src={src} alt={`صورة اللوحة ${idx + 1}`} className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-sky-300">صور قائمة الفحص</span>
                    <span className="text-[11px] font-mono text-slate-300">{ed.checklistImages.length} صور</span>
                  </div>
                  {ed.checklistImages.length === 0 ? (
                    <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور مرفقة لقائمة الفحص</div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {ed.checklistImages.map((src, idx) => (
                        <button
                          key={`view-ep-chk-${idx}`}
                          type="button"
                          onClick={() => openElectricLightbox(viewingElectricEntry, ed, src)}
                          className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-sky-400 cursor-pointer bg-slate-900"
                        >
                          <img src={src} alt={`صورة قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Safety Harness Profile & Vertical Timeline Modal (safety_harness only — In-Place) */}
      {viewingHarnessEntry && (() => {
        const hd = extractSafetyHarnessData(viewingHarnessEntry);
        const hStatus = normalizeHarnessStatus(viewingHarnessEntry.status);
        const qrPayload = `${window.location.origin}/?harness=${encodeURIComponent(hd.harnessCode)}&comp=${encodeURIComponent(hd.company || '')}&date=${encodeURIComponent(hd.inspectionDate || '')}&status=${hStatus}`;

        return (
          <div
            className="fixed inset-0 z-[55] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setViewingHarnessEntry(null)}
          >
            <div
              className="bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden text-white shadow-2xl my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Top Header Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/15 bg-slate-950/40">
                <div className="flex items-center gap-3">
                  <div className="bg-white border border-[#e2bc4b] rounded-lg px-2.5 py-1 shrink-0">
                    <RmedLogo variant="light" size="badgeSm" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <HardHat className="w-4 h-4 text-[#f97316]" />
                      <h3 className="text-base font-extrabold text-white">
                        ملف حزام الأمان والمخطط الزمني
                      </h3>
                    </div>
                    <p className="text-[11px] font-mono text-amber-300 mt-0.5" dir="ltr">
                      NEWKAIRO • {hd.harnessCode} {hd.company ? `· ${hd.company}` : ''}
                    </p>
                  </div>
                </div>

                <div className="no-print flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadHarnessQrPng(viewingHarnessEntry, hd)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    تحميل QR
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة التقرير
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingHarnessEntry(null)}
                    className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-5 overflow-y-auto">
                {/* Summary + QR Card Strip */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-stretch">
                  <div className="md:col-span-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">كود حزام الأمان</div>
                      <div className="text-base font-extrabold font-mono text-white mt-1" dir="ltr">
                        {hd.harnessCode}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono mt-1.5" dir="ltr">
                        آخر فحص: {hd.inspectionDate || '—'}
                      </div>
                    </div>

                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">اسم الشركة / المقاول</div>
                      <div className="text-sm font-extrabold text-sky-200 mt-1">
                        {hd.company || 'غير محدد'}
                      </div>
                    </div>

                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">الحالة الحالية</div>
                      <div className="mt-2">
                        {hStatus === 'Fail' ? (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Scannable QR Box */}
                  <div
                    ref={harnessQrWrapRef}
                    className="bg-white rounded-2xl p-3 flex flex-col items-center justify-center border-2 border-[#e2bc4b] text-[#0b1f3b]"
                  >
                    <QRCodeSVG
                      value={qrPayload}
                      size={88}
                      level="M"
                      includeMargin={false}
                      bgColor="#ffffff"
                      fgColor="#0b1f3b"
                    />
                    <span className="text-[10px] font-mono font-extrabold mt-1.5" dir="ltr">
                      {hd.harnessCode}
                    </span>
                  </div>
                </div>

                {/* Photos Section */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">صور حزام الأمان</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {hd.harnessImages.length} / 4
                      </span>
                    </div>
                    {hd.harnessImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور مرفقة للحزام</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        {hd.harnessImages.map((src, idx) => (
                          <button
                            key={`sh-prof-img-${idx}`}
                            type="button"
                            onClick={() => openHarnessLightbox(viewingHarnessEntry, hd, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-amber-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`صورة حزام الأمان ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-sky-300">صور قائمة الفحص</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {hd.checklistImages.length} / 4
                      </span>
                    </div>
                    {hd.checklistImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور مرفقة لقائمة الفحص</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        {hd.checklistImages.map((src, idx) => (
                          <button
                            key={`sh-prof-chk-${idx}`}
                            type="button"
                            onClick={() => openHarnessLightbox(viewingHarnessEntry, hd, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-sky-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`صورة قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Vertical Timeline */}
                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-amber-300" />
                      <h4 className="text-sm font-extrabold text-white">
                        المخطط الزمني لتاريخ حزام الأمان (Timeline)
                      </h4>
                    </div>
                    <span className="text-[11px] font-mono text-slate-300">
                      {hd.timeline.length} أحداث
                    </span>
                  </div>

                  <div className="relative pr-6 space-y-4 border-r-2 border-white/20">
                    {hd.timeline.map((ev) => {
                      const dotCls =
                        ev.type === 'entry'
                          ? 'bg-sky-400 border-sky-200'
                          : ev.status === 'Fail'
                            ? 'bg-rose-500 border-rose-200'
                            : ev.type === 'maintenance' || ev.type === 'replacement'
                              ? 'bg-amber-400 border-amber-200'
                              : 'bg-emerald-400 border-emerald-200';
                      const labelBadgeCls =
                        ev.type === 'entry'
                          ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                          : ev.type === 'maintenance' || ev.type === 'replacement'
                            ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                            : 'bg-white/10 border-white/20 text-slate-200';

                      return (
                        <div key={ev.id} className="relative">
                          <span
                            className={`absolute -right-[31px] top-2 w-3.5 h-3.5 rounded-full border-2 ${dotCls}`}
                          />
                          <div className="bg-slate-900/75 border border-white/15 rounded-xl p-3.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${labelBadgeCls}`}>
                                  {HARNESS_TIMELINE_LABELS[ev.type]}
                                </span>
                                <span className="text-xs font-extrabold text-white">{ev.title}</span>
                                {ev.partReplaced && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-bold">
                                    <Wrench className="w-3 h-3 shrink-0" />
                                    {ev.partReplaced}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                {ev.status && (
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                      ev.status === 'Fail'
                                        ? 'bg-rose-500/25 border-rose-400/50 text-rose-100'
                                        : 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                                    }`}
                                  >
                                    {ev.status === 'Fail' ? 'مرفوض' : 'مقبول'}
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-amber-200" dir="ltr">
                                  <Calendar className="w-3 h-3" />
                                  {ev.date}
                                </span>
                              </div>
                            </div>
                            {(ev.notes || ev.performedBy) && (
                              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                                {ev.performedBy && <span>الفاحص: {ev.performedBy}</span>}
                                {ev.notes && <span>{ev.notes}</span>}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Add New Inspection / Maintenance / Part Replacement Event Form */}
                <form
                  onSubmit={(ev) => void handleAddHarnessTimelineEvent(ev, viewingHarnessEntry)}
                  className="no-print bg-slate-950/55 border border-white/20 rounded-2xl p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
                    <Wrench className="w-4 h-4" />
                    <span>إضافة حدث فحص / صيانة / استبدال قطعة جديد في المخطط الزمني</span>
                  </div>

                  {harnessTimelineMsg && (
                    <div className="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-100 text-xs font-bold">
                      {harnessTimelineMsg}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">نوع الحدث</label>
                      <select
                        value={newHarnessTimelineType}
                        onChange={(e) => setNewHarnessTimelineType(e.target.value as HarnessTimelineEventType)}
                        className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white"
                      >
                        <option value="inspection" className="bg-slate-900">فحص دوري</option>
                        <option value="maintenance" className="bg-slate-900">صيانة</option>
                        <option value="replacement" className="bg-slate-900">استبدال قطعة</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">التاريخ</label>
                      <input
                        type="date"
                        required
                        value={newHarnessTimelineDate}
                        onChange={(e) => setNewHarnessTimelineDate(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-900/80 border border-white/20 text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">الحالة الناتجة</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setNewHarnessTimelineStatus('Pass')}
                          className={`py-2 px-2 rounded-xl border text-xs font-bold cursor-pointer ${
                            newHarnessTimelineStatus === 'Pass'
                              ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          مقبول
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewHarnessTimelineStatus('Fail')}
                          className={`py-2 px-2 rounded-xl border text-xs font-bold cursor-pointer ${
                            newHarnessTimelineStatus === 'Fail'
                              ? 'bg-rose-500/30 border-rose-400 text-rose-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          مرفوض
                        </button>
                      </div>
                    </div>
                  </div>

                  {(newHarnessTimelineType === 'maintenance' || newHarnessTimelineType === 'replacement') && (
                    <input
                      type="text"
                      value={newHarnessTimelinePart}
                      onChange={(e) => setNewHarnessTimelinePart(e.target.value)}
                      placeholder="القطعة المستبدلة أو تفاصيل الصيانة (مثال: استبدال حبل امتصاص الصدمات / قفل الكارابينا)"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-amber-400/40 text-white placeholder:text-slate-400"
                    />
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={newHarnessTimelineTitle}
                      onChange={(e) => setNewHarnessTimelineTitle(e.target.value)}
                      placeholder="عنوان الحدث (مثال: فحص دوري شهري — سليم)"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <input
                      type="text"
                      value={newHarnessTimelineBy}
                      onChange={(e) => setNewHarnessTimelineBy(e.target.value)}
                      placeholder="اسم الفاحص / المشرف (اختياري)"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <input
                      type="text"
                      value={newHarnessTimelineNotes}
                      onChange={(e) => setNewHarnessTimelineNotes(e.target.value)}
                      placeholder="ملاحظات الفحص أو الصيانة..."
                      className="flex-1 px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <button
                      type="submit"
                      disabled={savingHarnessTimeline}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      <Plus className="w-4 h-4" />
                      {savingHarnessTimeline ? 'جاري الإضافة...' : 'إضافة للمخطط الزمني'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Lifting Accessories View / Print Modal (lifting_accessories only — In-Place) */}
      {viewingLiftingAccEntry && (() => {
        const ld = extractLiftingAccData(viewingLiftingAccEntry);
        const isRejected = viewingLiftingAccEntry.status === 'Fail';
        const daysLeft = daysUntil(ld.calibrationExpiryDate);
        const isExpiringOrExpired = daysLeft !== null && daysLeft <= 7;

        return (
          <div
            className="fixed inset-0 z-[55] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setViewingLiftingAccEntry(null)}
          >
            <div
              className="bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden text-white shadow-2xl my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/15 bg-slate-950/40">
                <div className="flex items-center gap-3">
                  <div className="bg-white border border-[#e2bc4b] rounded-lg px-2.5 py-1 shrink-0">
                    <RmedLogo variant="light" size="badgeSm" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <Wrench className="w-4 h-4 text-[#f97316]" />
                      <h3 className="text-base font-extrabold text-white">
                        تقرير فحص ملحق الرفع ومعايرته
                      </h3>
                    </div>
                    <p className="text-[11px] font-mono text-amber-300 mt-0.5" dir="ltr">
                      NEWKAIRO • {ld.toolCode} · {ld.accessoryType}
                    </p>
                  </div>
                </div>

                <div className="no-print flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة التقرير
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingLiftingAccEntry(null)}
                    className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-5 overflow-y-auto">
                {isExpiringOrExpired && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-xl bg-amber-500/25 border border-amber-400/60 text-amber-100 text-xs font-extrabold">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" />
                      <span>تنبيه: شهادة المعايرة للأداة {ld.toolCode} ستنتهي قريباً</span>
                    </div>
                    <span className="font-mono" dir="ltr">
                      {daysLeft !== null && daysLeft < 0
                        ? `منتهي منذ ${Math.abs(daysLeft)} يوم`
                        : daysLeft === 0
                          ? 'ينتهي اليوم'
                          : `متبقي ${daysLeft} يوم`}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">كود الأداة</div>
                    <div className="text-base font-extrabold font-mono text-white mt-1" dir="ltr">
                      {ld.toolCode}
                    </div>
                  </div>
                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">اسم الفاحص</div>
                    <div className="text-sm font-extrabold text-white mt-1">
                      {ld.inspectorName || 'غير محدد'}
                    </div>
                  </div>
                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">النوع</div>
                    <div className="text-sm font-extrabold text-sky-200 mt-1">
                      {ld.accessoryType}
                    </div>
                  </div>
                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">الحالة</div>
                    <div className="mt-1.5">
                      {isRejected ? (
                        <span className="inline-flex items-center px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                          مرفوض
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                          مقبول
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">الرقم المتسلسل للمصنع</div>
                    <div className="text-sm font-extrabold font-mono text-white mt-1" dir="ltr">
                      {ld.serialNumber || '—'}
                    </div>
                  </div>
                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">رقم شهادة المعايرة</div>
                    <div className="text-sm font-extrabold font-mono text-amber-200 mt-1" dir="ltr">
                      {ld.calibrationCertificateNumber || '—'}
                    </div>
                  </div>
                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">تاريخ المعايرة</div>
                    <div className="text-sm font-extrabold font-mono text-slate-200 mt-1" dir="ltr">
                      {ld.calibrationDate || '—'}
                    </div>
                  </div>
                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">تاريخ انتهاء المعايرة</div>
                    <div
                      className={`text-sm font-extrabold font-mono mt-1 ${
                        isExpiringOrExpired ? 'text-rose-300' : 'text-emerald-200'
                      }`}
                      dir="ltr"
                    >
                      {ld.calibrationExpiryDate || '—'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">صور الأداة</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {ld.toolImages.length} صور
                      </span>
                    </div>
                    {ld.toolImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور مرفقة للأداة</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        {ld.toolImages.map((src, idx) => (
                          <button
                            key={`la-view-tool-${idx}`}
                            type="button"
                            onClick={() => openLiftingAccLightbox(viewingLiftingAccEntry, ld, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-amber-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`صورة الأداة ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-sky-300">صور قائمة الفحص</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {ld.checklistImages.length} صور
                      </span>
                    </div>
                    {ld.checklistImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور مرفقة لقائمة الفحص</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        {ld.checklistImages.map((src, idx) => (
                          <button
                            key={`la-view-chk-${idx}`}
                            type="button"
                            onClick={() => openLiftingAccLightbox(viewingLiftingAccEntry, ld, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-sky-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`صورة قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Lifting Equipment Profile, Vertical Timeline, 5 Image Groups & QR Modal (lifting_equipment only — In-Place) */}
      {viewingLiftingEquipEntry && (() => {
        const ld = extractLiftingEquipData(viewingLiftingEquipEntry);
        const eqStatus = ld.equipStatus || normalizeLiftingEquipStatus(viewingLiftingEquipEntry.status);
        const calDays = daysUntil(ld.calibrationExpiryDate);
        const opDays = daysUntil(ld.operatorLicenseExpiry);
        const qrPayload = `${window.location.origin}/?equipment=${encodeURIComponent(ld.equipmentCode)}&type=${encodeURIComponent(ld.equipmentType)}&comp=${encodeURIComponent(ld.companyName)}&ton=${encodeURIComponent(ld.tonnage)}&mfg=${encodeURIComponent(ld.manufacturer)}&model=${encodeURIComponent(ld.model)}&brand=${encodeURIComponent(ld.brand)}&opLic=${encodeURIComponent(ld.operatorLicenseNumber)}&calCert=${encodeURIComponent(ld.calibrationCertNumber)}&calExp=${encodeURIComponent(ld.calibrationExpiryDate)}&insp=${encodeURIComponent(ld.inspectorName)}&status=${eqStatus}`;

        return (
          <div
            className="fixed inset-0 z-[55] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setViewingLiftingEquipEntry(null)}
          >
            <div
              className="bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden text-white shadow-2xl my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Top Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/15 bg-slate-950/40">
                <div className="flex items-center gap-3">
                  <div className="bg-white border border-[#e2bc4b] rounded-lg px-2.5 py-1 shrink-0">
                    <RmedLogo variant="light" size="badgeSm" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <Truck className="w-4 h-4 text-[#f97316]" />
                      <h3 className="text-base font-extrabold text-white">
                        ملف معدة الرفع والخط الزمني وبطاقة QR
                      </h3>
                    </div>
                    <p className="text-[11px] font-mono text-amber-300 mt-0.5" dir="ltr">
                      NEWKAIRO • {ld.equipmentCode} · {ld.equipmentType}
                    </p>
                  </div>
                </div>

                <div className="no-print flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadLiftingEquipQrPng(viewingLiftingEquipEntry, ld)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    تحميل QR
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة البطاقة والتقرير
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingLiftingEquipEntry(null)}
                    className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-5 overflow-y-auto">
                {/* Summary Specs + QR Card */}
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-3 items-stretch">
                  <div className="lg:col-span-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">كود المعدة والنوع</div>
                      <div className="text-base font-extrabold font-mono text-white mt-1" dir="ltr">
                        {ld.equipmentCode}
                      </div>
                      <div className="text-xs font-bold text-sky-200 mt-1">{ld.equipmentType}</div>
                      <div className="text-xs font-mono text-amber-200 mt-1">
                        الحمولة: {ld.tonnage ? `${ld.tonnage} طن` : '—'}
                      </div>
                    </div>

                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">الشركة والفاحص والمصنّع</div>
                      <div className="text-xs font-extrabold text-white mt-1">
                        الشركة: {ld.companyName || 'غير محدد'}
                      </div>
                      <div className="text-xs text-slate-200 mt-1">
                        الفاحص: {ld.inspectorName || 'غير محدد'}
                      </div>
                      <div className="text-[11px] text-slate-300 mt-1">
                        {[ld.manufacturer, ld.brand, ld.model].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </div>

                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">الحالة والتراخيص</div>
                      <div className="mt-1.5">
                        {eqStatus === 'Fail' ? (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : eqStatus === 'InProgress' ? (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-amber-500/25 border border-amber-400/55 text-amber-200 text-xs font-bold">
                            صيانة
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-300 font-mono mt-2" dir="ltr">
                        رخصة المشغل: {ld.operatorLicenseNumber || '—'}{' '}
                        {ld.operatorLicenseExpiry ? (
                          <span className={opDays !== null && opDays <= 30 ? 'text-rose-300' : 'text-emerald-200'}>
                            ({ld.operatorLicenseExpiry})
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-slate-300 font-mono mt-1" dir="ltr">
                        المعايرة: {ld.calibrationCertNumber || '—'}{' '}
                        {ld.calibrationExpiryDate ? (
                          <span className={calDays !== null && calDays <= 30 ? 'text-rose-300' : 'text-emerald-200'}>
                            ({ld.calibrationDate || '—'} → {ld.calibrationExpiryDate})
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Scannable QR Card */}
                  <div
                    ref={liftingEquipQrWrapRef}
                    className="bg-white rounded-2xl p-3 flex flex-col items-center justify-center border-2 border-[#e2bc4b] text-[#0b1f3b]"
                  >
                    <QRCodeSVG
                      value={qrPayload}
                      size={92}
                      level="M"
                      includeMargin={false}
                      bgColor="#ffffff"
                      fgColor="#0b1f3b"
                    />
                    <span className="text-[11px] font-mono font-extrabold mt-1.5" dir="ltr">
                      {ld.equipmentCode}
                    </span>
                    <span className="text-[9px] font-bold text-slate-600 text-center">
                      NEWKAIRO · {ld.equipmentType.split('(')[0].trim()}
                    </span>
                  </div>
                </div>

                {/* All 5 Photo Sections (Clickable to Fullscreen Lightbox) */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {/* 1. Equipment Photos */}
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">1. صور المعدة</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {ld.equipmentImages.length} صور
                      </span>
                    </div>
                    {ld.equipmentImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور للمعدة</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {ld.equipmentImages.map((src, idx) => (
                          <button
                            key={`le-prof-eq-${idx}`}
                            type="button"
                            onClick={() => openLiftingEquipLightbox(viewingLiftingEquipEntry, ld, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-amber-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`صورة المعدة ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 2. Operator Photo */}
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">2. صورة المشغل</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {ld.operatorPhoto ? '1 / 1' : '0 / 1'}
                      </span>
                    </div>
                    {!ld.operatorPhoto ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صورة للمشغل</div>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          openLiftingEquipLightbox(viewingLiftingEquipEntry, ld, ld.operatorPhoto)
                        }
                        className="w-full aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-amber-400 cursor-pointer bg-slate-900 block"
                      >
                        <img src={ld.operatorPhoto} alt="صورة المشغل" className="w-full h-full object-cover" />
                      </button>
                    )}
                  </div>

                  {/* 3. Operator License Images (Front & Back) */}
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-sky-300">3. رخصة المشغل (وش وضهر)</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {ld.operatorLicenseImages.length} صور
                      </span>
                    </div>
                    {ld.operatorLicenseImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور لرخصة المشغل</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {ld.operatorLicenseImages.map((src, idx) => (
                          <button
                            key={`le-prof-lic-${idx}`}
                            type="button"
                            onClick={() => openLiftingEquipLightbox(viewingLiftingEquipEntry, ld, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-sky-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`رخصة المشغل ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 4. Calibration Certificate Images */}
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-300">4. صور شهادة المعايرة</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {ld.calibrationCertImages.length} صور
                      </span>
                    </div>
                    {ld.calibrationCertImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور لشهادة المعايرة</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {ld.calibrationCertImages.map((src, idx) => (
                          <button
                            key={`le-prof-cal-${idx}`}
                            type="button"
                            onClick={() => openLiftingEquipLightbox(viewingLiftingEquipEntry, ld, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-emerald-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`شهادة المعايرة ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 5. Checklist Images */}
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5 md:col-span-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-sky-300">5. صور قائمة الفحص</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {ld.checklistImages.length} صور
                      </span>
                    </div>
                    {ld.checklistImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور لقائمة الفحص</div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {ld.checklistImages.map((src, idx) => (
                          <button
                            key={`le-prof-chk-${idx}`}
                            type="button"
                            onClick={() => openLiftingEquipLightbox(viewingLiftingEquipEntry, ld, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-sky-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Vertical Timeline */}
                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-amber-300" />
                      <h4 className="text-sm font-extrabold text-white">
                        الخط الزمني لحالة المعدة (Timeline — دخول / فحص / صيانة / معايرة)
                      </h4>
                    </div>
                    <span className="text-[11px] font-mono text-slate-300">
                      {ld.timeline.length} أحداث
                    </span>
                  </div>

                  <div className="relative pr-6 space-y-4 border-r-2 border-white/20">
                    {ld.timeline.map((ev) => {
                      const dotCls =
                        ev.type === 'entry'
                          ? 'bg-sky-400 border-sky-200'
                          : ev.status === 'Fail'
                            ? 'bg-rose-500 border-rose-200'
                            : ev.status === 'InProgress' || ev.type === 'maintenance'
                              ? 'bg-amber-400 border-amber-200'
                              : 'bg-emerald-400 border-emerald-200';
                      const labelBadgeCls =
                        ev.type === 'entry'
                          ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                          : ev.type === 'maintenance'
                            ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                            : 'bg-white/10 border-white/20 text-slate-200';

                      return (
                        <div key={ev.id} className="relative">
                          <span
                            className={`absolute -right-[31px] top-2 w-3.5 h-3.5 rounded-full border-2 ${dotCls}`}
                          />
                          <div className="bg-slate-900/75 border border-white/15 rounded-xl p-3.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${labelBadgeCls}`}>
                                  {LIFTING_EQUIP_TIMELINE_LABELS[ev.type]}
                                </span>
                                <span className="text-xs font-extrabold text-white">{ev.title}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                {ev.status && (
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                      ev.status === 'Fail'
                                        ? 'bg-rose-500/25 border-rose-400/50 text-rose-100'
                                        : ev.status === 'InProgress'
                                          ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                                          : 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                                    }`}
                                  >
                                    {ev.status === 'Fail'
                                      ? 'مرفوض'
                                      : ev.status === 'InProgress'
                                        ? 'صيانة'
                                        : 'مقبول'}
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-amber-200" dir="ltr">
                                  <Calendar className="w-3 h-3" />
                                  {ev.date}
                                </span>
                              </div>
                            </div>
                            {(ev.notes || ev.performedBy) && (
                              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                                {ev.performedBy && <span>الفاحص: {ev.performedBy}</span>}
                                {ev.notes && <span>{ev.notes}</span>}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Add New Event to Equipment Timeline */}
                <form
                  onSubmit={(ev) => void handleAddLiftingEquipTimelineEvent(ev, viewingLiftingEquipEntry)}
                  className="no-print bg-slate-950/55 border border-white/20 rounded-2xl p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
                    <Wrench className="w-4 h-4" />
                    <span>إضافة فحص دوري أو صيانة أو معايرة جديدة إلى الخط الزمني للمعدة</span>
                  </div>

                  {eqTimelineMsg && (
                    <div className="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-100 text-xs font-bold">
                      {eqTimelineMsg}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">نوع الحدث</label>
                      <select
                        value={newEqTimelineType}
                        onChange={(e) =>
                          setNewEqTimelineType(e.target.value as LiftingEquipTimelineEventType)
                        }
                        className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white"
                      >
                        <option value="inspection" className="bg-slate-900">فحص دوري</option>
                        <option value="maintenance" className="bg-slate-900">صيانة / إصلاح</option>
                        <option value="calibration" className="bg-slate-900">شهادة معايرة</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">التاريخ</label>
                      <input
                        type="date"
                        required
                        value={newEqTimelineDate}
                        onChange={(e) => setNewEqTimelineDate(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-900/80 border border-white/20 text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">الحالة الناتجة</label>
                      <div className="grid grid-cols-3 gap-1">
                        <button
                          type="button"
                          onClick={() => setNewEqTimelineStatus('Pass')}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                            newEqTimelineStatus === 'Pass'
                              ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          مقبول
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewEqTimelineStatus('InProgress')}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                            newEqTimelineStatus === 'InProgress'
                              ? 'bg-amber-500/30 border-amber-400 text-amber-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          صيانة
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewEqTimelineStatus('Fail')}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                            newEqTimelineStatus === 'Fail'
                              ? 'bg-rose-500/30 border-rose-400 text-rose-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          مرفوض
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={newEqTimelineTitle}
                      onChange={(e) => setNewEqTimelineTitle(e.target.value)}
                      placeholder="عنوان الحدث (مثال: فحص الهيدروليك والوايرات / صيانة فرامل)"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <input
                      type="text"
                      value={newEqTimelineBy}
                      onChange={(e) => setNewEqTimelineBy(e.target.value)}
                      placeholder="اسم الفاحص / مهندس الصيانة"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <input
                      type="text"
                      value={newEqTimelineNotes}
                      onChange={(e) => setNewEqTimelineNotes(e.target.value)}
                      placeholder="ملاحظات وتوصيات الفحص أو الصيانة..."
                      className="flex-1 px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <button
                      type="submit"
                      disabled={savingEqTimeline}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      <Plus className="w-4 h-4" />
                      {savingEqTimeline ? 'جاري الإضافة...' : 'إضافة للخط الزمني'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Heavy Equipment Profile, Vertical Timeline, Induction Alert, 5 Image Groups & QR Modal (heavy_equipment only — In-Place) */}
      {viewingHeavyEquipEntry && (() => {
        const hd = extractHeavyEquipData(viewingHeavyEquipEntry);
        const eqStatus = hd.equipStatus || normalizeHeavyEquipStatus(viewingHeavyEquipEntry.status);
        const calDays = daysUntil(hd.calibrationExpiryDate);
        const opDays = daysUntil(hd.operatorLicenseExpiry);
        const opInduction = checkHeavyOperatorInduction(
          hd.operatorLicenseNumber,
          viewingHeavyEquipEntry.workerCode,
          viewingHeavyEquipEntry.workerName,
        );
        const qrPayload = `${window.location.origin}/?heavy=${encodeURIComponent(hd.equipmentCode)}&serial=${encodeURIComponent(hd.serialNumber)}&type=${encodeURIComponent(hd.equipmentType)}&comp=${encodeURIComponent(hd.companyName)}&mfg=${encodeURIComponent(hd.manufacturer)}&model=${encodeURIComponent(hd.model)}&brand=${encodeURIComponent(hd.brand)}&opLic=${encodeURIComponent(hd.operatorLicenseNumber)}&calCert=${encodeURIComponent(hd.calibrationCertNumber)}&calExp=${encodeURIComponent(hd.calibrationExpiryDate)}&insp=${encodeURIComponent(hd.inspectorName)}&status=${eqStatus}`;

        return (
          <div
            className="fixed inset-0 z-[55] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setViewingHeavyEquipEntry(null)}
          >
            <div
              className="bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden text-white shadow-2xl my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Top Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/15 bg-slate-950/40">
                <div className="flex items-center gap-3">
                  <div className="bg-white border border-[#e2bc4b] rounded-lg px-2.5 py-1 shrink-0">
                    <RmedLogo variant="light" size="badgeSm" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <Truck className="w-4 h-4 text-[#f97316]" />
                      <h3 className="text-base font-extrabold text-white">
                        ملف المعدة الثقيلة والخط الزمني وبطاقة QR
                      </h3>
                    </div>
                    <p className="text-[11px] font-mono text-amber-300 mt-0.5" dir="ltr">
                      NEWKAIRO • {hd.equipmentCode} · {hd.equipmentType} · SN: {hd.serialNumber || '—'}
                    </p>
                  </div>
                </div>

                <div className="no-print flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadHeavyEquipQrPng(viewingHeavyEquipEntry, hd)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    تحميل QR
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة البطاقة والتقرير
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingHeavyEquipEntry(null)}
                    className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-5 overflow-y-auto">
                {/* Operator Induction Status Banner */}
                {opInduction.attended ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-2xl bg-emerald-500/20 border border-emerald-400/55 text-emerald-100 text-xs font-extrabold">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-300" />
                      <span>تم حضور محاضرة التوعية</span>
                    </div>
                    {opInduction.detail && (
                      <span className="text-[11px] font-mono text-emerald-200">{opInduction.detail}</span>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 px-4 py-3 rounded-2xl bg-rose-500/25 border border-rose-400/65 text-rose-100 text-xs font-extrabold">
                    <ShieldAlert className="w-4 h-4 shrink-0 text-rose-300" />
                    <span>تنبيه: المشغل غير مسجل في محاضرة التوعية والسلامة</span>
                  </div>
                )}

                {/* Summary Specs + QR Card */}
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-3 items-stretch">
                  <div className="lg:col-span-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">كود المعدة والسيريال والنوع</div>
                      <div className="text-base font-extrabold font-mono text-white mt-1" dir="ltr">
                        {hd.equipmentCode}
                      </div>
                      <div className="text-[11px] font-mono text-slate-300 mt-0.5" dir="ltr">
                        SN: {hd.serialNumber || '—'}
                      </div>
                      <div className="text-xs font-bold text-sky-200 mt-1">{hd.equipmentType}</div>
                    </div>

                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">الشركة والفاحص والمصنّع</div>
                      <div className="text-xs font-extrabold text-white mt-1">
                        الشركة: {hd.companyName || 'غير محدد'}
                      </div>
                      <div className="text-xs text-slate-200 mt-1">
                        الفاحص: {hd.inspectorName || 'غير محدد'}
                      </div>
                      <div className="text-[11px] text-slate-300 mt-1">
                        {[hd.manufacturer, hd.brand, hd.model].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </div>

                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">الحالة والتراخيص</div>
                      <div className="mt-1.5">
                        {eqStatus === 'Fail' ? (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : eqStatus === 'InProgress' ? (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-amber-500/25 border border-amber-400/55 text-amber-200 text-xs font-bold">
                            صيانة
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-300 font-mono mt-2" dir="ltr">
                        رخصة المشغل: {hd.operatorLicenseNumber || '—'}{' '}
                        {hd.operatorLicenseExpiry ? (
                          <span className={opDays !== null && opDays <= 30 ? 'text-rose-300' : 'text-emerald-200'}>
                            ({hd.operatorLicenseExpiry})
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-slate-300 font-mono mt-1" dir="ltr">
                        المعايرة: {hd.calibrationCertNumber || '—'}{' '}
                        {hd.calibrationExpiryDate ? (
                          <span className={calDays !== null && calDays <= 30 ? 'text-rose-300' : 'text-emerald-200'}>
                            ({hd.calibrationDate || '—'} → {hd.calibrationExpiryDate})
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Scannable QR Card */}
                  <div
                    ref={heavyEquipQrWrapRef}
                    className="bg-white rounded-2xl p-3 flex flex-col items-center justify-center border-2 border-[#e2bc4b] text-[#0b1f3b]"
                  >
                    <QRCodeSVG
                      value={qrPayload}
                      size={92}
                      level="M"
                      includeMargin={false}
                      bgColor="#ffffff"
                      fgColor="#0b1f3b"
                    />
                    <span className="text-[11px] font-mono font-extrabold mt-1.5" dir="ltr">
                      {hd.equipmentCode}
                    </span>
                    <span className="text-[9px] font-bold text-slate-600 text-center">
                      NEWKAIRO · {hd.equipmentType}
                    </span>
                  </div>
                </div>

                {/* All 5 Photo Sections (Clickable to Fullscreen Lightbox) */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {/* 1. Equipment Photos */}
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">1. صور المعدة</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {hd.equipmentImages.length} صور
                      </span>
                    </div>
                    {hd.equipmentImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور للمعدة</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {hd.equipmentImages.map((src, idx) => (
                          <button
                            key={`he-prof-eq-${idx}`}
                            type="button"
                            onClick={() => openHeavyEquipLightbox(viewingHeavyEquipEntry, hd, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-amber-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`صورة المعدة ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 2. Operator Photo */}
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">2. صورة المشغل</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {hd.operatorPhoto ? '1 / 1' : '0 / 1'}
                      </span>
                    </div>
                    {!hd.operatorPhoto ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صورة للمشغل</div>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          openHeavyEquipLightbox(viewingHeavyEquipEntry, hd, hd.operatorPhoto)
                        }
                        className="w-full aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-amber-400 cursor-pointer bg-slate-900 block"
                      >
                        <img src={hd.operatorPhoto} alt="صورة المشغل" className="w-full h-full object-cover" />
                      </button>
                    )}
                  </div>

                  {/* 3. Operator License Images (Front & Back) */}
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-sky-300">3. رخصة المشغل (وش وضهر)</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {hd.operatorLicenseImages.length} صور
                      </span>
                    </div>
                    {hd.operatorLicenseImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور لرخصة المشغل</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {hd.operatorLicenseImages.map((src, idx) => (
                          <button
                            key={`he-prof-lic-${idx}`}
                            type="button"
                            onClick={() => openHeavyEquipLightbox(viewingHeavyEquipEntry, hd, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-sky-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`رخصة المشغل ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 4. Calibration Certificate Images */}
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-300">4. صور شهادة المعايرة</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {hd.calibrationCertImages.length} صور
                      </span>
                    </div>
                    {hd.calibrationCertImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور لشهادة المعايرة</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {hd.calibrationCertImages.map((src, idx) => (
                          <button
                            key={`he-prof-cal-${idx}`}
                            type="button"
                            onClick={() => openHeavyEquipLightbox(viewingHeavyEquipEntry, hd, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-emerald-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`شهادة المعايرة ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 5. Checklist Images */}
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5 md:col-span-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-sky-300">5. صور قائمة الفحص</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {hd.checklistImages.length} صور
                      </span>
                    </div>
                    {hd.checklistImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور لقائمة الفحص</div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {hd.checklistImages.map((src, idx) => (
                          <button
                            key={`he-prof-chk-${idx}`}
                            type="button"
                            onClick={() => openHeavyEquipLightbox(viewingHeavyEquipEntry, hd, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-sky-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Vertical Timeline */}
                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-amber-300" />
                      <h4 className="text-sm font-extrabold text-white">
                        الخط الزمني للمعدة الثقيلة (دخول الموقع ← الفحوصات الدورية ← صيانة / إصلاح ← آخر فحص ومعايرة)
                      </h4>
                    </div>
                    <span className="text-[11px] font-mono text-slate-300">
                      {hd.timeline.length} أحداث
                    </span>
                  </div>

                  <div className="relative pr-6 space-y-4 border-r-2 border-white/20">
                    {hd.timeline.map((ev) => {
                      const dotCls =
                        ev.type === 'entry'
                          ? 'bg-sky-400 border-sky-200'
                          : ev.status === 'Fail'
                            ? 'bg-rose-500 border-rose-200'
                            : ev.status === 'InProgress' || ev.type === 'maintenance'
                              ? 'bg-amber-400 border-amber-200'
                              : 'bg-emerald-400 border-emerald-200';
                      const labelBadgeCls =
                        ev.type === 'entry'
                          ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                          : ev.type === 'maintenance'
                            ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                            : 'bg-white/10 border-white/20 text-slate-200';

                      return (
                        <div key={ev.id} className="relative">
                          <span
                            className={`absolute -right-[31px] top-2 w-3.5 h-3.5 rounded-full border-2 ${dotCls}`}
                          />
                          <div className="bg-slate-900/75 border border-white/15 rounded-xl p-3.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${labelBadgeCls}`}>
                                  {HEAVY_EQUIP_TIMELINE_LABELS[ev.type]}
                                </span>
                                <span className="text-xs font-extrabold text-white">{ev.title}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                {ev.status && (
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                      ev.status === 'Fail'
                                        ? 'bg-rose-500/25 border-rose-400/50 text-rose-100'
                                        : ev.status === 'InProgress'
                                          ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                                          : 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                                    }`}
                                  >
                                    {ev.status === 'Fail'
                                      ? 'مرفوض'
                                      : ev.status === 'InProgress'
                                        ? 'صيانة'
                                        : 'مقبول'}
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-amber-200" dir="ltr">
                                  <Calendar className="w-3 h-3" />
                                  {ev.date}
                                </span>
                              </div>
                            </div>
                            {(ev.notes || ev.performedBy) && (
                              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                                {ev.performedBy && <span>الفاحص: {ev.performedBy}</span>}
                                {ev.notes && <span>{ev.notes}</span>}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Add New Event to Heavy Equipment Timeline */}
                <form
                  onSubmit={(ev) => void handleAddHeavyEquipTimelineEvent(ev, viewingHeavyEquipEntry)}
                  className="no-print bg-slate-950/55 border border-white/20 rounded-2xl p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
                    <Wrench className="w-4 h-4" />
                    <span>إضافة فحص دوري أو صيانة أو معايرة جديدة إلى الخط الزمني للمعدة</span>
                  </div>

                  {heavyTimelineMsg && (
                    <div className="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-100 text-xs font-bold">
                      {heavyTimelineMsg}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">نوع الحدث</label>
                      <select
                        value={newHeavyTimelineType}
                        onChange={(e) =>
                          setNewHeavyTimelineType(e.target.value as HeavyEquipTimelineEventType)
                        }
                        className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white"
                      >
                        <option value="inspection" className="bg-slate-900">الفحوصات الدورية</option>
                        <option value="maintenance" className="bg-slate-900">صيانة / إصلاح</option>
                        <option value="calibration" className="bg-slate-900">آخر فحص ومعايرة</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">التاريخ</label>
                      <input
                        type="date"
                        required
                        value={newHeavyTimelineDate}
                        onChange={(e) => setNewHeavyTimelineDate(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-900/80 border border-white/20 text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">الحالة الناتجة</label>
                      <div className="grid grid-cols-3 gap-1">
                        <button
                          type="button"
                          onClick={() => setNewHeavyTimelineStatus('Pass')}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                            newHeavyTimelineStatus === 'Pass'
                              ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          مقبول
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewHeavyTimelineStatus('InProgress')}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                            newHeavyTimelineStatus === 'InProgress'
                              ? 'bg-amber-500/30 border-amber-400 text-amber-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          صيانة
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewHeavyTimelineStatus('Fail')}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                            newHeavyTimelineStatus === 'Fail'
                              ? 'bg-rose-500/30 border-rose-400 text-rose-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          مرفوض
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={newHeavyTimelineTitle}
                      onChange={(e) => setNewHeavyTimelineTitle(e.target.value)}
                      placeholder="عنوان الحدث (مثال: صيانة الهيدروليك / تجديد شهادة المعايرة)"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <input
                      type="text"
                      value={newHeavyTimelineBy}
                      onChange={(e) => setNewHeavyTimelineBy(e.target.value)}
                      placeholder="اسم الفاحص / مهندس الصيانة"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <input
                      type="text"
                      value={newHeavyTimelineNotes}
                      onChange={(e) => setNewHeavyTimelineNotes(e.target.value)}
                      placeholder="ملاحظات وتوصيات الفحص أو الصيانة..."
                      className="flex-1 px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <button
                      type="submit"
                      disabled={savingHeavyTimeline}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      <Plus className="w-4 h-4" />
                      {savingHeavyTimeline ? 'جاري الإضافة...' : 'إضافة للخط الزمني'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Power Tools Profile & Vertical Timeline Modal (power_tools only — In-Place) */}
      {viewingPowerToolEntry && (() => {
        const pd = extractPowerToolData(viewingPowerToolEntry);
        const ptStatus = pd.toolStatus || normalizePowerToolStatus(viewingPowerToolEntry.status);
        const qrPayload = `${window.location.origin}/?powerTool=${encodeURIComponent(pd.toolCode)}&serial=${encodeURIComponent(pd.serialNumber)}&comp=${encodeURIComponent(pd.companyName)}&type=${encodeURIComponent(pd.toolType)}&insp=${encodeURIComponent(pd.inspectorName)}&status=${ptStatus}&reason=${encodeURIComponent(pd.maintenanceReason)}`;

        return (
          <div
            className="fixed inset-0 z-[55] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setViewingPowerToolEntry(null)}
          >
            <div
              className="bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden text-white shadow-2xl my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Top Header Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/15 bg-slate-950/40">
                <div className="flex items-center gap-3">
                  <div className="bg-white border border-[#e2bc4b] rounded-lg px-2.5 py-1 shrink-0">
                    <RmedLogo variant="light" size="badgeSm" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <Wrench className="w-4 h-4 text-[#f97316]" />
                      <h3 className="text-base font-extrabold text-white">
                        ملف الأداة الكهربائية والمخطط الزمني وبطاقة QR
                      </h3>
                    </div>
                    <p className="text-[11px] font-mono text-amber-300 mt-0.5" dir="ltr">
                      NEWKAIRO • {pd.toolCode} · {pd.toolType} · {pd.companyName || '—'} · SN: {pd.serialNumber || '—'}
                    </p>
                  </div>
                </div>

                <div className="no-print flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadPowerToolQrPng(viewingPowerToolEntry, pd)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    تحميل QR
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة التقرير
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingPowerToolEntry(null)}
                    className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-5 overflow-y-auto">
                {/* Summary Boxes + QR Card */}
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-3 items-stretch">
                  <div className="lg:col-span-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">كود الأداة والسيريال والشركة</div>
                      <div className="text-base font-extrabold font-mono text-white mt-1" dir="ltr">
                        {pd.toolCode}
                      </div>
                      <div className="text-[11px] font-mono text-slate-300 mt-1" dir="ltr">
                        SN: {pd.serialNumber || '—'}
                      </div>
                      <div className="text-xs font-bold text-amber-200 mt-1">
                        الشركة: {pd.companyName || 'غير محدد'}
                      </div>
                    </div>

                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">نوع المعدة والفاحص</div>
                      <div className="text-xs font-extrabold text-sky-200 mt-1">{pd.toolType}</div>
                      <div className="text-xs text-slate-200 mt-1.5">
                        اسم الفاحص: {pd.inspectorName || 'غير محدد'}
                      </div>
                    </div>

                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">حالة الأداة وسبب الصيانة</div>
                      <div className="mt-2">
                        {ptStatus === 'Fail' ? (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : ptStatus === 'InProgress' ? (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-amber-500/25 border border-amber-400/55 text-amber-200 text-xs font-bold">
                            تحت الصيانة
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </div>
                      {pd.maintenanceReason && (
                        <div className="text-[11px] font-bold text-amber-200 mt-2">
                          السبب: {pd.maintenanceReason}
                        </div>
                      )}
                      <div className="text-[11px] font-mono text-slate-300 mt-1.5" dir="ltr">
                        {viewingPowerToolEntry.date || getTodayIso()}
                      </div>
                    </div>
                  </div>

                  {/* Scannable QR Card */}
                  <div
                    ref={powerToolQrWrapRef}
                    className="bg-white rounded-2xl p-3 flex flex-col items-center justify-center border-2 border-[#e2bc4b] text-[#0b1f3b]"
                  >
                    <QRCodeSVG
                      value={qrPayload}
                      size={92}
                      level="M"
                      includeMargin={false}
                      bgColor="#ffffff"
                      fgColor="#0b1f3b"
                    />
                    <span className="text-[11px] font-mono font-extrabold mt-1.5" dir="ltr">
                      {pd.toolCode}
                    </span>
                    <span className="text-[9px] font-bold text-slate-600 text-center">
                      NEWKAIRO · {pd.companyName || pd.toolType}
                    </span>
                  </div>
                </div>

                {/* Both Photo Galleries (Clickable to Fullscreen Lightbox) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">صور المعدة / الأداة</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {pd.toolImages.length} صور
                      </span>
                    </div>
                    {pd.toolImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور للأداة</div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2">
                        {pd.toolImages.map((src, idx) => (
                          <button
                            key={`pt-prof-img-${idx}`}
                            type="button"
                            onClick={() => openPowerToolLightbox(viewingPowerToolEntry, pd, src)}
                            className="aspect-square rounded-xl overflow-hidden border border-white/20 hover:border-amber-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`صورة المعدة ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-sky-300">صور قائمة الفحص</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {pd.checklistImages.length} صور
                      </span>
                    </div>
                    {pd.checklistImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور لقائمة الفحص</div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2">
                        {pd.checklistImages.map((src, idx) => (
                          <button
                            key={`pt-prof-chk-${idx}`}
                            type="button"
                            onClick={() => openPowerToolLightbox(viewingPowerToolEntry, pd, src)}
                            className="aspect-square rounded-xl overflow-hidden border border-white/20 hover:border-sky-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Vertical Timeline */}
                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-amber-300" />
                      <h4 className="text-sm font-extrabold text-white">
                        المخطط الزمني للأداة (دخول الموقع ← الفحوصات الدورية ← صيانة / تغيير قطع ← آخر فحص)
                      </h4>
                    </div>
                    <span className="text-[11px] font-mono text-slate-300">
                      {pd.timeline.length} أحداث
                    </span>
                  </div>

                  <div className="relative pr-6 space-y-4 border-r-2 border-white/20">
                    {pd.timeline.map((ev) => {
                      const dotCls =
                        ev.type === 'entry'
                          ? 'bg-sky-400 border-sky-200'
                          : ev.status === 'Fail'
                            ? 'bg-rose-500 border-rose-200'
                            : ev.status === 'InProgress' || ev.type === 'maintenance'
                              ? 'bg-amber-400 border-amber-200'
                              : 'bg-emerald-400 border-emerald-200';
                      const labelBadgeCls =
                        ev.type === 'entry'
                          ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                          : ev.type === 'maintenance'
                            ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                            : 'bg-white/10 border-white/20 text-slate-200';

                      return (
                        <div key={ev.id} className="relative">
                          <span
                            className={`absolute -right-[31px] top-2 w-3.5 h-3.5 rounded-full border-2 ${dotCls}`}
                          />
                          <div className="bg-slate-900/75 border border-white/15 rounded-xl p-3.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${labelBadgeCls}`}>
                                  {POWER_TOOL_TIMELINE_LABELS[ev.type]}
                                </span>
                                <span className="text-xs font-extrabold text-white">{ev.title}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                {ev.status && (
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                      ev.status === 'Fail'
                                        ? 'bg-rose-500/25 border-rose-400/50 text-rose-100'
                                        : ev.status === 'InProgress'
                                          ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                                          : 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                                    }`}
                                  >
                                    {ev.status === 'Fail'
                                      ? 'مرفوض'
                                      : ev.status === 'InProgress'
                                        ? 'تحت الصيانة'
                                        : 'مقبول'}
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-amber-200" dir="ltr">
                                  <Calendar className="w-3 h-3" />
                                  {ev.date}
                                </span>
                              </div>
                            </div>
                            {(ev.maintenanceReason || ev.partReplaced || ev.performedBy || ev.notes) && (
                              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                                {ev.maintenanceReason && (
                                  <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 font-bold">
                                    سبب الصيانة: {ev.maintenanceReason}
                                  </span>
                                )}
                                {ev.partReplaced && (
                                  <span className="text-sky-200 font-bold">
                                    القطعة المستبدلة / الإصلاح: {ev.partReplaced}
                                  </span>
                                )}
                                {ev.performedBy && <span>الفاحص / الفني: {ev.performedBy}</span>}
                                {ev.notes && <span>{ev.notes}</span>}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Add New Event to Power Tool Timeline */}
                <form
                  onSubmit={(ev) => void handleAddPowerToolTimelineEvent(ev, viewingPowerToolEntry)}
                  className="no-print bg-slate-950/55 border border-white/20 rounded-2xl p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
                    <Wrench className="w-4 h-4" />
                    <span>إضافة فحص دوري أو صيانة / تغيير قطع إلى الخط الزمني للأداة</span>
                  </div>

                  {ptTimelineMsg && (
                    <div className="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-100 text-xs font-bold">
                      {ptTimelineMsg}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">نوع الحدث</label>
                      <select
                        value={newPtTimelineType}
                        onChange={(e) =>
                          setNewPtTimelineType(e.target.value as PowerToolTimelineEventType)
                        }
                        className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white"
                      >
                        <option value="inspection" className="bg-slate-900">فحص دوري</option>
                        <option value="maintenance" className="bg-slate-900">صيانة / تغيير قطع</option>
                        <option value="entry" className="bg-slate-900">دخول الموقع</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">التاريخ</label>
                      <input
                        type="date"
                        required
                        value={newPtTimelineDate}
                        onChange={(e) => setNewPtTimelineDate(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-900/80 border border-white/20 text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">الحالة الناتجة</label>
                      <div className="grid grid-cols-3 gap-1">
                        <button
                          type="button"
                          onClick={() => setNewPtTimelineStatus('Pass')}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                            newPtTimelineStatus === 'Pass'
                              ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          مقبول
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNewPtTimelineStatus('InProgress');
                            setNewPtTimelineType('maintenance');
                          }}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                            newPtTimelineStatus === 'InProgress'
                              ? 'bg-amber-500/30 border-amber-400 text-amber-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          تحت الصيانة
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewPtTimelineStatus('Fail')}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                            newPtTimelineStatus === 'Fail'
                              ? 'bg-rose-500/30 border-rose-400 text-rose-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          مرفوض
                        </button>
                      </div>
                    </div>
                  </div>

                  {(newPtTimelineType === 'maintenance' || newPtTimelineStatus === 'InProgress') && (
                    <div className="bg-amber-500/10 border border-amber-400/35 rounded-xl p-3 space-y-2">
                      <label className="block text-[11px] font-bold text-amber-200">
                        سبب الصيانة *
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {POWER_TOOL_MAINTENANCE_REASONS.map((reasonOpt) => {
                          const active = newPtTimelineReason === reasonOpt;
                          return (
                            <button
                              key={`pt-tl-reason-${reasonOpt}`}
                              type="button"
                              onClick={() => setNewPtTimelineReason(reasonOpt)}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                                active
                                  ? 'bg-amber-500/30 border-amber-400 text-amber-100'
                                  : 'bg-slate-900/70 border-white/15 text-slate-300 hover:bg-white/10'
                              }`}
                            >
                              {reasonOpt}
                            </button>
                          );
                        })}
                      </div>
                      <input
                        type="text"
                        required={newPtTimelineStatus === 'InProgress'}
                        value={newPtTimelineReason}
                        onChange={(e) => setNewPtTimelineReason(e.target.value)}
                        placeholder="حدد سبب الصيانة (مثال: عطل في المحرك / تغيير شربون / تلف الكابل...)"
                        className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/85 border border-amber-400/40 text-white placeholder:text-slate-400"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="text"
                      value={newPtTimelineTitle}
                      onChange={(e) => setNewPtTimelineTitle(e.target.value)}
                      placeholder="عنوان الحدث (مثال: فحص الكابل والواقي)"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <input
                      type="text"
                      value={newPtTimelinePart}
                      onChange={(e) => setNewPtTimelinePart(e.target.value)}
                      placeholder="القطعة المستبدلة (اختياري: شربون / كابل / مفتاح...)"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <input
                      type="text"
                      value={newPtTimelineBy}
                      onChange={(e) => setNewPtTimelineBy(e.target.value)}
                      placeholder="اسم الفاحص / الفني"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <input
                      type="text"
                      value={newPtTimelineNotes}
                      onChange={(e) => setNewPtTimelineNotes(e.target.value)}
                      placeholder="ملاحظات وتوصيات الفحص أو الصيانة..."
                      className="flex-1 px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <button
                      type="submit"
                      disabled={savingPtTimeline}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      <Plus className="w-4 h-4" />
                      {savingPtTimeline ? 'جاري الإضافة...' : 'إضافة للخط الزمني'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        );
      })()}

      {/* First Aid Case Profile Modal (first_aid only — In-Place) */}
      {viewingFirstAidEntry && (() => {
        const fa = extractFirstAidData(viewingFirstAidEntry);
        const ind = lookupFirstAidWorkerAndInduction(fa.injuredName, fa.workerCode);
        const displayCode = fa.workerCode || ind.autoCode || '—';
        const displayJob = fa.jobTitle || ind.autoJob || 'غير محدد';
        const displayCompany = fa.companyName || ind.autoCompany || 'غير محدد';

        return (
          <div
            className="fixed inset-0 z-[55] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setViewingFirstAidEntry(null)}
          >
            <div
              className="bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden text-white shadow-2xl my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Top Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/15 bg-slate-950/40">
                <div className="flex items-center gap-3">
                  <div className="bg-white border border-[#e2bc4b] rounded-lg px-2.5 py-1 shrink-0">
                    <RmedLogo variant="light" size="badgeSm" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <Stethoscope className="w-4 h-4 text-[#f97316]" />
                      <h3 className="text-base font-extrabold text-white">
                        ملف حالة الإسعافات الأولية والعيادة
                      </h3>
                    </div>
                    <p className="text-[11px] font-mono text-amber-300 mt-0.5" dir="ltr">
                      NEWKAIRO • {fa.injuredName || '—'} · {displayCode} · {formatFirstAidDateTime(fa.injuryTime)}
                    </p>
                  </div>
                </div>

                <div className="no-print flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة الحالة
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingFirstAidEntry(null)}
                    className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-4 overflow-y-auto">
                {/* Prominent Induction Status Banner */}
                {ind.attended ? (
                  <div className="flex items-center gap-3 px-4 py-3.5 rounded-2xl bg-emerald-500/20 border border-emerald-400/55 text-emerald-100">
                    <ShieldCheck className="w-5 h-5 text-emerald-300 shrink-0" />
                    <div>
                      <div className="text-sm font-extrabold">تم حضور محاضرة التوعية</div>
                      {ind.detail && (
                        <div className="text-[11px] text-emerald-200 mt-0.5">{ind.detail}</div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 px-4 py-3.5 rounded-2xl bg-rose-500/30 border border-rose-400/75 text-rose-100 shadow-lg">
                    <ShieldAlert className="w-5 h-5 text-rose-300 shrink-0" />
                    <div>
                      <div className="text-sm font-extrabold">
                        تنبيه: المصاب غير مسجل في محاضرة التوعية والسلامة
                      </div>
                      <div className="text-[11px] text-rose-200 mt-0.5">
                        يوصى بإحالة العامل إلى قسم السلامة لحضور محاضرة التوعية فور تعافيه.
                      </div>
                    </div>
                  </div>
                )}

                {/* Patient & Injury Details */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">اسم المصاب والكود</div>
                    <div className="text-sm font-extrabold text-white mt-1">{fa.injuredName || '—'}</div>
                    <div className="text-xs font-mono text-amber-200 mt-1" dir="ltr">
                      الكود: {displayCode}
                    </div>
                  </div>

                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">المهنة والشركة</div>
                    <div className="text-sm font-bold text-white mt-1">{displayJob}</div>
                    <div className="text-xs text-slate-300 mt-1">الشركة: {displayCompany}</div>
                  </div>

                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">وقت الإصابة</div>
                    <div className="text-sm font-mono font-bold text-white mt-1" dir="ltr">
                      {formatFirstAidDateTime(fa.injuryTime)}
                    </div>
                  </div>

                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">نوع الإصابة</div>
                    <div className="text-sm font-extrabold text-sky-200 mt-1">{fa.injuryType || '—'}</div>
                  </div>

                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">الجزء المصاب</div>
                    <div className="text-sm font-bold text-white mt-1">{fa.injuredBodyPart || '—'}</div>
                  </div>

                  <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-300 font-bold">الإجراء المتخذ واسم المسعف</div>
                    <div className="text-sm font-extrabold text-emerald-200 mt-1">{fa.actionTaken || '—'}</div>
                    <div className="text-xs text-slate-300 mt-1">المسعف: {fa.firstAiderName || '—'}</div>
                  </div>
                </div>

                {/* Dispensed Medication Box */}
                <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-amber-300 font-bold">العلاج الذي تم صرفه والكمية</div>
                    <div className="text-sm font-extrabold text-white mt-1">
                      {fa.dispensedMedication
                        ? `${fa.dispensedMedication} — الكمية المنصرفة: ${fa.dispensedQty} ${fa.dispensedUnit || 'وحدة'}`
                        : 'لم يتم صرف علاج دوائي'}
                    </div>
                  </div>
                  {fa.dispensedMedication && (
                    <span className="px-3 py-1 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 text-[11px] font-bold">
                      يُخصم تلقائياً من رصيد أدوية العيادة
                    </span>
                  )}
                </div>

                {/* Incident Description Box */}
                <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4 space-y-1.5">
                  <div className="text-[11px] text-amber-300 font-bold">وصف الحادث</div>
                  <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                    {fa.incidentDescription || 'لا يوجد وصف مسجل.'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Fire Extinguisher Profile & Vertical Timeline Modal (fire_extinguishers only — In-Place) */}
      {viewingFireEntry && (() => {
        const fd = extractFireExtinguisherData(viewingFireEntry);
        const displayCode =
          viewingFireEntry.reference ||
          viewingFireEntry.itemCode ||
          `#FE-${viewingFireEntry.id.slice(-4).toUpperCase()}`;
        const fStatus = fd.fireStatus || normalizeFireStatus(viewingFireEntry.status);
        const qrPayload = `${window.location.origin}/?fire=${encodeURIComponent(displayCode)}&type=${encodeURIComponent(fd.extinguisherType)}&size=${encodeURIComponent(fd.size)}&loc=${encodeURIComponent(fd.location || '')}&comp=${encodeURIComponent(fd.company || '')}&status=${fStatus}`;

        return (
          <div
            className="fixed inset-0 z-[55] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setViewingFireEntry(null)}
          >
            <div
              className="bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden text-white shadow-2xl my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Top Header Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/15 bg-slate-950/40">
                <div className="flex items-center gap-3">
                  <div className="bg-white border border-[#e2bc4b] rounded-lg px-2.5 py-1 shrink-0">
                    <RmedLogo variant="light" size="badgeSm" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <Flame className="w-4 h-4 text-[#f97316]" />
                      <h3 className="text-base font-extrabold text-white">
                        ملف طفاية الحريق والمخطط الزمني
                      </h3>
                    </div>
                    <p className="text-[11px] font-mono text-amber-300 mt-0.5" dir="ltr">
                      NEWKAIRO • {displayCode} · {fd.extinguisherType} · {fd.size}
                    </p>
                  </div>
                </div>

                <div className="no-print flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadFireQrPng(viewingFireEntry, fd)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    تحميل QR
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة التقرير
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewingFireEntry(null)}
                    className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-5 overflow-y-auto">
                {/* Summary + QR Card Strip */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-stretch">
                  <div className="md:col-span-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">كود الطفاية والنوع</div>
                      <div className="text-base font-extrabold font-mono text-white mt-1" dir="ltr">
                        {displayCode}
                      </div>
                      <div className="text-xs font-bold text-slate-200 mt-1">
                        {fd.extinguisherType} · <span className="font-mono text-sky-300">{fd.size}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono mt-1" dir="ltr">
                        دخول: {viewingFireEntry.date || '—'}
                      </div>
                    </div>

                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">المكان والشركة</div>
                      <div className="text-sm font-extrabold text-white mt-1">
                        {fd.location || 'غير محدد'}
                      </div>
                      <div className="text-xs font-bold text-sky-300 mt-1.5">
                        الشركة: {fd.company || 'غير محددة'}
                      </div>
                    </div>

                    <div className="bg-slate-950/50 border border-white/15 rounded-2xl p-4">
                      <div className="text-[11px] text-amber-300 font-bold">الحالة الحالية</div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {fStatus === 'Fail' ? (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                            مرفوض
                          </span>
                        ) : fStatus === 'InProgress' ? (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-amber-500/25 border border-amber-400/55 text-amber-200 text-xs font-bold">
                            صيانة
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-3 py-1 rounded-xl bg-emerald-500/25 border border-emerald-400/55 text-emerald-200 text-xs font-bold">
                            مقبول
                          </span>
                        )}
                      </div>
                      {fd.maintenanceType && (
                        <div className="mt-2 text-[11px] font-bold text-amber-200 flex items-center gap-1">
                          <Wrench className="w-3 h-3 shrink-0" />
                          <span>نوع الصيانة: {fd.maintenanceType}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Scannable QR Box */}
                  <div
                    ref={fireQrWrapRef}
                    className="bg-white rounded-2xl p-3 flex flex-col items-center justify-center border-2 border-[#e2bc4b] text-[#0b1f3b]"
                  >
                    <QRCodeSVG
                      value={qrPayload}
                      size={88}
                      level="M"
                      includeMargin={false}
                      bgColor="#ffffff"
                      fgColor="#0b1f3b"
                    />
                    <span className="text-[10px] font-mono font-extrabold mt-1.5" dir="ltr">
                      {displayCode}
                    </span>
                  </div>
                </div>

                {/* Photos Section */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-300">صور الطفاية</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {fd.extinguisherImages.length} / 2
                      </span>
                    </div>
                    {fd.extinguisherImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور مرفقة للطفاية</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        {fd.extinguisherImages.map((src, idx) => (
                          <button
                            key={`fe-prof-ext-${idx}`}
                            type="button"
                            onClick={() => openFireLightbox(viewingFireEntry, fd, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-amber-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`صورة الطفاية ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-slate-950/45 border border-white/15 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-sky-300">صور قائمة الفحص</span>
                      <span className="text-[11px] font-mono text-slate-300">
                        {fd.checklistImages.length} / 4
                      </span>
                    </div>
                    {fd.checklistImages.length === 0 ? (
                      <div className="text-xs text-slate-400 py-4 text-center">لا توجد صور مرفقة لقائمة الفحص</div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        {fd.checklistImages.map((src, idx) => (
                          <button
                            key={`fe-prof-chk-${idx}`}
                            type="button"
                            onClick={() => openFireLightbox(viewingFireEntry, fd, src)}
                            className="aspect-video rounded-xl overflow-hidden border border-white/20 hover:border-sky-400 cursor-pointer bg-slate-900"
                          >
                            <img src={src} alt={`صورة قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Vertical Timeline */}
                <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-amber-300" />
                      <h4 className="text-sm font-extrabold text-white">
                        المخطط الزمني لتاريخ حياة الطفاية (Timeline)
                      </h4>
                    </div>
                    <span className="text-[11px] font-mono text-slate-300">
                      {fd.timeline.length} أحداث
                    </span>
                  </div>

                  <div className="relative pr-6 space-y-4 border-r-2 border-white/20">
                    {fd.timeline.map((ev) => {
                      const dotCls =
                        ev.type === 'entry'
                          ? 'bg-sky-400 border-sky-200'
                          : ev.status === 'Fail'
                            ? 'bg-rose-500 border-rose-200'
                            : ev.status === 'InProgress' ||
                                ev.type === 'maintenance' ||
                                ev.type === 'refill' ||
                                ev.type === 'repair'
                              ? 'bg-amber-400 border-amber-200'
                              : 'bg-emerald-400 border-emerald-200';
                      const labelBadgeCls =
                        ev.type === 'entry'
                          ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                          : ev.type === 'maintenance' || ev.type === 'refill' || ev.type === 'repair'
                            ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                            : 'bg-white/10 border-white/20 text-slate-200';

                      return (
                        <div key={ev.id} className="relative">
                          <span
                            className={`absolute -right-[31px] top-2 w-3.5 h-3.5 rounded-full border-2 ${dotCls}`}
                          />
                          <div className="bg-slate-900/75 border border-white/15 rounded-xl p-3.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${labelBadgeCls}`}>
                                  {FIRE_TIMELINE_LABELS[ev.type]}
                                </span>
                                <span className="text-xs font-extrabold text-white">{ev.title}</span>
                                {ev.maintenanceType && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-bold">
                                    <Wrench className="w-3 h-3 shrink-0" />
                                    {ev.maintenanceType}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                {ev.status && (
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                      ev.status === 'Fail'
                                        ? 'bg-rose-500/25 border-rose-400/50 text-rose-100'
                                        : ev.status === 'InProgress'
                                          ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                                          : 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                                    }`}
                                  >
                                    {ev.status === 'Fail' ? 'مرفوض' : ev.status === 'InProgress' ? 'صيانة' : 'مقبول'}
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-amber-200" dir="ltr">
                                  <Calendar className="w-3 h-3" />
                                  {ev.date}
                                </span>
                              </div>
                            </div>
                            {(ev.notes || ev.performedBy) && (
                              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                                {ev.performedBy && <span>المسؤول: {ev.performedBy}</span>}
                                {ev.notes && <span>{ev.notes}</span>}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Add New Maintenance / Refill / Repair / Inspection Event Form */}
                <form
                  onSubmit={(ev) => void handleAddFireTimelineEvent(ev, viewingFireEntry)}
                  className="no-print bg-slate-950/55 border border-white/20 rounded-2xl p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-extrabold text-amber-300">
                    <Wrench className="w-4 h-4" />
                    <span>إضافة حدث صيانة / إعادة تعبئة / إصلاح / فحص جديد في المخطط الزمني</span>
                  </div>

                  {timelineMsg && (
                    <div className="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-100 text-xs font-bold">
                      {timelineMsg}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">نوع الحدث</label>
                      <select
                        value={newTimelineType}
                        onChange={(e) => setNewTimelineType(e.target.value as FireTimelineEventType)}
                        className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white"
                      >
                        <option value="inspection" className="bg-slate-900">فحص دوري</option>
                        <option value="maintenance" className="bg-slate-900">صيانة</option>
                        <option value="refill" className="bg-slate-900">إعادة تعبئة</option>
                        <option value="repair" className="bg-slate-900">إصلاح</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">التاريخ</label>
                      <input
                        type="date"
                        required
                        value={newTimelineDate}
                        onChange={(e) => setNewTimelineDate(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-900/80 border border-white/20 text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">نتيجة / حالة الطفاية</label>
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setNewTimelineStatus('Pass')}
                          className={`py-2 px-2 rounded-xl border text-xs font-bold cursor-pointer ${
                            newTimelineStatus === 'Pass'
                              ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          مقبول
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNewTimelineStatus('InProgress');
                            setNewTimelineType('maintenance');
                          }}
                          className={`py-2 px-2 rounded-xl border text-xs font-bold cursor-pointer ${
                            newTimelineStatus === 'InProgress'
                              ? 'bg-amber-500/30 border-amber-400 text-amber-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          صيانة
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewTimelineStatus('Fail')}
                          className={`py-2 px-2 rounded-xl border text-xs font-bold cursor-pointer ${
                            newTimelineStatus === 'Fail'
                              ? 'bg-rose-500/30 border-rose-400 text-rose-100'
                              : 'bg-white/5 border-white/15 text-slate-300'
                          }`}
                        >
                          مرفوض
                        </button>
                      </div>
                    </div>
                  </div>

                  {(newTimelineStatus === 'InProgress' || newTimelineType === 'maintenance') && (
                    <div className="bg-slate-900/60 border border-amber-400/35 rounded-xl p-3 space-y-2">
                      <label className="block text-[11px] font-bold text-amber-300">
                        نوع الصيانة المطلوب / المنفّذ {newTimelineStatus === 'InProgress' ? '*' : ''}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {FIRE_MAINTENANCE_TYPES.map((mt) => (
                          <button
                            key={mt}
                            type="button"
                            onClick={() => setNewTimelineMaintenanceType(mt)}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              newTimelineMaintenanceType === mt
                                ? 'bg-amber-500/30 border-amber-400 text-amber-100'
                                : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {mt}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        required={newTimelineStatus === 'InProgress'}
                        value={newTimelineMaintenanceType}
                        onChange={(e) => setNewTimelineMaintenanceType(e.target.value)}
                        placeholder="أو اكتب نوع الصيانة يدوياً..."
                        className="w-full px-3 py-2 text-xs rounded-xl bg-slate-950/70 border border-white/20 text-white placeholder:text-slate-400"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={newTimelineTitle}
                      onChange={(e) => setNewTimelineTitle(e.target.value)}
                      placeholder="وصف مختصر (مثال: إعادة تعبئة بودرة 6 كجم وضبط الضغط)"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <input
                      type="text"
                      value={newTimelineBy}
                      onChange={(e) => setNewTimelineBy(e.target.value)}
                      placeholder="اسم الفاحص / الفني (اختياري)"
                      className="w-full px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <input
                      type="text"
                      value={newTimelineNotes}
                      onChange={(e) => setNewTimelineNotes(e.target.value)}
                      placeholder="ملاحظات إضافية..."
                      className="flex-1 px-3 py-2 text-xs rounded-xl bg-slate-900/80 border border-white/20 text-white placeholder:text-slate-400"
                    />
                    <button
                      type="submit"
                      disabled={savingTimeline}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      <Plus className="w-4 h-4" />
                      {savingTimeline ? 'جاري الإضافة...' : 'إضافة للمخطط الزمني'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="no-print fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setModalOpen(false)}>
          <div
            className={`w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden ${
              isDarkGlass
                ? 'bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl text-white shadow-2xl'
                : 'bg-white border border-slate-200 rounded-xl'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className={`flex items-center justify-between px-6 py-4 border-b ${
                isDarkGlass ? 'border-white/15' : 'border-slate-200'
              }`}
            >
              <h2 className={`text-lg font-bold ${isDarkGlass ? 'text-white' : 'text-[#0f223d]'}`}>
                {editing ? 'تعديل السجل' : `إضافة سجل — ${meta.titleAr}`}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className={`p-2 rounded-lg cursor-pointer ${
                  isDarkGlass ? 'text-slate-300 hover:bg-white/10' : 'text-slate-500 hover:bg-slate-100'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
              {!isStoreInspection &&
                !isFireExtinguisher &&
                !isElectricPanel &&
                !isSafetyHarness &&
                !isLiftingAcc &&
                !isLiftingEquip &&
                !isHeavyEquip &&
                !isPowerTool &&
                !isFirstAid && (
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${isDarkGlass ? 'text-slate-200' : 'text-slate-700'}`}>
                    العنوان / الوصف {isVehicles ? '(يُستكمل تلقائياً من السائق ونوع المركبة إن تُرك فارغاً)' : '*'}
                  </label>
                  <input
                    type="text"
                    required={!isVehicles}
                    value={form.title}
                    onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                    placeholder={meta.placeholder}
                    className={`w-full px-3.5 py-2 text-sm rounded-xl focus:outline-none focus:ring-2 ${
                      isDarkGlass
                        ? 'bg-slate-950/55 border border-white/20 text-white placeholder:text-slate-400 focus:ring-amber-400/60'
                        : 'border border-slate-300 focus:ring-[#0f223d]'
                    }`}
                  />
                </div>
              )}

              {/* Dedicated Approved Lifting Equipment Boxes ONLY (lifting_equipment) */}
              {isLiftingEquip && (
                <div className="space-y-4">
                  {/* Box 1: Unique Equipment Code */}
                  <div
                    className={`bg-slate-950/45 border rounded-2xl p-4 space-y-2 ${
                      duplicateLiftingEquipMatch ? 'border-rose-400/75' : 'border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-amber-300">
                        كود المعدة (فريد وغير مكرر — Unique) *
                      </label>
                      {liftingEquipData.equipmentCode.trim() && !duplicateLiftingEquipMatch && (
                        <span className="text-[11px] font-bold text-emerald-300">
                          كود متاح وفريد ✓
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={liftingEquipData.equipmentCode}
                      onChange={(e) => {
                        const val = e.target.value;
                        setLiftingEquipData((prev) => ({ ...prev, equipmentCode: val }));
                        setForm((p) => ({ ...p, reference: val, itemCode: val }));
                      }}
                      placeholder="#LE-0101"
                      className={`w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                        duplicateLiftingEquipMatch
                          ? 'border-rose-400 focus:ring-rose-400/60'
                          : 'border-white/20 focus:ring-amber-400/60'
                      }`}
                    />
                    {duplicateLiftingEquipMatch && (
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/60 text-rose-100 text-xs font-extrabold">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
                        <span>هذا الكود مسجّل بالفعل لمعدة أخرى — لا يمكن تكرار الكود</span>
                      </div>
                    )}
                  </div>

                  {/* Box 2 & 3: Company Name + Inspector Name (each in independent box) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        اسم الشركة / المقاول *
                      </label>
                      <input
                        type="text"
                        required
                        value={liftingEquipData.companyName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingEquipData((prev) => ({ ...prev, companyName: val }));
                          setForm((p) => ({ ...p, contractor: val }));
                        }}
                        placeholder="أدخل اسم الشركة أو المقاول..."
                        className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        اسم الفاحص *
                      </label>
                      <input
                        type="text"
                        required
                        value={liftingEquipData.inspectorName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingEquipData((prev) => ({ ...prev, inspectorName: val }));
                          setForm((p) => ({ ...p, owner: val }));
                        }}
                        placeholder="أدخل اسم الفاحص المسؤول..."
                        className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>
                  </div>

                  {/* Box 4: Equipment Type (6 exact choices) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">
                      نوع المعدة (اختيار من متعدد) *
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {LIFTING_EQUIP_TYPES.map((eqType) => {
                        const active = liftingEquipData.equipmentType === eqType;
                        return (
                          <button
                            key={eqType}
                            type="button"
                            onClick={() => {
                              setLiftingEquipData((prev) => ({ ...prev, equipmentType: eqType }));
                              setForm((p) => ({ ...p, subType: eqType }));
                            }}
                            className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer text-right ${
                              active
                                ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-md shadow-amber-950/40'
                                : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {eqType}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Box 5, 6, 7, 8: Tonnage + Manufacturer + Model + Brand (4 independent boxes) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        الحمولة بالطن *
                      </label>
                      <input
                        type="number"
                        step="any"
                        min={0.1}
                        required
                        dir="ltr"
                        value={liftingEquipData.tonnage}
                        onChange={(e) =>
                          setLiftingEquipData((prev) => ({ ...prev, tonnage: e.target.value }))
                        }
                        placeholder="50"
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        الشركة المصنّعة *
                      </label>
                      <input
                        type="text"
                        required
                        value={liftingEquipData.manufacturer}
                        onChange={(e) =>
                          setLiftingEquipData((prev) => ({ ...prev, manufacturer: e.target.value }))
                        }
                        placeholder="Liebherr / JLG / Genie"
                        className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        الموديل *
                      </label>
                      <input
                        type="text"
                        required
                        dir="ltr"
                        value={liftingEquipData.model}
                        onChange={(e) =>
                          setLiftingEquipData((prev) => ({ ...prev, model: e.target.value }))
                        }
                        placeholder="LTM 1050-3.1"
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        الماركة *
                      </label>
                      <input
                        type="text"
                        required
                        value={liftingEquipData.brand}
                        onChange={(e) =>
                          setLiftingEquipData((prev) => ({ ...prev, brand: e.target.value }))
                        }
                        placeholder="Tadano / CAT / Zoomlion"
                        className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>
                  </div>

                  {/* Box 9 & 10: Operator License Number & Expiry (each in independent box) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-sky-300">
                        رقم رخصة المشغل
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={liftingEquipData.operatorLicenseNumber}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingEquipData((prev) => ({ ...prev, operatorLicenseNumber: val }));
                          setForm((p) => ({ ...p, operator: val }));
                        }}
                        placeholder="OP-LIC-44210"
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-sky-300">
                        تاريخ انتهاء رخصة المشغل
                      </label>
                      <input
                        type="date"
                        value={liftingEquipData.operatorLicenseExpiry}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingEquipData((prev) => ({ ...prev, operatorLicenseExpiry: val }));
                          setForm((p) => ({ ...p, dueDate: val }));
                        }}
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-sky-400/60"
                      />
                    </div>
                  </div>

                  {/* Box 11, 12, 13: Calibration Certificate Number + Date + Expiry (3 independent boxes) */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        رقم شهادة المعايرة
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={liftingEquipData.calibrationCertNumber}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingEquipData((prev) => ({ ...prev, calibrationCertNumber: val }));
                          setForm((p) => ({ ...p, classification: val }));
                        }}
                        placeholder="CAL-EQ-2026-118"
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        تاريخ المعايرة *
                      </label>
                      <input
                        type="date"
                        required
                        value={liftingEquipData.calibrationDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingEquipData((prev) => ({ ...prev, calibrationDate: val }));
                          setForm((p) => ({ ...p, date: val }));
                        }}
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        تاريخ انتهاء المعايرة *
                      </label>
                      <input
                        type="date"
                        required
                        value={liftingEquipData.calibrationExpiryDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingEquipData((prev) => ({ ...prev, calibrationExpiryDate: val }));
                          setForm((p) => ({ ...p, calExpiry: val }));
                        }}
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>
                  </div>

                  {/* Box 14: Status (3 choices: مقبول / مرفوض / صيانة) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-amber-300">
                        الحالة (مقبول / مرفوض / صيانة) *
                      </label>
                      {form.status === 'InProgress' && (
                        <span className="text-[11px] font-bold text-amber-200">
                          سيتم تسجيل حدث «صيانة» تلقائياً في الخط الزمني للمعدة ✓
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleStatusSelect('Pass')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status === 'Pass' || (!form.status && form.status !== 'Fail')
                            ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100 shadow-md shadow-emerald-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مقبول
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusSelect('InProgress')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status === 'InProgress'
                            ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-md shadow-amber-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        صيانة
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusSelect('Fail')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status === 'Fail'
                            ? 'bg-rose-500/30 border-rose-400 text-rose-100 shadow-md shadow-rose-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مرفوض
                      </button>
                    </div>
                  </div>

                  {/* Image Section 1: Equipment Images */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-300">
                        1. صور المعدة (رفع متعدد)
                      </span>
                      <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-amber-500/20 border border-amber-400/45 text-amber-200">
                        {liftingEquipData.equipmentImages.length} / 6 صور
                      </span>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingEqImg(true);
                      }}
                      onDragLeave={() => setIsDraggingEqImg(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingEqImg(false);
                        void handleLiftingEquipMultiFiles('equipmentImages', e.dataTransfer.files);
                      }}
                      onClick={() => liftingEquipImgInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingEqImg
                          ? 'border-amber-400 bg-amber-500/15'
                          : 'border-white/25 bg-white/5 hover:border-amber-400'
                      }`}
                    >
                      <input
                        ref={liftingEquipImgInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) =>
                          void handleLiftingEquipMultiFiles('equipmentImages', e.target.files)
                        }
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-amber-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور المعدة أو اسحبها هنا'}
                      </div>
                    </div>

                    {liftingEquipData.equipmentImages.length > 0 && (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                        {liftingEquipData.equipmentImages.map((src, idx) => (
                          <div
                            key={`le-eq-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  liftingEquipData.equipmentImages,
                                  liftingEquipData.equipmentImages.map(
                                    (_, i) => `صورة المعدة (${i + 1} / ${liftingEquipData.equipmentImages.length})`,
                                  ),
                                  idx,
                                  liftingEquipData.equipmentCode || 'معدة رفع',
                                  liftingEquipData.equipmentCode,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`صورة المعدة ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setLiftingEquipData((prev) => ({
                                  ...prev,
                                  equipmentImages: prev.equipmentImages.filter((_, i) => i !== idx),
                                }))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                              title="حذف الصورة"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Image Section 2 & 3: Operator Photo (single) + Operator License Images (Front & Back) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* 2. Operator Photo */}
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-amber-300">
                          2. صورة المشغل (صورة شخصية)
                        </span>
                        {liftingEquipData.operatorPhoto && (
                          <button
                            type="button"
                            onClick={() =>
                              setLiftingEquipData((prev) => ({ ...prev, operatorPhoto: '' }))
                            }
                            className="text-[11px] font-bold text-rose-300 hover:underline cursor-pointer"
                          >
                            حذف الصورة
                          </button>
                        )}
                      </div>

                      {liftingEquipData.operatorPhoto && (
                        <div className="relative w-32 h-32 mx-auto rounded-xl overflow-hidden border border-white/25 bg-slate-900">
                          <button
                            type="button"
                            onClick={() =>
                              openSingleOrGroupLightbox(
                                [liftingEquipData.operatorPhoto],
                                ['صورة المشغل'],
                                0,
                                liftingEquipData.equipmentCode || 'صورة المشغل',
                                liftingEquipData.equipmentCode,
                              )
                            }
                            className="w-full h-full block cursor-pointer"
                          >
                            <img
                              src={liftingEquipData.operatorPhoto}
                              alt="صورة المشغل"
                              className="w-full h-full object-cover"
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setLiftingEquipData((prev) => ({ ...prev, operatorPhoto: '' }))
                            }
                            className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                            title="حذف صورة المشغل"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}

                      <label className="w-full cursor-pointer inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/10 border border-white/20 hover:bg-white/15 text-xs font-bold text-white">
                        <Upload className="w-4 h-4 text-amber-300" />
                        <span>
                          {liftingEquipData.operatorPhoto ? 'تغيير صورة المشغل' : 'رفع صورة المشغل'}
                        </span>
                        <input
                          ref={liftingOpPhotoInputRef}
                          type="file"
                          accept="image/*"
                          onChange={(e) => void handleLiftingOpPhotoFile(e.target.files?.[0])}
                          className="hidden"
                        />
                      </label>
                    </div>

                    {/* 3. Operator License Images (Front & Back) */}
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-sky-300">
                          3. صور رخصة المشغل (وش وضهر)
                        </span>
                        <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-sky-500/20 border border-sky-400/45 text-sky-200">
                          {liftingEquipData.operatorLicenseImages.length} / 4 صور
                        </span>
                      </div>

                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDraggingEqLic(true);
                        }}
                        onDragLeave={() => setIsDraggingEqLic(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setIsDraggingEqLic(false);
                          void handleLiftingEquipMultiFiles(
                            'operatorLicenseImages',
                            e.dataTransfer.files,
                          );
                        }}
                        onClick={() => liftingOpLicInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-xl p-3 text-center cursor-pointer transition-colors ${
                          isDraggingEqLic
                            ? 'border-sky-400 bg-sky-500/15'
                            : 'border-white/25 bg-white/5 hover:border-sky-400'
                        }`}
                      >
                        <input
                          ref={liftingOpLicInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={(e) =>
                            void handleLiftingEquipMultiFiles('operatorLicenseImages', e.target.files)
                          }
                          className="hidden"
                        />
                        <Upload className="w-4 h-4 mx-auto text-sky-300 mb-1" />
                        <div className="text-xs font-bold text-white">
                          اضغط لاختيار صور رخصة المشغل (وش وضهر)
                        </div>
                      </div>

                      {liftingEquipData.operatorLicenseImages.length > 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {liftingEquipData.operatorLicenseImages.map((src, idx) => (
                            <div
                              key={`le-lic-prev-${idx}`}
                              className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  openSingleOrGroupLightbox(
                                    liftingEquipData.operatorLicenseImages,
                                    liftingEquipData.operatorLicenseImages.map((_, i) =>
                                      i === 0 ? 'رخصة المشغل (وش)' : i === 1 ? 'رخصة المشغل (ظهر)' : `رخصة المشغل (${i + 1})`,
                                    ),
                                    idx,
                                    liftingEquipData.equipmentCode || 'رخصة المشغل',
                                    liftingEquipData.equipmentCode,
                                  )
                                }
                                className="w-full h-full block cursor-pointer"
                              >
                                <img src={src} alt={`رخصة المشغل ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setLiftingEquipData((prev) => ({
                                    ...prev,
                                    operatorLicenseImages: prev.operatorLicenseImages.filter(
                                      (_, i) => i !== idx,
                                    ),
                                  }))
                                }
                                className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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

                  {/* Image Section 4: Calibration Certificate Images */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-emerald-300">
                        4. صور شهادة المعايرة (رفع متعدد)
                      </span>
                      <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-emerald-500/20 border border-emerald-400/45 text-emerald-200">
                        {liftingEquipData.calibrationCertImages.length} / 6 صور
                      </span>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingEqCal(true);
                      }}
                      onDragLeave={() => setIsDraggingEqCal(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingEqCal(false);
                        void handleLiftingEquipMultiFiles(
                          'calibrationCertImages',
                          e.dataTransfer.files,
                        );
                      }}
                      onClick={() => liftingCalCertInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingEqCal
                          ? 'border-emerald-400 bg-emerald-500/15'
                          : 'border-white/25 bg-white/5 hover:border-emerald-400'
                      }`}
                    >
                      <input
                        ref={liftingCalCertInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) =>
                          void handleLiftingEquipMultiFiles('calibrationCertImages', e.target.files)
                        }
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-emerald-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور شهادة المعايرة أو اسحبها هنا'}
                      </div>
                    </div>

                    {liftingEquipData.calibrationCertImages.length > 0 && (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                        {liftingEquipData.calibrationCertImages.map((src, idx) => (
                          <div
                            key={`le-cal-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  liftingEquipData.calibrationCertImages,
                                  liftingEquipData.calibrationCertImages.map(
                                    (_, i) =>
                                      `شهادة المعايرة (${i + 1} / ${liftingEquipData.calibrationCertImages.length})`,
                                  ),
                                  idx,
                                  liftingEquipData.equipmentCode || 'شهادة المعايرة',
                                  liftingEquipData.equipmentCode,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`شهادة المعايرة ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setLiftingEquipData((prev) => ({
                                  ...prev,
                                  calibrationCertImages: prev.calibrationCertImages.filter(
                                    (_, i) => i !== idx,
                                  ),
                                }))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                              title="حذف الصورة"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Image Section 5: Checklist Images */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-sky-300">
                        5. صور قائمة الفحص (رفع متعدد)
                      </span>
                      <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-sky-500/20 border border-sky-400/45 text-sky-200">
                        {liftingEquipData.checklistImages.length} / 6 صور
                      </span>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingEqChk(true);
                      }}
                      onDragLeave={() => setIsDraggingEqChk(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingEqChk(false);
                        void handleLiftingEquipMultiFiles('checklistImages', e.dataTransfer.files);
                      }}
                      onClick={() => liftingEquipChkInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingEqChk
                          ? 'border-sky-400 bg-sky-500/15'
                          : 'border-white/25 bg-white/5 hover:border-sky-400'
                      }`}
                    >
                      <input
                        ref={liftingEquipChkInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) =>
                          void handleLiftingEquipMultiFiles('checklistImages', e.target.files)
                        }
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-sky-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور قائمة الفحص أو اسحبها هنا'}
                      </div>
                    </div>

                    {liftingEquipData.checklistImages.length > 0 && (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                        {liftingEquipData.checklistImages.map((src, idx) => (
                          <div
                            key={`le-chk-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  liftingEquipData.checklistImages,
                                  liftingEquipData.checklistImages.map(
                                    (_, i) =>
                                      `قائمة الفحص (${i + 1} / ${liftingEquipData.checklistImages.length})`,
                                  ),
                                  idx,
                                  liftingEquipData.equipmentCode || 'قائمة فحص المعدة',
                                  liftingEquipData.equipmentCode,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setLiftingEquipData((prev) => ({
                                  ...prev,
                                  checklistImages: prev.checklistImages.filter((_, i) => i !== idx),
                                }))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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
              )}

              {/* Dedicated Approved Heavy Equipment Boxes ONLY (heavy_equipment) */}
              {isHeavyEquip && (() => {
                const formHeavyInduction = checkHeavyOperatorInduction(
                  heavyEquipData.operatorLicenseNumber,
                  form.workerCode,
                  form.workerName,
                );
                return (
                  <div className="space-y-4">
                    {/* Box 1 & 2: Unique Equipment Code + Serial Number (independent boxes) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div
                        className={`bg-slate-950/45 border rounded-2xl p-4 space-y-2 ${
                          duplicateHeavyEquipMatch ? 'border-rose-400/75' : 'border-white/20'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-bold text-amber-300">
                            كود المعدة (فريد وغير مكرر — Unique) *
                          </label>
                          {heavyEquipData.equipmentCode.trim() && !duplicateHeavyEquipMatch && (
                            <span className="text-[11px] font-bold text-emerald-300">
                              كود متاح وفريد ✓
                            </span>
                          )}
                        </div>
                        <input
                          type="text"
                          required
                          dir="ltr"
                          value={heavyEquipData.equipmentCode}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHeavyEquipData((prev) => ({ ...prev, equipmentCode: val }));
                            setForm((p) => ({ ...p, reference: val, itemCode: val }));
                          }}
                          placeholder="#HE-0101"
                          className={`w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                            duplicateHeavyEquipMatch
                              ? 'border-rose-400 focus:ring-rose-400/60'
                              : 'border-white/20 focus:ring-amber-400/60'
                          }`}
                        />
                        {duplicateHeavyEquipMatch && (
                          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/60 text-rose-100 text-xs font-extrabold">
                            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
                            <span>هذا الكود مسجّل بالفعل لمعدة أخرى — لا يمكن تكرار الكود</span>
                          </div>
                        )}
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                        <label className="block text-xs font-bold text-amber-300">
                          الرقم التسلسلي للمعدة *
                        </label>
                        <input
                          type="text"
                          required
                          dir="ltr"
                          value={heavyEquipData.serialNumber}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHeavyEquipData((prev) => ({ ...prev, serialNumber: val }));
                            setForm((p) => ({ ...p, serial: val }));
                          }}
                          placeholder="CAT-320D-SN99841"
                          className="w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>
                    </div>

                    {/* Box 3 & 4: Company Name + Inspector Name (independent boxes) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                        <label className="block text-xs font-bold text-amber-300">
                          اسم الشركة / المقاول *
                        </label>
                        <input
                          type="text"
                          required
                          value={heavyEquipData.companyName}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHeavyEquipData((prev) => ({ ...prev, companyName: val }));
                            setForm((p) => ({ ...p, contractor: val }));
                          }}
                          placeholder="أدخل اسم الشركة أو المقاول..."
                          className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                        <label className="block text-xs font-bold text-amber-300">
                          اسم الفاحص *
                        </label>
                        <input
                          type="text"
                          required
                          value={heavyEquipData.inspectorName}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHeavyEquipData((prev) => ({ ...prev, inspectorName: val }));
                            setForm((p) => ({ ...p, owner: val }));
                          }}
                          placeholder="أدخل اسم الفاحص المسؤول..."
                          className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>
                    </div>

                    {/* Box 5: Equipment Type (13 exact choices) */}
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                      <label className="block text-xs font-bold text-amber-300">
                        نوع المعدة (اختيار من متعدد — 13 نوعاً) *
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                        {HEAVY_EQUIP_TYPES.map((eqType) => {
                          const active = heavyEquipData.equipmentType === eqType;
                          return (
                            <button
                              key={eqType}
                              type="button"
                              onClick={() => {
                                setHeavyEquipData((prev) => ({ ...prev, equipmentType: eqType }));
                                setForm((p) => ({ ...p, subType: eqType }));
                              }}
                              className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer text-right ${
                                active
                                  ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-md shadow-amber-950/40'
                                  : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                              }`}
                            >
                              {eqType}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Box 6, 7, 8: Brand + Model + Manufacturer (3 independent boxes) */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                        <label className="block text-xs font-bold text-amber-300">
                          الماركة *
                        </label>
                        <input
                          type="text"
                          required
                          value={heavyEquipData.brand}
                          onChange={(e) =>
                            setHeavyEquipData((prev) => ({ ...prev, brand: e.target.value }))
                          }
                          placeholder="CAT / Komatsu / JCB / Schwing"
                          className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                        <label className="block text-xs font-bold text-amber-300">
                          الموديل *
                        </label>
                        <input
                          type="text"
                          required
                          dir="ltr"
                          value={heavyEquipData.model}
                          onChange={(e) =>
                            setHeavyEquipData((prev) => ({ ...prev, model: e.target.value }))
                          }
                          placeholder="320D / WA470 / SANY SY365"
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                        <label className="block text-xs font-bold text-amber-300">
                          الشركة المصنّعة *
                        </label>
                        <input
                          type="text"
                          required
                          value={heavyEquipData.manufacturer}
                          onChange={(e) =>
                            setHeavyEquipData((prev) => ({ ...prev, manufacturer: e.target.value }))
                          }
                          placeholder="Caterpillar / Komatsu / Liebherr"
                          className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>
                    </div>

                    {/* Box 9 & 10: Operator License Number (+ Auto Induction Check) + Expiry (2 independent boxes) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                        <label className="block text-xs font-bold text-sky-300">
                          رقم رخصة المشغل / كود المشغل (مربوط بسجل التوعية)
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={heavyEquipData.operatorLicenseNumber}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHeavyEquipData((prev) => ({ ...prev, operatorLicenseNumber: val }));
                            setForm((p) => ({ ...p, operator: val }));
                          }}
                          placeholder="OP-LIC-44210 / أو كود أو اسم المشغل"
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400/60"
                        />
                        {formHeavyInduction.attended ? (
                          <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-xs font-bold">
                            <ShieldCheck className="w-4 h-4 shrink-0" />
                            <span>تم حضور محاضرة التوعية</span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-extrabold">
                            <ShieldAlert className="w-4 h-4 shrink-0" />
                            <span>تنبيه: المشغل غير مسجل في محاضرة التوعية والسلامة</span>
                          </div>
                        )}
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                        <label className="block text-xs font-bold text-sky-300">
                          تاريخ انتهاء رخصة المشغل
                        </label>
                        <input
                          type="date"
                          value={heavyEquipData.operatorLicenseExpiry}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHeavyEquipData((prev) => ({ ...prev, operatorLicenseExpiry: val }));
                            setForm((p) => ({ ...p, dueDate: val }));
                          }}
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-sky-400/60"
                        />
                      </div>
                    </div>

                    {/* Box 11, 12, 13: Calibration Certificate Number + Date + Expiry (3 independent boxes) */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                        <label className="block text-xs font-bold text-amber-300">
                          رقم شهادة المعايرة
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={heavyEquipData.calibrationCertNumber}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHeavyEquipData((prev) => ({ ...prev, calibrationCertNumber: val }));
                            setForm((p) => ({ ...p, classification: val }));
                          }}
                          placeholder="CAL-HE-2026-205"
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                        <label className="block text-xs font-bold text-amber-300">
                          تاريخ المعايرة *
                        </label>
                        <input
                          type="date"
                          required
                          value={heavyEquipData.calibrationDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHeavyEquipData((prev) => ({ ...prev, calibrationDate: val }));
                            setForm((p) => ({ ...p, date: val }));
                          }}
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                        <label className="block text-xs font-bold text-amber-300">
                          تاريخ انتهاء المعايرة *
                        </label>
                        <input
                          type="date"
                          required
                          value={heavyEquipData.calibrationExpiryDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHeavyEquipData((prev) => ({ ...prev, calibrationExpiryDate: val }));
                            setForm((p) => ({ ...p, calExpiry: val }));
                          }}
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>
                    </div>

                    {/* Box 14: Status (3 choices: مقبول / مرفوض / صيانة) */}
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="block text-xs font-bold text-amber-300">
                          الحالة (مقبول / مرفوض / صيانة) *
                        </label>
                        {form.status === 'InProgress' && (
                          <span className="text-[11px] font-bold text-amber-200">
                            سيتم تسجيل حدث «صيانة» تلقائياً في الخط الزمني للمعدة ✓
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleStatusSelect('Pass')}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                            form.status === 'Pass' || (!form.status && form.status !== 'Fail')
                              ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100 shadow-md shadow-emerald-950/40'
                              : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          مقبول
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStatusSelect('InProgress')}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                            form.status === 'InProgress'
                              ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-md shadow-amber-950/40'
                              : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          صيانة
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStatusSelect('Fail')}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                            form.status === 'Fail'
                              ? 'bg-rose-500/30 border-rose-400 text-rose-100 shadow-md shadow-rose-950/40'
                              : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          مرفوض
                        </button>
                      </div>
                    </div>

                    {/* Image Section 1: Equipment Images */}
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-amber-300">
                          1. صور المعدة (رفع متعدد)
                        </span>
                        <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-amber-500/20 border border-amber-400/45 text-amber-200">
                          {heavyEquipData.equipmentImages.length} / 6 صور
                        </span>
                      </div>

                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDraggingHeavyImg(true);
                        }}
                        onDragLeave={() => setIsDraggingHeavyImg(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setIsDraggingHeavyImg(false);
                          void handleHeavyEquipMultiFiles('equipmentImages', e.dataTransfer.files);
                        }}
                        onClick={() => heavyEquipImgInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                          isDraggingHeavyImg
                            ? 'border-amber-400 bg-amber-500/15'
                            : 'border-white/25 bg-white/5 hover:border-amber-400'
                        }`}
                      >
                        <input
                          ref={heavyEquipImgInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={(e) =>
                            void handleHeavyEquipMultiFiles('equipmentImages', e.target.files)
                          }
                          className="hidden"
                        />
                        <Upload className="w-5 h-5 mx-auto text-amber-300 mb-1.5" />
                        <div className="text-xs font-bold text-white">
                          {compressingImgs
                            ? 'جاري ضغط وتجهيز الصور...'
                            : 'اضغط لاختيار صور المعدة أو اسحبها هنا'}
                        </div>
                      </div>

                      {heavyEquipData.equipmentImages.length > 0 && (
                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                          {heavyEquipData.equipmentImages.map((src, idx) => (
                            <div
                              key={`he-eq-prev-${idx}`}
                              className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  openSingleOrGroupLightbox(
                                    heavyEquipData.equipmentImages,
                                    heavyEquipData.equipmentImages.map(
                                      (_, i) => `صورة المعدة (${i + 1} / ${heavyEquipData.equipmentImages.length})`,
                                    ),
                                    idx,
                                    heavyEquipData.equipmentCode || 'معدة ثقيلة',
                                    heavyEquipData.equipmentCode,
                                  )
                                }
                                className="w-full h-full block cursor-pointer"
                              >
                                <img src={src} alt={`صورة المعدة ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setHeavyEquipData((prev) => ({
                                    ...prev,
                                    equipmentImages: prev.equipmentImages.filter((_, i) => i !== idx),
                                  }))
                                }
                                className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                                title="حذف الصورة"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Image Section 2 & 3: Operator Photo (single) + Operator License Images (Front & Back) */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-amber-300">
                            2. صورة المشغل (صورة شخصية)
                          </span>
                          {heavyEquipData.operatorPhoto && (
                            <button
                              type="button"
                              onClick={() =>
                                setHeavyEquipData((prev) => ({ ...prev, operatorPhoto: '' }))
                              }
                              className="text-[11px] font-bold text-rose-300 hover:underline cursor-pointer"
                            >
                              حذف الصورة
                            </button>
                          )}
                        </div>

                        {heavyEquipData.operatorPhoto && (
                          <div className="relative w-32 h-32 mx-auto rounded-xl overflow-hidden border border-white/25 bg-slate-900">
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  [heavyEquipData.operatorPhoto],
                                  ['صورة المشغل'],
                                  0,
                                  heavyEquipData.equipmentCode || 'صورة المشغل',
                                  heavyEquipData.equipmentCode,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img
                                src={heavyEquipData.operatorPhoto}
                                alt="صورة المشغل"
                                className="w-full h-full object-cover"
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setHeavyEquipData((prev) => ({ ...prev, operatorPhoto: '' }))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                              title="حذف صورة المشغل"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )}

                        <label className="w-full cursor-pointer inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/10 border border-white/20 hover:bg-white/15 text-xs font-bold text-white">
                          <Upload className="w-4 h-4 text-amber-300" />
                          <span>
                            {heavyEquipData.operatorPhoto ? 'تغيير صورة المشغل' : 'رفع صورة المشغل'}
                          </span>
                          <input
                            ref={heavyOpPhotoInputRef}
                            type="file"
                            accept="image/*"
                            onChange={(e) => void handleHeavyOpPhotoFile(e.target.files?.[0])}
                            className="hidden"
                          />
                        </label>
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-sky-300">
                            3. صور رخصة المشغل (وش وضهر)
                          </span>
                          <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-sky-500/20 border border-sky-400/45 text-sky-200">
                            {heavyEquipData.operatorLicenseImages.length} / 4 صور
                          </span>
                        </div>

                        <div
                          onDragOver={(e) => {
                            e.preventDefault();
                            setIsDraggingHeavyLic(true);
                          }}
                          onDragLeave={() => setIsDraggingHeavyLic(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setIsDraggingHeavyLic(false);
                            void handleHeavyEquipMultiFiles(
                              'operatorLicenseImages',
                              e.dataTransfer.files,
                            );
                          }}
                          onClick={() => heavyOpLicInputRef.current?.click()}
                          className={`border-2 border-dashed rounded-xl p-3 text-center cursor-pointer transition-colors ${
                            isDraggingHeavyLic
                              ? 'border-sky-400 bg-sky-500/15'
                              : 'border-white/25 bg-white/5 hover:border-sky-400'
                          }`}
                        >
                          <input
                            ref={heavyOpLicInputRef}
                            type="file"
                            accept="image/*"
                            multiple
                            onChange={(e) =>
                              void handleHeavyEquipMultiFiles('operatorLicenseImages', e.target.files)
                            }
                            className="hidden"
                          />
                          <Upload className="w-4 h-4 mx-auto text-sky-300 mb-1" />
                          <div className="text-xs font-bold text-white">
                            اضغط لاختيار صور رخصة المشغل (وش وضهر)
                          </div>
                        </div>

                        {heavyEquipData.operatorLicenseImages.length > 0 && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {heavyEquipData.operatorLicenseImages.map((src, idx) => (
                              <div
                                key={`he-lic-prev-${idx}`}
                                className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    openSingleOrGroupLightbox(
                                      heavyEquipData.operatorLicenseImages,
                                      heavyEquipData.operatorLicenseImages.map((_, i) =>
                                        i === 0 ? 'رخصة المشغل (وش)' : i === 1 ? 'رخصة المشغل (ظهر)' : `رخصة المشغل (${i + 1})`,
                                      ),
                                      idx,
                                      heavyEquipData.equipmentCode || 'رخصة المشغل',
                                      heavyEquipData.equipmentCode,
                                    )
                                  }
                                  className="w-full h-full block cursor-pointer"
                                >
                                  <img src={src} alt={`رخصة المشغل ${idx + 1}`} className="w-full h-full object-cover" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setHeavyEquipData((prev) => ({
                                      ...prev,
                                      operatorLicenseImages: prev.operatorLicenseImages.filter(
                                        (_, i) => i !== idx,
                                      ),
                                    }))
                                  }
                                  className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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

                    {/* Image Section 4: Calibration Certificate Images */}
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-emerald-300">
                          4. صور شهادة المعايرة (رفع متعدد)
                        </span>
                        <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-emerald-500/20 border border-emerald-400/45 text-emerald-200">
                          {heavyEquipData.calibrationCertImages.length} / 6 صور
                        </span>
                      </div>

                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDraggingHeavyCal(true);
                        }}
                        onDragLeave={() => setIsDraggingHeavyCal(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setIsDraggingHeavyCal(false);
                          void handleHeavyEquipMultiFiles(
                            'calibrationCertImages',
                            e.dataTransfer.files,
                          );
                        }}
                        onClick={() => heavyCalCertInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                          isDraggingHeavyCal
                            ? 'border-emerald-400 bg-emerald-500/15'
                            : 'border-white/25 bg-white/5 hover:border-emerald-400'
                        }`}
                      >
                        <input
                          ref={heavyCalCertInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={(e) =>
                            void handleHeavyEquipMultiFiles('calibrationCertImages', e.target.files)
                          }
                          className="hidden"
                        />
                        <Upload className="w-5 h-5 mx-auto text-emerald-300 mb-1.5" />
                        <div className="text-xs font-bold text-white">
                          {compressingImgs
                            ? 'جاري ضغط وتجهيز الصور...'
                            : 'اضغط لاختيار صور شهادة المعايرة أو اسحبها هنا'}
                        </div>
                      </div>

                      {heavyEquipData.calibrationCertImages.length > 0 && (
                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                          {heavyEquipData.calibrationCertImages.map((src, idx) => (
                            <div
                              key={`he-cal-prev-${idx}`}
                              className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  openSingleOrGroupLightbox(
                                    heavyEquipData.calibrationCertImages,
                                    heavyEquipData.calibrationCertImages.map(
                                      (_, i) =>
                                        `شهادة المعايرة (${i + 1} / ${heavyEquipData.calibrationCertImages.length})`,
                                    ),
                                    idx,
                                    heavyEquipData.equipmentCode || 'شهادة المعايرة',
                                    heavyEquipData.equipmentCode,
                                  )
                                }
                                className="w-full h-full block cursor-pointer"
                              >
                                <img src={src} alt={`شهادة المعايرة ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setHeavyEquipData((prev) => ({
                                    ...prev,
                                    calibrationCertImages: prev.calibrationCertImages.filter(
                                      (_, i) => i !== idx,
                                    ),
                                  }))
                                }
                                className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                                title="حذف الصورة"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Image Section 5: Checklist Images */}
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-sky-300">
                          5. صور قائمة الفحص (رفع متعدد)
                        </span>
                        <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-sky-500/20 border border-sky-400/45 text-sky-200">
                          {heavyEquipData.checklistImages.length} / 6 صور
                        </span>
                      </div>

                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDraggingHeavyChk(true);
                        }}
                        onDragLeave={() => setIsDraggingHeavyChk(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setIsDraggingHeavyChk(false);
                          void handleHeavyEquipMultiFiles('checklistImages', e.dataTransfer.files);
                        }}
                        onClick={() => heavyEquipChkInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                          isDraggingHeavyChk
                            ? 'border-sky-400 bg-sky-500/15'
                            : 'border-white/25 bg-white/5 hover:border-sky-400'
                        }`}
                      >
                        <input
                          ref={heavyEquipChkInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={(e) =>
                            void handleHeavyEquipMultiFiles('checklistImages', e.target.files)
                          }
                          className="hidden"
                        />
                        <Upload className="w-5 h-5 mx-auto text-sky-300 mb-1.5" />
                        <div className="text-xs font-bold text-white">
                          {compressingImgs
                            ? 'جاري ضغط وتجهيز الصور...'
                            : 'اضغط لاختيار صور قائمة الفحص أو اسحبها هنا'}
                        </div>
                      </div>

                      {heavyEquipData.checklistImages.length > 0 && (
                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                          {heavyEquipData.checklistImages.map((src, idx) => (
                            <div
                              key={`he-chk-prev-${idx}`}
                              className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  openSingleOrGroupLightbox(
                                    heavyEquipData.checklistImages,
                                    heavyEquipData.checklistImages.map(
                                      (_, i) =>
                                        `قائمة الفحص (${i + 1} / ${heavyEquipData.checklistImages.length})`,
                                    ),
                                    idx,
                                    heavyEquipData.equipmentCode || 'قائمة فحص المعدة',
                                    heavyEquipData.equipmentCode,
                                  )
                                }
                                className="w-full h-full block cursor-pointer"
                              >
                                <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setHeavyEquipData((prev) => ({
                                    ...prev,
                                    checklistImages: prev.checklistImages.filter((_, i) => i !== idx),
                                  }))
                                }
                                className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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
                );
              })()}

              {/* Dedicated Approved First Aid Boxes ONLY (first_aid) */}
              {isFirstAid && (
                <div className="space-y-4">
                  {/* Box 1: Live Induction Verification Banner */}
                  {(firstAidData.injuredName.trim() || firstAidData.workerCode.trim()) && (
                    firstAidFormInduction.attended ? (
                      <div className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-emerald-500/20 border border-emerald-400/55 text-emerald-100">
                        <ShieldCheck className="w-5 h-5 text-emerald-300 shrink-0" />
                        <div>
                          <div className="text-xs sm:text-sm font-extrabold">
                            تم حضور محاضرة التوعية
                          </div>
                          {firstAidFormInduction.detail && (
                            <div className="text-[11px] text-emerald-200 mt-0.5">
                              {firstAidFormInduction.detail}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-rose-500/30 border border-rose-400/75 text-rose-100 shadow-lg">
                        <ShieldAlert className="w-5 h-5 text-rose-300 shrink-0" />
                        <div>
                          <div className="text-xs sm:text-sm font-extrabold">
                            تنبيه: المصاب غير مسجل في محاضرة التوعية والسلامة
                          </div>
                          <div className="text-[11px] text-rose-200 mt-0.5">
                            يمكنك إكمال التسجيل يدوياً، وسيظهر تنبيه أحمر في سجل الحالة وملفها.
                          </div>
                        </div>
                      </div>
                    )
                  )}

                  {/* Box 2: Injured Name (Search & Auto-link to Workers + Induction) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-amber-300">
                        اسم المصاب (ابحث بالاسم أو الكود للربط التلقائي بالتوعية) *
                      </label>
                      {firstAidFormInduction.matchedWorker && (
                        <span className="text-[11px] font-bold text-sky-300">
                          تمت مطابقة العامل تلقائياً ✓
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      required
                      list="first-aid-workers-datalist"
                      value={firstAidData.injuredName}
                      onChange={(e) => {
                        const val = e.target.value;
                        const match = lookupFirstAidWorkerAndInduction(val, '');
                        setFirstAidData((prev) => ({
                          ...prev,
                          injuredName: match.matchedWorker ? match.matchedWorker.name : val,
                          workerCode: match.matchedWorker
                            ? match.autoCode || prev.workerCode
                            : prev.workerCode,
                          jobTitle: match.matchedWorker
                            ? match.autoJob || prev.jobTitle
                            : prev.jobTitle,
                          companyName: match.matchedWorker
                            ? match.autoCompany || prev.companyName
                            : prev.companyName,
                        }));
                        if (match.matchedWorker) {
                          setForm((p) => ({
                            ...p,
                            workerName: match.matchedWorker!.name,
                            workerCode: match.autoCode || p.workerCode,
                            contractor: match.autoCompany || p.contractor,
                          }));
                        }
                      }}
                      placeholder="اكتب اسم المصاب أو الكود..."
                      className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                    />
                    <datalist id="first-aid-workers-datalist">
                      {workers.map((w) => (
                        <option key={`fa-w-${w.code}`} value={w.name}>
                          {`${w.code} — ${w.job} (${w.company})`}
                        </option>
                      ))}
                    </datalist>
                  </div>

                  {/* Box 3: Auto-filled / Manual Worker Details (Code, Job Title, Company Name) */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                      <label className="block text-xs font-bold text-amber-300">الكود</label>
                      <input
                        type="text"
                        dir="ltr"
                        value={firstAidData.workerCode}
                        onChange={(e) => {
                          const val = e.target.value;
                          const match = lookupFirstAidWorkerAndInduction('', val);
                          setFirstAidData((prev) => ({
                            ...prev,
                            workerCode: val,
                            injuredName:
                              match.matchedWorker && !prev.injuredName.trim()
                                ? match.matchedWorker.name
                                : prev.injuredName,
                            jobTitle: match.matchedWorker ? match.autoJob || prev.jobTitle : prev.jobTitle,
                            companyName: match.matchedWorker
                              ? match.autoCompany || prev.companyName
                              : prev.companyName,
                          }));
                        }}
                        placeholder="مثال: NK-1042"
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                      <label className="block text-xs font-bold text-amber-300">المهنة</label>
                      <input
                        type="text"
                        value={firstAidData.jobTitle}
                        onChange={(e) =>
                          setFirstAidData((prev) => ({ ...prev, jobTitle: e.target.value }))
                        }
                        placeholder="مثال: نجار مسلح / فني كهرباء"
                        className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                      <label className="block text-xs font-bold text-amber-300">اسم الشركة</label>
                      <input
                        type="text"
                        value={firstAidData.companyName}
                        onChange={(e) =>
                          setFirstAidData((prev) => ({ ...prev, companyName: e.target.value }))
                        }
                        placeholder="اسم الشركة / المقاول"
                        className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400"
                      />
                    </div>
                  </div>

                  {/* Box 4: Injury Date & Time */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                    <label className="block text-xs font-bold text-amber-300">
                      وقت الإصابة (التاريخ والساعة) *
                    </label>
                    <input
                      type="datetime-local"
                      required
                      dir="ltr"
                      value={firstAidData.injuryTime}
                      onChange={(e) =>
                        setFirstAidData((prev) => ({ ...prev, injuryTime: e.target.value }))
                      }
                      className="w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white"
                    />
                  </div>

                  {/* Box 5: Injury Type (7 Choices) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">نوع الإصابة *</label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {FIRST_AID_INJURY_TYPES.map((iType) => {
                        const active = firstAidData.injuryType === iType;
                        return (
                          <button
                            key={`fa-type-${iType}`}
                            type="button"
                            onClick={() =>
                              setFirstAidData((prev) => ({ ...prev, injuryType: iType }))
                            }
                            className={`px-3 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer text-center ${
                              active
                                ? 'bg-amber-500/25 border-amber-400 text-amber-100 shadow-sm'
                                : 'bg-slate-900/60 border-white/15 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {iType}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Box 6: Injured Body Part */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                    <label className="block text-xs font-bold text-amber-300">الجزء المصاب *</label>
                    <input
                      type="text"
                      required
                      value={firstAidData.injuredBodyPart}
                      onChange={(e) =>
                        setFirstAidData((prev) => ({ ...prev, injuredBodyPart: e.target.value }))
                      }
                      placeholder="مثال: اليد اليمنى / العين اليسرى / الكاحل الأيمن"
                      className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400"
                    />
                  </div>

                  {/* Box 7: Action Taken (3 Choices) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">الإجراء المتخذ *</label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {FIRST_AID_CLINIC_ACTIONS.map((actOpt) => {
                        const active = firstAidData.actionTaken === actOpt;
                        const activeClass =
                          actOpt === 'إرسال إلى المستشفى'
                            ? 'bg-rose-500/30 border-rose-400 text-rose-100 shadow-lg'
                            : actOpt === 'راحة مع المتابعة'
                              ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-lg'
                              : 'bg-emerald-500/30 border-emerald-400 text-emerald-100 shadow-lg';
                        return (
                          <button
                            key={`fa-act-${actOpt}`}
                            type="button"
                            onClick={() =>
                              setFirstAidData((prev) => ({ ...prev, actionTaken: actOpt }))
                            }
                            className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                              active
                                ? activeClass
                                : 'bg-slate-900/60 border-white/15 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {actOpt}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Box 8: First Aider Name */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                    <label className="block text-xs font-bold text-amber-300">اسم المسعف *</label>
                    <input
                      type="text"
                      required
                      value={firstAidData.firstAiderName}
                      onChange={(e) =>
                        setFirstAidData((prev) => ({ ...prev, firstAiderName: e.target.value }))
                      }
                      placeholder="اسم ممرض العيادة أو المسعف المسؤول"
                      className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400"
                    />
                  </div>

                  {/* Box 9: Dispensed Medication from Clinic Stock + Auto Deduction */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-amber-300">
                        العلاج الذي تم صرفه والكمية المنصرفة
                      </label>
                      <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 text-[11px] font-bold">
                        يُخصم تلقائياً من رصيد أدوية العيادة
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                          اختيار من مخزون أدوية العيادة ({firstAidClinicStock.length} صنف متاح)
                        </label>
                        <select
                          value={
                            firstAidData.dispensedMedId
                              ? firstAidData.dispensedMedId
                              : firstAidData.dispensedMedication
                                ? '__custom__'
                                : ''
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val) {
                              setFirstAidData((prev) => ({
                                ...prev,
                                dispensedMedId: '',
                                dispensedMedication: '',
                                dispensedQty: 0,
                                dispensedUnit: '',
                              }));
                              return;
                            }
                            if (val === '__custom__') {
                              setFirstAidData((prev) => ({
                                ...prev,
                                dispensedMedId: '__custom__',
                                dispensedMedication:
                                  prev.dispensedMedId && prev.dispensedMedId !== '__custom__'
                                    ? ''
                                    : prev.dispensedMedication,
                                dispensedQty: Math.max(1, prev.dispensedQty || 1),
                                dispensedUnit: prev.dispensedUnit || 'وحدة',
                              }));
                              return;
                            }
                            const found = firstAidClinicStock.find((it) => it.id === val);
                            if (found) {
                              setFirstAidData((prev) => ({
                                ...prev,
                                dispensedMedId: found.id,
                                dispensedMedication: found.name,
                                dispensedQty: Math.max(1, prev.dispensedQty || 1),
                                dispensedUnit: found.unit || 'وحدة',
                              }));
                            }
                          }}
                          className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white"
                        >
                          <option value="" className="bg-slate-900 text-white">
                            بدون صرف علاج دوائي
                          </option>
                          {firstAidClinicStock.map((it) => (
                            <option
                              key={`fa-med-${it.id}`}
                              value={it.id}
                              disabled={it.qty <= 0}
                              className="bg-slate-900 text-white"
                            >
                              {`${it.name} — الرصيد المتاح: ${it.qty} ${it.unit}${
                                it.expiryDate ? ` (صلاحية: ${it.expiryDate})` : ''
                              }`}
                            </option>
                          ))}
                          <option value="__custom__" className="bg-slate-900 text-amber-200">
                            إدخال اسم علاج آخر يدوياً...
                          </option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                          الكمية المنصرفة {firstAidData.dispensedUnit ? `(${firstAidData.dispensedUnit})` : ''}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={1000}
                          disabled={!firstAidData.dispensedMedId && !firstAidData.dispensedMedication}
                          value={firstAidData.dispensedQty}
                          onChange={(e) =>
                            setFirstAidData((prev) => ({
                              ...prev,
                              dispensedQty: Math.max(0, Math.round(Number(e.target.value) || 0)),
                            }))
                          }
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white disabled:opacity-50"
                        />
                      </div>
                    </div>

                    {(firstAidData.dispensedMedId === '__custom__' ||
                      (!firstAidData.dispensedMedId && firstAidData.dispensedMedication !== '')) && (
                      <input
                        type="text"
                        value={firstAidData.dispensedMedication}
                        onChange={(e) =>
                          setFirstAidData((prev) => ({
                            ...prev,
                            dispensedMedication: e.target.value,
                          }))
                        }
                        placeholder="اكتب اسم الدواء أو المستلزم الطبي المنصرف..."
                        className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400"
                      />
                    )}

                    {firstAidData.dispensedMedId &&
                      firstAidData.dispensedMedId !== '__custom__' &&
                      (() => {
                      const sel = firstAidClinicStock.find(
                        (it) => it.id === firstAidData.dispensedMedId,
                      );
                      if (!sel) return null;
                      const afterQty = Math.max(0, sel.qty - (firstAidData.dispensedQty || 0));
                      return (
                        <div className="text-[11px] text-slate-200 bg-slate-900/70 border border-white/15 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                          <span>
                            الصنف المحدد: <strong className="text-amber-300">{sel.name}</strong>
                          </span>
                          <span className="font-mono">
                            الرصيد الحالي: <strong className="text-sky-300">{sel.qty}</strong> ← المتبقي بعد الخصم:{' '}
                            <strong className={afterQty <= sel.minStock ? 'text-rose-300' : 'text-emerald-300'}>
                              {afterQty} {sel.unit}
                            </strong>
                          </span>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Box 10: Incident Description (renamed from الوصف to وصف الحادث) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                    <label className="block text-xs font-bold text-amber-300">
                      وصف الحادث *
                    </label>
                    <textarea
                      rows={3}
                      required
                      value={firstAidData.incidentDescription}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFirstAidData((prev) => ({ ...prev, incidentDescription: val }));
                        setForm((p) => ({ ...p, notes: val }));
                      }}
                      placeholder="اشرح تفاصيل وقوع الإصابة والإسعافات الأولية المقدمة..."
                      className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400"
                    />
                  </div>
                </div>
              )}

              {/* Dedicated Approved Power Tools Boxes ONLY (power_tools) */}
              {isPowerTool && (
                <div className="space-y-4">
                  {/* Box 1: Unique Tool Code */}
                  <div
                    className={`bg-slate-950/45 border rounded-2xl p-4 space-y-2 ${
                      duplicatePowerToolMatch ? 'border-rose-400/75' : 'border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-amber-300">
                        كود الأداة (فريد وغير مكرر — Unique) *
                      </label>
                      {powerToolData.toolCode.trim() && !duplicatePowerToolMatch && (
                        <span className="text-[11px] font-bold text-emerald-300">
                          كود متاح وفريد ✓
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={powerToolData.toolCode}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPowerToolData((prev) => ({ ...prev, toolCode: val }));
                        setForm((p) => ({ ...p, reference: val, itemCode: val }));
                      }}
                      placeholder="#PT-0101"
                      className={`w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                        duplicatePowerToolMatch
                          ? 'border-rose-400 focus:ring-rose-400/60'
                          : 'border-white/20 focus:ring-amber-400/60'
                      }`}
                    />
                    {duplicatePowerToolMatch && (
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/60 text-rose-100 text-xs font-extrabold">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
                        <span>هذا الكود مسجّل بالفعل لأداة أخرى — لا يمكن تكرار الكود</span>
                      </div>
                    )}
                  </div>

                  {/* Box 2: Serial Number */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                    <label className="block text-xs font-bold text-amber-300">
                      الرقم المتسلسل (Serial Number) *
                    </label>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={powerToolData.serialNumber}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPowerToolData((prev) => ({ ...prev, serialNumber: val }));
                        setForm((p) => ({ ...p, serial: val }));
                      }}
                      placeholder="SN-PT-2026-001"
                      className="w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                    />
                  </div>

                  {/* Box 3: Company / Contractor Name */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                    <label className="block text-xs font-bold text-amber-300">
                      اسم الشركة / المقاول *
                    </label>
                    <input
                      type="text"
                      required
                      value={powerToolData.companyName}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPowerToolData((prev) => ({ ...prev, companyName: val }));
                        setForm((p) => ({ ...p, contractor: val }));
                      }}
                      placeholder="اسم الشركة المسؤولة عن الأداة (مثال: السلام / المغربل)"
                      className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                    />
                  </div>

                  {/* Box 4: Tool Type (Multi-select Preset Buttons + Free Text Entry) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-amber-300">
                        نوع المعدة / الأداة *
                      </label>
                      <span className="text-[11px] font-bold text-sky-300">
                        المحدد: {powerToolData.toolType || '—'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {POWER_TOOL_TYPES.map((tType) => {
                        const active = powerToolData.toolType === tType;
                        return (
                          <button
                            key={tType}
                            type="button"
                            onClick={() => {
                              setPowerToolData((prev) => ({ ...prev, toolType: tType }));
                              setForm((p) => ({ ...p, subType: tType }));
                            }}
                            className={`px-2.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer text-center ${
                              active
                                ? 'bg-amber-500/25 border-amber-400 text-amber-100 shadow-sm'
                                : 'bg-slate-900/60 border-white/15 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {tType}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      required
                      value={powerToolData.toolType}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPowerToolData((prev) => ({ ...prev, toolType: val }));
                        setForm((p) => ({ ...p, subType: val }));
                      }}
                      placeholder="أو اكتب نوع المعدة / الأداة يدوياً..."
                      className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                    />
                  </div>

                  {/* Box 5: Inspector Name */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                    <label className="block text-xs font-bold text-amber-300">
                      اسم الفاحص *
                    </label>
                    <input
                      type="text"
                      required
                      value={powerToolData.inspectorName}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPowerToolData((prev) => ({ ...prev, inspectorName: val }));
                        setForm((p) => ({ ...p, owner: val }));
                      }}
                      placeholder="اسم مهندس أو مشرف السلامة الفاحص"
                      className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                    />
                  </div>

                  {/* Box 6: Tool Status (3 Choices: مقبول / تحت الصيانة / مرفوض) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">
                      حالة الأداة *
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setPowerToolData((prev) => ({ ...prev, toolStatus: 'Pass' }));
                          setForm((p) => ({ ...p, status: 'Pass' }));
                        }}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          powerToolData.toolStatus === 'Pass'
                            ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100 shadow-lg'
                            : 'bg-slate-900/60 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مقبول
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPowerToolData((prev) => ({ ...prev, toolStatus: 'InProgress' }));
                          setForm((p) => ({ ...p, status: 'InProgress' }));
                        }}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          powerToolData.toolStatus === 'InProgress'
                            ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-lg'
                            : 'bg-slate-900/60 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        تحت الصيانة
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPowerToolData((prev) => ({ ...prev, toolStatus: 'Fail' }));
                          setForm((p) => ({ ...p, status: 'Fail' }));
                        }}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          powerToolData.toolStatus === 'Fail'
                            ? 'bg-rose-500/30 border-rose-400 text-rose-100 shadow-lg'
                            : 'bg-slate-900/60 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مرفوض
                      </button>
                    </div>
                    {powerToolData.toolStatus === 'InProgress' && (
                      <div className="text-[11px] font-bold text-amber-200 bg-amber-500/15 border border-amber-400/35 rounded-xl px-3 py-2">
                        سيتم تسجيل حدث «تحت الصيانة» مع السبب تلقائياً داخل المخطط الزمني للأداة عند الحفظ.
                      </div>
                    )}
                  </div>

                  {/* Box 7 (Shown when status is تحت الصيانة): Maintenance Reason */}
                  {powerToolData.toolStatus === 'InProgress' && (
                    <div className="bg-amber-500/10 border border-amber-400/45 rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-xs font-bold text-amber-200">
                          سبب الصيانة (مطلوب عند اختيار «تحت الصيانة») *
                        </label>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {POWER_TOOL_MAINTENANCE_REASONS.map((reasonOpt) => {
                          const active = powerToolData.maintenanceReason === reasonOpt;
                          return (
                            <button
                              key={`pt-form-reason-${reasonOpt}`}
                              type="button"
                              onClick={() =>
                                setPowerToolData((prev) => ({
                                  ...prev,
                                  maintenanceReason: reasonOpt,
                                }))
                              }
                              className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                                active
                                  ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-sm'
                                  : 'bg-slate-900/70 border-white/15 text-slate-300 hover:bg-white/10'
                              }`}
                            >
                              {reasonOpt}
                            </button>
                          );
                        })}
                      </div>
                      <input
                        type="text"
                        required
                        value={powerToolData.maintenanceReason}
                        onChange={(e) =>
                          setPowerToolData((prev) => ({
                            ...prev,
                            maintenanceReason: e.target.value,
                          }))
                        }
                        placeholder="اكتب سبب الصيانة بالتفصيل (مثال: عطل في المحرك / تغيير شربون / تلف الكابل)..."
                        className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/80 border border-amber-400/45 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>
                  )}

                  {/* Uploader 1: Tool Photos */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-amber-300">
                        صور المعدة / الأداة
                      </label>
                      <span className="text-[11px] font-mono font-bold text-slate-300">
                        {powerToolData.toolImages.length} / 6 صور
                      </span>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingPowerTool(true);
                      }}
                      onDragLeave={() => setIsDraggingPowerTool(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingPowerTool(false);
                        void handlePowerToolFiles('toolImages', e.dataTransfer.files);
                      }}
                      onClick={() => powerToolImgInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingPowerTool
                          ? 'border-amber-400 bg-amber-500/15'
                          : 'border-white/25 bg-white/5 hover:border-amber-400'
                      }`}
                    >
                      <input
                        ref={powerToolImgInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handlePowerToolFiles('toolImages', e.target.files)}
                        className="hidden"
                      />
                      <ImageIcon className="w-5 h-5 mx-auto text-amber-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور المعدة / الأداة أو اسحبها هنا'}
                      </div>
                      <div className="text-[11px] text-slate-300 mt-0.5">
                        يمكن رفع عدة صور معاً ومعاينتها بملء الشاشة
                      </div>
                    </div>

                    {powerToolData.toolImages.length > 0 && (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                        {powerToolData.toolImages.map((src, idx) => (
                          <div
                            key={`pt-form-img-${idx}`}
                            className="relative group aspect-square rounded-lg overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  powerToolData.toolImages,
                                  powerToolData.toolImages.map(
                                    (_, i) =>
                                      `صورة المعدة / الأداة (${i + 1} / ${powerToolData.toolImages.length})`,
                                  ),
                                  idx,
                                  powerToolData.toolCode || 'صور المعدة / الأداة',
                                  powerToolData.toolCode,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`صورة المعدة ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setPowerToolData((prev) => ({
                                  ...prev,
                                  toolImages: prev.toolImages.filter((_, i) => i !== idx),
                                }))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                              title="حذف الصورة"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Uploader 2: Checklist Photos */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-sky-300">
                        صور قائمة الفحص (Checklist)
                      </label>
                      <span className="text-[11px] font-mono font-bold text-slate-300">
                        {powerToolData.checklistImages.length} / 6 صور
                      </span>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingPowerChk(true);
                      }}
                      onDragLeave={() => setIsDraggingPowerChk(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingPowerChk(false);
                        void handlePowerToolFiles('checklistImages', e.dataTransfer.files);
                      }}
                      onClick={() => powerToolChkInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingPowerChk
                          ? 'border-sky-400 bg-sky-500/15'
                          : 'border-white/25 bg-white/5 hover:border-sky-400'
                      }`}
                    >
                      <input
                        ref={powerToolChkInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handlePowerToolFiles('checklistImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-sky-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور قائمة الفحص أو اسحبها هنا'}
                      </div>
                      <div className="text-[11px] text-slate-300 mt-0.5">
                        يمكن رفع عدة صور لقائمة الفحص ومعاينتها بملء الشاشة
                      </div>
                    </div>

                    {powerToolData.checklistImages.length > 0 && (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                        {powerToolData.checklistImages.map((src, idx) => (
                          <div
                            key={`pt-form-chk-${idx}`}
                            className="relative group aspect-square rounded-lg overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  powerToolData.checklistImages,
                                  powerToolData.checklistImages.map(
                                    (_, i) =>
                                      `صورة قائمة الفحص (${i + 1} / ${powerToolData.checklistImages.length})`,
                                  ),
                                  idx,
                                  powerToolData.toolCode || 'قائمة الفحص',
                                  powerToolData.toolCode,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setPowerToolData((prev) => ({
                                  ...prev,
                                  checklistImages: prev.checklistImages.filter((_, i) => i !== idx),
                                }))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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
              )}

              {/* Dedicated Approved Lifting Accessories Boxes ONLY (lifting_accessories) */}
              {isLiftingAcc && (
                <div className="space-y-4">
                  {/* Box 1: Unique Tool Code */}
                  <div
                    className={`bg-slate-950/45 border rounded-2xl p-4 space-y-2 ${
                      duplicateLiftingToolMatch ? 'border-rose-400/75' : 'border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-amber-300">
                        كود الأداة (فريد وغير مكرر — Unique) *
                      </label>
                      {liftingAccData.toolCode.trim() && !duplicateLiftingToolMatch && (
                        <span className="text-[11px] font-bold text-emerald-300">
                          كود متاح وفريد ✓
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={liftingAccData.toolCode}
                      onChange={(e) => {
                        const val = e.target.value;
                        setLiftingAccData((prev) => ({ ...prev, toolCode: val }));
                        setForm((p) => ({ ...p, reference: val, itemCode: val }));
                      }}
                      placeholder="#LA-0101"
                      className={`w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                        duplicateLiftingToolMatch
                          ? 'border-rose-400 focus:ring-rose-400/60'
                          : 'border-white/20 focus:ring-amber-400/60'
                      }`}
                    />
                    {duplicateLiftingToolMatch && (
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/60 text-rose-100 text-xs font-extrabold">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
                        <span>هذا الكود مسجّل بالفعل لأداة أخرى — لا يمكن تكرار الكود</span>
                      </div>
                    )}
                  </div>

                  {/* Box 2 & 3: Inspector Name + Factory Serial Number (each in independent box) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        اسم الفاحص *
                      </label>
                      <input
                        type="text"
                        required
                        value={liftingAccData.inspectorName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingAccData((prev) => ({ ...prev, inspectorName: val }));
                          setForm((p) => ({ ...p, owner: val }));
                        }}
                        placeholder="أدخل اسم الفاحص المسؤول..."
                        className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        الرقم المتسلسل للمصنع *
                      </label>
                      <input
                        type="text"
                        required
                        dir="ltr"
                        value={liftingAccData.serialNumber}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingAccData((prev) => ({ ...prev, serialNumber: val }));
                          setForm((p) => ({ ...p, serial: val }));
                        }}
                        placeholder="SN-2026-8842"
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>
                  </div>

                  {/* Box 4: Accessory Type (4 choices) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">
                      النوع (اختيار من متعدد) *
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {LIFTING_ACCESSORY_TYPES.map((accType) => {
                        const active = liftingAccData.accessoryType === accType;
                        return (
                          <button
                            key={accType}
                            type="button"
                            onClick={() => {
                              setLiftingAccData((prev) => ({ ...prev, accessoryType: accType }));
                              setForm((p) => ({ ...p, subType: accType }));
                            }}
                            className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                              active
                                ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-md shadow-amber-950/40'
                                : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {accType}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Box 5, 6, 7: Calibration Certificate + Calibration Date + Expiry Date (each in independent box) */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        رقم شهادة المعايرة *
                      </label>
                      <input
                        type="text"
                        required
                        dir="ltr"
                        value={liftingAccData.calibrationCertificateNumber}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingAccData((prev) => ({ ...prev, calibrationCertificateNumber: val }));
                          setForm((p) => ({ ...p, classification: val }));
                        }}
                        placeholder="CAL-CERT-2026-091"
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        تاريخ المعايرة *
                      </label>
                      <input
                        type="date"
                        required
                        value={liftingAccData.calibrationDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingAccData((prev) => ({ ...prev, calibrationDate: val }));
                          setForm((p) => ({ ...p, date: val }));
                        }}
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        تاريخ انتهاء المعايرة *
                      </label>
                      <input
                        type="date"
                        required
                        value={liftingAccData.calibrationExpiryDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLiftingAccData((prev) => ({ ...prev, calibrationExpiryDate: val }));
                          setForm((p) => ({ ...p, calExpiry: val }));
                        }}
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                      {(() => {
                        const dLeft = daysUntil(liftingAccData.calibrationExpiryDate);
                        if (dLeft !== null && dLeft <= 7) {
                          return (
                            <div className="text-[10px] font-bold text-amber-300 mt-1">
                              تنبيه: ستنتهي خلال 7 أيام أو منتهية ({dLeft < 0 ? `منتهي منذ ${Math.abs(dLeft)} يوم` : `${dLeft} يوم`})
                            </div>
                          );
                        }
                        return null;
                      })()}
                    </div>
                  </div>

                  {/* Box 8: Status (strictly 2 choices ONLY: مقبول / مرفوض) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">
                      الحالة (اختيار من اثنين فقط) *
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => handleStatusSelect('Pass')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status !== 'Fail'
                            ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100 shadow-md shadow-emerald-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مقبول
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusSelect('Fail')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status === 'Fail'
                            ? 'bg-rose-500/30 border-rose-400 text-rose-100 shadow-md shadow-rose-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مرفوض
                      </button>
                    </div>
                  </div>

                  {/* Box 9: Tool Images Uploader */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-300">
                        صور الأداة (رفع متعدد)
                      </span>
                      <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-amber-500/20 border border-amber-400/45 text-amber-200">
                        {liftingAccData.toolImages.length} / 6 صور
                      </span>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingLiftingTool(true);
                      }}
                      onDragLeave={() => setIsDraggingLiftingTool(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingLiftingTool(false);
                        void handleLiftingAccFiles('toolImages', e.dataTransfer.files);
                      }}
                      onClick={() => liftingToolImgInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingLiftingTool
                          ? 'border-amber-400 bg-amber-500/15'
                          : 'border-white/25 bg-white/5 hover:border-amber-400'
                      }`}
                    >
                      <input
                        ref={liftingToolImgInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleLiftingAccFiles('toolImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-amber-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور الأداة أو اسحبها هنا'}
                      </div>
                    </div>

                    {liftingAccData.toolImages.length > 0 && (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                        {liftingAccData.toolImages.map((src, idx) => (
                          <div
                            key={`la-tool-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  liftingAccData.toolImages,
                                  liftingAccData.toolImages.map(
                                    (_, i) => `صورة الأداة (${i + 1} / ${liftingAccData.toolImages.length})`,
                                  ),
                                  idx,
                                  liftingAccData.toolCode || 'ملحق رفع',
                                  liftingAccData.toolCode,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`صورة الأداة ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setLiftingAccData((prev) => ({
                                  ...prev,
                                  toolImages: prev.toolImages.filter((_, i) => i !== idx),
                                }))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                              title="حذف الصورة"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Box 10: Checklist Images Uploader */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-sky-300">
                        صور قائمة الفحص (رفع متعدد)
                      </span>
                      <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-sky-500/20 border border-sky-400/45 text-sky-200">
                        {liftingAccData.checklistImages.length} / 6 صور
                      </span>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingLiftingChk(true);
                      }}
                      onDragLeave={() => setIsDraggingLiftingChk(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingLiftingChk(false);
                        void handleLiftingAccFiles('checklistImages', e.dataTransfer.files);
                      }}
                      onClick={() => liftingChecklistInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingLiftingChk
                          ? 'border-sky-400 bg-sky-500/15'
                          : 'border-white/25 bg-white/5 hover:border-sky-400'
                      }`}
                    >
                      <input
                        ref={liftingChecklistInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleLiftingAccFiles('checklistImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-sky-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور قائمة الفحص أو اسحبها هنا'}
                      </div>
                    </div>

                    {liftingAccData.checklistImages.length > 0 && (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                        {liftingAccData.checklistImages.map((src, idx) => (
                          <div
                            key={`la-chk-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  liftingAccData.checklistImages,
                                  liftingAccData.checklistImages.map(
                                    (_, i) => `صورة قائمة الفحص (${i + 1} / ${liftingAccData.checklistImages.length})`,
                                  ),
                                  idx,
                                  liftingAccData.toolCode || 'قائمة فحص ملحق رفع',
                                  liftingAccData.toolCode,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setLiftingAccData((prev) => ({
                                  ...prev,
                                  checklistImages: prev.checklistImages.filter((_, i) => i !== idx),
                                }))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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
              )}

              {/* Dedicated Approved Safety Harness Inspection Boxes ONLY (safety_harness) */}
              {isSafetyHarness && (
                <div className="space-y-4">
                  {/* Box 1: Unique Harness Code / Serial */}
                  <div
                    className={`bg-slate-950/45 border rounded-2xl p-4 space-y-2 ${
                      duplicateHarnessMatch ? 'border-rose-400/75' : 'border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-amber-300">
                        كود / الرقم التسلسلي للحزام (فريد وغير مكرر — Unique) *
                      </label>
                      {harnessData.harnessCode.trim() && !duplicateHarnessMatch && (
                        <span className="text-[11px] font-bold text-emerald-300">
                          كود متاح وفريد ✓
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={harnessData.harnessCode}
                      onChange={(e) => {
                        const val = e.target.value;
                        setHarnessData((prev) => ({ ...prev, harnessCode: val }));
                        setForm((p) => ({ ...p, reference: val, itemCode: val }));
                      }}
                      placeholder="#SH-1048"
                      className={`w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                        duplicateHarnessMatch
                          ? 'border-rose-400 focus:ring-rose-400/60'
                          : 'border-white/20 focus:ring-amber-400/60'
                      }`}
                    />
                    {duplicateHarnessMatch && (
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/60 text-rose-100 text-xs font-extrabold">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
                        <span>هذا الكود مسجّل بالفعل لحزام آخر — لا يمكن تكرار الكود</span>
                      </div>
                    )}
                  </div>

                  {/* Box 2 & 3: Company + Inspection Date (independent boxes) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        اسم الشركة / المقاول *
                      </label>
                      <input
                        type="text"
                        required
                        list="rmed-harness-companies"
                        value={harnessData.company}
                        onChange={(e) => {
                          const val = e.target.value;
                          setHarnessData((prev) => ({ ...prev, company: val }));
                          setForm((p) => ({ ...p, contractor: val }));
                        }}
                        placeholder="اكتب أو اختر اسم الشركة المسؤولة..."
                        className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                      <datalist id="rmed-harness-companies">
                        {harnessCompanyOptions.map((c) => (
                          <option key={c} value={c} />
                        ))}
                      </datalist>
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">
                        تاريخ الفحص *
                      </label>
                      <input
                        type="date"
                        required
                        value={harnessData.inspectionDate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setHarnessData((prev) => ({ ...prev, inspectionDate: val }));
                          setForm((p) => ({ ...p, date: val }));
                        }}
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>
                  </div>

                  {/* Box 4: Status (strictly 2 choices ONLY: مقبول / مرفوض) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">
                      الحالة (اختيار من اثنين فقط) *
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => handleStatusSelect('Pass')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status !== 'Fail'
                            ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100 shadow-md shadow-emerald-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مقبول
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusSelect('Fail')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status === 'Fail'
                            ? 'bg-rose-500/30 border-rose-400 text-rose-100 shadow-md shadow-rose-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مرفوض
                      </button>
                    </div>
                  </div>

                  {/* Box 5: Harness Images Uploader (max 4 photos) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-300">
                        صور حزام الأمان (بحد أقصى 4 صور)
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono ${
                          harnessData.harnessImages.length >= 4
                            ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200'
                            : 'bg-amber-500/20 border border-amber-400/45 text-amber-200'
                        }`}
                      >
                        {harnessData.harnessImages.length} / 4 صور
                      </span>
                    </div>

                    {harnessImgWarning && (
                      <div className="px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/50 text-rose-100 text-xs font-bold">
                        {harnessImgWarning}
                      </div>
                    )}

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingHarnessImg(true);
                      }}
                      onDragLeave={() => setIsDraggingHarnessImg(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingHarnessImg(false);
                        void handleHarnessFiles('harnessImages', e.dataTransfer.files);
                      }}
                      onClick={() => harnessImgInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingHarnessImg
                          ? 'border-amber-400 bg-amber-500/15'
                          : 'border-white/25 bg-white/5 hover:border-amber-400'
                      }`}
                    >
                      <input
                        ref={harnessImgInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleHarnessFiles('harnessImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-amber-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور حزام الأمان (حتى 4 صور) أو اسحبها هنا'}
                      </div>
                    </div>

                    {harnessData.harnessImages.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {harnessData.harnessImages.map((src, idx) => (
                          <div
                            key={`sh-img-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  harnessData.harnessImages,
                                  harnessData.harnessImages.map(
                                    (_, i) => `صورة حزام الأمان (${i + 1} / ${harnessData.harnessImages.length})`,
                                  ),
                                  idx,
                                  harnessData.harnessCode || 'حزام أمان',
                                  harnessData.harnessCode,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`صورة حزام الأمان ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setHarnessImgWarning(null);
                                setHarnessData((prev) => ({
                                  ...prev,
                                  harnessImages: prev.harnessImages.filter((_, i) => i !== idx),
                                }));
                              }}
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                              title="حذف الصورة"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Box 6: Checklist Images Uploader (max 4 photos) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-sky-300">
                        صور قائمة الفحص الورقية (بحد أقصى 4 صور)
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono ${
                          harnessData.checklistImages.length >= 4
                            ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200'
                            : 'bg-sky-500/20 border border-sky-400/45 text-sky-200'
                        }`}
                      >
                        {harnessData.checklistImages.length} / 4 صور
                      </span>
                    </div>

                    {harnessChkWarning && (
                      <div className="px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/50 text-rose-100 text-xs font-bold">
                        {harnessChkWarning}
                      </div>
                    )}

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingHarnessChk(true);
                      }}
                      onDragLeave={() => setIsDraggingHarnessChk(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingHarnessChk(false);
                        void handleHarnessFiles('checklistImages', e.dataTransfer.files);
                      }}
                      onClick={() => harnessChecklistInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingHarnessChk
                          ? 'border-sky-400 bg-sky-500/15'
                          : 'border-white/25 bg-white/5 hover:border-sky-400'
                      }`}
                    >
                      <input
                        ref={harnessChecklistInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleHarnessFiles('checklistImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-sky-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور قائمة الفحص (حتى 4 صور) أو اسحبها هنا'}
                      </div>
                    </div>

                    {harnessData.checklistImages.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {harnessData.checklistImages.map((src, idx) => (
                          <div
                            key={`sh-chk-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  harnessData.checklistImages,
                                  harnessData.checklistImages.map(
                                    (_, i) => `صورة قائمة الفحص (${i + 1} / ${harnessData.checklistImages.length})`,
                                  ),
                                  idx,
                                  harnessData.harnessCode || 'قائمة فحص حزام الأمان',
                                  harnessData.harnessCode,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setHarnessChkWarning(null);
                                setHarnessData((prev) => ({
                                  ...prev,
                                  checklistImages: prev.checklistImages.filter((_, i) => i !== idx),
                                }));
                              }}
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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
              )}

              {/* Dedicated Approved Electrical Panels Inspection Boxes ONLY (electric_panels) */}
              {isElectricPanel && (
                <div className="space-y-4">
                  {/* Code + Inspection Date */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">الكود *</label>
                      <input
                        type="text"
                        required
                        dir="ltr"
                        value={form.reference}
                        onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
                        placeholder="EP-101"
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white"
                      />
                    </div>
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">التاريخ *</label>
                      <input
                        type="date"
                        required
                        value={form.date}
                        onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white"
                      />
                    </div>
                  </div>

                  {/* Panel Type (independent box, strictly 2 choices ONLY: رئيسية / فرعية) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">
                      نوع اللوحة (panelType — اختيار من اثنين فقط) *
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      {ELECTRIC_PANEL_TYPES.map((pt) => {
                        const active = electricData.panelType === pt;
                        return (
                          <button
                            key={pt}
                            type="button"
                            onClick={() => {
                              setElectricData((prev) => ({ ...prev, panelType: pt }));
                              setForm((p) => ({ ...p, subType: pt }));
                            }}
                            className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                              active
                                ? pt === 'رئيسية'
                                  ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-md shadow-amber-950/40'
                                  : 'bg-sky-500/30 border-sky-400 text-sky-100 shadow-md shadow-sky-950/40'
                                : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            <Zap className="w-4 h-4 shrink-0" />
                            <span>{pt}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Status (independent box, strictly 2 choices ONLY: مقبول / مرفوض) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">
                      الحالة (اختيار من اثنين فقط) *
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => handleStatusSelect('Pass')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status !== 'Fail'
                            ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100 shadow-md shadow-emerald-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مقبول
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusSelect('Fail')}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status === 'Fail'
                            ? 'bg-rose-500/30 border-rose-400 text-rose-100 shadow-md shadow-rose-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مرفوض
                      </button>
                    </div>
                  </div>

                  {/* Panel Images Uploader Box (panelImages) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-300">
                        صور اللوحة (panelImages)
                      </span>
                      <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-amber-500/20 border border-amber-400/45 text-amber-200">
                        {electricData.panelImages.length} صور
                      </span>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingElectricPanel(true);
                      }}
                      onDragLeave={() => setIsDraggingElectricPanel(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingElectricPanel(false);
                        void handleElectricFiles('panelImages', e.dataTransfer.files);
                      }}
                      onClick={() => electricPanelInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingElectricPanel
                          ? 'border-amber-400 bg-amber-500/15'
                          : 'border-white/25 bg-white/5 hover:border-amber-400'
                      }`}
                    >
                      <input
                        ref={electricPanelInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleElectricFiles('panelImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-amber-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور اللوحة أو اسحبها هنا'}
                      </div>
                    </div>

                    {electricData.panelImages.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {electricData.panelImages.map((src, idx) => (
                          <div
                            key={`ep-pnl-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  electricData.panelImages,
                                  electricData.panelImages.map(
                                    (_, i) => `صورة اللوحة (${i + 1} / ${electricData.panelImages.length})`,
                                  ),
                                  idx,
                                  `لوحة كهرباء (${electricData.panelType})`,
                                  form.reference,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`صورة اللوحة ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setElectricData((prev) => ({
                                  ...prev,
                                  panelImages: prev.panelImages.filter((_, i) => i !== idx),
                                }))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                              title="حذف الصورة"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Checklist Images Uploader Box (checklistImages) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-sky-300">
                        صور قائمة الفحص (checklistImages)
                      </span>
                      <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-sky-500/20 border border-sky-400/45 text-sky-200">
                        {electricData.checklistImages.length} صور
                      </span>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingElectricChk(true);
                      }}
                      onDragLeave={() => setIsDraggingElectricChk(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingElectricChk(false);
                        void handleElectricFiles('checklistImages', e.dataTransfer.files);
                      }}
                      onClick={() => electricChecklistInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingElectricChk
                          ? 'border-sky-400 bg-sky-500/15'
                          : 'border-white/25 bg-white/5 hover:border-sky-400'
                      }`}
                    >
                      <input
                        ref={electricChecklistInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleElectricFiles('checklistImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-sky-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور قائمة الفحص أو اسحبها هنا'}
                      </div>
                    </div>

                    {electricData.checklistImages.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {electricData.checklistImages.map((src, idx) => (
                          <div
                            key={`ep-chk-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  electricData.checklistImages,
                                  electricData.checklistImages.map(
                                    (_, i) => `صورة قائمة الفحص (${i + 1} / ${electricData.checklistImages.length})`,
                                  ),
                                  idx,
                                  `لوحة كهرباء (${electricData.panelType})`,
                                  form.reference,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setElectricData((prev) => ({
                                  ...prev,
                                  checklistImages: prev.checklistImages.filter((_, i) => i !== idx),
                                }))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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
              )}

              {/* Dedicated Approved Fire Extinguishers Boxes ONLY (fire_extinguishers) */}
              {isFireExtinguisher && (
                <div className="space-y-4">
                  {/* Code + Entry/Inspection Date */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">كود الطفاية *</label>
                      <input
                        type="text"
                        required
                        dir="ltr"
                        value={form.reference}
                        onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
                        placeholder="#FE-104"
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white"
                      />
                    </div>
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">تاريخ دخول الموقع / الفحص *</label>
                      <input
                        type="date"
                        required
                        value={form.date}
                        onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white"
                      />
                    </div>
                  </div>

                  {/* Extinguisher Type (independent box, multi-choice) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">
                      نوع الطفاية (extinguisherType) *
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {FIRE_EXTINGUISHER_TYPES.map((t) => {
                        const active = fireData.extinguisherType === t;
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() => {
                              setFireData((f) => ({ ...f, extinguisherType: t }));
                              setForm((p) => ({ ...p, subType: t }));
                            }}
                            className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                              active
                                ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-md'
                                : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {t}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Size (independent box, multi-choice) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">
                      الحجم (size) *
                    </label>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      {FIRE_EXTINGUISHER_SIZES.map((sz) => {
                        const active = fireData.size === sz;
                        return (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => {
                              setFireData((f) => ({ ...f, size: sz }));
                              setForm((p) => ({ ...p, classification: sz }));
                            }}
                            className={`py-2 px-2 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                              active
                                ? 'bg-sky-500/30 border-sky-400 text-sky-100 shadow-md'
                                : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {sz}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Location + Company (independent boxes) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                      <label className="block text-xs font-bold text-amber-300">
                        المكان (location) *
                      </label>
                      <input
                        type="text"
                        required
                        value={fireData.location}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFireData((f) => ({ ...f, location: val }));
                          setForm((p) => ({ ...p, location: val }));
                        }}
                        placeholder="مثال: مبنى A - الدور الأرضي / المخزن الرئيسي"
                        className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                      <label className="block text-xs font-bold text-amber-300">
                        الشركة (company) *
                      </label>
                      <input
                        type="text"
                        required
                        value={fireData.company}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFireData((f) => ({ ...f, company: val }));
                          setForm((p) => ({ ...p, contractor: val }));
                        }}
                        placeholder="اكتب اسم الشركة المسؤولة أو المقاول..."
                        className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>
                  </div>

                  {/* Status (independent box, strictly 3 options ONLY: مقبول / مرفوض / صيانة) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                    <label className="block text-xs font-bold text-amber-300">
                      الحالة (مقبول / مرفوض / صيانة) *
                    </label>
                    <div className="grid grid-cols-3 gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          handleStatusSelect('Pass');
                          setFireData((f) => ({ ...f, fireStatus: 'Pass' }));
                        }}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status !== 'Fail' && form.status !== 'InProgress'
                            ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100 shadow-md shadow-emerald-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مقبول
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleStatusSelect('Fail');
                          setFireData((f) => ({ ...f, fireStatus: 'Fail' }));
                        }}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status === 'Fail'
                            ? 'bg-rose-500/30 border-rose-400 text-rose-100 shadow-md shadow-rose-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        مرفوض
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleStatusSelect('InProgress');
                          setFireData((f) => ({ ...f, fireStatus: 'InProgress' }));
                        }}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                          form.status === 'InProgress'
                            ? 'bg-amber-500/30 border-amber-400 text-amber-100 shadow-md shadow-amber-950/40'
                            : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        صيانة
                      </button>
                    </div>
                  </div>

                  {/* Maintenance Type Box (appears when Status === 'صيانة') */}
                  {form.status === 'InProgress' && (
                    <div className="bg-amber-500/10 border border-amber-400/45 rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
                          <Wrench className="w-4 h-4 text-amber-300" />
                          <span>نوع الصيانة (maintenanceType) *</span>
                        </label>
                        <span className="text-[10px] font-bold text-amber-200/80">
                          يُسجَّل تلقائياً في المخطط الزمني
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {FIRE_MAINTENANCE_TYPES.map((mt) => {
                          const active = fireData.maintenanceType === mt;
                          return (
                            <button
                              key={mt}
                              type="button"
                              onClick={() =>
                                setFireData((f) => ({ ...f, maintenanceType: mt }))
                              }
                              className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                                active
                                  ? 'bg-amber-500/35 border-amber-300 text-white shadow-sm'
                                  : 'bg-slate-900/50 border-white/15 text-slate-300 hover:bg-white/10'
                              }`}
                            >
                              {mt}
                            </button>
                          );
                        })}
                      </div>

                      <input
                        type="text"
                        required
                        value={fireData.maintenanceType}
                        onChange={(e) =>
                          setFireData((f) => ({ ...f, maintenanceType: e.target.value }))
                        }
                        placeholder="اختر من الأعلى أو اكتب نوع الصيانة (مثال: إعادة تعبئة / تغيير صمام)..."
                        className="w-full px-3.5 py-2 text-sm rounded-xl bg-slate-900/80 border border-amber-400/40 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>
                  )}

                  {/* Extinguisher Images Uploader Box (max 2 photos) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-300">
                        صور الطفاية (بحد أقصى صورتان)
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono ${
                          fireData.extinguisherImages.length >= 2
                            ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200'
                            : 'bg-emerald-500/20 border border-emerald-400/45 text-emerald-200'
                        }`}
                      >
                        {fireData.extinguisherImages.length} / 2 صور
                      </span>
                    </div>

                    {fireExtWarning && (
                      <div className="px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/50 text-rose-100 text-xs font-bold">
                        {fireExtWarning}
                      </div>
                    )}

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingFireExt(true);
                      }}
                      onDragLeave={() => setIsDraggingFireExt(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingFireExt(false);
                        void handleFireFiles('extinguisherImages', e.dataTransfer.files);
                      }}
                      onClick={() => fireExtInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingFireExt
                          ? 'border-amber-400 bg-amber-500/15'
                          : 'border-white/25 bg-white/5 hover:border-amber-400'
                      }`}
                    >
                      <input
                        ref={fireExtInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleFireFiles('extinguisherImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-amber-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور الطفاية (حتى صورتين) أو اسحبها هنا'}
                      </div>
                    </div>

                    {fireData.extinguisherImages.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {fireData.extinguisherImages.map((src, idx) => (
                          <div
                            key={`fe-ext-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  fireData.extinguisherImages,
                                  fireData.extinguisherImages.map(
                                    (_, i) => `صورة الطفاية (${i + 1} / ${fireData.extinguisherImages.length})`,
                                  ),
                                  idx,
                                  fireData.extinguisherType,
                                  form.reference,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`صورة الطفاية ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFireExtWarning(null);
                                setFireData((f) => ({
                                  ...f,
                                  extinguisherImages: f.extinguisherImages.filter((_, i) => i !== idx),
                                }));
                              }}
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                              title="حذف الصورة"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Checklist Images Uploader Box (max 4 photos) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-sky-300">
                        صور قائمة الفحص الورقية (بحد أقصى 4 صور)
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono ${
                          fireData.checklistImages.length >= 4
                            ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200'
                            : 'bg-sky-500/20 border border-sky-400/45 text-sky-200'
                        }`}
                      >
                        {fireData.checklistImages.length} / 4 صور
                      </span>
                    </div>

                    {fireChkWarning && (
                      <div className="px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/50 text-rose-100 text-xs font-bold">
                        {fireChkWarning}
                      </div>
                    )}

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingFireChk(true);
                      }}
                      onDragLeave={() => setIsDraggingFireChk(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingFireChk(false);
                        void handleFireFiles('checklistImages', e.dataTransfer.files);
                      }}
                      onClick={() => fireChecklistInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingFireChk
                          ? 'border-sky-400 bg-sky-500/15'
                          : 'border-white/25 bg-white/5 hover:border-sky-400'
                      }`}
                    >
                      <input
                        ref={fireChecklistInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleFireFiles('checklistImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-sky-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور قائمة الفحص (حتى 4 صور) أو اسحبها هنا'}
                      </div>
                    </div>

                    {fireData.checklistImages.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {fireData.checklistImages.map((src, idx) => (
                          <div
                            key={`fe-chk-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  fireData.checklistImages,
                                  fireData.checklistImages.map(
                                    (_, i) => `صورة قائمة الفحص (${i + 1} / ${fireData.checklistImages.length})`,
                                  ),
                                  idx,
                                  fireData.extinguisherType,
                                  form.reference,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFireChkWarning(null);
                                setFireData((f) => ({
                                  ...f,
                                  checklistImages: f.checklistImages.filter((_, i) => i !== idx),
                                }));
                              }}
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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
              )}

              {/* Dedicated Approved Store Inspection Boxes ONLY (store_inspection) */}
              {isStoreInspection && (
                <div className="space-y-4">
                  {/* Reference Code + Inspection Date */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">الكود</label>
                      <input
                        type="text"
                        dir="ltr"
                        value={form.reference}
                        onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white"
                      />
                    </div>
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-1.5">
                      <label className="block text-xs font-bold text-amber-300">تاريخ التفتيش</label>
                      <input
                        type="date"
                        required
                        value={form.date}
                        onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                        className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white"
                      />
                    </div>
                  </div>

                  {/* Storekeeper Name (independent box) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2">
                    <label className="block text-xs font-bold text-amber-300">
                      اسم أمين المخزن *
                    </label>
                    <input
                      type="text"
                      required
                      value={storeData.storekeeperName}
                      onChange={(e) =>
                        setStoreData((s) => ({ ...s, storekeeperName: e.target.value }))
                      }
                      placeholder="اكتب اسم أمين المخزن المسؤول..."
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                    />
                  </div>

                  {/* Approved 2-Option Status + Next Inspection Date (independent boxes) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                      <label className="block text-xs font-bold text-amber-300">
                        الحالة (اختيار من اثنين فقط) *
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleStatusSelect('Pass')}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                            form.status !== 'Fail'
                              ? 'bg-emerald-500/30 border-emerald-400 text-emerald-100 shadow-md shadow-emerald-950/40'
                              : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          مقبول
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStatusSelect('Fail')}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                            form.status === 'Fail'
                              ? 'bg-rose-500/30 border-rose-400 text-rose-100 shadow-md shadow-rose-950/40'
                              : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          مرفوض
                        </button>
                      </div>
                    </div>

                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-2.5">
                      <label className="block text-xs font-bold text-amber-300">
                        تاريخ الفحص القادم *
                      </label>
                      <input
                        type="date"
                        required
                        value={storeData.nextInspectionDate}
                        onChange={(e) =>
                          setStoreData((s) => ({ ...s, nextInspectionDate: e.target.value }))
                        }
                        className="w-full px-3.5 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                      />
                    </div>
                  </div>

                  {/* Warehouse Images Uploader Box (max 4 photos) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-300">
                        صور المخزن (بحد أقصى 4 صور)
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono ${
                          storeData.warehouseImages.length >= 4
                            ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200'
                            : 'bg-emerald-500/20 border border-emerald-400/45 text-emerald-200'
                        }`}
                      >
                        {storeData.warehouseImages.length} / 4 صور
                      </span>
                    </div>

                    {storeWhWarning && (
                      <div className="px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/50 text-rose-100 text-xs font-bold">
                        {storeWhWarning}
                      </div>
                    )}

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingStoreWh(true);
                      }}
                      onDragLeave={() => setIsDraggingStoreWh(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingStoreWh(false);
                        void handleStoreFiles('warehouseImages', e.dataTransfer.files);
                      }}
                      onClick={() => storeWarehouseInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingStoreWh
                          ? 'border-amber-400 bg-amber-500/15'
                          : 'border-white/25 bg-white/5 hover:border-amber-400'
                      }`}
                    >
                      <input
                        ref={storeWarehouseInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleStoreFiles('warehouseImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-amber-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور المخزن (حتى 4 صور) أو اسحبها هنا'}
                      </div>
                    </div>

                    {storeData.warehouseImages.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {storeData.warehouseImages.map((src, idx) => (
                          <div
                            key={`st-wh-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  storeData.warehouseImages,
                                  storeData.warehouseImages.map((_, i) => `صورة المخزن (${i + 1} / ${storeData.warehouseImages.length})`),
                                  idx,
                                  storeData.storekeeperName || 'صور المخزن',
                                  form.reference,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`صورة المخزن ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setStoreWhWarning(null);
                                setStoreData((s) => ({
                                  ...s,
                                  warehouseImages: s.warehouseImages.filter((_, i) => i !== idx),
                                }));
                              }}
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
                              title="حذف الصورة"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Checklist Images Uploader Box (max 4 photos) */}
                  <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-sky-300">
                        صور قائمة الفحص الورقية (بحد أقصى 4 صور)
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono ${
                          storeData.checklistImages.length >= 4
                            ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200'
                            : 'bg-sky-500/20 border border-sky-400/45 text-sky-200'
                        }`}
                      >
                        {storeData.checklistImages.length} / 4 صور
                      </span>
                    </div>

                    {storeChkWarning && (
                      <div className="px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/50 text-rose-100 text-xs font-bold">
                        {storeChkWarning}
                      </div>
                    )}

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingStoreChk(true);
                      }}
                      onDragLeave={() => setIsDraggingStoreChk(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingStoreChk(false);
                        void handleStoreFiles('checklistImages', e.dataTransfer.files);
                      }}
                      onClick={() => storeChecklistInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingStoreChk
                          ? 'border-sky-400 bg-sky-500/15'
                          : 'border-white/25 bg-white/5 hover:border-sky-400'
                      }`}
                    >
                      <input
                        ref={storeChecklistInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleStoreFiles('checklistImages', e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-sky-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار صور قائمة الفحص (حتى 4 صور) أو اسحبها هنا'}
                      </div>
                    </div>

                    {storeData.checklistImages.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {storeData.checklistImages.map((src, idx) => (
                          <div
                            key={`st-chk-prev-${idx}`}
                            className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  storeData.checklistImages,
                                  storeData.checklistImages.map((_, i) => `صورة قائمة الفحص (${i + 1} / ${storeData.checklistImages.length})`),
                                  idx,
                                  storeData.storekeeperName || 'صور قائمة الفحص',
                                  form.reference,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`قائمة فحص ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setStoreChkWarning(null);
                                setStoreData((s) => ({
                                  ...s,
                                  checklistImages: s.checklistImages.filter((_, i) => i !== idx),
                                }));
                              }}
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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
              )}

              {/* Dedicated Separated Driver & Vehicle Boxes (vehicles only) */}
              {isVehicles && (() => {
                const formDriverBadge = getLicenseExpiryBadge(vehicleData.driverLicenseExpiry, true);
                const formVehicleBadge = getLicenseExpiryBadge(vehicleData.vehicleLicenseExpiry, true);
                const formInduction = checkDriverInduction(vehicleData.driverName, form.workerCode);
                return (
                  <div className="space-y-4">
                    {/* Box Grid 1: Separated Driver & Vehicle Metadata */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-2">
                        <label className="block text-xs font-bold text-amber-300">
                          اسم السائق (Driver Name) *
                        </label>
                        <input
                          type="text"
                          required
                          value={vehicleData.driverName}
                          onChange={(e) => {
                            const val = e.target.value;
                            setVehicleData((v) => ({ ...v, driverName: val }));
                            setForm((p) => ({ ...p, operator: val }));
                          }}
                          placeholder="اكتب اسم السائق رباعياً..."
                          className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                        {formInduction.checked && (
                          formInduction.attended ? (
                            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 text-xs font-bold">
                              <ShieldCheck className="w-4 h-4 shrink-0" />
                              <span>تم حضور محاضرة التوعية</span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-500/25 border border-rose-400/55 text-rose-100 text-xs font-bold">
                              <ShieldAlert className="w-4 h-4 shrink-0" />
                              <span>السائق غير مسجل في محاضرة التوعية والسلامة</span>
                            </div>
                          )
                        )}
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-2">
                        <label className="block text-xs font-bold text-amber-300">
                          نوع المركبة (Vehicle Type) *
                        </label>
                        <input
                          type="text"
                          list="rmed-vehicle-types"
                          required
                          value={vehicleData.vehicleType}
                          onChange={(e) => {
                            const val = e.target.value;
                            setVehicleData((v) => ({ ...v, vehicleType: val }));
                            setForm((p) => ({ ...p, subType: val }));
                          }}
                          placeholder="مثال: Double / Single / Mini Bus..."
                          className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                        <datalist id="rmed-vehicle-types">
                          {VEHICLE_TYPE_OPTIONS.map((t) => (
                            <option key={t} value={t} />
                          ))}
                        </datalist>
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-bold text-amber-300">
                            انتهاء رخصة القيادة (لوحده)
                          </label>
                          <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${formDriverBadge.cls}`}>
                            {formDriverBadge.label}
                          </span>
                        </div>
                        <input
                          type="date"
                          value={vehicleData.driverLicenseExpiry}
                          onChange={(e) =>
                            setVehicleData((v) => ({ ...v, driverLicenseExpiry: e.target.value }))
                          }
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>

                      <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-bold text-amber-300">
                            انتهاء رخصة المركبة (لوحده)
                          </label>
                          <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${formVehicleBadge.cls}`}>
                            {formVehicleBadge.label}
                          </span>
                        </div>
                        <input
                          type="date"
                          value={vehicleData.vehicleLicenseExpiry}
                          onChange={(e) =>
                            setVehicleData((v) => ({ ...v, vehicleLicenseExpiry: e.target.value }))
                          }
                          className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-amber-400/60"
                        />
                      </div>
                    </div>

                    {/* Box 2: Driver Photo */}
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-amber-300">صورة السائق (Driver Photo)</label>
                        {vehicleData.driverPhoto && (
                          <button
                            type="button"
                            onClick={() => setVehicleData((v) => ({ ...v, driverPhoto: '' }))}
                            className="text-[11px] text-rose-300 hover:underline cursor-pointer"
                          >
                            حذف الصورة
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        {vehicleData.driverPhoto ? (
                          <button
                            type="button"
                            onClick={() =>
                              openSingleOrGroupLightbox(
                                [vehicleData.driverPhoto],
                                ['صورة السائق'],
                                0,
                                vehicleData.driverName || 'صورة السائق',
                                form.reference,
                              )
                            }
                            className="w-16 h-16 rounded-full overflow-hidden border-2 border-amber-400 shrink-0 cursor-pointer"
                          >
                            <img src={vehicleData.driverPhoto} alt="صورة السائق" className="w-full h-full object-cover" />
                          </button>
                        ) : (
                          <div className="w-16 h-16 rounded-full border border-dashed border-white/25 bg-white/5 flex items-center justify-center text-slate-400 shrink-0">
                            <UserCheck className="w-6 h-6" />
                          </div>
                        )}
                        <label className="flex-1 cursor-pointer inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 border border-white/20 hover:bg-white/15 text-xs font-bold text-white">
                          <Upload className="w-4 h-4 text-amber-300" />
                          <span>{vehicleData.driverPhoto ? 'تغيير صورة السائق' : 'رفع صورة السائق'}</span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => void handleVehicleSinglePhoto('driverPhoto', e.target.files?.[0])}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Box 3: Driver License Front & Back (2 separate boxes) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {(
                        [
                          { key: 'driverLicenseFront', title: 'رخصة القيادة — وش (أمام)' },
                          { key: 'driverLicenseBack', title: 'رخصة القيادة — ظهر (خلف)' },
                        ] as const
                      ).map(({ key, title }) => {
                        const imgSrc = vehicleData[key];
                        return (
                          <div key={key} className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-amber-300">{title}</span>
                              {imgSrc && (
                                <button
                                  type="button"
                                  onClick={() => setVehicleData((v) => ({ ...v, [key]: '' }))}
                                  className="text-[11px] text-rose-300 hover:underline cursor-pointer"
                                >
                                  حذف
                                </button>
                              )}
                            </div>
                            {imgSrc && (
                              <button
                                type="button"
                                onClick={() =>
                                  openSingleOrGroupLightbox([imgSrc], [title], 0, vehicleData.driverName || title, form.reference)
                                }
                                className="w-full h-24 rounded-xl overflow-hidden border border-white/20 block cursor-pointer bg-slate-900"
                              >
                                <img src={imgSrc} alt={title} className="w-full h-full object-cover" />
                              </button>
                            )}
                            <label className="w-full cursor-pointer inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 border border-white/20 hover:bg-white/15 text-xs font-bold text-white">
                              <Upload className="w-3.5 h-3.5 text-amber-300" />
                              <span>{imgSrc ? 'تغيير الصورة' : 'رفع الصورة'}</span>
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => void handleVehicleSinglePhoto(key, e.target.files?.[0])}
                                className="hidden"
                              />
                            </label>
                          </div>
                        );
                      })}
                    </div>

                    {/* Box 4: Vehicle License Front & Back (2 separate boxes) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {(
                        [
                          { key: 'vehicleLicenseFront', title: 'رخصة المركبة — وش (أمام)' },
                          { key: 'vehicleLicenseBack', title: 'رخصة المركبة — ظهر (خلف)' },
                        ] as const
                      ).map(({ key, title }) => {
                        const imgSrc = vehicleData[key];
                        return (
                          <div key={key} className="bg-slate-950/45 border border-white/20 rounded-2xl p-3.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-sky-300">{title}</span>
                              {imgSrc && (
                                <button
                                  type="button"
                                  onClick={() => setVehicleData((v) => ({ ...v, [key]: '' }))}
                                  className="text-[11px] text-rose-300 hover:underline cursor-pointer"
                                >
                                  حذف
                                </button>
                              )}
                            </div>
                            {imgSrc && (
                              <button
                                type="button"
                                onClick={() =>
                                  openSingleOrGroupLightbox([imgSrc], [title], 0, vehicleData.vehicleType || title, form.reference)
                                }
                                className="w-full h-24 rounded-xl overflow-hidden border border-white/20 block cursor-pointer bg-slate-900"
                              >
                                <img src={imgSrc} alt={title} className="w-full h-full object-cover" />
                              </button>
                            )}
                            <label className="w-full cursor-pointer inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 border border-white/20 hover:bg-white/15 text-xs font-bold text-white">
                              <Upload className="w-3.5 h-3.5 text-sky-300" />
                              <span>{imgSrc ? 'تغيير الصورة' : 'رفع الصورة'}</span>
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => void handleVehicleSinglePhoto(key, e.target.files?.[0])}
                                className="hidden"
                              />
                            </label>
                          </div>
                        );
                      })}
                    </div>

                    {/* Box 5: Checklist Photos (Strict 2 to 5 images) */}
                    <div className="bg-slate-950/45 border border-white/20 rounded-2xl p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-amber-300">
                          صور قائمة الفحص (من 2 إلى 5 صور) *
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold font-mono ${
                            vehicleData.checklistPhotos.length >= 2 && vehicleData.checklistPhotos.length <= 5
                              ? 'bg-emerald-500/25 border border-emerald-400/50 text-emerald-200'
                              : 'bg-amber-500/25 border border-amber-400/50 text-amber-200'
                          }`}
                        >
                          {vehicleData.checklistPhotos.length} / 5 صور
                        </span>
                      </div>

                      {checklistWarning && (
                        <div className="px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400/50 text-rose-100 text-xs font-bold">
                          {checklistWarning}
                        </div>
                      )}

                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDraggingChecklist(true);
                        }}
                        onDragLeave={() => setIsDraggingChecklist(false)}
                        onDrop={handleChecklistDrop}
                        onClick={() => checklistInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                          isDraggingChecklist
                            ? 'border-amber-400 bg-amber-500/15'
                            : 'border-white/25 bg-white/5 hover:border-amber-400'
                        }`}
                      >
                        <input
                          ref={checklistInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={(e) => void handleChecklistFiles(e.target.files)}
                          className="hidden"
                        />
                        <Upload className="w-5 h-5 mx-auto text-amber-300 mb-1.5" />
                        <div className="text-xs font-bold text-white">
                          {compressingImgs
                            ? 'جاري ضغط وتجهيز الصور...'
                            : 'اضغط لاختيار 2 إلى 5 صور لقائمة الفحص أو اسحبها هنا'}
                        </div>
                        <div className="text-[11px] text-slate-300 mt-0.5">
                          الحد الأدنى صورتان والحد الأقصى 5 صور
                        </div>
                      </div>

                      {vehicleData.checklistPhotos.length > 0 && (
                        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                          {vehicleData.checklistPhotos.map((src, idx) => (
                            <div
                              key={`vchk-prev-${idx}`}
                              className="relative aspect-square rounded-xl overflow-hidden border border-white/25 bg-slate-900"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  openSingleOrGroupLightbox(
                                    vehicleData.checklistPhotos,
                                    vehicleData.checklistPhotos.map((_, i) => `صورة قائمة الفحص (${i + 1})`),
                                    idx,
                                    vehicleData.driverName || 'صور قائمة الفحص',
                                    form.reference,
                                  )
                                }
                                className="w-full h-full block cursor-pointer"
                              >
                                <img src={src} alt={`قائمة الفحص ${idx + 1}`} className="w-full h-full object-cover" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setChecklistWarning(null);
                                  setVehicleData((v) => ({
                                    ...v,
                                    checklistPhotos: v.checklistPhotos.filter((_, i) => i !== idx),
                                  }));
                                }}
                                className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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
                );
              })()}

              {/* Worker selector linking to QR */}
              {!isStoreInspection &&
                !isFireExtinguisher &&
                !isElectricPanel &&
                !isSafetyHarness &&
                !isLiftingAcc &&
                !isLiftingEquip &&
                !isHeavyEquip &&
                !isPowerTool &&
                !isFirstAid && (
                <div
                  className={`rounded-xl p-3 space-y-1.5 border ${
                    isDarkGlass ? 'bg-slate-950/45 border-white/20' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <label className={`block text-xs font-bold ${isDarkGlass ? 'text-amber-300' : 'text-[#0f223d]'}`}>
                    ربط بعامل (اختياري — يظهر تلقائياً على كود الـ QR الخاص به)
                  </label>
                  <select
                    value={form.workerCode || ''}
                    onChange={(e) => handleWorkerSelect(e.target.value)}
                    className={`w-full px-3.5 py-2 text-sm rounded-lg ${
                      isDarkGlass
                        ? 'bg-slate-900/75 border border-white/20 text-white'
                        : 'border border-slate-300 bg-white'
                    }`}
                  >
                    <option value="" className={isDarkGlass ? 'bg-slate-900 text-white' : ''}>بدون ربط بعامل محدد</option>
                    {workers.map((w) => (
                      <option key={w.code} value={w.code} className={isDarkGlass ? 'bg-slate-900 text-white' : ''}>
                        {w.name} ({w.code}) — {w.job}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Core Fields (hidden for store_inspection, fire_extinguishers, electric_panels, safety_harness, lifting_accessories, lifting_equipment, heavy_equipment, power_tools, and first_aid) */}
              {!isStoreInspection &&
                !isFireExtinguisher &&
                !isElectricPanel &&
                !isSafetyHarness &&
                !isLiftingAcc &&
                !isLiftingEquip &&
                !isHeavyEquip &&
                !isPowerTool &&
                !isFirstAid && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${isDarkGlass ? 'text-slate-200' : 'text-slate-700'}`}>رقم مرجعي</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={form.reference}
                    onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
                    className={`w-full px-3.5 py-2 text-sm font-mono rounded-xl ${
                      isDarkGlass
                        ? 'bg-slate-950/55 border border-white/20 text-white'
                        : 'border border-slate-300'
                    }`}
                  />
                </div>
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${isDarkGlass ? 'text-slate-200' : 'text-slate-700'}`}>التاريخ *</label>
                  <input
                    type="date"
                    required
                    value={form.date}
                    onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                    className={`w-full px-3.5 py-2 text-sm font-mono rounded-xl ${
                      isDarkGlass
                        ? 'bg-slate-950/55 border border-white/20 text-white'
                        : 'border border-slate-300'
                    }`}
                  />
                </div>
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${isDarkGlass ? 'text-slate-200' : 'text-slate-700'}`}>الموقع / Zone</label>
                  <input
                    type="text"
                    value={form.location}
                    onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))}
                    placeholder="Zone 08 / B11"
                    className={`w-full px-3.5 py-2 text-sm rounded-xl ${
                      isDarkGlass
                        ? 'bg-slate-950/55 border border-white/20 text-white placeholder:text-slate-400'
                        : 'border border-slate-300'
                    }`}
                  />
                </div>
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${isDarkGlass ? 'text-slate-200' : 'text-slate-700'}`}>الشركة / المقاول</label>
                  <input
                    type="text"
                    value={form.contractor}
                    onChange={(e) => setForm((p) => ({ ...p, contractor: e.target.value }))}
                    placeholder="السلام / المغربل"
                    className={`w-full px-3.5 py-2 text-sm rounded-xl ${
                      isDarkGlass
                        ? 'bg-slate-950/55 border border-white/20 text-white placeholder:text-slate-400'
                        : 'border border-slate-300'
                    }`}
                  />
                </div>
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${isDarkGlass ? 'text-slate-200' : 'text-slate-700'}`}>المسؤول / المُبلّغ / الفاحص</label>
                  <input
                    type="text"
                    value={form.owner}
                    onChange={(e) => setForm((p) => ({ ...p, owner: e.target.value }))}
                    placeholder="اسم المسؤول"
                    className={`w-full px-3.5 py-2 text-sm rounded-xl ${
                      isDarkGlass
                        ? 'bg-slate-950/55 border border-white/20 text-white placeholder:text-slate-400'
                        : 'border border-slate-300'
                    }`}
                  />
                </div>
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${isDarkGlass ? 'text-slate-200' : 'text-slate-700'}`}>الحالة</label>
                  <select
                    value={form.status}
                    onChange={(e) => handleStatusSelect(e.target.value as PortalEntryStatus)}
                    className={`w-full px-3.5 py-2 text-sm rounded-xl ${
                      isDarkGlass
                        ? 'bg-slate-950/55 border border-white/20 text-white'
                        : 'border border-slate-300 bg-white'
                    }`}
                  >
                    {(Object.keys(PORTAL_STATUS_LABELS) as PortalEntryStatus[]).map((st) => (
                      <option key={st} value={st} className={isDarkGlass ? 'bg-slate-900 text-white' : ''}>
                        {PORTAL_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${isDarkGlass ? 'text-slate-200' : 'text-slate-700'}`}>الأهمية</label>
                  <select
                    value={form.severity}
                    onChange={(e) => setForm((p) => ({ ...p, severity: e.target.value as PortalSeverity }))}
                    className={`w-full px-3.5 py-2 text-sm rounded-xl ${
                      isDarkGlass
                        ? 'bg-slate-950/55 border border-white/20 text-white'
                        : 'border border-slate-300 bg-white'
                    }`}
                  >
                    {(Object.keys(SEVERITY_LABELS) as PortalSeverity[]).map((sv) => (
                      <option key={sv} value={sv} className={isDarkGlass ? 'bg-slate-900 text-white' : ''}>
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
                    <label className={`block text-xs font-semibold mb-1.5 ${isDarkGlass ? 'text-slate-200' : 'text-slate-700'}`}>{meta.quantityLabel}</label>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={form.quantity}
                      onChange={(e) => setForm((p) => ({ ...p, quantity: Number(e.target.value) }))}
                      className={`w-full px-3.5 py-2 text-sm font-mono rounded-xl ${
                        isDarkGlass
                          ? 'bg-slate-950/55 border border-white/20 text-white'
                          : 'border border-slate-300'
                      }`}
                    />
                  </div>
                )}
              </div>
              )}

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
                <div className="space-y-4">
                  <div className="p-4 bg-rose-500/15 border border-rose-400/35 rounded-2xl">
                    <label className="block text-xs font-bold text-rose-200 mb-1.5">قيمة الغرامة المالية (ج.م)</label>
                    <input
                      type="number"
                      min={0}
                      max={10000000}
                      value={form.amount || 0}
                      onChange={(e) => setForm((p) => ({ ...p, amount: Number(e.target.value) }))}
                      className="w-full px-3.5 py-2 text-sm font-mono border border-rose-400/40 rounded-xl bg-slate-950/60 text-white"
                    />
                  </div>

                  {/* Multi-image evidence uploader — saved as images: string[] inside extraJson */}
                  <div className="p-4 bg-slate-950/45 border border-white/20 rounded-2xl space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-amber-300">
                        إرفاق صورة أو أكثر للمخالفة (أدلة المصداقية)
                      </label>
                      <span className="text-[11px] font-semibold text-slate-300">
                        {violationImages.length} / 6 صور
                      </span>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingImg(true);
                      }}
                      onDragLeave={() => setIsDraggingImg(false)}
                      onDrop={handleViolationDrop}
                      onClick={() => imageInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                        isDraggingImg
                          ? 'border-amber-400 bg-amber-500/15'
                          : 'border-white/25 bg-white/5 hover:border-amber-400'
                      }`}
                    >
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => void handleViolationFiles(e.target.files)}
                        className="hidden"
                      />
                      <Upload className="w-5 h-5 mx-auto text-amber-300 mb-1.5" />
                      <div className="text-xs font-bold text-white">
                        {compressingImgs
                          ? 'جاري ضغط وتجهيز الصور...'
                          : 'اضغط لاختيار الصور أو اسحبها وأفلتها هنا'}
                      </div>
                      <div className="text-[11px] text-slate-300 mt-0.5">
                        يدعم اختيار عدة صور معاً (JPG / PNG / WebP) وتُضغط تلقائياً قبل الحفظ
                      </div>
                    </div>

                    {violationImages.length > 0 && (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                        {violationImages.map((src, idx) => (
                          <div
                            key={`preview-${idx}`}
                            className="relative group aspect-square rounded-lg overflow-hidden border border-white/25 bg-slate-900"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openSingleOrGroupLightbox(
                                  violationImages,
                                  violationImages.map((_, i) => `دليل مخالفة ${i + 1}`),
                                  idx,
                                  form.title || 'صور المخالفة',
                                  form.reference,
                                )
                              }
                              className="w-full h-full block cursor-pointer"
                            >
                              <img src={src} alt={`معاينة ${idx + 1}`} className="w-full h-full object-cover" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setViolationImages((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="absolute top-1 left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow hover:bg-rose-700 cursor-pointer"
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

              {isInspection &&
                !isVehicles &&
                !isStoreInspection &&
                !isFireExtinguisher &&
                !isElectricPanel &&
                !isSafetyHarness &&
                !isLiftingAcc &&
                !isLiftingEquip &&
                !isHeavyEquip &&
                !isPowerTool && (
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

              {isVehicles && (
                <div className="p-4 bg-slate-950/45 border border-white/20 rounded-2xl grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-200 mb-1">كود المركبة / اللوحة</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={form.itemCode || ''}
                      onChange={(e) => setForm((p) => ({ ...p, itemCode: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-200 mb-1">رقم الشاسيه (Chassis)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={form.serial || ''}
                      onChange={(e) => setForm((p) => ({ ...p, serial: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-mono rounded-xl bg-slate-900/75 border border-white/20 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-200 mb-1">
                      كود الألوان الشهري {form.status === 'Fail' && '(أحمر تلقائي)'}
                    </label>
                    <select
                      disabled={form.status === 'Fail'}
                      value={form.status === 'Fail' ? 'Red' : form.colorCode || ''}
                      onChange={(e) => setForm((p) => ({ ...p, colorCode: e.target.value as SafetyColorCode }))}
                      className="w-full px-3 py-2 text-sm rounded-xl bg-slate-900/75 border border-white/20 text-white disabled:opacity-70"
                    >
                      {SAFETY_COLOR_CODES.map((c) => (
                        <option key={c.value} value={c.value} className="bg-slate-900 text-white">
                          {c.labelAr}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {!isStoreInspection &&
                !isFireExtinguisher &&
                !isElectricPanel &&
                !isSafetyHarness &&
                !isLiftingAcc &&
                !isLiftingEquip &&
                !isHeavyEquip &&
                !isPowerTool &&
                !isFirstAid && (
                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${isDarkGlass ? 'text-slate-200' : 'text-slate-700'}`}>
                    ملاحظات وتوصيات
                  </label>
                  <textarea
                    rows={2}
                    value={form.notes}
                    onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                    className={`w-full px-3.5 py-2 text-sm rounded-xl ${
                      isDarkGlass
                        ? 'bg-slate-950/55 border border-white/20 text-white placeholder:text-slate-400'
                        : 'border border-slate-300'
                    }`}
                  />
                </div>
              )}

              {error && (
                <div
                  className={`px-4 py-3 text-xs font-bold rounded-xl border flex items-center gap-2 ${
                    isDarkGlass
                      ? 'text-rose-100 bg-rose-500/25 border-rose-400/55'
                      : 'text-red-800 bg-red-50 border-red-200'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className={`flex items-center justify-end gap-3 pt-3 border-t ${isDarkGlass ? 'border-white/15' : 'border-slate-200'}`}>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className={`px-4 py-2 text-sm font-medium rounded-xl cursor-pointer ${
                    isDarkGlass
                      ? 'text-slate-200 border border-white/20 bg-white/10 hover:bg-white/15'
                      : 'text-slate-700 border border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={
                    saving ||
                    (isSafetyHarness && Boolean(duplicateHarnessMatch)) ||
                    (isLiftingAcc && Boolean(duplicateLiftingToolMatch)) ||
                    (isLiftingEquip && Boolean(duplicateLiftingEquipMatch)) ||
                    (isHeavyEquip && Boolean(duplicateHeavyEquipMatch)) ||
                    (isPowerTool && Boolean(duplicatePowerToolMatch))
                  }
                  className={`inline-flex items-center gap-1.5 px-5 py-2 text-sm font-bold text-white rounded-xl disabled:opacity-60 cursor-pointer ${
                    isDarkGlass ? 'bg-[#f97316] hover:bg-[#ea580c]' : 'bg-[#0f223d] hover:bg-[#0a1f3a]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {saving ? 'جاري الحفظ...' : 'حفظ السجل'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fullscreen Zoomable Lightbox Modal (Vehicles & Violations) */}
      {lightboxState && (
        <div
          className="no-print fixed inset-0 z-[70] w-screen h-screen bg-slate-950/95 backdrop-blur-md flex flex-col text-white"
          onClick={() => setLightboxState(null)}
        >
          {/* Top Fullscreen Bar with Zoom Controls & Close */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-white/15 bg-slate-900/80"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-white truncate">{lightboxState.title}</div>
              <div className="text-[11px] font-mono text-amber-300 truncate">
                {lightboxState.labels?.[lightboxState.index]
                  ? `${lightboxState.labels[lightboxState.index]} · `
                  : ''}
                {lightboxState.refCode ? `${lightboxState.refCode} · ` : ''}
                صورة {lightboxState.index + 1} من {lightboxState.images.length}
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setLightboxZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 hover:bg-white/20 text-xs font-bold cursor-pointer"
                title="تصغير"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="px-2.5 py-1 rounded-lg bg-slate-950/70 border border-white/15 font-mono text-xs font-bold text-amber-200 min-w-[54px] text-center">
                {Math.round(lightboxZoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setLightboxZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 hover:bg-white/20 text-xs font-bold cursor-pointer"
                title="تكبير"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxZoom(1)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 hover:bg-white/20 text-xs font-bold cursor-pointer"
                title="إعادة الحجم الافتراضي"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxState(null)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/25 border border-rose-400/50 text-rose-100 hover:bg-rose-500/40 text-xs font-bold cursor-pointer"
                title="إغلاق"
              >
                <X className="w-4 h-4" />
                إغلاق
              </button>
            </div>
          </div>

          {/* Center Scrollable Stage */}
          <div
            className="relative flex-1 overflow-auto flex items-center justify-center p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxState.images[lightboxState.index]}
              alt={lightboxState.labels?.[lightboxState.index] || `صورة ${lightboxState.index + 1}`}
              style={{
                transform: `scale(${lightboxZoom})`,
                transformOrigin: 'center center',
              }}
              className="max-h-[80vh] max-w-full object-contain rounded-xl transition-transform duration-150 shadow-2xl"
            />

            {lightboxState.images.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setLightboxState((prev) =>
                      prev
                        ? {
                            ...prev,
                            index: (prev.index - 1 + prev.images.length) % prev.images.length,
                          }
                        : null,
                    )
                  }
                  className="fixed right-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-slate-900/85 border border-white/25 text-white flex items-center justify-center hover:bg-slate-800 cursor-pointer shadow-xl"
                  title="السابقة"
                >
                  <ChevronRight className="w-6 h-6" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setLightboxState((prev) =>
                      prev
                        ? {
                            ...prev,
                            index: (prev.index + 1) % prev.images.length,
                          }
                        : null,
                    )
                  }
                  className="fixed left-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-slate-900/85 border border-white/25 text-white flex items-center justify-center hover:bg-slate-800 cursor-pointer shadow-xl"
                  title="التالية"
                >
                  <ChevronLeft className="w-6 h-6" />
                </button>
              </>
            )}
          </div>

          {lightboxState.images.length > 1 && (
            <div
              className="flex items-center justify-center gap-2 px-4 py-3 border-t border-white/15 bg-slate-900/80 overflow-x-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {lightboxState.images.map((src, idx) => (
                <button
                  key={`lb-thumb-${idx}`}
                  type="button"
                  onClick={() =>
                    setLightboxState((prev) => (prev ? { ...prev, index: idx } : null))
                  }
                  className={`relative w-14 h-14 rounded-lg overflow-hidden border-2 cursor-pointer shrink-0 ${
                    idx === lightboxState.index
                      ? 'border-amber-400'
                      : 'border-white/20 opacity-65 hover:opacity-100'
                  }`}
                  title={lightboxState.labels?.[idx] || `صورة ${idx + 1}`}
                >
                  <img src={src} alt={`مصغّر ${idx + 1}`} className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
