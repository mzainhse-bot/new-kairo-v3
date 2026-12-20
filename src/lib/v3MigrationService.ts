/**
 * Safe Historical Migration Service (Path A):
 *   SOURCE (STRICTLY READ-ONLY): rmed-c2cbd / (default) via legacyFirebase.ts
 *   TARGET (ADMIN-ONLY, IDEMPOTENT): gen-lang-client-0048081749 / ai-studio-9d49bd83-995b-47ff-bdb0-92b5f81e8879
 *     Path: migratedLegacy/{collectionName}/docs/{originalDocId}
 *
 * SECURITY GUARANTEES:
 *   - Legacy rmed-c2cbd is NEVER written to or deleted from.
 *   - Preserves EXACT original Document IDs & collection names without colliding with live V3 collections.
 *   - `users` collection strips ALL plaintext passwords and keeps ONLY non-sensitive identity metadata
 *     with `effectiveRoleUntilApproved: 'VISITOR'`.
 *   - Idempotent: checks existing target doc IDs in V3 before committing each batch so re-running never duplicates.
 *   - Stops immediately on RESOURCE_EXHAUSTED with zero automatic retries.
 */

import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  serverTimestamp,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  LEGACY_DATABASE_ID,
  LEGACY_PROJECT_ID,
  fetchLegacyCollectionCount,
  readLegacyCollectionChunkForMigration,
  stripForbiddenSecretsForMigration,
} from './legacyFirebase';
import { buildSafeAccountMappingEntry, type LegacyAccountMappingPlan } from './authMapping';
import { isQuotaCircuitOpen } from './readOptimizer';

export const V3_MIGRATED_ROOT = 'migratedLegacy';

export interface MigrationCollectionDef {
  collection: string;
  labelAr: string;
  category: 'core' | 'safety' | 'equipment' | 'transactions' | 'users_safe';
  sensitive?: boolean;
  noteAr?: string;
}

/**
 * Exact 20 collections requested for Path A migration from rmed-c2cbd -> V3.
 */
export const MIGRATION_COLLECTIONS: MigrationCollectionDef[] = [
  // Core Workforce & Permits
  { collection: 'workers', labelAr: 'العمال (Workers)', category: 'core' },
  { collection: 'employeeFileExtras', labelAr: 'ملفات العاملين الإضافية', category: 'core' },
  { collection: 'induction', labelAr: 'التعريف بالموقع (Induction)', category: 'core' },
  { collection: 'train', labelAr: 'التدريبات (Training)', category: 'core' },
  { collection: 'permits', labelAr: 'تصاريح العمل (Permits)', category: 'core' },

  // Violations & Safety
  { collection: 'employeeViolations', labelAr: 'مخالفات العاملين', category: 'safety' },
  { collection: 'violations', labelAr: 'مخالفات المقاولين', category: 'safety' },
  { collection: 'ncr', labelAr: 'عدم المطابقة (NCR)', category: 'safety' },
  { collection: 'observations', labelAr: 'ملاحظات السلامة', category: 'safety' },
  { collection: 'nearMiss', labelAr: 'شبه الحوادث (Near Miss)', category: 'safety' },

  // Equipment & Inspections
  { collection: 'powerTools', labelAr: 'العدد الكهربائية', category: 'equipment' },
  { collection: 'electricPanels', labelAr: 'لوحات الكهرباء', category: 'equipment' },
  { collection: 'fireExtinguishers', labelAr: 'طفايات الحريق', category: 'equipment' },
  { collection: 'liftingEquipment', labelAr: 'معدات الرفع', category: 'equipment' },
  { collection: 'heavyEquipment', labelAr: 'المعدات الثقيلة', category: 'equipment' },
  { collection: 'vehicles', labelAr: 'المركبات', category: 'equipment' },
  { collection: 'scaffolds', labelAr: 'السقالات', category: 'equipment' },

  // Transactions
  { collection: 'storeTransactions', labelAr: 'معاملات المخزن (PPE)', category: 'transactions' },
  {
    collection: 'clinicTransactions',
    labelAr: 'معاملات العيادة',
    category: 'transactions',
    sensitive: true,
    noteAr: 'سجلات طبية — تُحفظ في V3 بصلاحية Admin فقط مع منع القراءة العامة.',
  },

  // Users (Strict password-free projection ONLY)
  {
    collection: 'users',
    labelAr: 'المستخدمون (بدون كلمات مرور)',
    category: 'users_safe',
    sensitive: true,
    noteAr: 'يُنسخ الاسم والبريد والدور فقط — تُحذف كل حقول password نهائياً ولا تُنقل أبداً.',
  },
];

