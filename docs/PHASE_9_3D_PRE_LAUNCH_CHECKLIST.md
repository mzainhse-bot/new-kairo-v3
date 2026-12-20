# Phase 9.3D — Pre-Launch Security & Integration Audit Checklist (RMED V3)

> **حالة المستند:** تقرير فحص وقائمة تحقق ما قبل الإطلاق — **لم يتم تفعيل الكتابة أو تعديل بيانات `rmed-c2cbd` أو نشر أي قواعد أمان.**  
> **وضع النظام الحالي:** `READ_ONLY_RECONNECTION_MODE = true`

---

## 1. ملخص الفحص الأمني الثابت (Static Security Audit)

| بند الفحص | النتيجة | الدليل / الملاحظة |
|---|---|---|
| عزل استعلامات المشروع القديم `rmed-c2cbd` | **PASS** | جميع استدعاءات `getLegacyReadOnlyDb()` واستيراد `legacy-firebase-config.json` محصورة حصرياً داخل `src/lib/legacyFirebase.ts`. |
| منع عمليات الكتابة على `rmed-c2cbd` | **PASS** | صفر استدعاءات `setDoc` / `addDoc` / `updateDoc` / `deleteDoc` / `writeBatch` / `runTransaction` داخل `src/lib/legacyFirebase.ts`. |
| حظر الكتابة في طبقة V3 (`READ_ONLY_RECONNECTION_MODE = true`) | **PASS** | جميع دوال الكتابة الـ **17** في `src/lib/hseService.ts` محمية بـ `assertWritesAllowed()`، ودالة `commitLegacyImport()` في `src/lib/legacyImporter.ts` محجوبة بنفس العلم. |
| منع مستمعات `onSnapshot` المفتوحة على القديم | **PASS** | صفر `onSnapshot` في `src/lib/legacyFirebase.ts`، وعزل جميع الـ **44** ملف HTML/JS التنفيذية القديمة داخل `legacy_archive/`. |
| عدم استخدام `localStorage` لتخزين بيانات حساسة | **PASS** | صفر استخدامات لـ `localStorage` في كامل `src/`. |
| ضبط تخزين `sessionStorage` | **PASS** | لا يُحفظ في `sessionStorage` إلا: قاطع الحصة، إجماليات COUNT (أرقام فقط)، عدادات V3 التجميعية، ومعاينة `probeLegacyCollection` بعد `sanitizeLegacyRecord(..., { allowMedical: false, allowPii: false })`. أما `fetchWorker360LegacyHistory()` فمضبوط على `persistSession: false` (ذاكرة فقط). |
| منع حقن HTML / تنفيذ ديناميكي | **PASS** | صفر استخدامات لـ `dangerouslySetInnerHTML` أو `innerHTML` أو `eval()`. |

---

## 2. مراجعة تكامل المراحل الثلاث (9.3A + 9.3B + 9.3C)

- **Phase 9.3A (`sanitizeLegacyRecord` + القواعد المقترحة):**
  - `sanitizeLegacyRecord()` يعمل بشكل متكرر (recursive) لحجب كلمات المرور دائماً (`[REDACTED]`)، وحجب الحقول الطبية (`[MEDICAL_REDACTED]`) وPII (`[PII_REDACTED]`) لغير المصرح لهم، واختصار صور Base64.
  - ملف القواعد المقترح `firestore.rules.phase9_3a` محفوظ كملف منفصل ولم يُنشر بعد.
- **Phase 9.3B (`WorkerHistorical360Tab` + `worker360.ts`):**
  - يمر كل سجل عبر `evaluateWorker360Match()` ثم `sanitizeLegacyRecord()` قبل بناء `title`/`detail` وقبل التخزين في الذاكرة أو العرض كـ JSON داخل المودال.
  - يُعزل التطابق بالاسم فقط (`AMBIGUOUS_NAME_ONLY`) وتعارض المعرّف (`CONFLICTING_ID_SAME_NAME`) في قسم المراجعة اليدوية ولا يُدمجان تلقائياً.
