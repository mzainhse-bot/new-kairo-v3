/**
 * Phase 9.3B — Historical Worker 360 Strict Matching & Join Key Registry
 * Pure TypeScript module (zero Firestore imports).
 *
 * All actual Firestore queries against rmed-c2cbd live strictly inside
 * `src/lib/legacyFirebase.ts` (legacy `rmed-c2cbd` remains strictly read-only).
 */

import type { SanitizeOptions } from './legacyFirebase';
import type { Worker } from '../types';

export type Worker360CategoryKey =
  | 'profile'
  | 'induction'
  | 'training'
  | 'violations'
  | 'medical'
  | 'store'
  | 'incidents';

export type Worker360MatchStatus =
  | 'EXACT_WORKER_ID'
  | 'EXACT_CODE'
  | 'EXACT_BADGE_NO'
  | 'EXACT_NATIONAL_ID'
  | 'EXACT_LEGACY_ID'
  | 'AMBIGUOUS_NAME_ONLY'
  | 'CONFLICTING_ID_SAME_NAME'
  | 'UNLINKED';

export interface Worker360SourceDef {
  id: string;
  collection: string;
  category: Worker360CategoryKey;
  labelAr: string;
  labelEn: string;
  /** Exact field names discovered in legacy_archive/*.html for querying unique worker IDs */
  queryCodeFields: string[];
  /** Fields checked in-memory for workerId / employeeId exact matching */
  workerIdFields: string[];
  /** Fields checked in-memory for worker code matching */
  codeFields: string[];
  /** Fields checked in-memory for badge/card number matching */
  badgeFields: string[];
  /** Fields checked in-memory for national ID matching (never returned unmasked) */
  nationalIdFields: string[];
  /** Fields checked strictly for AMBIGUOUS_NAME_ONLY detection (never auto-merged) */
  nameFields: string[];
  /** True for medical / first-aid / clinic collections (redacted unless authorized) */
  isMedical: boolean;
  /** True if verified empty (0 docs) in Phase 9.2 audit — skipped unless user opts in */
  emptyInPhase92: boolean;
  /** True if legacy docs lack reliable unique worker code (e.g., nearMiss) */
  lacksUniqueCodeInLegacy: boolean;
  /** Short Arabic note describing what Phase 9.2 / archive analysis observed */
  noteAr: string;
}

/**
 * Verified legacy collections relevant to Worker 360.
 * Zero invented collection names — every entry maps directly to legacy_archive/*.html
 * and the Phase 9.2 live audit of rmed-c2cbd/(default).
 */