export interface DryRunCollectionRow {
  collection: string;
  labelAr: string;
  category: MigrationCollectionDef['category'];
  legacyCount: number | null;
  v3ExistingCount: number | null;
  status: 'READY' | 'EMPTY' | 'QUOTA_EXCEEDED' | 'PERMISSION_DENIED' | 'ERROR';
  errorMessage?: string;
}

export interface DryRunSummary {
  checkedAt: string;
  rows: DryRunCollectionRow[];
  totalLegacyDocs: number;
  totalV3ExistingDocs: number;
  quotaTripped: boolean;
}

/**
 * Pure Dry-Run preview: reads COUNT only from rmed-c2cbd and V3 target.
 * ZERO document writes.
 */
export async function runDryRunMigrationPreview(
  selectedCollections?: string[],
  onProgress?: (rows: DryRunCollectionRow[]) => void,
): Promise<DryRunSummary> {
  const filterSet = selectedCollections?.length ? new Set(selectedCollections) : null;
  const targets = MIGRATION_COLLECTIONS.filter((c) => !filterSet || filterSet.has(c.collection));
  const rows: DryRunCollectionRow[] = [];
  let totalLegacyDocs = 0;
  let totalV3ExistingDocs = 0;
  let quotaTripped = isQuotaCircuitOpen();

  for (const def of targets) {
    if (isQuotaCircuitOpen()) {
      quotaTripped = true;
      rows.push({
        collection: def.collection,
        labelAr: def.labelAr,
        category: def.category,
        legacyCount: null,
        v3ExistingCount: null,
        status: 'QUOTA_EXCEEDED',
        errorMessage: 'قاطع الحصة مفعّل على rmed-c2cbd — تم إيقاف المعاينة فوراً.',
      });
      onProgress?.([...rows]);
      continue;
    }

    const legRes = await fetchLegacyCollectionCount(def.collection, true);
    if (legRes.status === 'QUOTA_EXCEEDED') {
      quotaTripped = true;
      rows.push({
        collection: def.collection,
        labelAr: def.labelAr,
        category: def.category,
        legacyCount: null,
        v3ExistingCount: null,
        status: 'QUOTA_EXCEEDED',
        errorMessage: legRes.errorMessage,
      });
      onProgress?.([...rows]);
      continue;
    }

    let v3Count: number | null = null;
    try {
      const targetCol = collection(db, V3_MIGRATED_ROOT, def.collection, 'docs');
      const v3Snap = await getCountFromServer(targetCol);
      v3Count = v3Snap.data().count;
    } catch {
      v3Count = null;
    }

    const legacyCount = typeof legRes.count === 'number' ? legRes.count : null;
    if (legacyCount !== null) totalLegacyDocs += legacyCount;
    if (v3Count !== null) totalV3ExistingDocs += v3Count;

    const status: DryRunCollectionRow['status'] =
      legRes.status === 'PERMISSION_DENIED'
        ? 'PERMISSION_DENIED'
        : legRes.status === 'LOADED'
          ? 'READY'
          : legRes.status === 'EMPTY_COLLECTION'
            ? 'EMPTY'
            : 'ERROR';

    rows.push({
      collection: def.collection,
      labelAr: def.labelAr,
      category: def.category,
      legacyCount,
      v3ExistingCount: v3Count,
      status,
      errorMessage: legRes.errorMessage,
    });
    onProgress?.([...rows]);
  }

  return {
    checkedAt: new Date().toISOString(),
    rows,
    totalLegacyDocs,
    totalV3ExistingDocs,
    quotaTripped,
  };
}

/**
 * Pure helper to build a strictly safe, password-free `users` document for V3.
 * Matches `/firestore.rules` `isValidMigratedUserDoc()` exactly.
 */
