import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  collection,
  documentId,
  getCountFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type {
  DailyCountRecord,
  InventoryItem,
  Permit,
  PermitStatus,
  PortalEntry,
  PortalEntryStatus,
  PortalModuleId,
  PortalSeverity,
  Worker,
  WorkerStatus,
} from '../types';
import {
  CACHE_TTL,
  cachedFetch,
  isQuotaCircuitOpen,
  isQuotaError,
  recordNetworkQuery,
  tripQuotaCircuit,
} from './readOptimizer';
import {
  WORKER_360_SOURCES,
  buildWorker360SanitizeOptions,
  evaluateWorker360Match,
  type Worker360QueryOptions,
  type Worker360Record,
  type Worker360Snapshot,
  type Worker360SourceResult,
  type Worker360WorkerIdentity,
} from './worker360';
import {
  LEGACY_ANALYTICS_COLLECTIONS,
  saveCachedLegacyAnalyticsSnapshot,
  type LegacyAnalyticsEntry,
  type LegacyAnalyticsEntryStatus,
  type LegacyAnalyticsSnapshot,
} from './legacyAnalytics';

/**
 * Reconnection safety flag — set to false so live V3 writes & reads operate normally.
 * Legacy `rmed-c2cbd` remains strictly read-only (no write functions exist in this module).
 */
export const READ_ONLY_RECONNECTION_MODE = false;

export const LEGACY_PROJECT_ID = 'rmed-c2cbd';
export const LEGACY_DATABASE_ID = '(default)';
const LEGACY_APP_NAME = 'legacy-rmed-v2-readonly';

export type LegacyRole = 'ADMIN' | 'SUPERVISOR' | 'EMPLOYEE' | 'VISITOR';

/**
 * Preserved 4-role normalization map from legacy auth.js & users.html.
 * Never auto-grants ADMIN to unknown or newly signed-in users.
 */
const LEGACY_ROLE_MAP: Record<string, LegacyRole> = {
  admin: 'ADMIN',
  manager: 'ADMIN',
  مدير: 'ADMIN',
  supervisor: 'SUPERVISOR',
  مشرف: 'SUPERVISOR',
  employee: 'EMPLOYEE',
  موظف: 'EMPLOYEE',
  visitor: 'VISITOR',
  زائر: 'VISITOR',
};

export function normalizeLegacyRole(rawRole: unknown): LegacyRole {
  if (typeof rawRole !== 'string') return 'VISITOR';
  const trimmed = rawRole.trim();
  return LEGACY_ROLE_MAP[trimmed] || LEGACY_ROLE_MAP[trimmed.toLowerCase()] || 'VISITOR';
}

export type CollectionLoadStatus =
  | 'LOADED'
  | 'EMPTY_COLLECTION'
  | 'NO_MATCHING_RECORDS'
  | 'PERMISSION_DENIED'
  | 'QUOTA_EXCEEDED'
  | 'QUERY_ERROR'
  | 'CONNECTION_ERROR';

export interface CollectionLoadResult<T> {
  collection: string;
  status: CollectionLoadStatus;
  count: number;
  hasMore: boolean;
  items: T[];
  sampleDocIds: string[];
  errorMessage?: string;
}

export interface LegacyCollectionMapping {
  legacyCollection: string;
  fallbackCollections: string[];
  targetModule: string;
  keyFields: string[];
  relationshipKey: string;
}

/**
 * Verified Phase 3 mapping extracted directly from imported New Kairo V2 source files.
 * Zero invented collection names — every primary & alias name appears verbatim in legacy HTML.
 */