export const WORKER_360_SOURCES: Worker360SourceDef[] = [
  {
    id: 'workers',
    collection: 'workers',
    category: 'profile',
    labelAr: 'ملف العامل الأساسي',
    labelEn: 'Workers',
    queryCodeFields: ['workerId', 'code', 'qrCode', 'employeeId'],
    workerIdFields: ['workerId', 'employeeId', 'empId'],
    codeFields: ['code', 'workerCode', 'employeeCode', 'empCode', 'userCode', 'qrCode'],
    badgeFields: ['badgeNo', 'badgeNumber', 'cardNo'],
    nationalIdFields: ['nationalId', 'nid', 'idNumber', 'nationalID'],
    nameFields: ['name', 'fullName', 'workerName', 'employeeName'],
    isMedical: false,
    emptyInPhase92: false,
    lacksUniqueCodeInLegacy: false,
    noteAr: 'المصدر الرئيسي للعامل (237 مستنداً في Phase 9.2).',
  },
  {
    id: 'employeeFileExtras',
    collection: 'employeeFileExtras',
    category: 'profile',
    labelAr: 'مرفقات وإضافات ملف العامل',
    labelEn: 'File Extras',
    queryCodeFields: ['code'],
    workerIdFields: ['workerId', 'employeeId', 'empId'],
    codeFields: ['code', 'workerCode', 'employeeCode', 'empCode'],
    badgeFields: ['badgeNo', 'badgeNumber'],
    nationalIdFields: ['nationalId', 'nid', 'idNumber'],
    nameFields: ['name', 'workerName'],
    isMedical: false,
    emptyInPhase92: false,
    lacksUniqueCodeInLegacy: false,
    noteAr: 'مستندات إضافية لملف العامل (5 مستندات في Phase 9.2).',
  },
  {
    id: 'induction',
    collection: 'induction',
    category: 'induction',
    labelAr: 'التعريف بالموقع والتوعية الأولية',
    labelEn: 'Induction',
    queryCodeFields: ['code'],
    workerIdFields: ['workerId', 'employeeId', 'empId'],
    codeFields: ['code', 'employeeCode', 'empCode', 'workerCode', 'userCode'],
    badgeFields: ['badgeNo', 'badgeNumber'],
    nationalIdFields: ['nationalId', 'nid', 'idNumber', 'nationalID'],
    nameFields: ['name', 'workerName', 'empName', 'fullName'],
    isMedical: false,
    emptyInPhase92: false,
    lacksUniqueCodeInLegacy: false,
    noteAr: 'سجلات التوعية الأولية (209 مستندات في Phase 9.2).',
  },
  {
    id: 'train',
    collection: 'train',
    category: 'training',
    labelAr: 'التدريبات والمحاضرات',
    labelEn: 'Training',
    queryCodeFields: ['code', 'workerCode'],
    workerIdFields: ['workerId', 'employeeId'],
    codeFields: ['code', 'workerCode', 'employeeCode', 'empCode'],
    badgeFields: ['badgeNo', 'badgeNumber'],
    nationalIdFields: ['nationalId', 'nid', 'idNumber'],
    nameFields: ['traineeName', 'workerName', 'name', 'trainee'],
    isMedical: false,
    emptyInPhase92: false,
    lacksUniqueCodeInLegacy: false,
    noteAr: 'سجلات التدريب (167 مستنداً في Phase 9.2؛ قد يُخزّن الكود تحت code أو workerCode).',
  },
  {
    id: 'employeeViolations',
    collection: 'employeeViolations',
    category: 'violations',
    labelAr: 'مخالفات العاملين',
    labelEn: 'Employee Violations',
    queryCodeFields: ['code'],
    workerIdFields: ['workerId', 'employeeId'],
    codeFields: ['code', 'employeeCode', 'empCode', 'workerCode'],
    badgeFields: ['badgeNo', 'badgeNumber'],
    nationalIdFields: ['idNumber', 'nationalId', 'nid'],
    nameFields: ['name', 'workerName'],
    isMedical: false,
    emptyInPhase92: false,
    lacksUniqueCodeInLegacy: false,
    noteAr: 'مخالفات الأفراد (5 مستندات في Phase 9.2).',
  },
  {
    id: 'clinicTransactions',
    collection: 'clinicTransactions',
    category: 'medical',
    labelAr: 'حركات العيادة والصرف الطبي',
    labelEn: 'Clinic Transactions',
    queryCodeFields: ['workerCode'],
    workerIdFields: ['workerId', 'employeeId'],
    codeFields: ['workerCode', 'code', 'employeeCode', 'empCode'],
    badgeFields: ['badgeNo'],
    nationalIdFields: ['idNumber', 'nationalId', 'nid'],
    nameFields: ['workerName', 'patientName', 'name'],
    isMedical: true,
    emptyInPhase92: false,
    lacksUniqueCodeInLegacy: false,
    noteAr: 'بيانات طبية حساسة (3 مستندات في Phase 9.2) — محجوبة افتراضياً إلا للمصرح لهم.',
  },
  {
    id: 'firstAid',
    collection: 'firstAid',
    category: 'medical',
    labelAr: 'الإسعافات الأولية (firstAid)',
    labelEn: 'First Aid',
    queryCodeFields: ['code'],
    workerIdFields: ['workerId', 'employeeId'],
    codeFields: ['code', 'employeeCode', 'empCode', 'workerCode'],
    badgeFields: ['badgeNo'],
    nationalIdFields: ['idNumber', 'nationalId', 'nid'],
    nameFields: ['name', 'injured', 'injuredName', 'workerName', 'employeeName', 'patientName'],
    isMedical: true,
    emptyInPhase92: true,
    lacksUniqueCodeInLegacy: false,
    noteAr: 'كانت فارغة (0 مستندات) في فحص Phase 9.2. متاحة للفحص اليدوي فقط.',
  },
  {
    id: 'first-aid',
    collection: 'first-aid',
    category: 'medical',
    labelAr: 'الإسعافات الأولية (first-aid)',
    labelEn: 'First Aid (alias)',
    queryCodeFields: ['code'],
    workerIdFields: ['workerId', 'employeeId'],
    codeFields: ['code', 'employeeCode', 'empCode', 'workerCode'],
    badgeFields: ['badgeNo'],
    nationalIdFields: ['idNumber', 'nationalId', 'nid'],
    nameFields: ['name', 'injured', 'injuredName', 'workerName'],
    isMedical: true,
    emptyInPhase92: true,
    lacksUniqueCodeInLegacy: false,
    noteAr: 'اسم بديل فارغ (0 مستندات) في فحص Phase 9.2.',
  },
  {
    id: 'first_aid',
    collection: 'first_aid',
    category: 'medical',
    labelAr: 'الإسعافات الأولية (first_aid)',
    labelEn: 'First Aid (alias)',
    queryCodeFields: ['code'],
    workerIdFields: ['workerId', 'employeeId'],
    codeFields: ['code', 'employeeCode', 'empCode', 'workerCode'],
    badgeFields: ['badgeNo'],
    nationalIdFields: ['idNumber', 'nationalId', 'nid'],
    nameFields: ['name', 'injured', 'injuredName', 'workerName'],
    isMedical: true,
    emptyInPhase92: true,
    lacksUniqueCodeInLegacy: false,
    noteAr: 'اسم بديل قديم (لم يُرصد كغير فارغ في Phase 9.2).',
  },
  {
    id: 'storeTransactions',
    collection: 'storeTransactions',
    category: 'store',
    labelAr: 'العهدة ومصروفات المخزن (PPE)',
    labelEn: 'Store Transactions',
    queryCodeFields: ['workerCode'],
    workerIdFields: ['workerId', 'employeeId'],
    codeFields: ['workerCode', 'code', 'empCode', 'employeeCode'],
    badgeFields: ['badgeNo'],
    nationalIdFields: ['idNumber', 'nationalId', 'nid'],
    nameFields: ['workerName', 'name', 'worker', 'employeeName'],
    isMedical: false,
    emptyInPhase92: false,
    lacksUniqueCodeInLegacy: false,
    noteAr: 'حركات صرف العهدة ومهمات الوقاية (24 مستنداً في Phase 9.2).',
  },
  {
    id: 'nearMiss',
    collection: 'nearMiss',
    category: 'incidents',
    labelAr: 'الحوادث الوشيكة (Near Miss)',
    labelEn: 'Near Miss',
    queryCodeFields: [],
    workerIdFields: [],
    codeFields: ['workerCode', 'code', 'employeeCode'],
    badgeFields: [],
    nationalIdFields: [],
    nameFields: ['reporter', 'reporterName', 'workerName', 'injuredName', 'injured'],
    isMedical: false,
    emptyInPhase92: false,
    lacksUniqueCodeInLegacy: true,
    noteAr: '4 مستندات في Phase 9.2 — لا تحتوي على كود عامل فريد في أرشيف V2 (تُراجع يدوياً بالاسم فقط ولا تُدمج تلقائياً).',
  },
  {
    id: 'accidents',
    collection: 'accidents',
    category: 'incidents',
    labelAr: 'الحوادث والإصابات (Accidents)',
    labelEn: 'Accidents',
    queryCodeFields: ['code'],
    workerIdFields: ['workerId', 'employeeId'],
    codeFields: ['code', 'workerCode', 'employeeCode'],
    badgeFields: [],
    nationalIdFields: ['nationalId', 'idNumber'],
    nameFields: ['workerName', 'injuredName', 'injured'],
    isMedical: true,
    emptyInPhase92: true,
    lacksUniqueCodeInLegacy: true,
    noteAr: 'كانت فارغة (0 مستندات) في Phase 9.2، ونموذج V2 كان يعتمد على اسم المصاب بدون كود عامل.',
  },
];