export function buildSafeMigratedUserPayload(
  legacyDocId: string,
  cleanedData: Record<string, unknown>,
  strippedSecretCount: number,
  adminUid: string,
): { payload: Record<string, unknown>; mapping: LegacyAccountMappingPlan } {
  const mapping = buildSafeAccountMappingEntry('users', legacyDocId, cleanedData);
  const totalStripped = strippedSecretCount + mapping.strippedPasswordFieldCount;
  const payload: Record<string, unknown> = {
    _legacyDocId: legacyDocId,
    _sourceProject: LEGACY_PROJECT_ID,
    _sourceDatabase: LEGACY_DATABASE_ID,
    _migratedBy: adminUid,
    _migratedAt: serverTimestamp(),
    displayName: (mapping.displayName || mapping.emailNormalized || legacyDocId).slice(0, 160),
    email: mapping.emailNormalized.slice(0, 160),
    company: mapping.company.slice(0, 160),
    status: String(cleanedData.status || 'pending').slice(0, 40),
    legacyRole: mapping.legacyDeclaredRole.slice(0, 60),
    mappedTargetRole: mapping.mappedTargetRole,
    effectiveRoleUntilApproved: 'VISITOR',
    strippedPasswordFieldCount: totalStripped,
    onboardingStatus: mapping.emailNormalized
      ? 'NEEDS_GOOGLE_OR_PASSWORD_RESET'
      : 'MISSING_EMAIL_BLOCKED',
  };
  return { payload, mapping };
}

/**
 * Prevents Firestore 1 MiB document size rejection from oversized inline base64 strings
 * while keeping normal photos/fields intact.
 */
function guardOversizedInlineImages(
  data: Record<string, unknown>,
  maxStringChars = 300_000,
): { safeData: Record<string, unknown>; trimmedFields: number } {
  let trimmedFields = 0;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (typeof v === 'string' && v.startsWith('data:image/') && v.length > maxStringChars) {
      out[k] = `[OVERSIZED_BASE64_OMITTED:${v.length}]`;
      trimmedFields += 1;
    } else {
      out[k] = v;
    }
  }
  return { safeData: out, trimmedFields };
}

export interface MigrationCollectionResult {
  collection: string;
  labelAr: string;
  readFromLegacy: number;
  writtenToV3: number;
  skippedExisting: number;
  strippedSecretFields: number;
  trimmedLargeImages: number;
  status: 'DONE' | 'EMPTY' | 'QUOTA_EXCEEDED' | 'ERROR';
  errorMessage?: string;
}

export interface MigrationRunResult {
  startedAt: string;
  finishedAt: string;
  results: MigrationCollectionResult[];
  totalWritten: number;
  totalSkippedExisting: number;
  totalStrippedSecrets: number;
  safeUserMappings: LegacyAccountMappingPlan[];
  quotaTripped: boolean;
}

const VALID_DOC_ID_RE = /^[a-zA-Z0-9_:\-\.]{1,128}$/;
const MIGRATION_PAGE_SIZE = 50;
const WRITE_BATCH_SIZE = 25;

/**
 * Runs an idempotent, batched migration from rmed-c2cbd (READ-ONLY) -> V3 `migratedLegacy/{col}/docs/{docId}`.
 * - Skips any document ID that already exists in V3 so re-running never duplicates or overwrites.
 * - Preserves exact original Document IDs.
 * - Strips ALL password/secret keys recursively (defense-in-depth on both reader & writer).
 * - Immediately stops on RESOURCE_EXHAUSTED with zero auto-retries.
 */