- **Phase 9.3C (`HistoricalAnalyticsView` + `legacyAnalytics.ts`):**
  - يعتمد حصرياً على `getCountFromServer()` لـ 18 مجموعة محددة، بدون جلب تلقائي عند فتح الصفحة، مع فصل بصري كامل بين `rmed-c2cbd` و`RMED V3`.
- **معالجة الأخطاء:**
  - جميع الدوال (`probeLegacyCollection`, `fetchLegacyCollectionCount`, `fetchLegacyCollectionPage`, `searchLegacyByWorkerCode`, `fetchWorker360LegacyHistory`, `fetchLegacyAnalyticsCounts`) تصنّف الأخطاء بدقة إلى: `QUOTA_EXCEEDED` (مع إيقاف فوري وعدم إعادة محاولة تلقائية)، `PERMISSION_DENIED`، `CONNECTION_ERROR`، `QUERY_ERROR`.

### تحذيرات متبقية منخفضة الخطورة (تُعالج قبل تفعيل الإنتاج الكامل)
1. **W-1 (`src/lib/legacyFirebase.ts:921`):** داخل `extractLegacyExplorerRow()` يُقرأ حقل `summary` من `raw` (ويتضمن المفتاح `medName`) بينما يُعرض `sanitizedFields` منقّحاً داخل مودال JSON. يُنصح بتعديل `extractLegacyExplorerRow()` ليقرأ `summary` من `sanitizedFields` قبل Go-Live (ليتطابق مع `WorkerHistorical360Tab`).
2. **W-2 (`src/lib/firebase.ts:62`):** دالة `handleFirestoreError()` الخاصة بقاعدة **V3** تطبع `authInfo.email` و`userId` في `console.error`. لا يحتوي السجل على كلمات مرور أو أرقام قومية أو بيانات طبية، ويُنصح بإخفاء البريد الإلكتروني من سجل المتصفح في بيئة الإنتاج النهائية.
3. **W-3 (متطلب تشغيلي):** لا توجد حالياً مستندات `/admins/{uid}` و`/userRoles/{uid}` مفعّلة على `rmed-c2cbd`، لذا يجب **عدم نشر** `firestore.rules.phase9_3a` قبل تجهيزها.

---

## 3. قائمة التحقق العملية قبل النشر (Go-Live Checklist — Firebase Console)

### الخطوة 1: تجهيز نسخة احتياطية قبل أي تغيير
- [ ] حفظ نسخة من قواعد الأمان الحالية في `rmed-c2cbd` (Rules → History) باسم واضح للرجوع إليها فوراً عند الحاجة.
- [ ] أخذ نسخة احتياطية مشفّرة (Export) لبيانات `rmed-c2cbd` في مخزن آمن خارج المتصفح.

### الخطوة 2: تجهيز الهويات والصلاحيات في `rmed-c2cbd`
- [ ] التأكد من تفعيل **Google Sign-In** (أو Email/Password مع روابط إعادة تعيين) في Firebase Auth للمشروع.
- [ ] تسجيل دخول المدير الأساسي (`mzain.hse@gmail.com`) وبقية موظفي HSE عبر V3 والحصول على `UID` الفعلي لكل مستخدم.
- [ ] إنشاء مستندات **`/admins/{uid}`** للمسؤولين فقط (مثل `{ active: true, email: "...", grantedBy: "console" }`).
- [ ] إنشاء مستندات **`/userRoles/{uid}`** للمستخدمين المعتمدين بالأدوار الصريحة فقط:
  - `{ role: "ADMIN" | "SUPERVISOR" | "EMPLOYEE" | "MEDICAL", active: true }`
- [ ] إبقاء أي مستخدم جديد غير معتمد بدون مستند دور (يعامل تلقائياً كـ `VISITOR` بصفر صلاحيات حساسة).

### الخطوة 3: التحقق من القواعد قبل النشر
- [ ] تشغيل سكربت الاختبار المحلي الوهمي على Emulator:
  ```bash
  firebase emulators:exec --only firestore "node scripts/test-phase9_3a-rules.mjs"
  ```