export interface NonWorkerCollectionNotice {
  collection: string;
  countPhase92: number;
  reasonAr: string;
}

/**
 * Explicitly documents legacy collections that MUST NOT be auto-joined to workers
 * because their `code` field identifies an equipment/asset/permit, or they are company-scoped.
 */
export const NON_WORKER_SCOPED_LEGACY_COLLECTIONS: NonWorkerCollectionNotice[] = [
  { collection: 'powerTools', countPhase92: 40, reasonAr: 'حقل code يخص كود العدة الكهربائية وليس كود العامل.' },
  { collection: 'electricPanels', countPhase92: 15, reasonAr: 'حقل code يخص لوحة الكهرباء وليس العامل.' },
  { collection: 'fireExtinguishers', countPhase92: 9, reasonAr: 'حقل code يخص طفاية الحريق وليس العامل.' },
  { collection: 'liftingEquipment', countPhase92: 4, reasonAr: 'حقل code يخص معدة الرفع وليس العامل.' },
  { collection: 'heavyEquipment', countPhase92: 3, reasonAr: 'حقل code يخص المعدة الثقيلة وليس العامل.' },
  { collection: 'vehicles', countPhase92: 2, reasonAr: 'حقل code يخص رقم المركبة وليس العامل.' },
  { collection: 'liftingAccessories', countPhase92: 1, reasonAr: 'حقل code يخص ملحق الرفع وليس العامل.' },
  { collection: 'scaffolds', countPhase92: 2, reasonAr: 'مرتبطة برقم السقالة والشركة.' },
  { collection: 'permits', countPhase92: 837, reasonAr: 'تصاريح عمل مرتبطة بالمقاول واسم المشرف (لا يوجد workerCode).' },
  { collection: 'violations', countPhase92: 36, reasonAr: 'مخالفات مقاولين على مستوى الشركة وليست أفراداً.' },
  { collection: 'ncr', countPhase92: 63, reasonAr: 'عدم مطابقة على مستوى المقاول/الشركة.' },
  { collection: 'observations', countPhase92: 3, reasonAr: 'ملاحظات سلامة مرتبطة باسم المبلّغ فقط بدون كود عامل.' },
];