export const LEGACY_COLLECTION_MAPPINGS: LegacyCollectionMapping[] = [
  {
    legacyCollection: 'workers',
    fallbackCollections: ['employees', 'induction'],
    targetModule: 'Workers / EmployeeFileView',
    keyFields: ['name', 'code', 'nationalId', 'nid', 'job', 'company', 'phone', 'hireDate', 'status', 'health', 'emergency', 'kin', 'img/photo'],
    relationshipKey: 'code / nationalId / docId',
  },
  {
    legacyCollection: 'induction',
    fallbackCollections: ['inductions', 'inductionRecords'],
    targetModule: 'InductionView',
    keyFields: ['name', 'code', 'nationalId', 'nid', 'dob', 'gender', 'birthGovAr/En', 'job', 'company', 'date', 'notes'],
    relationshipKey: 'code / nationalId',
  },
  {
    legacyCollection: 'train',
    fallbackCollections: ['trainings', 'training'],
    targetModule: 'Training Records',
    keyFields: ['date', 'title', 'place', 'name/traineeName', 'code/workerCode', 'job', 'company'],
    relationshipKey: 'code / workerCode',
  },
  {
    legacyCollection: 'weeklyMeetings',
    fallbackCollections: ['weekly', 'weeklyMeeting', 'weeklyLectures', 'weeklyLect'],
    targetModule: 'PortalModule: weekly',
    keyFields: ['date/meetingDate', 'company', 'title/lectureTitle', 'attendance/attendees', 'hours/totalHours', 'lecturer', 'place'],
    relationshipKey: 'company',
  },
  {
    legacyCollection: 'minutes',
    fallbackCollections: ['meetingMinutes', 'meeting-minutes', 'mom'],
    targetModule: 'PortalModule: minutes',
    keyFields: ['date', 'time', 'chair', 'purpose', 'place', 'number/meetingNo', 'attendees', 'items/actionItems', 'requiredCompanies'],
    relationshipKey: 'company / meetingNo',
  },
  {
    legacyCollection: 'accidents',
    fallbackCollections: ['accident'],
    targetModule: 'PortalModule: accident',
    keyFields: ['date', 'company', 'location', 'workerName', 'description', 'injuryNature', 'bodyPart', 'directCause', 'rootCause', 'status'],
    relationshipKey: 'workerName (ambiguous if no code)',
  },
  {
    legacyCollection: 'nearMiss',
    fallbackCollections: ['near-miss', 'near_miss', 'nearMisses'],
    targetModule: 'PortalModule: near_miss',
    keyFields: ['date', 'company', 'location', 'desc/description', 'status/state', 'reporter'],
    relationshipKey: 'company / reporter',
  },
  {
    legacyCollection: 'observations',
    fallbackCollections: ['safetyObservations', 'safety-observations', 'safety_observations'],
    targetModule: 'PortalModule: observation',
    keyFields: ['reporter', 'date', 'time', 'type/observationType', 'place/location', 'status/state', 'desc/description', 'action/correctiveAction'],
    relationshipKey: 'company / location / reporter',
  },
  {
    legacyCollection: 'violations',
    fallbackCollections: ['contractorViolations', 'contractor-violations', 'contractor_violations'],
    targetModule: 'PortalModule: contractor_violation',
    keyFields: ['date', 'time', 'company', 'desc/description', 'deduct/amount/fine', 'action', 'emails'],
    relationshipKey: 'company',
  },
  {
    legacyCollection: 'employeeViolations',
    fallbackCollections: ['employee-violations', 'employee_violations', 'empViolations'],
    targetModule: 'PortalModule: employee_violation',
    keyFields: ['date', 'code/employeeCode/empCode', 'name/workerName', 'idNumber', 'company', 'action'],
    relationshipKey: 'code / employeeCode / idNumber',
  },
  {
    legacyCollection: 'firstAid',
    fallbackCollections: ['first-aid', 'first_aid'],
    targetModule: 'PortalModule: first_aid',
    keyFields: ['date', 'code/employeeCode/empCode', 'name/workerName', 'company', 'action'],
    relationshipKey: 'code / employeeCode',
  },
  {
    legacyCollection: 'clinicItems',
    fallbackCollections: [],
    targetModule: 'InventoryView (clinic)',
    keyFields: ['name', 'category', 'unit', 'qty', 'minStock', 'expiryDate'],
    relationshipKey: 'docId (medId)',
  },
  {
    legacyCollection: 'clinicTransactions',
    fallbackCollections: [],
    targetModule: 'PortalModule: clinic',
    keyFields: ['type', 'date', 'time', 'workerCode', 'workerName', 'job', 'company', 'medId', 'medName', 'qty', 'diagnosis', 'notes'],
    relationshipKey: 'workerCode + medId',
  },
  {
    legacyCollection: 'storeItems',
    fallbackCollections: ['store-stock', 'store_stock', 'storeStock'],
    targetModule: 'InventoryView (store)',
    keyFields: ['name', 'category', 'unit', 'qty', 'minStock'],
    relationshipKey: 'docId (itemId)',
  },
  {
    legacyCollection: 'storeTransactions',
    fallbackCollections: [],
    targetModule: 'PortalModule: store_stock',
    keyFields: ['type', 'date', 'workerCode', 'workerName', 'company', 'itemName', 'qty', 'notes'],
    relationshipKey: 'workerCode',
  },
  {
    legacyCollection: 'employeeFileExtras',
    fallbackCollections: [],
    targetModule: 'EmployeeFileView',
    keyFields: ['code', 'name', 'job', 'company', 'date'],
    relationshipKey: 'code',
  },
  {
    legacyCollection: 'permits',
    fallbackCollections: ['workPermits', 'work-permits', 'permit'],
    targetModule: 'DailyCountView (permits)',
    keyFields: ['permitNo', 'zone', 'contractor/company', 'workerCount', 'workType', 'supervisor', 'date', 'status'],
    relationshipKey: 'permitNo / contractor',
  },
  {
    legacyCollection: 'ncr',
    fallbackCollections: ['NCR', 'ncrs', 'nonConformance', 'non-conformance'],
    targetModule: 'PortalModule: ncr',
    keyFields: ['company', 'date', 'dueDate/due', 'class/classification', 'desc/description', 'reporter', 'status/state', 'closeDate'],
    relationshipKey: 'company',
  },
  {
    legacyCollection: 'dailyWorkers',
    fallbackCollections: ['dailyCount', 'daily-count', 'daily_count', 'dailyCounts'],
    targetModule: 'DailyCountView (daily_count)',
    keyFields: ['date', 'company', 'workers/count/total', 'safety', 'notes', 'reporter'],
    relationshipKey: 'date + company',
  },
  {
    legacyCollection: 'contractorEval',
    fallbackCollections: ['contractors', 'customCompanies'],
    targetModule: 'ContractorEvalView',
    keyFields: ['company', 'name', 'score', 'date'],
    relationshipKey: 'company',
  },
  {
    legacyCollection: 'scaffolds',
    fallbackCollections: ['scaffold', 'scaffoldInspections', 'scaffold-inspections'],
    targetModule: 'PortalModule: scaffolds',
    keyFields: ['num/scaffoldNo', 'company', 'type/scaffoldType', 'load', 'building', 'floor', 'cluster', 'date/erectionDate'],
    relationshipKey: 'scaffoldNo / company',
  },
  {
    legacyCollection: 'electricPanels',
    fallbackCollections: [],
    targetModule: 'PortalModule: electric_panels',
    keyFields: ['date', 'company', 'code/panelCode', 'location', 'type', 'inspector', 'status', 'colorCode'],
    relationshipKey: 'panelCode / company',
  },
  {
    legacyCollection: 'fireExtinguishers',
    fallbackCollections: ['fire-extinguishers', 'extinguishers'],
    targetModule: 'PortalModule: fire_extinguishers',
    keyFields: ['date', 'company', 'code', 'location', 'status', 'colorCode'],
    relationshipKey: 'code / company',
  },
  {
    legacyCollection: 'heavyEquipment',
    fallbackCollections: ['heavy-equipment', 'heavy_equipment'],
    targetModule: 'PortalModule: heavy_equipment',
    keyFields: ['date', 'company', 'code', 'location', 'status', 'colorCode'],
    relationshipKey: 'code / company',
  },
  {
    legacyCollection: 'liftingEquipment',
    fallbackCollections: ['lifting-equipment', 'lifting_equipment'],
    targetModule: 'PortalModule: lifting_equipment',
    keyFields: ['date', 'company', 'code', 'location', 'status', 'colorCode'],
    relationshipKey: 'code / company',
  },
  {
    legacyCollection: 'liftingAccessories',
    fallbackCollections: ['lifting-accessories', 'lifting_accessories', 'liftingAcc'],
    targetModule: 'PortalModule: lifting_accessories',
    keyFields: ['date', 'company', 'code', 'location', 'status', 'colorCode'],
    relationshipKey: 'code / company',
  },
  {
    legacyCollection: 'powerTools',
    fallbackCollections: ['power-tools', 'power_tools', 'powerToolsInspection'],
    targetModule: 'PortalModule: power_tools',
    keyFields: ['location', 'company', 'date', 'type/toolType', 'serial/serialNo', 'code/toolCode', 'condition/status'],
    relationshipKey: 'toolCode / serial',
  },
  {
    legacyCollection: 'safetyHarness',
    fallbackCollections: ['safety-harness', 'safety_harness', 'harness'],
    targetModule: 'PortalModule: safety_harness',
    keyFields: ['company', 'date', 'location', 'serial/serialNo', 'code/harnessCode', 'condition/status', 'colorCode'],
    relationshipKey: 'harnessCode / serial',
  },
  {
    legacyCollection: 'vehicles',
    fallbackCollections: ['vehicle', 'vehicleInspections', 'vehicle-inspections'],
    targetModule: 'PortalModule: vehicles',
    keyFields: ['company', 'date', 'location', 'code', 'status'],
    relationshipKey: 'code / company',
  },
  {
    legacyCollection: 'storeInspection',
    fallbackCollections: ['store-inspection', 'store_inspection', 'storeInspections'],
    targetModule: 'PortalModule: store_inspection',
    keyFields: ['company', 'date', 'location', 'storeType/type', 'condition/status', 'inspector', 'notes'],
    relationshipKey: 'company / location',
  },
  {
    legacyCollection: 'users',
    fallbackCollections: ['accounts'],
    targetModule: 'Role Authorization Audit (Read-Only)',
    keyFields: ['name/fullName', 'email', 'role', 'status', 'company'],
    relationshipKey: 'email (legacy login has NO Firebase Auth UID)',
  },
  {
    legacyCollection: 'notifications',
    fallbackCollections: [],
    targetModule: 'Audit / Alerts',
    keyFields: ['title/message', 'type', 'company', 'createdAt'],
    relationshipKey: 'company',
  },
];

let cachedLegacyApp: FirebaseApp | null = null;
let cachedLegacyDb: Firestore | null = null;
let initPromise: Promise<Firestore | null> | null = null;

/**
 * Loads the non-executable legacy web config from /legacy-firebase-config.json.
 * All 44 executable legacy HTML/JS files are isolated in /legacy_archive/ and never served.
 */
async function loadLegacyWebConfig(): Promise<Record<string, string> | null> {
  try {
    const mod = await import('../../legacy-firebase-config.json');
    const cfg = (mod.default || mod) as Record<string, string>;
    if (!cfg?.projectId || !cfg?.apiKey) return null;
    return {
      projectId: cfg.projectId,
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain || '',
      appId: cfg.appId || '',
      storageBucket: cfg.storageBucket || '',
      messagingSenderId: cfg.messagingSenderId || '',
    };
  } catch {
    return null;
  }
}

export async function getLegacyReadOnlyDb(): Promise<Firestore | null> {
  if (cachedLegacyDb) return cachedLegacyDb;
  if (!initPromise) {
    initPromise = (async () => {
      const existing = getApps().find((a) => a.name === LEGACY_APP_NAME);
      if (existing) {
        cachedLegacyApp = existing;
        cachedLegacyDb = getFirestore(existing);
        return cachedLegacyDb;
      }
      const cfg = await loadLegacyWebConfig();
      if (!cfg) return null;
      cachedLegacyApp = initializeApp(cfg, LEGACY_APP_NAME);
      // Legacy V2 uses the (default) Firestore database — do NOT pass a named DB id.
      cachedLegacyDb = getFirestore(cachedLegacyApp);
      return cachedLegacyDb;
    })();
  }
  return initPromise;
}

export function classifyFirestoreError(err: unknown): {
  status: CollectionLoadStatus;
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const lower = `${code} ${raw}`.toLowerCase();

  if (lower.includes('resource-exhausted') || lower.includes('quota exceeded') || lower.includes('429')) {
    return {
      status: 'QUOTA_EXCEEDED',
      message: 'تجاوز الحصة اليومية للقراءة (Quota exceeded / HTTP 429) على المشروع الأصلي rmed-c2cbd.',
    };
  }
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions') || lower.includes('403')) {
    return {
      status: 'PERMISSION_DENIED',
      message: 'تم رفض الصلاحية (PERMISSION DENIED) من قواعد الأمان الأصلية.',
    };
  }
  if (lower.includes('offline') || lower.includes('network') || lower.includes('unavailable') || lower.includes('failed to fetch')) {
    return {
      status: 'CONNECTION_ERROR',
      message: 'تعذّر الاتصال بقاعدة البيانات الأصلية (CONNECTION ERROR).',
    };
  }
  return {
    status: 'QUERY_ERROR',
    message: raw.slice(0, 180) || 'خطأ في الاستعلام (QUERY ERROR).',
  };
}

/**
 * Strictly read-only, quota-bounded collection probe (no onSnapshot listeners).
 * - Checks quota circuit breaker before touching network (NO auto-retry on 429).
 * - Uses TTL cache so repeated clicks do not re-bill reads.
 */