export async function runBatchedMigrationToV3(
  selectedCollections: string[],
  options?: {
    onProgress?: (current: MigrationCollectionResult, completed: MigrationCollectionResult[]) => void;
    shouldStop?: () => boolean;
  },
): Promise<MigrationRunResult> {
  const adminUid = auth.currentUser?.uid;
  if (!adminUid || auth.currentUser?.emailVerified !== true) {
    throw new Error('يجب تسجيل الدخول بحساب مدير (ADMIN) موثّق لتشغيل الترحيل إلى V3.');
  }

  const startedAt = new Date().toISOString();
  const filterSet = new Set(selectedCollections);
  const targets = MIGRATION_COLLECTIONS.filter((c) => filterSet.has(c.collection));
  const results: MigrationCollectionResult[] = [];
  const safeUserMappings: LegacyAccountMappingPlan[] = [];
  let totalWritten = 0;
  let totalSkippedExisting = 0;
  let totalStrippedSecrets = 0;
  let quotaTripped = isQuotaCircuitOpen();

  for (const def of targets) {
    if (options?.shouldStop?.()) break;

    const colResult: MigrationCollectionResult = {
      collection: def.collection,
      labelAr: def.labelAr,
      readFromLegacy: 0,
      writtenToV3: 0,
      skippedExisting: 0,
      strippedSecretFields: 0,
      trimmedLargeImages: 0,
      status: 'DONE',
    };

    if (isQuotaCircuitOpen()) {
      quotaTripped = true;
      colResult.status = 'QUOTA_EXCEEDED';
      colResult.errorMessage = 'توقف الترحيل فوراً لحماية حصة القراءة على rmed-c2cbd (RESOURCE_EXHAUSTED).';
      results.push(colResult);
      options?.onProgress?.(colResult, [...results]);
      break;
    }

    let cursor: QueryDocumentSnapshot | null = null;
    let hasMore = true;

    try {
      while (hasMore) {
        if (options?.shouldStop?.()) break;
        const chunk = await readLegacyCollectionChunkForMigration(
          def.collection,
          MIGRATION_PAGE_SIZE,
          cursor,
        );

        if (chunk.status === 'QUOTA_EXCEEDED') {
          quotaTripped = true;
          colResult.status = 'QUOTA_EXCEEDED';
          colResult.errorMessage = chunk.errorMessage;
          break;
        }
        if (chunk.status !== 'LOADED' && chunk.status !== 'EMPTY_COLLECTION') {
          colResult.status = 'ERROR';
          colResult.errorMessage = chunk.errorMessage || `تعذّرت قراءة ${def.collection}.`;
          break;
        }
        if (chunk.docs.length === 0) {
          if (colResult.readFromLegacy === 0) colResult.status = 'EMPTY';
          break;
        }

        colResult.readFromLegacy += chunk.docs.length;
        hasMore = chunk.hasMore;
        cursor = chunk.lastCursor;

        // Filter out doc IDs that already exist in V3 (idempotent — safe to re-run!)
        const pendingWrites: Array<{ docId: string; payload: Record<string, unknown> }> = [];
        for (const item of chunk.docs) {
          if (!VALID_DOC_ID_RE.test(item.docId)) {
            colResult.skippedExisting += 1;
            continue;
          }

          const targetRef = doc(db, V3_MIGRATED_ROOT, def.collection, 'docs', item.docId);
          const existingSnap = await getDoc(targetRef);

          // Collect safe user mapping even if already migrated (never includes passwords!)
          if (def.collection === 'users') {
            const { payload, mapping } = buildSafeMigratedUserPayload(
              item.docId,
              item.cleanedData,
              item.strippedSecretCount,
              adminUid,
            );
            safeUserMappings.push(mapping);
            colResult.strippedSecretFields += item.strippedSecretCount + mapping.strippedPasswordFieldCount;
            if (existingSnap.exists()) {
              colResult.skippedExisting += 1;
              continue;
            }
            pendingWrites.push({ docId: item.docId, payload });
          } else {
            // Defense-in-depth second secret sweep before writing to V3
            const doubleSweep = stripForbiddenSecretsForMigration(item.cleanedData);
            const { safeData, trimmedFields } = guardOversizedInlineImages(doubleSweep.cleaned);
            colResult.strippedSecretFields += item.strippedSecretCount + doubleSweep.strippedCount;
            colResult.trimmedLargeImages += trimmedFields;

            if (existingSnap.exists()) {
              colResult.skippedExisting += 1;
              continue;
            }

            const payload: Record<string, unknown> = {
              ...safeData,
              _legacyDocId: item.docId,
              _sourceProject: LEGACY_PROJECT_ID,
              _sourceDatabase: LEGACY_DATABASE_ID,
              _migratedBy: adminUid,
              _migratedAt: serverTimestamp(),
            };
            pendingWrites.push({ docId: item.docId, payload });
          }
        }

        // Write in small safe batches to V3 (gen-lang-client-0048081749)
        for (let i = 0; i < pendingWrites.length; i += WRITE_BATCH_SIZE) {
          const slice = pendingWrites.slice(i, i + WRITE_BATCH_SIZE);
          const batch = writeBatch(db);
          for (const w of slice) {
            const ref = doc(db, V3_MIGRATED_ROOT, def.collection, 'docs', w.docId);
            batch.set(ref, w.payload, { merge: false });
          }
          await batch.commit();
          colResult.writtenToV3 += slice.length;
        }

        options?.onProgress?.({ ...colResult }, [...results]);
      }
    } catch (err) {
      colResult.status = 'ERROR';
      colResult.errorMessage = err instanceof Error ? err.message : String(err);
    }

    totalWritten += colResult.writtenToV3;
    totalSkippedExisting += colResult.skippedExisting;
    totalStrippedSecrets += colResult.strippedSecretFields;
    results.push(colResult);
    options?.onProgress?.(colResult, [...results]);

    if (quotaTripped) break;
  }

  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    results,
    totalWritten,
    totalSkippedExisting,
    totalStrippedSecrets,
    safeUserMappings,
    quotaTripped,
  };
}

