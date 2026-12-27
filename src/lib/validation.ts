import type { Timestamp } from 'firebase/firestore';
import type { RecordKind, WorkerStatus } from '../types';
import { parseEgyptianNationalId } from './egyptianId';

export const CODE_PATTERN = /^[A-Z0-9_-]{2,32}$/;
export const DATE_PATTERN = /^$|^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
export const ALLOWED_STATUSES: WorkerStatus[] = ['Active', 'Resigned', 'Excluded'];
export const ALLOWED_KINDS: RecordKind[] = ['training', 'incident', 'ppe'];

export function normalizeWorkerCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9_-]/g, '');
}

/**
 * Extracts a worker lookup token from ANY legacy or new QR payload:
 * - Full URLs (old or new domain) with query params: code, id, workerId, employeeId, empId, qrCode, qr, nationalId, nid, legacyId, worker
 * - Hash routes like #/?code=RM-9751 or #RM-9751
 * - Path segments like /workers/RM-9751, /worker/abc123, /qr/RM-9751
 * - Plain tokens: docId, workerId, employeeId, code, qrCode, nationalId, legacyId
 */
export function extractQrLookupToken(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';

  // Handle key=value strings pasted without origin (e.g. "?code=RM-9751" or "code=RM-9751")
  const paramKeys = [
    'code',
    'id',
    'workerId',
    'worker_id',
    'employeeId',
    'employee_id',
    'empId',
    'qrCode',
    'qr',
    'nationalId',
    'nid',
    'idNumber',
    'legacyId',
    'worker',
  ];

  const extractFromSearchParams = (params: URLSearchParams): string => {
    for (const key of paramKeys) {
      const val = (params.get(key) || '').trim();
      if (val) return decodeSafe(val);
    }
    return '';
  };

  const decodeSafe = (s: string): string => {
    try {
      return decodeURIComponent(s).trim();
    } catch {
      return s.trim();
    }
  };

  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('?') || trimmed.includes('#')) {
    try {
      const normalizedUrl = /^https?:\/\//i.test(trimmed)
        ? trimmed
        : `https://rmed.local${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
      const parsed = new URL(normalizedUrl);
      const fromQuery = extractFromSearchParams(parsed.searchParams);
      if (fromQuery) return fromQuery;

      if (parsed.hash) {
        const hashBody = parsed.hash.replace(/^#/, '');
        const qIdx = hashBody.indexOf('?');
        if (qIdx >= 0) {
          const fromHashQuery = extractFromSearchParams(new URLSearchParams(hashBody.slice(qIdx + 1)));
          if (fromHashQuery) return fromHashQuery;
        }
        const hashPath = (qIdx >= 0 ? hashBody.slice(0, qIdx) : hashBody).replace(/^\/+/, '');
        if (hashPath && !hashPath.includes('=')) {
          const segs = hashPath.split('/').filter(Boolean);
          const last = segs[segs.length - 1];
          if (last) return decodeSafe(last);
        }
      }

      const pathSegs = parsed.pathname.split('/').filter(Boolean);
      if (pathSegs.length >= 2) {
        const prev = pathSegs[pathSegs.length - 2].toLowerCase();
        if (['workers', 'worker', 'qr', 'employee', 'employees', 'badge', 'profile', 'card'].includes(prev)) {
          return decodeSafe(pathSegs[pathSegs.length - 1]);
        }
      }
      if (pathSegs.length === 1 && !pathSegs[0].toLowerCase().endsWith('.html')) {
        return decodeSafe(pathSegs[0]);
      }
    } catch {
      // Fall through to plain token cleanup
    }
  }

  return decodeSafe(trimmed);
}

/**
 * Generates candidate document IDs for QR lookups so legacy/short inputs
 * (like full legacy URLs, "rm9751", "9751", docId, or "RM-9751") resolve in minimal reads.
 */
export function buildCodeCandidates(raw: string): string[] {
  const extracted = extractQrLookupToken(raw);
  if (!extracted) return [];
  const candidates = new Set<string>();
  // Preserve exact raw Firestore docId first (case-sensitive!)
  if (extracted.length >= 1 && extracted.length <= 128 && /^[a-zA-Z0-9_:\-\.]+$/.test(extracted)) {
    candidates.add(extracted);
  }
  const cleaned = normalizeWorkerCode(extracted);
  if (cleaned) {
    candidates.add(cleaned);
    const digitsOnly = cleaned.replace(/^RM[-_]*/i, '');
    if (digitsOnly && digitsOnly !== cleaned) {
      candidates.add(`RM-${digitsOnly}`);
      candidates.add(digitsOnly);
    } else if (/^\d{2,10}$/.test(cleaned)) {
      candidates.add(`RM-${cleaned}`);
    }
  }
  return Array.from(candidates);
}

export const MAX_PHOTO_DATA_URL_LENGTH = 65000;

export function isSafePhotoDataUrl(val: string): boolean {
  return (
    val.length <= MAX_PHOTO_DATA_URL_LENGTH &&
    /^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(val)
  );
}

export function safeHttpUrl(raw?: string | null): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (val.length > 2048) return '';
  return /^https?:\/\//i.test(val) ? val : '';
}

export function safePhotoSrc(raw?: string | null): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (isSafePhotoDataUrl(val)) return val;
  return safeHttpUrl(val);
}

export function formatTimestamp(value?: Timestamp | string | null, withTime = false): string {
  if (!value) return '—';
  try {
    if (typeof value === 'object' && typeof value.toDate === 'function') {
      const iso = value.toDate().toISOString();
      return withTime ? iso.slice(0, 16).replace('T', ' ') : iso.slice(0, 10);
    }
    const str = String(value).trim();
    return withTime ? str.slice(0, 16).replace('T', ' ') : str.slice(0, 10);
  } catch {
    return '—';
  }
}

const OFFICIAL_WORKER_CODE_RE = /^(?:RM|EMP|WK|HSE)[-_]?\d+/i;
const RANDOM_FIRESTORE_ID_RE = /^[A-Za-z0-9]{18,}$/;

export function resolveWorkerQrId(worker: {
  docId?: string;
  workerId?: string;
  qrCode?: string;
  code: string;
}): string {
  const cleanCode = String(worker.code || '').trim();
  const cleanWorkerId = String(worker.workerId || '').trim();
  const cleanDocId = String(worker.docId || '').trim();
  const cleanQrCode = String(worker.qrCode || '').trim();

  for (const cand of [cleanCode, cleanWorkerId, cleanDocId, cleanQrCode]) {
    if (cand && OFFICIAL_WORKER_CODE_RE.test(cand)) return cand;
  }
  for (const cand of [cleanCode, cleanWorkerId, cleanDocId, cleanQrCode]) {
    if (cand && !RANDOM_FIRESTORE_ID_RE.test(cand)) return cand;
  }
  return cleanCode || cleanWorkerId || cleanDocId || cleanQrCode || '';
}

export function buildQrUrl(baseUrl: string, workerCode: string): string {
  const currentOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const candidate = safeHttpUrl(baseUrl);
  const isLegacyArchiveHost = candidate && /rmed-c2cbd/i.test(candidate);
  // Always build dynamically from the live domain so stale settings/qr URLs or old stored qrUrl never leak into QR codes.
  const cleanBase = currentOrigin || (!isLegacyArchiveHost ? candidate : '');
  const trimmed = cleanBase.replace(/\/+$/, '');
  const token = String(workerCode || '').trim();
  const sep = trimmed.includes('?') ? '&' : '/?';
  if (trimmed.endsWith('.html')) {
    return `${trimmed}?code=${encodeURIComponent(token)}`;
  }
  return `${trimmed}${sep}code=${encodeURIComponent(token)}`;
}

export interface WorkerFormInput {
  code: string;
  name: string;
  nameEn: string;
  nationalId: string;
  idType?: 'egyptian' | 'foreign';
  nationality?: string;
  job: string;
  company: string;
  hireDate: string;
  health: string;
  phone: string;
  emergency: string;
  kin: string;
  status: WorkerStatus;
  notes: string;
  isRehab: boolean;
  photoUrl: string;
  idCardFrontImage?: string;
  idCardBackImage?: string;
  medicalQuestionnaireImages?: string[];
}

export function normalizeForeignIdNumber(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, '')
    .trim()
    .toUpperCase();
}

export function validateForeignIdNumber(raw: string): {
  valid: boolean;
  idNumber: string;
  error?: string;
} {
  const idNumber = normalizeForeignIdNumber(raw);
  if (!idNumber) {
    return {
      valid: false,
      idNumber: '',
      error: 'رقم الجواز أو الإقامة أو الهوية مطلوب للعمالة الأجنبية.',
    };
  }
  const stripped = idNumber.replace(/-/g, '');
  if (!/^[A-Z0-9-]+$/.test(idNumber)) {
    return {
      valid: false,
      idNumber,
      error: 'رقم الجواز/الإقامة يجب أن يحتوي على حروف إنجليزية وأرقام فقط (ويمكن استخدام -).',
    };
  }
  if (stripped.length < 5 || stripped.length > 20) {
    return {
      valid: false,
      idNumber,
      error: 'رقم الجواز/الإقامة يجب أن يكون بين 5 و20 خانة (حروف وأرقام).',
    };
  }
  if (/^(.)\1+$/.test(stripped)) {
    return {
      valid: false,
      idNumber,
      error: 'رقم الجواز/الإقامة غير صالح (أرقام أو حروف متكررة بالكامل).',
    };
  }
  return { valid: true, idNumber };
}

export function validateWorkerInput(input: WorkerFormInput): string | null {
  const code = normalizeWorkerCode(input.code);
  if (!CODE_PATTERN.test(code)) {
    return 'كود العامل يجب أن يكون من حروف إنجليزية وأرقام فقط (2 إلى 32 خانة)، مثل RM-9751.';
  }
  const name = input.name.trim();
  if (name.length < 2 || name.length > 120) {
    return 'اسم العامل مطلوب (من حرفين إلى 120 حرف).';
  }
  if (input.nameEn.trim().length > 120) {
    return 'الاسم الإنجليزي طويل جداً (الحد الأقصى 120 حرف).';
  }

  if (input.idType === 'foreign') {
    const fInfo = validateForeignIdNumber(input.nationalId);
    if (!fInfo.valid) {
      return fInfo.error || 'رقم الجواز/الإقامة غير صحيح.';
    }
    if ((input.nationality || '').trim().length > 60) {
      return 'اسم الجنسية طويل جداً (الحد الأقصى 60 حرف).';
    }
  } else {
    // Strict Egyptian 14-digit National ID + 18..60 Age Gate
    const nidInfo = parseEgyptianNationalId(input.nationalId);
    if (!nidInfo.valid) {
      return nidInfo.error || 'رقم البطاقة (الرقم القومي) غير صحيح.';
    }
    if (!nidInfo.ageEligible) {
      return nidInfo.ageError || 'عمر العامل خارج النطاق المسموح به (18 إلى 60 سنة).';
    }
  }

  if (input.job.trim().length < 1 || input.job.trim().length > 80) {
    return 'المسمى الوظيفي مطلوب (حتى 80 حرف).';
  }
  if (input.company.trim().length > 100) {
    return 'اسم الشركة طويل جداً (الحد الأقصى 100 حرف).';
  }
  if (input.hireDate.trim() && !DATE_PATTERN.test(input.hireDate.trim())) {
    return 'تاريخ المباشرة يجب أن يكون بصيغة YYYY-MM-DD.';
  }
  if (!ALLOWED_STATUSES.includes(input.status)) {
    return 'حالة العامل غير صالحة.';
  }
  if (input.photoUrl.trim()) {
    const p = input.photoUrl.trim();
    if (!isSafePhotoDataUrl(p) && (!/^https?:\/\//i.test(p) || p.length > 2048)) {
      return 'الصورة غير صالحة أو حجمها كبير جداً. يرجى التقاط الصورة بالكاميرا أو رفع صورة من الهاتف.';
    }
  }
  if (Array.isArray(input.medicalQuestionnaireImages)) {
    if (input.medicalQuestionnaireImages.length > 2) {
      return 'الحد الأقصى لصور الاستبيان الطبي هو صورتان فقط.';
    }
    for (const img of input.medicalQuestionnaireImages) {
      if (typeof img !== 'string' || (!img.startsWith('data:image/') && !/^https?:\/\//i.test(img))) {
        return 'إحدى صور الاستبيان الطبي غير صالحة.';
      }
    }
  }
  if (input.notes.trim().length > 1000) {
    return 'الملاحظات لا يجب أن تتجاوز 1000 حرف.';
  }
  return null;
}

export interface RecordFormInput {
  workerCode: string;
  workerId?: string;
  nationalId?: string;
  legacyId?: string;
  kind: RecordKind;
  title: string;
  subtitle: string;
  location: string;
  quantity: number;
  date: string;
  notes: string;
}

export function validateRecordInput(input: RecordFormInput): string | null {
  const code = normalizeWorkerCode(input.workerCode);
  if (!CODE_PATTERN.test(code)) {
    return 'اختر عاملاً صحيحاً أولاً.';
  }
  if (!ALLOWED_KINDS.includes(input.kind)) {
    return 'نوع السجل غير صالح.';
  }
  if (input.title.trim().length < 1 || input.title.trim().length > 160) {
    return 'عنوان السجل مطلوب (حتى 160 حرف).';
  }
  if (input.subtitle.trim().length > 200) {
    return 'التفصيل الفرعي طويل جداً (حتى 200 حرف).';
  }
  if (input.location.trim().length > 120) {
    return 'الموقع طويل جداً (حتى 120 حرف).';
  }
  const qty = Number(input.quantity);
  if (!Number.isInteger(qty) || qty < 0 || qty > 10000) {
    return 'الكمية يجب أن تكون رقماً صحيحاً بين 0 و 10000.';
  }
  if (input.date.trim() && !DATE_PATTERN.test(input.date.trim())) {
    return 'التاريخ يجب أن يكون بصيغة YYYY-MM-DD.';
  }
  if (input.notes.trim().length > 1000) {
    return 'الملاحظات لا يجب أن تتجاوز 1000 حرف.';
  }
  return null;
}

export function validateQrSettings(baseUrl: string, companyLabel: string): string | null {
  const url = baseUrl.trim();
  if (url && (!/^https?:\/\//i.test(url) || url.length > 256)) {
    return 'رابط الـ QR الأساسي يجب أن يبدأ بـ https:// أو http:// (الحد الأقصى 256 حرف).';
  }
  const label = companyLabel.trim();
  if (label.length < 1 || label.length > 80) {
    return 'اسم الجهة على الكارنيه مطلوب (حتى 80 حرف).';
  }
  return null;
}

export function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// ============================================================================
// Admin-Only Local Storage Sync for Worker National ID Card (Front Image)
// Protected from Public QR — never written to publicCards collection.
// ============================================================================
export const LOCAL_WORKER_ID_CARDS_KEY = 'rmed_worker_id_cards_v1';

export function isSafeIdCardDataUrl(val?: string | null): boolean {
  const s = String(val || '').trim();
  if (!s) return false;
  return (
    s.length <= 220000 &&
    /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(s)
  );
}

export function readLocalWorkerIdCardFront(workerCode?: string | null): string {
  if (typeof window === 'undefined') return '';
  const key = normalizeWorkerCode(workerCode || '');
  if (!key) return '';
  try {
    const raw = window.localStorage.getItem(LOCAL_WORKER_ID_CARDS_KEY);
    if (!raw) return '';
    const map = JSON.parse(raw) as Record<string, string>;
    const val = map?.[key];
    return typeof val === 'string' && isSafeIdCardDataUrl(val) ? val : '';
  } catch {
    return '';
  }
}

export function writeLocalWorkerIdCardFront(
  workerCode?: string | null,
  dataUrl?: string | null,
  previousCode?: string | null,
): void {
  if (typeof window === 'undefined') return;
  const key = normalizeWorkerCode(workerCode || '');
  const oldKey = normalizeWorkerCode(previousCode || '');
  if (!key) return;
  try {
    const raw = window.localStorage.getItem(LOCAL_WORKER_ID_CARDS_KEY);
    const map: Record<string, string> = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    if (oldKey && oldKey !== key) {
      delete map[oldKey];
    }
    const clean = String(dataUrl || '').trim();
    if (clean && isSafeIdCardDataUrl(clean)) {
      map[key] = clean;
    } else if (!clean) {
      delete map[key];
    }
    window.localStorage.setItem(LOCAL_WORKER_ID_CARDS_KEY, JSON.stringify(map));
  } catch {
    // Handle storage quota gracefully
  }
}