export async function probeLegacyCollection(
  collectionName: string,
  pageSize = 3,
): Promise<CollectionLoadResult<Record<string, unknown>>> {
  if (isQuotaCircuitOpen()) {
    return {
      collection: collectionName,
      status: 'QUOTA_EXCEEDED',
      count: 0,
      hasMore: false,
      items: [],
      sampleDocIds: [],
      errorMessage: 'تم حظر القراءة مؤقتاً بواسطة قاطع الحصة (Quota Circuit Breaker) — لا توجد إعادة محاولة تلقائية.',
    };
  }

  const db = await getLegacyReadOnlyDb();
  if (!db) {
    return {
      collection: collectionName,
      status: 'CONNECTION_ERROR',
      count: 0,
      hasMore: false,
      items: [],
      sampleDocIds: [],
      errorMessage: 'تعذّر قراءة إعدادات firebase-config_9ec83cc9.js من الملفات المستوردة.',
    };
  }

  try {
    const safeLimit = Math.max(1, Math.min(25, pageSize));
    const cacheKey = `legacy_probe:${collectionName}:${safeLimit}`;
    const cached = await cachedFetch(
      cacheKey,
      CACHE_TTL.COLLECTION_PAGE_MS,
      async () => {
        const snap = await getDocs(query(collection(db, collectionName), limit(safeLimit + 1)));
        recordNetworkQuery(Math.max(1, snap.docs.length));
        return snap.docs.map((d) => ({
          id: d.id,
          ...sanitizeLegacyRecord(d.data() as Record<string, unknown>, {
            allowMedical: false,
            allowPii: false,
          }),
        }));
      },
      { persistSession: true },
    );

    const docs = cached.data;
    if (docs.length === 0) {
      return {
        collection: collectionName,
        status: 'EMPTY_COLLECTION',
        count: 0,
        hasMore: false,
        items: [],
        sampleDocIds: [],
      };
    }
    const sliced = docs.slice(0, safeLimit);
    return {
      collection: collectionName,
      status: 'LOADED',
      count: sliced.length,
      hasMore: docs.length > safeLimit,
      items: sliced,
      sampleDocIds: sliced.slice(0, 5).map((d) => String(d.id || '')),
    };
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    const classified = classifyFirestoreError(err);
    return {
      collection: collectionName,
      status: classified.status,
      count: 0,
      hasMore: false,
      items: [],
      sampleDocIds: [],
      errorMessage: classified.message,
    };
  }
}

function pickStr(raw: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = raw[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      return String(v).trim();
    }
  }
  return '';
}

function pickNum(raw: Record<string, unknown>, keys: string[]): number {
  for (const k of keys) {
    const v = Number(raw[k]);
    if (Number.isFinite(v)) return v;
  }
  return 0;
}

