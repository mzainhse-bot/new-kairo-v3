import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import type { RecordKind, WorkerStatus } from '../types';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { CODE_PATTERN, DATE_PATTERN, normalizeWorkerCode, safeHttpUrl } from './validation';
import { READ_ONLY_RECONNECTION_MODE } from './legacyFirebase';

export type ImportMode = 'auto' | 'workers' | 'training' | 'incident' | 'ppe';

export interface CleanedWorker {
  code: string;
  originalCode: string;
  name: string;
  nameEn: string;
  nationalId: string;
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
  source: string;
  fixes: string[];
}

export interface CleanedRecord {
  workerCode: string;
  workerName: string;
  kind: RecordKind;
  title: string;
  subtitle: string;
  location: string;
  quantity: number;
  date: string;
  notes: string;
  source: string;
}

export interface CleanupReport {
  workers: CleanedWorker[];
  records: CleanedRecord[];
  stats: {
    rawWorkersCount: number;
    rawRecordsCount: number;
    mergedDuplicates: number;
    codesNormalized: number;
    base64Stripped: number;
    datesRepaired: number;
    statusTranslated: number;
    unmatchedRecords: number;
    skippedInvalidWorkers: number;
  };
  warnings: string[];
}

const WORKER_KEYS = new Set(['workers', 'users', 'employees', 'induction']);
const TRAIN_KEYS = new Set(['train', 'trainings', 'training', 'weekly', 'minutes']);
const INC_KEYS = new Set(['accidents', 'near-miss', 'nearmiss', 'violations', 'employee-violations', 'incidents']);
const PPE_KEYS = new Set(['store-stock', 'ppe', 'store', 'stock']);

const STATUS_MAP: Record<string, WorkerStatus> = {
  نشط: 'Active',
  active: 'Active',
  شغال: 'Active',
  مستمر: 'Active',
  استقال: 'Resigned',
  استقالة: 'Resigned',
  resigned: 'Resigned',
  استبعاد: 'Excluded',
  مفصول: 'Excluded',
  excluded: 'Excluded',
  inactive: 'Excluded',
};

function pick(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') {
      return obj[k];
    }
  }
  // Case-insensitive fallback
  const lowerEntries = Object.keys(obj);
  for (const k of keys) {
    const foundKey = lowerEntries.find((ek) => ek.toLowerCase() === k.toLowerCase());
    if (foundKey && obj[foundKey] !== undefined && obj[foundKey] !== null && String(obj[foundKey]).trim() !== '') {
      return obj[foundKey];
    }
  }
  return '';
}

function asStr(v: unknown, maxLen: number): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function cleanLegacyCode(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  // Normalize patterns like "rm 9751", "rm-9751", "9751"
  const compact = s.toUpperCase().replace(/^RM[\s\-_]*/i, '').replace(/\s+/g, '');
  if (/^\d{2,}$/.test(compact)) {
    return normalizeWorkerCode(`RM-${compact}`);
  }
  return normalizeWorkerCode(s);
}

function cleanLegacyDate(raw: unknown): { value: string; repaired: boolean } {
  if (!raw) return { value: '', repaired: false };
  if (typeof raw === 'object' && raw !== null) {
    const rec = raw as { seconds?: number; _seconds?: number; toDate?: () => Date };
    if (typeof rec.toDate === 'function') {
      try {
        return { value: rec.toDate().toISOString().slice(0, 10), repaired: true };
      } catch {
        return { value: '', repaired: true };
      }
    }
    const secs = typeof rec.seconds === 'number' ? rec.seconds : rec._seconds;
    if (typeof secs === 'number') {
      return { value: new Date(secs * 1000).toISOString().slice(0, 10), repaired: true };
    }
  }
  const s = String(raw).trim();
  if (DATE_PATTERN.test(s)) return { value: s, repaired: false };

  // Handle YYYY/MM/DD or ISO with time
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return {
      value: `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`,
      repaired: true,
    };
  }
  // Handle DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    return {
      value: `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`,
      repaired: true,
    };
  }
  return { value: '', repaired: Boolean(s) };
}

function cleanMatchKey(raw: string): string {
  return String(raw || '').trim().toLowerCase().replace(/^rm[\s\-_]*/i, '').replace(/[\s\-_]/g, '');
}

