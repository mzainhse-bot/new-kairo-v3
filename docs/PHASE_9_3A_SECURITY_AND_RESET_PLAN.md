# Phase 9.3A: Security & Authentication Audit — RMED V3 (`rmed-c2cbd`)

> **حالة الملف:** مقترح للمراجعة فقط — **لم يتم نشر أي تعديل على قواعد `rmed-c2cbd` أو حذف/تعديل أي مستندات إنتاجية.**

---

## 1. ملخص مراجعة طبقة القراءة في V3 (`src/lib/legacyFirebase.ts`)

- **مسار القراءة الموحّد:** جميع استعلامات المشروع القديم `rmed-c2cbd` تمر حصرياً عبر `src/lib/legacyFirebase.ts` (`probeLegacyCollection`, `fetchLegacyCollectionCount`, `fetchLegacyCollectionPage`, `searchLegacyByWorkerCode`). لا توجد أي مكونات أخرى تتصل مباشرة بالمشروع القديم.
- **حماية البيانات الحساسة (`sanitizeLegacyRecord`):**
  - يتم حجب **كلمات المرور والأسرار** دائماً (`[REDACTED]`) لكل المستخدمين بما في ذلك الـ Admin قبل التخزين المؤقت أو العرض في الواجهة.
  - يتم حجب **البيانات الطبية** (`diagnosis`, `health`, `medicalStatus`, `treatment`, `medication`, `medName`, `injury`, `injuryNature`, `bodyPart`) كـ `[MEDICAL_REDACTED]` لغير المصرح لهم.
  - يتم حجب **البيانات الشخصية الحساسة (PII)** (`nationalId`, `nid`, `idNumber`, `phone`, `phoneNumber`, `mobile`, `emergency`, `email`) كـ `[PII_REDACTED]` لغير المصرح لهم.
  - تم تطبيق `sanitizeLegacyRecord` أيضاً داخل `probeLegacyCollection()` قبل الحفظ في `sessionStorage` أو الإرجاع إلى `LegacyConnectionBanner`.
- **وضع القراءة فقط:** `READ_ONLY_RECONNECTION_MODE = true` يمنع أي عمليات `create` / `update` / `delete` / `import` في واجهة V3.

---

## 2. القواعد المقترحة (`firestore.rules.phase9_3a`)

تم إنشاء ملف مستقل `firestore.rules.phase9_3a` (ولم يُستبدل `firestore.rules` الحالي ولم يُنشر شيء):

1. **منع القراءة والكتابة العامة بالكامل (`request.auth == null`):** أي طلب بدون مصادقة مرفوض على كل المجموعات (قاعدة افتراضية `match /{document=**} { allow read, write: if false; }`).
2. **حماية مجموعة `users` و`accounts`:**
   - `list`: متاح للـ **Admin الموثّق فقط**.
   - `get`: متاح للـ **Admin** أو **صاحب الحساب** (UID مطابق أو بريد إلكتروني موثّق مطابق لـ `resource.data.email`).
   - `write`: **مرفوض (`false`)**.
3. **حماية بيانات العمال والسجلات الطبية:**
   - `workers`, `employees`, `employeeFileExtras`, `induction`, `employeeViolations`: للـ **Supervisor** أو **Admin** فقط.
   - `firstAid`, `first-aid`, `first_aid`, `clinicItems`, `clinicTransactions`: للـ **Admin** أو دور **`MEDICAL`** المعتمد فقط (معزول عن الموظفين والمشرفين غير الطبيين).
4. **منع الكتابة بالكامل مؤقتاً:** جميع قواعد المجموعات تستخدم `allow write: if false;`.

### خطة الإطلاق التدريجي دون تعطيل V2 فجأة
1. **المرحلة 1 (حالية):** اختبار `firestore.rules.phase9_3a` محلياً عبر Emulator أو Rules Playground فقط (صفر تأثير على V2).
2. **المرحلة 2:** إنشاء مستندات `/admins/{uid}` و`/userRoles/{uid}` في Firebase Console لموظفي HSE الفعليين بعد تسجيلهم عبر Google Sign-In أو Firebase Auth.
3. **المرحلة 3:** إخطار المستخدمين القدامى بانتقال الدخول إلى V3 (Firebase Auth) وتحديد موعد قطع النسخة القديمة (Cutover Window).
4. **المرحلة 4:** نشر `firestore.rules.phase9_3a` على `rmed-c2cbd` ومراقبة أخطاء `PERMISSION_DENIED` فوراً.