function normLegacyDate(v: unknown): string {
  if (!v) return '';
  if (typeof v === 'object' && v !== null && 'toDate' in v && typeof (v as { toDate?: unknown }).toDate === 'function') {
    try {
      return ((v as { toDate: () => Date }).toDate()).toISOString().slice(0, 10);
    } catch {
      return '';
    }
  }
  const s = String(v).trim().slice(0, 10).replace(/\//g, '-');
  const p = s.split('-');
  if (p.length === 3 && p[0].length === 2) return `${p[2]}-${p[1]}-${p[0]}`;
  return s;
}

export function mapLegacyWorkerDoc(docId: string, raw: Record<string, unknown>): Worker {
  const code = pickStr(raw, ['code', 'employeeCode', 'empCode', 'workerCode', 'employeeId', 'userCode', 'idCode']) || docId;
  const rawStatus = pickStr(raw, ['status', 'state']).toLowerCase();
  const status: WorkerStatus =
    rawStatus.includes('resign') || rawStatus.includes('استقال')
      ? 'Resigned'
      : rawStatus.includes('exclud') || rawStatus.includes('استبعاد') || rawStatus.includes('ban')
        ? 'Excluded'
        : 'Active';
  const notes = pickStr(raw, ['notes', 'note']);
  return {
    code,
    name: pickStr(raw, ['name', 'fullName', 'workerName', 'empName']) || code,
    nameEn: pickStr(raw, ['nameEn', 'englishName']),
    nationalId: pickStr(raw, ['nationalId', 'nid', 'idNumber', 'nationalID', 'identity']),
    birthDate: normLegacyDate(raw.dob || raw.birthDate),
    governorate: pickStr(raw, ['birthGovAr', 'birthGov', 'birthGovEn', 'governorate']),
    gender: pickStr(raw, ['gender']) === 'أنثى' ? 'أنثى' : pickStr(raw, ['gender']) === 'ذكر' ? 'ذكر' : '',
    job: pickStr(raw, ['job', 'profession', 'occupation', 'trade']),
    company: pickStr(raw, ['company', 'contractor']),
    hireDate: normLegacyDate(raw.hireDate || raw.startDate || raw.joinDate || raw.date),
    health: pickStr(raw, ['health', 'medicalStatus']),
    phone: pickStr(raw, ['phone', 'mobile', 'tel']),
    emergency: pickStr(raw, ['emergency', 'emergencyPhone']),
    kin: pickStr(raw, ['kin', 'relationship']),
    status,
    notes,
    isRehab: Boolean(raw.isRehab) || /rehab|إعادة\s*توعية|اعادة\s*توعية/i.test(notes),
    photoUrl: pickStr(raw, ['photoUrl', 'photo', 'img']),
    trainingCount: pickNum(raw, ['trainingCount']),
    incidentCount: pickNum(raw, ['incidentCount']),
    ppeCount: pickNum(raw, ['ppeCount']),
    createdBy: pickStr(raw, ['createdBy', 'reporter', 'reporterName']) || 'legacy-rmed-v2',
  };
}

export function mapLegacyPortalEntry(
  module: PortalModuleId,
  docId: string,
  raw: Record<string, unknown>,
): PortalEntry {
  const rawStatus = pickStr(raw, ['status', 'state', 'condition']).toLowerCase();
  const status: PortalEntryStatus = rawStatus.includes('close') || rawStatus.includes('مغلق')
    ? 'Closed'
    : rawStatus.includes('fail') || rawStatus.includes('reject') || rawStatus.includes('مرفوض')
      ? 'Fail'
      : rawStatus.includes('pass') || rawStatus.includes('safe') || rawStatus.includes('سليم') || rawStatus.includes('مطابق')
        ? 'Pass'
        : rawStatus.includes('progress')
          ? 'InProgress'
          : 'Open';
  const severityRaw = pickStr(raw, ['severity', 'class', 'classification']).toLowerCase();
  const severity: PortalSeverity = severityRaw.includes('crit') || severityRaw.includes('حرج')
    ? 'Critical'
    : severityRaw.includes('high') || severityRaw.includes('عالي')
      ? 'High'
      : severityRaw.includes('med') || severityRaw.includes('متوسط')
        ? 'Medium'
        : 'Low';

  return {
    id: docId,
    module,
    title:
      pickStr(raw, ['title', 'trainingTitle', 'lectureTitle', 'desc', 'description', 'purpose', 'observation']) ||
      `${module} #${docId}`,
    reference: pickStr(raw, ['num', 'scaffoldNo', 'meetingNo', 'number', 'code', 'panelCode', 'toolCode', 'harnessCode', 'warningNo']),
    location: pickStr(raw, ['location', 'workLocation', 'place', 'zone', 'building']),
    contractor: pickStr(raw, ['company', 'companyName', 'contractor']),
    owner: pickStr(raw, ['reporter', 'reporterName', 'inspector', 'lecturer', 'lecturerName', 'chair']),
    workerCode: pickStr(raw, ['workerCode', 'code', 'employeeCode', 'empCode']),
    workerName: pickStr(raw, ['workerName', 'traineeName', 'trainee', 'name']),
    status,
    severity,
    quantity: pickNum(raw, ['quantity', 'qty', 'workers', 'count', 'attendance']) || 1,
    date: normLegacyDate(raw.date || raw.meetingDate || raw.trainingDate || raw.erectionDate || raw.createdAt),
    notes: pickStr(raw, ['notes', 'note', 'desc', 'description']),
    dueDate: normLegacyDate(raw.dueDate || raw.due),
    closeDate: normLegacyDate(raw.closeDate),
    directCause: pickStr(raw, ['directCause']),
    rootCause: pickStr(raw, ['rootCause']),
    correctiveAction: pickStr(raw, ['action', 'correctiveAction']),
    bodyPart: pickStr(raw, ['bodyPart']),
    injuryNature: pickStr(raw, ['injuryNature']),
    classification: pickStr(raw, ['class', 'classification']),
    amount: pickNum(raw, ['deduct', 'amount', 'fine']),
    attendance: pickNum(raw, ['attendance', 'attendees']),
    hours: pickNum(raw, ['hours', 'totalHours']),
    serial: pickStr(raw, ['serial', 'serialNo']),
    txType: pickStr(raw, ['type']),
    createdBy: pickStr(raw, ['createdBy', 'reporter', 'reporterName']) || 'legacy-rmed-v2',
  };
}

export function mapLegacyPermitDoc(docId: string, raw: Record<string, unknown>): Permit {
  const s = pickStr(raw, ['status', 'state']).toLowerCase();
  const status: PermitStatus = s.includes('close')
    ? 'Closed'
    : s.includes('deliver')
      ? 'Delivered'
      : s.includes('cancel')
        ? 'Cancelled'
        : 'Open';
  return {
    id: docId,
    permitNo: pickStr(raw, ['permitNo', 'number', 'code']) || docId,
    zone: pickStr(raw, ['zone', 'location', 'workLocation']),
    contractor: pickStr(raw, ['contractor', 'company', 'companyName']),
    workerCount: pickNum(raw, ['workerCount', 'workers', 'count']),
    workType: pickStr(raw, ['workType', 'type']),
    supervisor: pickStr(raw, ['supervisor', 'supervisorName']),
    engineer: pickStr(raw, ['engineer', 'engineerName']),
    safetyOfficer: pickStr(raw, ['safetyOfficer', 'inspector']),
    date: normLegacyDate(raw.date || raw.createdAt),
    endDate: normLegacyDate(raw.endDate),
    status,
    notes: pickStr(raw, ['notes', 'note']),
    createdBy: pickStr(raw, ['createdBy', 'reporter']) || 'legacy-rmed-v2',
  };
}

export function mapLegacyDailyCountDoc(docId: string, raw: Record<string, unknown>): DailyCountRecord {
  return {
    id: docId,
    date: normLegacyDate(raw.date || raw.createdAt),
    company: pickStr(raw, ['company', 'companyName', 'contractor']),
    safety: pickNum(raw, ['safety', 'safetyCount']),
    total: pickNum(raw, ['total', 'workers', 'count']),
    notes: pickStr(raw, ['notes', 'note']),
    createdBy: pickStr(raw, ['createdBy', 'reporter', 'reporterName']) || 'legacy-rmed-v2',
  };
}

export function mapLegacyInventoryDoc(
  scope: 'store' | 'clinic',
  docId: string,
  raw: Record<string, unknown>,
): InventoryItem {
  return {
    id: docId,
    scope,
    name: pickStr(raw, ['name', 'itemName', 'medName']) || docId,
    category: pickStr(raw, ['category', 'type']),
    unit: pickStr(raw, ['unit']) || 'قطعة',
    qty: pickNum(raw, ['qty', 'quantity', 'stock']),
    minStock: pickNum(raw, ['minStock', 'minQty']),
    expiryDate: normLegacyDate(raw.expiryDate || raw.expiry),
    lastSupplier: pickStr(raw, ['supplier', 'lastSupplier']),
    createdBy: pickStr(raw, ['createdBy']) || 'legacy-rmed-v2',
  };
}

export type WorkerLinkMatchKind =
  | 'EXACT_CODE'
  | 'EXACT_NATIONAL_ID'
  | 'AMBIGUOUS_NAME_ONLY'
  | 'UNLINKED';

/**
 * Validates Worker 360 relationship integrity without guessing or silently merging.
 * Unlike legacy V2's broad JSON.stringify substring match, name-only hits are flagged AMBIGUOUS.
 */
export function matchLegacyRecordToWorker(
  worker: Pick<Worker, 'code' | 'nationalId' | 'name'>,
  record: Record<string, unknown>,
): WorkerLinkMatchKind {
  const norm = (s: unknown) => String(s || '').trim().toLowerCase();
  const wCode = norm(worker.code);
  const wNid = norm(worker.nationalId);
  const wName = norm(worker.name);

  const recCode = norm(record.workerCode || record.employeeCode || record.empCode || record.code);
  const recNid = norm(record.nationalId || record.nid || record.idNumber);
  const recName = norm(record.workerName || record.traineeName || record.trainee || record.name);

  if (wCode && recCode && wCode === recCode) return 'EXACT_CODE';
  if (wNid && recNid && wNid === recNid) return 'EXACT_NATIONAL_ID';
  if (wName && recName && wName.length > 3 && recName === wName) return 'AMBIGUOUS_NAME_ONLY';
  return 'UNLINKED';
}

// =============================================================================
// Phase 9.2 — Legacy Historical Data Explorer (Read-Only, Cursor-Paginated)
// Strictly isolated from the new production database (gen-lang-client-0048081749).
// Reads ONLY from rmed-c2cbd / (default). Never modifies or migrates data.
// =============================================================================

export const LEGACY_EXPLORER_PAGE_SIZE = 25;

export interface LegacyExplorerModuleOption {
  collection: string;
  labelAr: string;
  module: string;
  defaultCodeField: 'code' | 'workerCode' | 'employeeCode' | 'empCode' | '';
  sensitiveNotice?: string;
}

/**
 * Only the 30 actual existing non-empty collections verified on rmed-c2cbd/(default)
 * via read-only runAggregationQuery COUNT. Zero invented collection names.
 */
export const VERIFIED_LEGACY_EXPLORER_COLLECTIONS: LegacyExplorerModuleOption[] = [
  { collection: 'permits', labelAr: 'تصاريح العمل (Permits)', module: 'permits', defaultCodeField: '' },
  { collection: 'workers', labelAr: 'سجل العمال (Workers)', module: 'workers', defaultCodeField: 'code' },
  { collection: 'induction', labelAr: 'التوعية الأولية (Induction)', module: 'induction', defaultCodeField: 'code' },
  { collection: 'dailyCount', labelAr: 'العدد اليومي للعمالة (Daily Count)', module: 'daily_count', defaultCodeField: '' },
  { collection: 'train', labelAr: 'التدريبات (Training)', module: 'training', defaultCodeField: 'code' },
  { collection: 'ncr', labelAr: 'عدم المطابقة (NCR)', module: 'ncr', defaultCodeField: '' },
  { collection: 'notifications', labelAr: 'التنبيهات (Notifications)', module: 'notifications', defaultCodeField: '' },
  { collection: 'powerTools', labelAr: 'فحص العدد الكهربائية (Power Tools)', module: 'power_tools', defaultCodeField: 'code' },
  { collection: 'violations', labelAr: 'مخالفات المقاولين (Violations)', module: 'contractor_violation', defaultCodeField: '' },
  {
    collection: 'users',
    labelAr: 'حسابات المستخدمين القديمة (Users — بدون كلمات مرور)',
    module: 'users_audit',
    defaultCodeField: '',
    sensitiveNotice: 'يتم حجب حقول كلمات المرور النصية تلقائياً ولا تُعرض أو تُستورد مطلقاً.',
  },
  { collection: 'storeTransactions', labelAr: 'حركات المخزن (Store Transactions)', module: 'store_stock', defaultCodeField: 'workerCode' },
  { collection: 'storeItems', labelAr: 'أصناف المخزن (Store Items)', module: 'store_stock', defaultCodeField: '' },
  { collection: 'weeklyMeetings', labelAr: 'الاجتماعات الأسبوعية (Weekly Meetings)', module: 'weekly', defaultCodeField: '' },
  { collection: 'clinicItems', labelAr: 'أصناف العيادة (Clinic Items)', module: 'clinic', defaultCodeField: '' },
  { collection: 'electricPanels', labelAr: 'لوحات الكهرباء (Electric Panels)', module: 'electric_panels', defaultCodeField: 'code' },
  { collection: 'fireExtinguishers', labelAr: 'طفايات الحريق (Fire Extinguishers)', module: 'fire_extinguishers', defaultCodeField: 'code' },
  { collection: 'contractorEval', labelAr: 'تقييم المقاولين (Contractor Eval)', module: 'contractor_eval', defaultCodeField: '' },
  { collection: 'employeeViolations', labelAr: 'مخالفات العاملين (Employee Violations)', module: 'employee_violation', defaultCodeField: 'code' },
  { collection: 'employeeFileExtras', labelAr: 'ملفات العاملين الإضافية (File Extras)', module: 'employee_file', defaultCodeField: 'code' },
  { collection: 'dailyWorkers', labelAr: 'عمالة يومية (Daily Workers)', module: 'daily_count', defaultCodeField: '' },
  { collection: 'nearMiss', labelAr: 'الحوادث الوشيكة (Near Miss)', module: 'near_miss', defaultCodeField: '' },
  { collection: 'liftingEquipment', labelAr: 'معدات الرفع (Lifting Equipment)', module: 'lifting_equipment', defaultCodeField: 'code' },
  { collection: 'minutes', labelAr: 'محاضر الاجتماعات (Minutes)', module: 'minutes', defaultCodeField: '' },
  { collection: 'observations', labelAr: 'ملاحظات السلامة (Observations)', module: 'observation', defaultCodeField: '' },
  { collection: 'clinicTransactions', labelAr: 'حركات العيادة (Clinic Transactions)', module: 'clinic', defaultCodeField: 'workerCode' },
  { collection: 'heavyEquipment', labelAr: 'المعدات الثقيلة (Heavy Equipment)', module: 'heavy_equipment', defaultCodeField: 'code' },
  { collection: 'weekly', labelAr: 'أسبوعي — قديم (Weekly)', module: 'weekly', defaultCodeField: '' },
  { collection: 'scaffolds', labelAr: 'السقالات (Scaffolds)', module: 'scaffolds', defaultCodeField: '' },
  { collection: 'vehicles', labelAr: 'المركبات (Vehicles)', module: 'vehicles', defaultCodeField: 'code' },
  { collection: 'liftingAccessories', labelAr: 'ملحقات الرفع (Lifting Accessories)', module: 'lifting_accessories', defaultCodeField: 'code' },
];

const FORBIDDEN_CREDENTIAL_KEYS = new Set([
  'pass',
  'password',
  'pwd',
  'passWord',
  'userPass',
  'secret',
  'token',
  'apiKey',
]);

const MEDICAL_SENSITIVE_KEYS = new Set([
  'diagnosis',
  'health',
  'medicalStatus',
  'treatment',
  'medication',
  'medName',
  'injury',
  'injuryNature',
  'bodyPart',
]);

const PII_SENSITIVE_KEYS = new Set([
  'nationalId',
  'nid',
  'idNumber',
  'nationalID',
  'identity',
  'phone',
  'phoneNumber',
  'mobile',
  'tel',
  'emergency',
  'emergencyPhone',
  'email',
  'Email',
  'EMAIL',
  'userEmail',
]);

export interface SanitizeOptions {
  /** Authorized roles only (e.g., verified ADMIN / Medical Officer). Defaults to false. */
  allowMedical?: boolean;
  /** Authorized roles only (e.g., verified ADMIN). Defaults to false. */
  allowPii?: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sanitizeValue(value: unknown, options: SanitizeOptions, depth: number): unknown {
  if (typeof value === 'string' && value.startsWith('data:image/') && value.length > 120) {
    return `[base64 image — ${value.length.toLocaleString()} chars]`;
  }
  if (depth >= 8) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, options, depth + 1));
  }
  if (isPlainObject(value)) {
    return sanitizeRecordInternal(value, options, depth + 1);
  }
  return value;
}