/**
 * RFC-4180 compliant CSV parser handling quoted commas and BOM.
 */
export function parseCsvToObjects(csvText: string): Record<string, unknown>[] {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  const nonEmptyRows = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (nonEmptyRows.length < 2) return [];

  const headers = nonEmptyRows[0].map((h) => h.trim());
  return nonEmptyRows.slice(1).map((r) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = (r[idx] ?? '').trim();
    });
    return obj;
  });
}

function normalizeRecordKindFromKey(key: string): RecordKind | null {
  const k = key.toLowerCase();
  if (TRAIN_KEYS.has(k)) return 'training';
  if (INC_KEYS.has(k)) return 'incident';
  if (PPE_KEYS.has(k)) return 'ppe';
  return null;
}

export function analyzeLegacyPayload(
  rawText: string,
  mode: ImportMode,
  existingWorkerCodes: Array<{ code: string; name: string; nationalId?: string }>,
): CleanupReport {
  const stats = {
    rawWorkersCount: 0,
    rawRecordsCount: 0,
    mergedDuplicates: 0,
    codesNormalized: 0,
    base64Stripped: 0,
    datesRepaired: 0,
    statusTranslated: 0,
    unmatchedRecords: 0,
    skippedInvalidWorkers: 0,
  };
  const warnings: string[] = [];

  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('المحتوى فارغ. ارفع ملف JSON/CSV أو الصق البيانات أولاً.');
  }

  const rawWorkers: Array<{ doc: Record<string, unknown>; source: string }> = [];
  const rawRecords: Array<{ doc: Record<string, unknown>; kind: RecordKind; source: string }> = [];

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('صيغة JSON غير صحيحة. تأكد من سلامة الأقواس وعلامات التنصيص.');
    }

    if (Array.isArray(parsed)) {
      const targetKind = mode === 'auto' ? 'workers' : mode;
      parsed.forEach((item) => {
        if (!item || typeof item !== 'object') return;
        const rec = item as Record<string, unknown>;
        if (targetKind === 'workers') {
          rawWorkers.push({ doc: rec, source: 'json-array' });
        } else {
          rawRecords.push({ doc: rec, kind: targetKind, source: 'json-array' });
        }
      });
    } else if (parsed && typeof parsed === 'object') {
      const root = parsed as Record<string, unknown>;
      Object.entries(root).forEach(([key, val]) => {
        const lowerKey = key.toLowerCase();
        const items: Record<string, unknown>[] = Array.isArray(val)
          ? val.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          : val && typeof val === 'object'
            ? Object.entries(val as Record<string, unknown>)
                .filter(([, v]) => Boolean(v && typeof v === 'object'))
                .map(([docId, v]) => ({ id: docId, ...(v as Record<string, unknown>) }))
            : [];

        if (WORKER_KEYS.has(lowerKey)) {
          items.forEach((doc) => rawWorkers.push({ doc, source: key }));
        } else {
          const detectedKind = normalizeRecordKindFromKey(lowerKey);
          if (detectedKind) {
            items.forEach((doc) => rawRecords.push({ doc, kind: detectedKind, source: key }));
          }
        }
      });
    }
  } else {
    const csvRows = parseCsvToObjects(trimmed);
    if (csvRows.length === 0) {
      throw new Error('لم يتم العثور على صفوف صالحة داخل ملف CSV.');
    }
    const targetKind = mode === 'auto' ? 'workers' : mode;
    csvRows.forEach((doc) => {
      if (targetKind === 'workers') {
        rawWorkers.push({ doc, source: 'csv' });
      } else {
        rawRecords.push({ doc, kind: targetKind, source: 'csv' });
      }
    });
  }

  stats.rawWorkersCount = rawWorkers.length;
  stats.rawRecordsCount = rawRecords.length;

  // 1) Clean & deduplicate workers
  const workerMap = new Map<string, CleanedWorker>();
  let autoGenSeq = 1;

  for (const { doc: raw, source } of rawWorkers) {
    const fixes: string[] = [];
    const name = asStr(pick(raw, ['name', 'fullName', 'employeeName', 'workerName', 'Name']), 120);
    const rawCode = pick(raw, ['code', 'employeeCode', 'empCode', 'workerCode', 'employeeId', 'userCode', 'id', 'ID']);
    const originalCode = asStr(rawCode, 60);
    let code = cleanLegacyCode(rawCode);

    if (!name || name.length < 2) {
      stats.skippedInvalidWorkers++;
      warnings.push(`تم تخطي صف بدون اسم صالح (المصدر: ${source}, الكود: ${originalCode || 'فارغ'}).`);
      continue;
    }

    if (!code || !CODE_PATTERN.test(code)) {
      const natDigits = asStr(pick(raw, ['nationalId', 'nid', 'idNumber', 'NationalID', 'national_number']), 30).replace(/\D/g, '');
      code = natDigits.length >= 4 ? `RM-${natDigits.slice(-6)}` : `RM-IMP${String(autoGenSeq++).padStart(3, '0')}`;
      fixes.push('توليد كود موحد');
      stats.codesNormalized++;
    } else if (originalCode !== code) {
      fixes.push('توحيد الكود');
      stats.codesNormalized++;
    }

    const rawStatus = asStr(pick(raw, ['status', 'state', 'Status']), 40);
    const mappedStatus: WorkerStatus = STATUS_MAP[rawStatus.toLowerCase()] || STATUS_MAP[rawStatus] || 'Active';
    if (rawStatus && rawStatus !== mappedStatus) {
      stats.statusTranslated++;
      fixes.push('توحيد الحالة');
    }

    const hireParsed = cleanLegacyDate(pick(raw, ['hireDate', 'hire', 'startDate', 'date', 'joinDate', 'createdAt']));
    if (hireParsed.repaired) {
      stats.datesRepaired++;
      fixes.push('إصلاح التاريخ');
    }

    const rawImg = asStr(pick(raw, ['photoUrl', 'img', 'photo', 'image', 'avatar', 'Photo']), 500000);
    let photoUrl = '';
    if (rawImg) {
      if (/^data:image\//i.test(rawImg)) {
        stats.base64Stripped++;
        fixes.push('إزالة صورة Base64 لتوفير الكوتة');
      } else {
        photoUrl = safeHttpUrl(rawImg);
      }
    }

    const notes = asStr(pick(raw, ['notes', 'note', 'remarks', 'Notes']), 1000);
    const candidate: CleanedWorker = {
      code,
      originalCode,
      name,
      nameEn: asStr(pick(raw, ['nameEn', 'fullNameEn', 'englishName']), 120),
      nationalId: asStr(pick(raw, ['nationalId', 'nid', 'idNumber', 'NationalID', 'national_number']), 30),
      job: asStr(pick(raw, ['job', 'profession', 'position', 'Job', 'jobTitle']), 80) || 'عامل',
      company: asStr(pick(raw, ['company', 'companyName', 'contractor', 'Company']), 100),
      hireDate: hireParsed.value,
      health: asStr(pick(raw, ['health', 'healthStatus', 'medical', 'Health']), 60),
      phone: asStr(pick(raw, ['phone', 'phoneNumber', 'mobile', 'Phone']), 30),
      emergency: asStr(pick(raw, ['emergency', 'emergencyNumber', 'emergencyPhone', 'Emergency']), 30),
      kin: asStr(pick(raw, ['kin', 'relationship', 'relation', 'Relation']), 40),
      status: mappedStatus,
      notes,
      isRehab: Boolean(raw.isRehab) || /rehabilitation|إعادة تأهيل/i.test(notes),
      photoUrl,
      source,
      fixes,
    };

    const existing = workerMap.get(code);
    if (existing) {
      stats.mergedDuplicates++;
      // Merge non-empty fields into the existing record
      workerMap.set(code, {
        ...existing,
        name: existing.name || candidate.name,
        nameEn: existing.nameEn || candidate.nameEn,
        nationalId: existing.nationalId || candidate.nationalId,
        job: existing.job !== 'عامل' ? existing.job : candidate.job,
        company: existing.company || candidate.company,
        hireDate: existing.hireDate || candidate.hireDate,
        health: existing.health || candidate.health,
        phone: existing.phone || candidate.phone,
        emergency: existing.emergency || candidate.emergency,
        kin: existing.kin || candidate.kin,
        notes: existing.notes || candidate.notes,
        isRehab: existing.isRehab || candidate.isRehab,
        photoUrl: existing.photoUrl || candidate.photoUrl,
        fixes: Array.from(new Set([...existing.fixes, ...candidate.fixes, 'دمج سجل مكرر'])),
      });
    } else {
      workerMap.set(code, candidate);
    }
  }

  const cleanedWorkers = Array.from(workerMap.values());

  // Build lookup index combining imported + existing workers for accurate record linking
  const lookupList = [
    ...cleanedWorkers.map((w) => ({ code: w.code, name: w.name, nationalId: w.nationalId })),
    ...existingWorkerCodes,
  ];

  const findMatchedWorker = (doc: Record<string, unknown>): { code: string; name: string } | null => {
    const recCode = cleanMatchKey(asStr(pick(doc, ['workerCode', 'employeeCode', 'empCode', 'code', 'employeeId']), 60));
    const recNat = asStr(pick(doc, ['nationalId', 'nid', 'idNumber', 'NationalID']), 30);
    const recName = asStr(pick(doc, ['workerName', 'employeeName', 'fullName', 'name']), 120).toLowerCase();

    if (recCode.length >= 3) {
      const hit = lookupList.find((w) => cleanMatchKey(w.code) === recCode);
      if (hit) return { code: hit.code, name: hit.name };
    }
    if (recNat.length >= 6) {
      const hit = lookupList.find((w) => w.nationalId && w.nationalId.trim() === recNat);
      if (hit) return { code: hit.code, name: hit.name };
    }
    if (recName.length >= 6) {
      const hit = lookupList.find((w) => w.name.trim().toLowerCase() === recName);
      if (hit) return { code: hit.code, name: hit.name };
    }
    return null;
  };

  // 2) Clean, link & deduplicate records
  const seenRecords = new Set<string>();
  const cleanedRecords: CleanedRecord[] = [];

  for (const { doc: raw, kind, source } of rawRecords) {
    const matched = findMatchedWorker(raw);
    if (!matched) {
      stats.unmatchedRecords++;
      const hint = asStr(pick(raw, ['workerCode', 'employeeCode', 'workerName', 'name', 'title']), 80);
      warnings.push(`سجل (${source}) لم يُطابق أي عامل: ${hint || 'بدون معرّف'}`);
      continue;
    }

    const title = asStr(
      pick(raw, ['title', 'topic', 'course', 'item', 'itemName', 'ppe', 'type', 'description', 'name']),
      160,
    ) || (kind === 'training' ? 'تدريب سلامة' : kind === 'ppe' ? 'مهمات وقاية PPE' : 'حادث / مخالفة');

    const dateParsed = cleanLegacyDate(pick(raw, ['date', 'createdAt']));
    if (dateParsed.repaired) stats.datesRepaired++;

    const qtyNum = Number(pick(raw, ['quantity', 'qty', 'count']));
    const quantity = Number.isInteger(qtyNum) && qtyNum >= 0 && qtyNum <= 10000 ? qtyNum : 1;

    const dedupeKey = `${matched.code}|${kind}|${title.toLowerCase()}|${dateParsed.value}`;
    if (seenRecords.has(dedupeKey)) {
      stats.mergedDuplicates++;
      continue;
    }
    seenRecords.add(dedupeKey);

    cleanedRecords.push({
      workerCode: matched.code,
      workerName: matched.name,
      kind,
      title,
      subtitle: asStr(pick(raw, ['subtitle', 'category', 'type', 'course']), 200),
      location: asStr(pick(raw, ['location', 'site', 'store']), 120),
      quantity,
      date: dateParsed.value,
      notes: asStr(pick(raw, ['notes', 'details', 'description', 'remarks']), 1000),
      source,
    });
  }

  return { workers: cleanedWorkers, records: cleanedRecords, stats, warnings };
}