export const WORKER_360_CATEGORY_LABELS: Record<Worker360CategoryKey | 'all' | 'review', string> = {
  all: 'الكل (موثّق)',
  profile: 'الملف الأساسي',
  induction: 'التعريف بالموقع',
  training: 'التدريبات',
  violations: 'المخالفات',
  medical: 'العيادة والإسعافات',
  store: 'العهدة والمخزن',
  incidents: 'الحوادث / شبه الحوادث',
  review: 'مراجعة يدوية (غامضة)',
};

export interface Worker360WorkerIdentity {
  docId?: string;
  legacyId?: string;
  code: string;
  name: string;
  workerId?: string;
  employeeId?: string;
  qrCode?: string;
  badgeNo?: string;
  nationalId?: string;
  company?: string;
}

export interface Worker360MatchResult {
  status: Worker360MatchStatus;
  matchedField: string | null;
  matchedValueMasked: string | null;
  isVerifiedMatch: boolean;
  requiresManualReview: boolean;
  reasonAr: string;
}

export function normalizeIdToken(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).trim().toLowerCase().replace(/\s+/g, '');
}

const EMPTY_ID_PLACEHOLDERS = new Set([
  '',
  '-',
  '—',
  '--',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'غير محدد',
  'لا يوجد',
]);

export function normalizeStrictWorkerCode(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const cleaned = String(value).trim().toUpperCase();
  if (!cleaned || EMPTY_ID_PLACEHOLDERS.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

export function isValidStrictNationalId(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const cleaned = String(value).replace(/\s+/g, '').trim().toUpperCase();
  if (!cleaned || EMPTY_ID_PLACEHOLDERS.has(cleaned.toLowerCase())) return '';
  // Egyptian 14-digit National ID
  if (/^\d{14}$/.test(cleaned)) return cleaned;
  // Foreign passport / residency / ID (5-20 alphanumeric chars, optional hyphens)
  const stripped = cleaned.replace(/-/g, '');
  if (/^[A-Z0-9]{5,20}$/.test(stripped) && !/^(.)\1+$/.test(stripped)) {
    return cleaned;
  }
  return '';
}

/**
 * Strict Arabic/Latin full-name normalizer for exact equality checks ONLY.
 * Normalizes hamzas, ta-marbuta, alif-maqsura, diacritics, tatweel, and extra spaces.
 * Never used for partial/prefix/`includes` matching.
 */
export function normalizeFullName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .trim()
    .toLowerCase()
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeNameToken(value: unknown): string {
  return normalizeFullName(value);
}

/**
 * Strictly worker-owned identifier fields (NO `company`, `createdBy`, `phone`, `docId`, `legacyId`).
 */
export const UNIFIED_WORKER_ID_FIELDS = [
  'workerCode',
  'code',
  'workerId',
  'employeeId',
  'nationalId',
] as const;

/**
 * Strictly worker-subject name fields (NO `supervisor`, `operator`, `driverName`, `owner`, `reporter`, `company`).
 */
export const UNIFIED_WORKER_NAME_FIELDS = [
  'workerName',
  'employeeName',
  'empName',
  'traineeName',
  'patientName',
  'injuredName',
  'fullName',
  'name',
] as const;

const MODULE_SERIAL_CODE_PREFIX_RE = /^(VIO|TRN|TR|IND|NCR|OBS|STR|CLN|PRM|NM|ACC|VE|HE|LE|PT|EP|FE|SC)-/i;

export interface WorkerOwnershipTarget {
  id?: string;
  docId?: string;
  code?: string;
  qrCode?: string;
  workerId?: string;
  employeeId?: string;
  nationalId?: string;
  name?: string;
}

export interface StrictOwnershipResult {
  owned: boolean;
  matchType:
    | 'EXACT_CODE'
    | 'EXACT_WORKER_ID'
    | 'EXACT_NATIONAL_ID'
    | 'NAME_FALLBACK'
    | 'NONE';
  matchedField: string | null;
  matchedValueMasked: string | null;
  isExactId: boolean;
}

/**
 * Single source of truth for Strict Worker Isolation across Worker 360, EmployeeFileView, and QrProfileView.
 * Allowed matches ONLY (strict `===`, zero `includes`, zero `company`/`createdBy`/`phone`/partial name):
 *   1) Exact worker code / QR code: `record.workerCode === worker.code` or `record.code === worker.code`
 *   2) Exact worker/employee ID: `record.workerId === worker.id` or `record.employeeId === worker.id`
 *   3) Exact normalized National ID / passport / residency ID: `record.nationalId === worker.nationalId`
 *   4) Exact full normalized name (3+ tokens only) when the record has NO conflicting worker ID/code/NID.
 */
export function evaluateStrictWorkerOwnership(
  record: Record<string, unknown> | null | undefined,
  worker: WorkerOwnershipTarget | null | undefined,
  options?: { allowFullNameMatch?: boolean },
): StrictOwnershipResult {
  const none: StrictOwnershipResult = {
    owned: false,
    matchType: 'NONE',
    matchedField: null,
    matchedValueMasked: null,
    isExactId: false,
  };
  if (!record || !worker) return none;

  const allowFullNameMatch = options?.allowFullNameMatch !== false;

  const targetCodeSet = new Set(
    [worker.code, worker.qrCode].map(normalizeStrictWorkerCode).filter(Boolean),
  );
  const targetIdSet = new Set(
    [worker.id, worker.docId, worker.workerId, worker.employeeId]
      .map(normalizeStrictWorkerCode)
      .filter(Boolean),
  );
  const targetNid = isValidStrictNationalId(worker.nationalId);
  const targetFullName = normalizeFullName(worker.name);
  const targetNameTokenCount = targetFullName ? targetFullName.split(' ').filter(Boolean).length : 0;

  const recWorkerCode = normalizeStrictWorkerCode(record.workerCode);
  const recCode = normalizeStrictWorkerCode(record.code);
  const recWorkerId = normalizeStrictWorkerCode(record.workerId);
  const recEmployeeId = normalizeStrictWorkerCode(record.employeeId);
  const recNid = isValidStrictNationalId(record.nationalId);

  // 1. Exact worker code / QR code match
  if (recWorkerCode && targetCodeSet.has(recWorkerCode)) {
    return {
      owned: true,
      matchType: 'EXACT_CODE',
      matchedField: 'workerCode',
      matchedValueMasked: String(record.workerCode).trim(),
      isExactId: true,
    };
  }
  if (recCode && targetCodeSet.has(recCode)) {
    return {
      owned: true,
      matchType: 'EXACT_CODE',
      matchedField: 'code',
      matchedValueMasked: String(record.code).trim(),
      isExactId: true,
    };
  }

  // 2. Exact workerId / employeeId match
  if (recWorkerId && targetIdSet.has(recWorkerId)) {
    return {
      owned: true,
      matchType: 'EXACT_WORKER_ID',
      matchedField: 'workerId',
      matchedValueMasked: String(record.workerId).trim(),
      isExactId: true,
    };
  }
  if (recEmployeeId && targetIdSet.has(recEmployeeId)) {
    return {
      owned: true,
      matchType: 'EXACT_WORKER_ID',
      matchedField: 'employeeId',
      matchedValueMasked: String(record.employeeId).trim(),
      isExactId: true,
    };
  }

  // 3. Exact normalized National ID / foreign passport / residency ID match
  if (targetNid && recNid && recNid === targetNid) {
    return {
      owned: true,
      matchType: 'EXACT_NATIONAL_ID',
      matchedField: 'nationalId',
      matchedValueMasked: maskNationalId(recNid),
      isExactId: true,
    };
  }

  // Anti-collision gate: if the record carries ANY non-matching worker identifier,
  // NEVER fall back to name matching (prevents cross-worker leakage even for identical names).
  const hasConflictingWorkerCode = Boolean(recWorkerCode);
  const hasConflictingWorkerId = Boolean(recWorkerId || recEmployeeId);
  const hasConflictingNid = Boolean(recNid);
  const hasConflictingCode = Boolean(
    recCode && !MODULE_SERIAL_CODE_PREFIX_RE.test(recCode),
  );
  if (
    hasConflictingWorkerCode ||
    hasConflictingWorkerId ||
    hasConflictingNid ||
    hasConflictingCode
  ) {
    return none;
  }

  // 4. Exact full normalized name match ONLY (blocks single first-name, 2-token, and partial/includes)
  if (allowFullNameMatch && targetFullName && targetNameTokenCount >= 3) {
    for (const field of UNIFIED_WORKER_NAME_FIELDS) {
      const rawVal = record[field];
      if (typeof rawVal !== 'string') continue;
      const recName = normalizeFullName(rawVal);
      if (recName && recName === targetFullName) {
        return {
          owned: true,
          matchType: 'NAME_FALLBACK',
          matchedField: field,
          matchedValueMasked: rawVal.trim(),
          isExactId: false,
        };
      }
    }
  }

  return none;
}

/**
 * Boolean convenience wrapper enforcing Strict Worker Isolation.
 */
export function isRecordOwnedByWorker(
  record: Record<string, unknown> | null | undefined,
  worker: WorkerOwnershipTarget | null | undefined,
  options?: { allowFullNameMatch?: boolean },
): boolean {
  return evaluateStrictWorkerOwnership(record, worker, options).owned;
}

export interface FlexibleWorkerMatch {
  matched: boolean;
  matchType:
    | 'EXACT_WORKER_ID'
    | 'EXACT_CODE'
    | 'EXACT_NATIONAL_ID'
    | 'EXACT_LEGACY_ID'
    | 'NAME_FALLBACK'
    | 'NONE';
  matchedField: string | null;
  matchedValueMasked: string | null;
  isExactId: boolean;
}

/**
 * Strict matcher for V3 unified Worker 360 across all `migratedLegacy/{col}/docs`.
 * Delegates strictly to `evaluateStrictWorkerOwnership` (zero loose `docId`/`company`/`phone`/`includes` matching).
 */
export function matchMigratedDocToWorker(
  worker: Worker360WorkerIdentity,
  _docId: string,
  rawData: Record<string, unknown>,
  options?: { allowNameFallback?: boolean },
): FlexibleWorkerMatch {
  const res = evaluateStrictWorkerOwnership(rawData, worker, {
    allowFullNameMatch: options?.allowNameFallback !== false,
  });
  return {
    matched: res.owned,
    matchType: res.matchType,
    matchedField: res.matchedField,
    matchedValueMasked: res.matchedValueMasked,
    isExactId: res.isExactId,
  };
}

/**
 * Masks national ID for safe UI display while still letting the matching engine
 * compare exact values strictly in memory (e.g., "29901010000123" -> "**********0123").
 */
export function maskNationalId(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, s.length - 4))}${s.slice(-4)}`;
}

function firstNonEmpty(
  record: Record<string, unknown>,
  fields: string[],
): { field: string; value: string } | null {
  for (const field of fields) {
    const raw = record[field];
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      return { field, value: String(raw).trim() };
    }
  }
  return null;
}

/**
 * STRICT Worker 360 matcher.
 * Priority:
 *   1. EXACT_WORKER_ID   (workerId / employeeId / empId)
 *   2. EXACT_CODE        (code / workerCode / employeeCode / empCode / userCode)
 *   3. EXACT_BADGE_NO    (badgeNo / badgeNumber / cardNo)
 *   4. EXACT_NATIONAL_ID (nationalId / nid / idNumber / nationalID) — masked in output
 *   5. CONFLICTING_ID_SAME_NAME (name matches BUT record carries a different unique ID/code!)
 *   6. AMBIGUOUS_NAME_ONLY      (name matches, record lacks unique ID — manual review ONLY)
 *   7. UNLINKED
 *
 * Never auto-merges name-only hits or conflicting IDs into a worker's verified profile.
 */
export function evaluateWorker360Match(
  worker: Worker360WorkerIdentity,
  rawRecord: Record<string, unknown>,
  source: Pick<
    Worker360SourceDef,
    'workerIdFields' | 'codeFields' | 'badgeFields' | 'nationalIdFields' | 'nameFields'
  >,
): Worker360MatchResult {
  const wId = normalizeIdToken(worker.workerId);
  const wCode = normalizeIdToken(worker.code);
  const wBadge = normalizeIdToken(worker.badgeNo);
  const wNid = normalizeIdToken(worker.nationalId);
  const wName = normalizeNameToken(worker.name);

  const recId = firstNonEmpty(rawRecord, source.workerIdFields);
  const recCode = firstNonEmpty(rawRecord, source.codeFields);
  const recBadge = firstNonEmpty(rawRecord, source.badgeFields);
  const recNid = firstNonEmpty(rawRecord, source.nationalIdFields);
  const recName = firstNonEmpty(rawRecord, source.nameFields);

  // 1. Exact workerId / employeeId
  if (wId && recId && normalizeIdToken(recId.value) === wId) {
    return {
      status: 'EXACT_WORKER_ID',
      matchedField: recId.field,
      matchedValueMasked: recId.value,
      isVerifiedMatch: true,
      requiresManualReview: false,
      reasonAr: `تطابق معرف عامل فريد (${recId.field}).`,
    };
  }

  // 2. Exact code / workerCode / employeeCode
  if (wCode && recCode && normalizeIdToken(recCode.value) === wCode) {
    return {
      status: 'EXACT_CODE',
      matchedField: recCode.field,
      matchedValueMasked: recCode.value,
      isVerifiedMatch: true,
      requiresManualReview: false,
      reasonAr: `تطابق كود عامل فريد (${recCode.field}).`,
    };
  }

  // 3. Exact badgeNo
  if (wBadge && recBadge && normalizeIdToken(recBadge.value) === wBadge) {
    return {
      status: 'EXACT_BADGE_NO',
      matchedField: recBadge.field,
      matchedValueMasked: recBadge.value,
      isVerifiedMatch: true,
      requiresManualReview: false,
      reasonAr: `تطابق رقم الكارنيه/البادج (${recBadge.field}).`,
    };
  }

  // 4. Exact nationalId (returned masked so raw NID is never leaked)
  if (wNid && recNid && normalizeIdToken(recNid.value) === wNid) {
    return {
      status: 'EXACT_NATIONAL_ID',
      matchedField: recNid.field,
      matchedValueMasked: maskNationalId(recNid.value),
      isVerifiedMatch: true,
      requiresManualReview: false,
      reasonAr: `تطابق الرقم القومي (${recNid.field}) — مقنّع للعرض.`,
    };
  }

  // 5 & 6. Name check — STRICTLY isolated for manual review; NEVER auto-merged
  if (wName && wName.length > 3 && recName && normalizeNameToken(recName.value) === wName) {
    const hasDifferentCode = wCode && recCode && normalizeIdToken(recCode.value) !== wCode;
    const hasDifferentId = wId && recId && normalizeIdToken(recId.value) !== wId;
    const hasDifferentNid = wNid && recNid && normalizeIdToken(recNid.value) !== wNid;

    if (hasDifferentCode || hasDifferentId || hasDifferentNid) {
      const conflictField = hasDifferentCode
        ? `${recCode!.field}=${recCode!.value}`
        : hasDifferentId
          ? `${recId!.field}=${recId!.value}`
          : `${recNid!.field}=${maskNationalId(recNid!.value)}`;
      return {
        status: 'CONFLICTING_ID_SAME_NAME',
        matchedField: recName.field,
        matchedValueMasked: conflictField,
        isVerifiedMatch: false,
        requiresManualReview: true,
        reasonAr: `تطابق اسم فقط مع تعارض في المعرف الفريد (${conflictField}) — تم منع الدمج التلقائي تماماً.`,
      };
    }

    return {
      status: 'AMBIGUOUS_NAME_ONLY',
      matchedField: recName.field,
      matchedValueMasked: recName.value,
      isVerifiedMatch: false,
      requiresManualReview: true,
      reasonAr: 'تطابق بالاسم فقط بدون معرف فريد — يحتاج مراجعة يدوية (غير مدمج تلقائياً).',
    };
  }

  return {
    status: 'UNLINKED',
    matchedField: null,
    matchedValueMasked: null,
    isVerifiedMatch: false,
    requiresManualReview: false,
    reasonAr: 'لا يوجد تطابق موثّق مع هذا العامل.',
  };
}

export interface Worker360Record {
  uid: string;
  docId: string;
  collection: string;
  category: Worker360CategoryKey;
  labelAr: string;
  recordDate: string;
  title: string;
  detail: string;
  company: string;
  dataSource: string;
  isMedical: boolean;
  medicalRedacted: boolean;
  piiRedacted: boolean;
  match: Worker360MatchResult;
  sanitizedFields: Record<string, unknown>;
}

export type Worker360SourceStatus =
  | 'LOADED'
  | 'EMPTY_RESULT'
  | 'SKIPPED_EMPTY_IN_PHASE92'
  | 'SKIPPED_NO_UNIQUE_KEY'
  | 'PERMISSION_DENIED'
  | 'QUOTA_EXCEEDED'
  | 'QUERY_ERROR'
  | 'CONNECTION_ERROR';

export interface Worker360SourceResult {
  collection: string;
  labelAr: string;
  category: Worker360CategoryKey;
  status: Worker360SourceStatus;
  queriedFields: string[];
  verifiedCount: number;
  reviewCount: number;
  fromCache: boolean;
  errorMessage?: string;
}

export interface Worker360Snapshot {
  workerCode: string;
  workerName: string;
  fetchedAt: string;
  readOnly: true;
  projectId: string;
  databaseId: string;
  medicalAllowed: boolean;
  piiAllowed: boolean;
  verifiedRecords: Worker360Record[];
  reviewRecords: Worker360Record[];
  sourceResults: Worker360SourceResult[];
  quotaTripped: boolean;
}

export interface Worker360QueryOptions {
  /** Authorized roles only (defaults to false — medical fields redacted). */
  allowMedical?: boolean;
  /** Authorized roles only (defaults to false — PII fields redacted). */
  allowPii?: boolean;
  /** Also run optional exact nationalId equality queries when worker.nationalId exists. */
  includeNationalIdLookup?: boolean;
  /** Also run optional bounded (limit 10) exact name queries for manual ambiguous review ONLY. */
  includeAmbiguousNameScan?: boolean;
  /** Also probe collections verified empty (0 docs) in Phase 9.2 (firstAid, accidents). */
  includePhase92EmptySources?: boolean;
  /** Limit to specific source collections (saves quota when inspecting one tab). */
  onlyCollections?: string[];
  /** Force bypass in-memory TTL cache (still respects quota breaker). */
  forceRefresh?: boolean;
}

export function buildWorker360SanitizeOptions(opts?: Worker360QueryOptions): SanitizeOptions {
  return {
    allowMedical: opts?.allowMedical === true,
    allowPii: opts?.allowPii === true,
  };
}

export function toWorker360Identity(worker: Worker): Worker360WorkerIdentity {
  return {
    docId: worker.docId,
    legacyId: worker.legacyId,
    code: worker.code,
    name: worker.name,
    workerId: worker.workerId,
    employeeId: worker.employeeId,
    qrCode: worker.qrCode,
    nationalId: worker.nationalId,
    company: worker.company,
  };
}

export function summarizeWorker360Results(snapshot: Worker360Snapshot): {
  totalVerified: number;
  totalReview: number;
  conflictingCount: number;
  ambiguousNameOnlyCount: number;
  medicalVerifiedCount: number;
  byCategory: Record<Worker360CategoryKey, number>;
  errorSourcesCount: number;
} {
  const byCategory: Record<Worker360CategoryKey, number> = {
    profile: 0,
    induction: 0,
    training: 0,
    violations: 0,
    medical: 0,
    store: 0,
    incidents: 0,
  };
  let medicalVerifiedCount = 0;
  for (const r of snapshot.verifiedRecords) {
    byCategory[r.category] = (byCategory[r.category] || 0) + 1;
    if (r.isMedical) medicalVerifiedCount += 1;
  }
  const conflictingCount = snapshot.reviewRecords.filter(
    (r) => r.match.status === 'CONFLICTING_ID_SAME_NAME',
  ).length;
  const ambiguousNameOnlyCount = snapshot.reviewRecords.filter(
    (r) => r.match.status === 'AMBIGUOUS_NAME_ONLY',
  ).length;
  const errorSourcesCount = snapshot.sourceResults.filter((s) =>
    s.status === 'PERMISSION_DENIED' ||
    s.status === 'QUOTA_EXCEEDED' ||
    s.status === 'QUERY_ERROR' ||
    s.status === 'CONNECTION_ERROR',
  ).length;

  return {
    totalVerified: snapshot.verifiedRecords.length,
    totalReview: snapshot.reviewRecords.length,
    conflictingCount,
    ambiguousNameOnlyCount,
    medicalVerifiedCount,
    byCategory,
    errorSourcesCount,
  };
}