function sanitizeRecordInternal(
  raw: Record<string, unknown>,
  options: SanitizeOptions,
  depth: number,
): Record<string, unknown> {
  const allowMedical = options.allowMedical === true;
  const allowPii = options.allowPii === true;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (FORBIDDEN_CREDENTIAL_KEYS.has(k) || /password|secret|passwd/i.test(k)) {
      out[k] = '[REDACTED]';
      continue;
    }
    if (!allowMedical && (MEDICAL_SENSITIVE_KEYS.has(k) || /diagnosis|medical/i.test(k))) {
      out[k] = '[MEDICAL_REDACTED]';
      continue;
    }
    if (!allowPii && PII_SENSITIVE_KEYS.has(k)) {
      out[k] = '[PII_REDACTED]';
      continue;
    }
    out[k] = sanitizeValue(v, options, depth);
  }
  return out;
}

/**
 * Strips plaintext passwords / secrets ALWAYS (even for admins, including nested objects/arrays),
 * redacts medical & PII fields for unauthorized viewers,
 * and collapses large base64 data URLs before caching or displaying in V3.
 */
export function sanitizeLegacyRecord(
  raw: Record<string, unknown>,
  options?: SanitizeOptions,
): Record<string, unknown> {
  return sanitizeRecordInternal(raw, options ?? {}, 0);
}

export interface LegacyExplorerRow {
  docId: string;
  workerCode: string;
  workerName: string;
  company: string;
  recordDate: string;
  module: string;
  dataSource: string;
  summary: string;
  sanitizedFields: Record<string, unknown>;
}

export function extractLegacyExplorerRow(
  collectionName: string,
  moduleLabel: string,
  docId: string,
  raw: Record<string, unknown>,
): LegacyExplorerRow {
  const sanitizedFields = sanitizeLegacyRecord(raw);
  const workerCode = pickStr(raw, ['workerCode', 'code', 'employeeCode', 'empCode', 'employeeId', 'userCode']);
  const workerName = pickStr(raw, ['workerName', 'traineeName', 'trainee', 'fullName', 'name', 'empName', 'reporter', 'reporterName']);
  const company = pickStr(raw, ['company', 'companyName', 'contractor']);
  const recordDate = normLegacyDate(raw.date || raw.meetingDate || raw.trainingDate || raw.erectionDate || raw.hireDate || raw.createdAt);
  const summary = pickStr(sanitizedFields, ['title', 'trainingTitle', 'lectureTitle', 'desc', 'description', 'purpose', 'workType', 'job', 'itemName', 'medName', 'status', 'notes']);

  return {
    docId,
    workerCode,
    workerName,
    company,
    recordDate,
    module: moduleLabel,
    dataSource: `${LEGACY_PROJECT_ID}/${LEGACY_DATABASE_ID}/${collectionName}`,
    summary: summary.slice(0, 140),
    sanitizedFields,
  };
}

export interface LegacyCountResult {
  collection: string;
  status: CollectionLoadStatus;
  count: number | null;
  source?: 'cache' | 'network';
  errorMessage?: string;
}

/**
 * Real server-side historical record counter using Firestore getCountFromServer().
 * Never retries automatically on RESOURCE_EXHAUSTED.
 */
export async function fetchLegacyCollectionCount(
  collectionName: string,
  forceRefresh = false,
): Promise<LegacyCountResult> {
  if (isQuotaCircuitOpen()) {
    return {
      collection: collectionName,
      status: 'QUOTA_EXCEEDED',
      count: null,
      errorMessage: 'قاطع الحصة مفعّل (RESOURCE_EXHAUSTED) — لن يتم تنفيذ إعادة محاولة تلقائية.',
    };
  }
  const db = await getLegacyReadOnlyDb();
  if (!db) {
    return {
      collection: collectionName,
      status: 'CONNECTION_ERROR',
      count: null,
      errorMessage: 'تعذّر تهيئة اتصال القراءة بقاعدة البيانات الأصلية rmed-c2cbd.',
    };
  }
  try {
    const res = await cachedFetch(
      `legacy_count:${collectionName}`,
      CACHE_TTL.DASHBOARD_SUMMARY_MS,
      async () => {
        const snap = await getCountFromServer(collection(db, collectionName));
        recordNetworkQuery(1, true);
        return snap.data().count;
      },
      { forceRefresh, persistSession: true },
    );
    return {
      collection: collectionName,
      status: res.data > 0 ? 'LOADED' : 'EMPTY_COLLECTION',
      count: res.data,
      source: res.source,
    };
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    const classified = classifyFirestoreError(err);
    return {
      collection: collectionName,
      status: classified.status,
      count: null,
      errorMessage: classified.message,
    };
  }
}

export interface LegacyPageResult {
  collection: string;
  status: CollectionLoadStatus;
  rows: LegacyExplorerRow[];
  hasMore: boolean;
  lastCursor: QueryDocumentSnapshot | null;
  errorMessage?: string;
}

/**
 * Cursor-based paginated read-only loader (default 25 docs).
 * Uses orderBy(documentId()) so legacy documents missing createdAt/date are never skipped.
 * Stops immediately on RESOURCE_EXHAUSTED with zero automatic retries.
 */