---

## 3. خطوات اختبار القواعد بدون كشف أي كلمات مرور أو بيانات شخصية

### أ) عبر سكربت Emulator المحلي الآمن (`scripts/test-phase9_3a-rules.mjs`)
- يرفض السكربت العمل تلقائياً إذا لم يكن `FIRESTORE_EMULATOR_HOST` مضبوطاً (لا يلمس الإنتاج أبداً).
- يستخدم بيانات تجريبية وهمية فقط (`owner@example.test`, `W-001`, `synthetic`).
- لتشغيله محلياً:
  ```bash
  npm install -D @firebase/rules-unit-testing firebase-tools
  firebase emulators:exec --only firestore "node scripts/test-phase9_3a-rules.mjs"
  ```

### ب) عبر Firebase Console → Rules Playground (مباشرة قبل النشر)
اختبر الحالات الست التالية باستخدام مسارات افتراضية (لا تستخرج أو تنسخ أي مستندات حقيقية):

| الحالة | Auth State | العملية والمسار | النتيجة المتوقعة |
|---|---|---|---|
| 1 | Unauthenticated | `get /users/test-1` | **DENY** |
| 2 | Unauthenticated | `list /workers` | **DENY** |
| 3 | Unauthenticated | `get /clinicTransactions/test-1` | **DENY** |
| 4 | Authenticated (`email_verified: true`, بدون دور) | `get /workers/test-1` | **DENY** |
| 5 | Authenticated (`role: SUPERVISOR`) | `get /clinicTransactions/test-1` | **DENY** |
| 6 | Authenticated (`role: ADMIN`, `email_verified: true`) | `update /workers/test-1` | **DENY** (Read-Only) |

---

## 4. خطة إعادة تعيين كلمات المرور الآمنة عند الانتقال إلى Firebase Auth (Password Reset Flow)

**القاعدة الذهبية:** **لا يتم نقل أو قراءة أو استيراد أي كلمة مرور نصية من مجموعة `users` القديمة أبداً.**

### التدفق الموصى به (Zero-Plaintext Migration):
1. **تصدير قائمة مراجعة منزوعة كلمات المرور فقط:** باستخدام `buildSafeAccountMappingEntry()` في `src/lib/authMapping.ts` لاستخراج `(legacyDocId, emailNormalized, displayName, company, mappedTargetRole)` مع تجريد كل حقول `pass/password/pwd/passWord/userPass`.
2. **إنشاء الهوية الجديدة في Firebase Auth:**
   - **المسار المفضل (الأكثر أماناً):** تسجيل الدخول عبر **Google Sign-In** (بنفس البريد الإلكتروني الموثّق).
   - **للحسابات التي لا تستخدم Google:** إنشاء حساب جديد بالبريد الإلكتروني فقط عبر Firebase Auth **بدون كلمة مرور مسبقة**، ثم إرسال رابط رسمي من Firebase عبر **`sendPasswordResetEmail(auth, emailNormalized)`** ليختار كل مستخدم كلمة مرور جديدة قوية بنفسه.
3. **ربط الصلاحية يدوياً من المدير (Least Privilege):**
   - كل مستخدم جديد يبدأ بدور **`VISITOR`** افتراضياً (صفر صلاحيات حساسة).
   - يقوم المدير بمطابقة البريد الإلكتروني الموثّق مع `legacyDocId` ثم يعتمد الدور الصحيح (`ADMIN` / `SUPERVISOR` / `EMPLOYEE` / `MEDICAL`) بإنشاء مستند `/userRoles/{firebaseAuthUid}` عبر Console أو أداة إدارية موثّقة.
4. **إبطال وحذف الحقول النصية القديمة بعد الاعتماد (Post-Cutover):**
   - بعد تأكيد نجاح دخول كل المستخدمين وإيقاف V2 نهائياً وأخذ نسخة احتياطية مشفّرة آمنة: يتم حذف حقول كلمات المرور النصية فقط (`pass`, `password`, `pwd`, `passWord`, `userPass`) من مجموعة `users` القديمة باستخدام مهمة تنظيف مصرح بها خارج المتصفح.