/**
 * Generates an Arabic onboarding guide (Markdown) for activating legacy users in
 * RMED V3 via Firebase Auth (Google Sign-In or sendPasswordResetEmail) with ZERO
 * plaintext passwords anywhere.
 */
export function generateOnboardingGuideMarkdown(
  userMappings: LegacyAccountMappingPlan[] = [],
  v3AppUrl = '',
): string {
  const safeDate = new Date().toISOString().slice(0, 10);
  const urlLine = v3AppUrl ? `- رابط المنصة الجديدة: ${v3AppUrl}` : '- رابط المنصة الجديدة: (أضف رابط RMED V3 المعتمد هنا)';

  const rowsMd = userMappings.length
    ? [
        '| المعرّف القديم | الاسم | البريد الإلكتروني | الدور السابق | الدور المقترح بعد الاعتماد | الحالة الحالية |',
        '|---|---|---|---|---|---|',
        ...userMappings.map((u) =>
          `| \`${u.legacyDocId}\` | ${u.displayName || '—'} | ${u.emailNormalized || '**بريد مفقود — يتطلب تحديث**'} | ${u.legacyDeclaredRole || '—'} | \`${u.mappedTargetRole}\` | \`VISITOR\` (بانتظار الاعتماد) |`,
        ),
      ].join('\n')
    : '_لم تُرفق قائمة مستخدمين من جلسة الترحيل الحالية. يمكنك تشغيل الترحيل لمجموعة `users` لتضمين جدول المراجعة تلقائياً (بدون كلمات مرور)._';

  return `# دليل تفعيل دخول المستخدمين القدامى — RMED V3 (Firebase Auth)

- تاريخ التوليد: **${safeDate}**
${urlLine}
- **مبدأ الأمان:** لم يتم نقل أو تخزين أو تضمين أي كلمة مرور نصية من النظام القديم (\`rmed-c2cbd\`).

---

## 1. كيف يسجّل كل مستخدم دخوله لأول مرة؟

### المسار المفضّل (الأسرع والأكثر أماناً): Google Sign-In
1. افتح رابط منصة **RMED V3**.
2. اضغط **«تسجيل الدخول»** ← **«المتابعة بحساب Google»**.
3. اختر نفس البريد الإلكتروني المعتمد في الشركة.
4. سيظهر لك مباشرة وضع **«قيد المراجعة بانتظار اعتماد المدير (VISITOR)»** حتى يتم تفعيل دورك.

### المسار البديل (البريد الإلكتروني وكلمة مرور جديدة):
1. ينشئ المدير حساب البريد الإلكتروني في **Firebase Console → Authentication → Users** (بدون كلمة مرور مشتركة أو نصية).
2. يفتح المستخدم منصة **RMED V3** ويضغط **«نسيت كلمة المرور / إعادة تعيين كلمة المرور»**.
3. يُدخل بريده الإلكتروني لتصله رسالة رسمية من Firebase Auth عبر \`sendPasswordResetEmail()\` يختار منها كلمة مرور قوية خاصة به.
4. بعد التسجيل، يبدأ الحساب تلقائياً بدور **\`VISITOR\`** حتى يعتمده المدير.

---

## 2. خطوات اعتماد الصلاحيات للمدير (Firebase Console — V3)

لكل مستخدم يظهر بدور \`VISITOR\`:
1. افتح **Firebase Console** للمشروع الجديد (\`gen-lang-client-0048081749\`).
2. اذهب إلى **Firestore Database** ← القاعدة \`ai-studio-9d49bd83-995b-47ff-bdb0-92b5f81e8879\`.
3. أنشئ مستنداً في مجموعة **\`/userRoles/{firebaseAuthUid}\`**:
   \`\`\`json
   {
     "role": "SUPERVISOR",
     "active": true
   }
   \`\`\`
   *(الأدوار المعتمدة: \`ADMIN\` | \`SUPERVISOR\` | \`EMPLOYEE\` | \`MEDICAL\` — وللمدراء أضف مستنداً في \`/admins/{firebaseAuthUid}\`)*
4. يضغط المستخدم زر **«تحديث حالة الحساب»** ليدخل مباشرة بدوره المعتمد.

---

## 3. قائمة مراجعة المستخدمين (منزوعة كلمات المرور تماماً)

${rowsMd}

---

## 4. تنبيه أمني
- لا تطلب أو ترسل كلمات مرور عبر WhatsApp أو البريد الإلكتروني أو ملفات Excel.
- جميع الحسابات المهاجرة تبقى على دور **\`VISITOR\`** حتى يعتمدها المدير يدوياً.
`;
}