- [ ] تنفيذ الحالات الست في **Firebase Console → Firestore → Rules Playground** (بدون نسخ بيانات حقيقية):
  1. Unauthenticated `get /users/test-1` ← **DENY**
  2. Unauthenticated `list /workers` ← **DENY**
  3. Unauthenticated `get /clinicTransactions/test-1` ← **DENY**
  4. Authenticated verified user without role `get /workers/test-1` ← **DENY**
  5. Authenticated `SUPERVISOR` `get /clinicTransactions/test-1` ← **DENY**
  6. Authenticated `ADMIN` `update /workers/test-1` ← **DENY** (Read-Only)

### الخطوة 4: خطة تحويل/إيقاف النسخة القديمة (V2 Cutover)
- [ ] إخطار جميع مستخدمي V2 بموعد الانتقال الرسمي إلى V3 (مع نافذة زمنية واضحة).
- [ ] معالجة تحذير **W-1** (`summary` داخل `extractLegacyExplorerRow`) و**W-2** (`console.error` email).
- [ ] إرسال روابط `sendPasswordResetEmail()` لمن لا يستخدمون Google Sign-In (**بدون نقل أي كلمة مرور نصية**).
- [ ] نشر `firestore.rules.phase9_3a` في نافذة الصيانة ومراقبة أخطاء `PERMISSION_DENIED` و`RESOURCE_EXHAUSTED` في أول 24 ساعة.
- [ ] بعد تأكيد استقرار الدخول وإيقاف V2 نهائياً: حذف حقول كلمات المرور النصية القديمة (`pass`, `password`, `pwd`, `passWord`, `userPass`) من مجموعة `users` عبر مهمة تنظيف مصرح بها خارج المتصفح.

---

## 4. خطة التراجع السريع (Rollback Plan)

إذا ظهرت أخطاء `PERMISSION_DENIED` تمنع موظفين مصرح لهم بعد نشر `firestore.rules.phase9_3a`:
1. **إيقاف التشخيص فوراً:** فتح **Firebase Console → `rmed-c2cbd` → Firestore → Rules → History**.
2. **التراجع الفوري (< دقيقة واحدة):** اختيار آخر نسخة قواعد مستقرة قبل النشر والضغط **Publish** (أو نشر النسخة الاحتياطية المؤقتة المقيدة فقط دون فتح `users` للعامة قدر الإمكان).
3. **حصر السبب دون تعطيل الأمان:** التحقق من:
   - هل `email_verified == true` للحساب المتضرر؟
   - هل يوجد مستند `/userRoles/{uid}` أو `/admins/{uid}` بنفس الـ `UID` الصحيح وبقيمة `active: true`؟
   - هل الاستعلام يطلب مجموعة غير مدرجة في القواعد (فتُرفض عبر Default Deny)؟
4. **إعادة الاختبار في Rules Playground** على نفس حالة الفشل قبل إعادة نشر النسخة المصححة.

---

## 5. معايير قبول تفعيل وضع الكتابة لاحقاً في V3 (Write-Mode Acceptance Criteria)

**لا يُغيَّر `READ_ONLY_RECONNECTION_MODE` من `true` إلى `false` إلا بعد تحقق جميع الشروط التالية معاً:**
1. إغلاق تحذيرَي **W-1** و**W-2** وإعادة فحص `compile_applet` و`lint_applet` بنجاح.
2. تفعيل ونشر قواعد أمان الإنتاج مع **صفر قراءة غير مصادق عليها** وحماية كاملة لـ `users` والسجلات الطبية.
3. نجاح تسجيل دخول جميع الأدوار المعتمدة (`ADMIN`, `SUPERVISOR`, `EMPLOYEE`, `MEDICAL`) عبر Firebase Auth بدون كلمات مرور نصية.
4. وجود نسخة احتياطية حديثة ومجربة للاستعادة (Backup & Restore Drill) لقاعدة البيانات المستهدفة.
5. تحديد قاعدة الكتابة المستهدفة بوضوح (**قاعدة V3 الجديدة فقط** وليس `rmed-c2cbd` التاريخية التي تبقى أرشيفاً للقراءة فقط).
6. نجاح اختبار قبول كامل (Create / Update / Delete + التحقق من الصلاحيات + عدم تضخم القراءات) على بيئة اختبار معزولة أولاً.
7. موافقة كتابية صريحة من مسؤول النظام قبل إزالة قفل `READ_ONLY_RECONNECTION_MODE`.