export async function fetchLegacyCollectionPage(
  collectionName: string,
  moduleLabel: string,
  pageSize: number = LEGACY_EXPLORER_PAGE_SIZE,
  cursor?: QueryDocumentSnapshot | null,
): Promise<LegacyPageResult> {
  if (isQuotaCircuitOpen()) {
    return {
      collection: collectionName,
      status: 'QUOTA_EXCEEDED',
      rows: [],
      hasMore: false,
      lastCursor: null,
      errorMessage: 'تم إيقاف الطلب فوراً لحماية الحصة (RESOURCE_EXHAUSTED). لا توجد إعادة محاولة تلقائية.',
    };
  }
  const db = await getLegacyReadOnlyDb();
  if (!db) {
    return {
      collection: collectionName,
      status: 'CONNECTION_ERROR',
      rows: [],
      hasMore: false,
      lastCursor: null,
      errorMessage: 'تعذّر تهيئة اتصال القراءة بـ rmed-c2cbd/(default).',
    };
  }

  const safeSize = Math.max(1, Math.min(50, pageSize));
  try {
    const constraints = cursor
      ? [orderBy(documentId()), startAfter(cursor), limit(safeSize + 1)]
      : [orderBy(documentId()), limit(safeSize + 1)];
    const snap = await getDocs(query(collection(db, collectionName), ...constraints));
    recordNetworkQuery(Math.max(1, snap.docs.length));

    if (snap.docs.length === 0) {
      return {
        collection: collectionName,
        status: 'EMPTY_COLLECTION',
        rows: [],
        hasMore: false,
        lastCursor: null,
      };
    }

    const hasMore = snap.docs.length > safeSize;
    const sliced = snap.docs.slice(0, safeSize);
    const rows = sliced.map((d) =>
      extractLegacyExplorerRow(
        collectionName,
        moduleLabel,
        d.id,
        d.data() as Record<string, unknown>,
      ),
    );
    return {
      collection: collectionName,
      status: 'LOADED',
      rows,
      hasMore,
      lastCursor: sliced.length ? sliced[sliced.length - 1] : null,
    };
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    const classified = classifyFirestoreError(err);
    return {
      collection: collectionName,
      status: classified.status,
      rows: [],
      hasMore: false,
      lastCursor: null,
      errorMessage: classified.message,
    };
  }
}

/**
 * Targeted worker-code lookup on a single selected legacy collection.
 * Zero full-collection scans — requires exact field equality + bounded limit(25).
 */
export async function searchLegacyByWorkerCode(
  collectionName: string,
  moduleLabel: string,
  codeField: string,
  workerCode: string,
  pageSize: number = LEGACY_EXPLORER_PAGE_SIZE,
): Promise<LegacyPageResult> {
  const trimmed = workerCode.trim();
  if (!trimmed) {
    return {
      collection: collectionName,
      status: 'NO_MATCHING_RECORDS',
      rows: [],
      hasMore: false,
      lastCursor: null,
      errorMessage: 'أدخل كود العامل للبحث المستهدف.',
    };
  }
  if (isQuotaCircuitOpen()) {
    return {
      collection: collectionName,
      status: 'QUOTA_EXCEEDED',
      rows: [],
      hasMore: false,
      lastCursor: null,
      errorMessage: 'تم إيقاف البحث فوراً لحماية الحصة (RESOURCE_EXHAUSTED).',
    };
  }
  const db = await getLegacyReadOnlyDb();
  if (!db) {
    return {
      collection: collectionName,
      status: 'CONNECTION_ERROR',
      rows: [],
      hasMore: false,
      lastCursor: null,
      errorMessage: 'تعذّر تهيئة اتصال القراءة بـ rmed-c2cbd/(default).',
    };
  }

  const safeSize = Math.max(1, Math.min(50, pageSize));
  try {
    const snap = await getDocs(
      query(collection(db, collectionName), where(codeField, '==', trimmed), limit(safeSize + 1)),
    );
    recordNetworkQuery(Math.max(1, snap.docs.length));

    if (snap.docs.length === 0) {
      return {
        collection: collectionName,
        status: 'NO_MATCHING_RECORDS',
        rows: [],
        hasMore: false,
        lastCursor: null,
        errorMessage: `لا توجد سجلات تطابق ${codeField} == "${trimmed}" في مجموعة ${collectionName}.`,
      };
    }

    const hasMore = snap.docs.length > safeSize;
    const sliced = snap.docs.slice(0, safeSize);
    return {
      collection: collectionName,
      status: 'LOADED',
      rows: sliced.map((d) =>
        extractLegacyExplorerRow(
          collectionName,
          moduleLabel,
          d.id,
          d.data() as Record<string, unknown>,
        ),
      ),
      hasMore,
      lastCursor: sliced.length ? sliced[sliced.length - 1] : null,
    };
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    const classified = classifyFirestoreError(err);
    return {
      collection: collectionName,
      status: classified.status,
      rows: [],
      hasMore: false,
      lastCursor: null,
      errorMessage: classified.message,
    };
  }
}

// =============================================================================
// Phase 9.3B — Historical Worker 360 Read-Only Loader
// Strictly bounded equality queries (limit 25 for IDs, limit 10 for optional name review).
// Sanitizes ALL sensitive fields (passwords ALWAYS, medical/PII by authorization)
// BEFORE caching (in-memory only, persistSession: false) or returning to UI.
// =============================================================================

const WORKER_360_ID_QUERY_LIMIT = 25;
const WORKER_360_NAME_REVIEW_LIMIT = 10;

function extractSafeWorker360Summary(
  collectionName: string,
  sanitized: Record<string, unknown>,
): { title: string; detail: string; company: string; recordDate: string } {
  const company = pickStr(sanitized, ['company', 'companyName', 'contractor']);
  const recordDate = normLegacyDate(
    sanitized.date ||
      sanitized.trainingDate ||
      sanitized.hireDate ||
      sanitized.createdAt,
  );
  const title =
    pickStr(sanitized, [
      'title',
      'trainingTitle',
      'lectureTitle',
      'itemName',
      'medName',
      'violationType',
      'action',
      'type',
      'injuryType',
      'job',
      'name',
      'desc',
      'description',
    ]) || collectionName;
  const detailParts = [
    pickStr(sanitized, ['location', 'place', 'zone']),
    pickStr(sanitized, ['diagnosis', 'injuryNature', 'bodyPart', 'treatment']),
    pickStr(sanitized, ['qty', 'quantity']) ? `الكمية: ${String(sanitized.qty ?? sanitized.quantity)}` : '',
    pickStr(sanitized, ['notes', 'note', 'reason']),
  ].filter(Boolean);
  return {
    title: title.slice(0, 120),
    detail: detailParts.join(' · ').slice(0, 220),
    company,
    recordDate,
  };
}

/**
 * Fetches bounded, strictly-matched historical Worker 360 records from rmed-c2cbd/(default).
 * - Zero writes, zero listeners, zero automatic retries on RESOURCE_EXHAUSTED.
 * - Evaluates strict match (workerId > code > badgeNo > nationalId > AMBIGUOUS_NAME_ONLY).
 * - Sanitizes every document BEFORE memory caching or returning to React state.
 * - Never persists sensitive Worker 360 records to sessionStorage.
 */