export async function commitLegacyImport(
  report: CleanupReport,
  onProgress?: (done: number, total: number) => void,
): Promise<{ workersWritten: number; recordsWritten: number }> {
  if (READ_ONLY_RECONNECTION_MODE) {
    throw new Error(
      'وضع القراءة فقط مفعّل أثناء إعادة ربط البيانات التاريخية. تم تعطيل عمليات الاستيراد والكتابة على قاعدة البيانات.',
    );
  }
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('يجب تسجيل الدخول بحساب مشرف أولاً.');

  const totalOps = report.workers.length + report.records.length;
  let doneOps = 0;

  // Count how many records belong to each imported worker so counters start accurate
  const countsByCode = new Map<string, { training: number; incident: number; ppe: number }>();
  for (const r of report.records) {
    const entry = countsByCode.get(r.workerCode) || { training: 0, incident: 0, ppe: 0 };
    entry[r.kind]++;
    countsByCode.set(r.workerCode, entry);
  }

  // Write workers + publicCards in safe batches (max 40 workers = 80 writes per batch)
  const workerChunkSize = 40;
  for (let i = 0; i < report.workers.length; i += workerChunkSize) {
    const chunk = report.workers.slice(i, i + workerChunkSize);
    const batch = writeBatch(db);
    const now = serverTimestamp();

    for (const w of chunk) {
      const publicData = {
        code: w.code,
        name: w.name,
        nameEn: w.nameEn,
        job: w.job,
        company: w.company,
        hireDate: w.hireDate,
        status: w.status,
        isRehab: w.isRehab,
        photoUrl: w.photoUrl,
        trainingCount: 0,
        incidentCount: 0,
        ppeCount: 0,
        updatedAt: now,
      };
      batch.set(doc(db, 'workers', w.code), {
        ...publicData,
        nationalId: w.nationalId,
        health: w.health,
        phone: w.phone,
        emergency: w.emergency,
        kin: w.kin,
        notes: w.notes,
        createdBy: uid,
        createdAt: now,
      });
      batch.set(doc(db, 'publicCards', w.code), publicData);
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'workers');
    }
    doneOps += chunk.length;
    onProgress?.(doneOps, totalOps);
  }

  // Write records + publicCards/{code}/records in safe batches (max 40 records = 80 writes per batch)
  const recordChunkSize = 40;
  for (let i = 0; i < report.records.length; i += recordChunkSize) {
    const chunk = report.records.slice(i, i + recordChunkSize);
    const batch = writeBatch(db);
    const now = serverTimestamp();

    for (const r of chunk) {
      const recId = `imp-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const publicRec = {
        workerCode: r.workerCode,
        kind: r.kind,
        title: r.title,
        subtitle: r.subtitle,
        location: r.location,
        quantity: r.quantity,
        date: r.date,
        notes: r.notes,
        createdBy: uid,
        createdAt: now,
      };
      batch.set(doc(db, 'records', recId), {
        ...publicRec,
        workerName: r.workerName,
      });
      batch.set(doc(db, 'publicCards', r.workerCode, 'records', recId), publicRec);
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'records');
    }
    doneOps += chunk.length;
    onProgress?.(doneOps, totalOps);
  }

  // Sync final record counters on workers + publicCards in one batch pass
  const counterEntries = Array.from(countsByCode.entries());
  for (let i = 0; i < counterEntries.length; i += 40) {
    const chunk = counterEntries.slice(i, i + 40);
    const batch = writeBatch(db);
    const now = serverTimestamp();
    for (const [code, cnt] of chunk) {
      const patch = {
        trainingCount: cnt.training,
        incidentCount: cnt.incident,
        ppeCount: cnt.ppe,
        updatedAt: now,
      };
      batch.update(doc(db, 'workers', code), patch);
      batch.update(doc(db, 'publicCards', code), patch);
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'workers');
    }
  }

  return {
    workersWritten: report.workers.length,
    recordsWritten: report.records.length,
  };
}

export function buildCsvTemplate(): string {
  const header = 'code,name,nameEn,nationalId,job,company,hireDate,health,phone,emergency,kin,status,notes';
  const row = 'RM-9801,أحمد محمد علي,Ahmed Mohamed Ali,29001011234567,كهربائي,RMED Contracting,2026-01-15,سليم,01000000001,01000000002,أخ,نشط,';
  return `\uFEFF${header}\n${row}\n`;
}