export async function fetchWorker360LegacyHistory(
  worker: Worker360WorkerIdentity,
  options?: Worker360QueryOptions,
): Promise<Worker360Snapshot> {
  const sanitizeOpts = buildWorker360SanitizeOptions(options);
  const allowMedical = sanitizeOpts.allowMedical === true;
  const allowPii = sanitizeOpts.allowPii === true;
  const includeNationalIdLookup = options?.includeNationalIdLookup === true;
  const includeAmbiguousNameScan = options?.includeAmbiguousNameScan === true;
  const includePhase92EmptySources = options?.includePhase92EmptySources === true;
  const onlySet = options?.onlyCollections?.length
    ? new Set(options.onlyCollections)
    : null;

  const baseSnapshot: Worker360Snapshot = {
    workerCode: worker.code,
    workerName: worker.name,
    fetchedAt: new Date().toISOString(),
    readOnly: true,
    projectId: LEGACY_PROJECT_ID,
    databaseId: LEGACY_DATABASE_ID,
    medicalAllowed: allowMedical,
    piiAllowed: allowPii,
    verifiedRecords: [],
    reviewRecords: [],
    sourceResults: [],
    quotaTripped: isQuotaCircuitOpen(),
  };

  const selectedSources = WORKER_360_SOURCES.filter(
    (s) => !onlySet || onlySet.has(s.collection),
  );

  if (isQuotaCircuitOpen()) {
    baseSnapshot.sourceResults = selectedSources.map((s) => ({
      collection: s.collection,
      labelAr: s.labelAr,
      category: s.category,
      status: 'QUOTA_EXCEEDED',
      queriedFields: [],
      verifiedCount: 0,
      reviewCount: 0,
      fromCache: false,
      errorMessage: 'قاطع الحصة مفعّل (RESOURCE_EXHAUSTED) — تم إيقاف الطلب فوراً بدون إعادة محاولة.',
    }));
    return baseSnapshot;
  }

  const db = await getLegacyReadOnlyDb();
  if (!db) {
    baseSnapshot.sourceResults = selectedSources.map((s) => ({
      collection: s.collection,
      labelAr: s.labelAr,
      category: s.category,
      status: 'CONNECTION_ERROR',
      queriedFields: [],
      verifiedCount: 0,
      reviewCount: 0,
      fromCache: false,
      errorMessage: 'تعذّر تهيئة اتصال القراءة بقاعدة البيانات الأصلية rmed-c2cbd.',
    }));
    return baseSnapshot;
  }

  const trimmedCode = worker.code.trim();
  const trimmedNid = String(worker.nationalId || '').trim();
  const trimmedName = worker.name.trim();

  for (const source of selectedSources) {
    if (isQuotaCircuitOpen()) {
      baseSnapshot.quotaTripped = true;
      baseSnapshot.sourceResults.push({
        collection: source.collection,
        labelAr: source.labelAr,
        category: source.category,
        status: 'QUOTA_EXCEEDED',
        queriedFields: [],
        verifiedCount: 0,
        reviewCount: 0,
        fromCache: false,
        errorMessage: 'توقفت الاستعلامات المتبقية فور تفعيل قاطع الحصة (RESOURCE_EXHAUSTED).',
      });
      continue;
    }

    if (source.emptyInPhase92 && !includePhase92EmptySources) {
      baseSnapshot.sourceResults.push({
        collection: source.collection,
        labelAr: source.labelAr,
        category: source.category,
        status: 'SKIPPED_EMPTY_IN_PHASE92',
        queriedFields: [],
        verifiedCount: 0,
        reviewCount: 0,
        fromCache: false,
        errorMessage: 'تم تخطيها لتوفير الحصة (0 مستندات في فحص Phase 9.2).',
      });
      continue;
    }

    const querySpecs: Array<{ field: string; value: string; maxDocs: number }> = [];
    if (trimmedCode) {
      for (const field of source.queryCodeFields) {
        querySpecs.push({ field, value: trimmedCode, maxDocs: WORKER_360_ID_QUERY_LIMIT });
      }
    }
    if (includeNationalIdLookup && trimmedNid) {
      for (const field of source.nationalIdFields.slice(0, 2)) {
        if (!querySpecs.some((q) => q.field === field)) {
          querySpecs.push({ field, value: trimmedNid, maxDocs: WORKER_360_ID_QUERY_LIMIT });
        }
      }
    }
    if (includeAmbiguousNameScan && trimmedName.length > 3) {
      for (const field of source.nameFields.slice(0, 2)) {
        if (!querySpecs.some((q) => q.field === field)) {
          querySpecs.push({ field, value: trimmedName, maxDocs: WORKER_360_NAME_REVIEW_LIMIT });
        }
      }
    }

    if (querySpecs.length === 0) {
      baseSnapshot.sourceResults.push({
        collection: source.collection,
        labelAr: source.labelAr,
        category: source.category,
        status: source.lacksUniqueCodeInLegacy ? 'SKIPPED_NO_UNIQUE_KEY' : 'EMPTY_RESULT',
        queriedFields: [],
        verifiedCount: 0,
        reviewCount: 0,
        fromCache: false,
        errorMessage: source.lacksUniqueCodeInLegacy
          ? 'لا يحتوي على كود عامل فريد في أرشيف V2 — فعّل خيار فحص الأسماء الغامضة لمراجعته يدوياً.'
          : 'لا يوجد مفتاح ربط متاح لهذا العامل.',
      });
      continue;
    }

    const cacheKey = [
      'worker360',
      trimmedCode || trimmedNid || trimmedName,
      source.collection,
      allowMedical ? 'med1' : 'med0',
      allowPii ? 'pii1' : 'pii0',
      includeNationalIdLookup ? 'nid1' : 'nid0',
      includeAmbiguousNameScan ? 'name1' : 'name0',
    ].join(':');

    try {
      const cached = await cachedFetch<{
        verified: Worker360Record[];
        review: Worker360Record[];
        queriedFields: string[];
      }>(
        cacheKey,
        CACHE_TTL.WORKER_PROFILE_MS,
        async () => {
          const seenDocIds = new Set<string>();
          const verified: Worker360Record[] = [];
          const review: Worker360Record[] = [];
          const queriedFields: string[] = [];

          for (const spec of querySpecs) {
            if (isQuotaCircuitOpen()) {
              throw new Error('RESOURCE_EXHAUSTED: Quota circuit opened mid-query.');
            }
            queriedFields.push(spec.field);
            const snap = await getDocs(
              query(
                collection(db, source.collection),
                where(spec.field, '==', spec.value),
                limit(spec.maxDocs),
              ),
            );
            recordNetworkQuery(Math.max(1, snap.docs.length));

            for (const d of snap.docs) {
              if (seenDocIds.has(d.id)) continue;
              seenDocIds.add(d.id);
              const rawData = d.data() as Record<string, unknown>;
              // Strict matching runs in memory BEFORE sanitizing so nationalId equality
              // can be verified without ever returning an unmasked nationalId to the UI.
              const match = evaluateWorker360Match(worker, rawData, source);
              if (!match.isVerifiedMatch && !match.requiresManualReview) continue;

              // Immediately sanitize BEFORE storing in memory cache or returning.
              const sanitizedFields = sanitizeLegacyRecord(rawData, {
                allowMedical,
                allowPii,
              });
              const summary = extractSafeWorker360Summary(source.collection, sanitizedFields);

              const rec: Worker360Record = {
                uid: `${source.collection}:${d.id}`,
                docId: d.id,
                collection: source.collection,
                category: source.category,
                labelAr: source.labelAr,
                recordDate: summary.recordDate,
                title: summary.title,
                detail: summary.detail,
                company: summary.company,
                dataSource: `${LEGACY_PROJECT_ID}/${LEGACY_DATABASE_ID}/${source.collection}`,
                isMedical: source.isMedical,
                medicalRedacted: !allowMedical && source.isMedical,
                piiRedacted: !allowPii,
                match,
                sanitizedFields,
              };

              if (match.isVerifiedMatch) {
                verified.push(rec);
              } else {
                review.push(rec);
              }
            }
          }

          return { verified, review, queriedFields };
        },
        // Never persist Worker 360 records (potentially medical/PII) into sessionStorage.
        { forceRefresh: options?.forceRefresh, persistSession: false },
      );

      baseSnapshot.verifiedRecords.push(...cached.data.verified);
      baseSnapshot.reviewRecords.push(...cached.data.review);
      const srcRes: Worker360SourceResult = {
        collection: source.collection,
        labelAr: source.labelAr,
        category: source.category,
        status:
          cached.data.verified.length > 0 || cached.data.review.length > 0
            ? 'LOADED'
            : 'EMPTY_RESULT',
        queriedFields: cached.data.queriedFields,
        verifiedCount: cached.data.verified.length,
        reviewCount: cached.data.review.length,
        fromCache: cached.source === 'cache',
      };
      baseSnapshot.sourceResults.push(srcRes);
    } catch (err) {
      if (isQuotaError(err)) {
        tripQuotaCircuit(err instanceof Error ? err.message : String(err));
        baseSnapshot.quotaTripped = true;
      }
      const classified = classifyFirestoreError(err);
      const errStatus: Worker360SourceResult['status'] =
        classified.status === 'PERMISSION_DENIED' ||
        classified.status === 'QUOTA_EXCEEDED' ||
        classified.status === 'CONNECTION_ERROR'
          ? classified.status
          : 'QUERY_ERROR';
      baseSnapshot.sourceResults.push({
        collection: source.collection,
        labelAr: source.labelAr,
        category: source.category,
        status: errStatus,
        queriedFields: querySpecs.map((q) => q.field),
        verifiedCount: 0,
        reviewCount: 0,
        fromCache: false,
        errorMessage: classified.message,
      });
    }
  }

  baseSnapshot.verifiedRecords.sort((a, b) => (b.recordDate || '').localeCompare(a.recordDate || ''));
  baseSnapshot.reviewRecords.sort((a, b) => (b.recordDate || '').localeCompare(a.recordDate || ''));
  return baseSnapshot;
}

// =============================================================================
// Phase 9.3C — Historical Analytics COUNT Loader (Read-Only, Aggregate Only)
// Uses getCountFromServer() sequentially with immediate stop on RESOURCE_EXHAUSTED.
// ZERO individual documents read, ZERO PII/medical/password fields cached.
// =============================================================================

export interface FetchLegacyAnalyticsOptions {
  /** Base snapshot to preserve already-loaded entries when refreshing a single group/card. */
  existingSnapshot: LegacyAnalyticsSnapshot;
  /** Optional subset of collection names to refresh (saves quota). Defaults to all 18. */
  onlyCollections?: string[];
  /** Bypass 5-min TTL cache (still respects quota circuit breaker). */
  forceRefresh?: boolean;
  /** Live progress callback fired after each aggregation query settles. */
  onProgress?: (snapshot: LegacyAnalyticsSnapshot) => void;
}

function mapCountStatusToAnalytics(status: CollectionLoadStatus): LegacyAnalyticsEntryStatus {
  switch (status) {
    case 'LOADED':
      return 'LOADED';
    case 'EMPTY_COLLECTION':
    case 'NO_MATCHING_RECORDS':
      return 'EMPTY_COLLECTION';
    case 'PERMISSION_DENIED':
      return 'PERMISSION_DENIED';
    case 'QUOTA_EXCEEDED':
      return 'QUOTA_EXCEEDED';
    case 'CONNECTION_ERROR':
      return 'CONNECTION_ERROR';
    default:
      return 'QUERY_ERROR';
  }
}

export async function fetchLegacyAnalyticsCounts(
  options: FetchLegacyAnalyticsOptions,
): Promise<LegacyAnalyticsSnapshot> {
  const allowedSet = new Set(LEGACY_ANALYTICS_COLLECTIONS.map((c) => c.collection));
  const targets = options.onlyCollections?.length
    ? options.onlyCollections.filter((c) => allowedSet.has(c))
    : LEGACY_ANALYTICS_COLLECTIONS.map((c) => c.collection);

  const nextEntries: Record<string, LegacyAnalyticsEntry> = { ...options.existingSnapshot.entries };
  let quotaTripped = isQuotaCircuitOpen();
  const runStartedAt = new Date().toISOString();

  for (const col of targets) {
    const nowIso = new Date().toISOString();

    if (isQuotaCircuitOpen()) {
      quotaTripped = true;
      nextEntries[col] = {
        collection: col,
        status: 'QUOTA_EXCEEDED',
        count: nextEntries[col]?.count ?? null,
        source: nextEntries[col]?.count != null ? 'cache' : 'none',
        updatedAt: nowIso,
        errorMessage: 'تم إيقاف الاستعلامات فوراً لحماية الحصة (RESOURCE_EXHAUSTED). لا توجد إعادة محاولة تلقائية.',
      };
      // Stop remaining targets immediately — mark remaining ones halted without hitting network.
      const haltedSnapshot: LegacyAnalyticsSnapshot = {
        projectId: LEGACY_PROJECT_ID,
        databaseId: LEGACY_DATABASE_ID,
        readOnly: true,
        updatedAt: runStartedAt,
        entries: { ...nextEntries },
        quotaTripped: true,
      };
      saveCachedLegacyAnalyticsSnapshot(haltedSnapshot);
      options.onProgress?.(haltedSnapshot);
      break;
    }

    const res = await fetchLegacyCollectionCount(col, options.forceRefresh === true);
    const entryStatus = mapCountStatusToAnalytics(res.status);
    if (entryStatus === 'QUOTA_EXCEEDED') {
      quotaTripped = true;
    }
    nextEntries[col] = {
      collection: col,
      status: entryStatus,
      count: typeof res.count === 'number' ? res.count : null,
      source: typeof res.count === 'number' ? (res.source ?? 'network') : 'none',
      updatedAt: nowIso,
      errorMessage: res.errorMessage,
    };

    const progressSnapshot: LegacyAnalyticsSnapshot = {
      projectId: LEGACY_PROJECT_ID,
      databaseId: LEGACY_DATABASE_ID,
      readOnly: true,
      updatedAt: nowIso,
      entries: { ...nextEntries },
      quotaTripped,
    };
    saveCachedLegacyAnalyticsSnapshot(progressSnapshot);
    options.onProgress?.(progressSnapshot);

    if (quotaTripped) {
      break;
    }
  }

  const finalSnapshot: LegacyAnalyticsSnapshot = {
    projectId: LEGACY_PROJECT_ID,
    databaseId: LEGACY_DATABASE_ID,
    readOnly: true,
    updatedAt: new Date().toISOString(),
    entries: { ...nextEntries },
    quotaTripped,
  };
  saveCachedLegacyAnalyticsSnapshot(finalSnapshot);
  return finalSnapshot;
}

// =============================================================================
// Migration Source Reader (Strictly READ-ONLY from rmed-c2cbd/(default))
// Strips ALL password/secret/token keys recursively BEFORE returning documents
// so plaintext credentials never leave legacyFirebase.ts.
// =============================================================================

const MIGRATION_FORBIDDEN_KEY_PATTERN = /^(pass|password|pwd|passWord|userPass|secret|token|apiKey|privateKey)$|password|passwd|secret/i;

function isMigrationPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function stripSecretsDeepValue(
  value: unknown,
  counter: { stripped: number },
  depth: number,
): unknown {
  if (depth >= 8) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripSecretsDeepValue(item, counter, depth + 1));
  }
  if (isMigrationPlainObject(value)) {
    return stripSecretsDeepObject(value, counter, depth + 1);
  }
  return value;
}

function stripSecretsDeepObject(
  raw: Record<string, unknown>,
  counter: { stripped: number },
  depth: number,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (FORBIDDEN_CREDENTIAL_KEYS.has(k) || MIGRATION_FORBIDDEN_KEY_PATTERN.test(k)) {
      if (v !== undefined && v !== null && String(v) !== '') {
        counter.stripped += 1;
      }
      continue;
    }
    out[k] = stripSecretsDeepValue(v, counter, depth);
  }
  return out;
}

/**
 * Removes ALL forbidden credential/password/secret keys recursively (omits the keys
 * completely — never writes even placeholder password keys to V3 Firestore!).
 */
export function stripForbiddenSecretsForMigration(
  raw: Record<string, unknown>,
): { cleaned: Record<string, unknown>; strippedCount: number } {
  const counter = { stripped: 0 };
  const cleaned = stripSecretsDeepObject(raw, counter, 0);
  return { cleaned, strippedCount: counter.stripped };
}

export interface LegacyMigrationChunkDoc {
  docId: string;
  cleanedData: Record<string, unknown>;
  strippedSecretCount: number;
}

export interface LegacyMigrationChunkResult {
  collection: string;
  status: CollectionLoadStatus;
  docs: LegacyMigrationChunkDoc[];
  hasMore: boolean;
  lastCursor: QueryDocumentSnapshot | null;
  errorMessage?: string;
}

/**
 * Cursor-paginated strictly read-only chunk reader for copying historical collections
 * from rmed-c2cbd/(default) to the new V3 database. Stops immediately on RESOURCE_EXHAUSTED.
 */
export async function readLegacyCollectionChunkForMigration(
  collectionName: string,
  pageSize = 50,
  cursor?: QueryDocumentSnapshot | null,
): Promise<LegacyMigrationChunkResult> {
  if (isQuotaCircuitOpen()) {
    return {
      collection: collectionName,
      status: 'QUOTA_EXCEEDED',
      docs: [],
      hasMore: false,
      lastCursor: null,
      errorMessage: 'تم إيقاف القراءة من rmed-c2cbd فوراً لحماية الحصة (RESOURCE_EXHAUSTED).',
    };
  }
  const db = await getLegacyReadOnlyDb();
  if (!db) {
    return {
      collection: collectionName,
      status: 'CONNECTION_ERROR',
      docs: [],
      hasMore: false,
      lastCursor: null,
      errorMessage: 'تعذّر تهيئة اتصال القراءة بالمشروع القديم rmed-c2cbd.',
    };
  }

  const safeSize = Math.max(1, Math.min(100, pageSize));
  try {
    const constraints = cursor
      ? [orderBy(documentId()), startAfter(cursor), limit(safeSize + 1)]
      : [orderBy(documentId()), limit(safeSize + 1)];
    const snap = await getDocs(query(collection(db, collectionName), ...constraints));
    recordNetworkQuery(Math.max(1, snap.docs.length));

    if (snap.docs.length === 0) {
      return {
        collection: collectionName,
        status: 'EMPTY_COLLECTION',
        docs: [],
        hasMore: false,
        lastCursor: null,
      };
    }

    const hasMore = snap.docs.length > safeSize;
    const sliced = snap.docs.slice(0, safeSize);
    const docs: LegacyMigrationChunkDoc[] = sliced.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      const { cleaned, strippedCount } = stripForbiddenSecretsForMigration(raw);
      return {
        docId: d.id,
        cleanedData: cleaned,
        strippedSecretCount: strippedCount,
      };
    });

    return {
      collection: collectionName,
      status: 'LOADED',
      docs,
      hasMore,
      lastCursor: sliced.length ? sliced[sliced.length - 1] : null,
    };
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    const classified = classifyFirestoreError(err);
    return {
      collection: collectionName,
      status: classified.status,
      docs: [],
      hasMore: false,
      lastCursor: null,
      errorMessage: classified.message,
    };
  }
}

