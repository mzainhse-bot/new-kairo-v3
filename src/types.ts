import type { Timestamp } from 'firebase/firestore';

export type WorkerStatus = 'Active' | 'Resigned' | 'Excluded';
export type RecordKind = 'training' | 'incident' | 'ppe';
export type PermitStatus = 'Open' | 'Delivered' | 'Closed' | 'Cancelled';
export type PortalEntryStatus = 'Open' | 'InProgress' | 'Closed' | 'Pass' | 'Fail';
export type PortalSeverity = 'Low' | 'Medium' | 'High' | 'Critical';
export type SafetyColorCode = '' | 'Green' | 'Yellow' | 'Brown' | 'Blue' | 'Red';

export type PortalModuleId =
  | 'induction'
  | 'weekly'
  | 'minutes'
  | 'evaluation'
  | 'accident'
  | 'near_miss'
  | 'ncr'
  | 'observation'
  | 'scaffolds'
  | 'first_aid'
  | 'power_tools'
  | 'heavy_equipment'
  | 'lifting_equipment'
  | 'lifting_accessories'
  | 'safety_harness'
  | 'vehicles'
  | 'electric_panels'
  | 'fire_extinguishers'
  | 'store_inspection'
  | 'store_stock'
  | 'clinic'
  | 'contractor_violation'
  | 'employee_violation'
  | 'contractor_eval';

export type NavViewId =
  | 'dashboard'
  | 'supervisors'
  | 'hse_teams'
  | 'reports'
  | 'workers'
  | 'employee_file'
  | 'daily_count'
  | 'training'
  | 'incident'
  | 'ppe'
  | 'badges'
  | 'import'
  | 'legacy_explorer'
  | 'legacy_analytics'
  | 'legacy_migration'
  | 'users_roles'
  | 'roles_permissions'
  | 'profile'
  | 'permits'
  | PortalModuleId;

export interface Worker {
  docId?: string;
  legacyId?: string;
  workerId?: string;
  employeeId?: string;
  qrCode?: string;
  code: string;
  name: string;
  nameEn?: string;
  nationalId?: string;
  idType?: 'egyptian' | 'foreign';
  nationality?: string;
  birthDate?: string;
  age?: number;
  governorate?: string;
  gender?: '' | 'ذكر' | 'أنثى';
  job: string;
  company?: string;
  hireDate?: string;
  health?: string;
  phone?: string;
  emergency?: string;
  kin?: string;
  status: WorkerStatus;
  notes?: string;
  isRehab: boolean;
  photoUrl?: string;
  idCardFrontImage?: string;
  idCardBackImage?: string;
  medicalQuestionnaireImages?: string[];
  trainingCount: number;
  incidentCount: number;
  ppeCount: number;
  createdBy: string;
  created_by?: string | null;
  createdByUid?: string;
  createdByEmail?: string;
  createdByName?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PublicCard {
  docId?: string;
  code: string;
  name: string;
  nameEn?: string;
  job: string;
  company?: string;
  hireDate?: string;
  status: WorkerStatus;
  isRehab: boolean;
  photoUrl?: string;
  trainingCount: number;
  incidentCount: number;
  ppeCount: number;
  updatedAt?: Timestamp | null;
}

export interface HseRecord {
  id: string;
  workerCode: string;
  workerId?: string;
  nationalId?: string;
  legacyId?: string;
  workerName?: string;
  kind: RecordKind;
  title: string;
  subtitle?: string;
  location?: string;
  quantity: number;
  date: string;
  notes?: string;
  createdBy: string;
  created_by?: string | null;
  createdByUid?: string;
  createdByEmail?: string;
  createdByName?: string;
  createdAt?: Timestamp | null;
}

export interface Permit {
  id: string;
  permitNo: string;
  zone: string;
  contractor: string;
  workerCount: number;
  workType: string;
  supervisor?: string;
  engineer?: string;
  safetyOfficer?: string;
  workerCode?: string;
  workerId?: string;
  workerName?: string;
  nationalId?: string;
  legacyId?: string;
  date: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  status: PermitStatus;
  notes?: string;
  createdBy: string;
  created_by?: string | null;
  createdByUid?: string;
  createdByEmail?: string;
  createdByName?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface DailyCountRecord {
  id: string;
  date: string;
  company: string;
  safety: number;
  total: number;
  notes?: string;
  createdBy: string;
  created_by?: string | null;
  createdByUid?: string;
  createdByEmail?: string;
  createdByName?: string;
  updatedAt?: Timestamp | null;
}

export interface InventoryItem {
  id: string;
  scope: 'store' | 'clinic';
  name: string;
  category: string;
  unit: string;
  qty: number;
  minStock: number;
  expiryDate?: string;
  lastSupplier?: string;
  lastInboundDate?: string;
  createdBy: string;
  created_by?: string | null;
  createdByUid?: string;
  createdByEmail?: string;
  createdByName?: string;
  updatedAt?: Timestamp | null;
}

export interface MomActionItem {
  id: string;
  desc: string;
  responsible: string;
  company: string;
  priority: 'Low' | 'Medium' | 'High';
  dueDate: string;
  status: 'Open' | 'Closed';
  closeDate?: string;
  closedByCompany?: string;
}

export interface PortalEntry {
  id: string;
  module: PortalModuleId;
  title: string;
  reference?: string;
  location?: string;
  contractor?: string;
  owner?: string;
  workerCode?: string;
  workerId?: string;
  nationalId?: string;
  legacyId?: string;
  workerName?: string;
  status: PortalEntryStatus;
  severity: PortalSeverity;
  quantity: number;
  date: string;
  notes?: string;
  // Extended legacy domain fields
  dueDate?: string;
  closeDate?: string;
  closedByCompany?: string;
  colorCode?: SafetyColorCode;
  itemCode?: string;
  serial?: string;
  calExpiry?: string;
  operator?: string;
  directCause?: string;
  rootCause?: string;
  correctiveAction?: string;
  preventiveAction?: string;
  bodyPart?: string;
  injuryNature?: string;
  classification?: string;
  warningNo?: string;
  amount?: number;
  attendance?: number;
  hours?: number;
  txType?: string;
  subType?: string;
  extraJson?: string;
  // Driver / operator photo & link fields (vehicles, heavyEquipment, liftingEquipment)
  driverId?: string;
  driverName?: string;
  operatorName?: string;
  driverPhoto?: string;
  driverPhotoUrl?: string;
  operatorPhoto?: string;
  operatorPhotoUrl?: string;
  photo?: string;
  photoUrl?: string;
  image?: string;
  imageUrl?: string;
  avatar?: string;
  workerPhoto?: string;
  idCardPhoto?: string;
  plateNumber?: string;
  vehicleNumber?: string;
  plateNo?: string;
  carNumber?: string;
  equipmentNumber?: string;
  assetCode?: string;
  serialNumber?: string;
  plate?: string;
  phone?: string;
  driverPhone?: string;
  operatorPhone?: string;
  mobile?: string;
  contactNumber?: string;
  inductionDate?: string;
  createdBy: string;
  created_by?: string | null;
  createdByUid?: string;
  createdByEmail?: string;
  createdByName?: string;
  createdAt?: Timestamp | null;
}

export interface QrSettings {
  baseUrl: string;
  companyLabel: string;
  dailyTotalHeadcount?: number;
  updatedBy?: string;
  updatedAt?: Timestamp | null;
}

export interface PortalModuleMeta {
  id: PortalModuleId;
  titleAr: string;
  titleEn: string;
  description: string;
  placeholder: string;
  defaultStatus: PortalEntryStatus;
  quantityLabel: string;
  codePrefix?: string;
}

export const PORTAL_MODULES: Record<PortalModuleId, PortalModuleMeta> = {
  induction: {
    id: 'induction',
    titleAr: 'التوعية الأولية (Induction)',
    titleEn: 'Induction',
    description: 'تسجيل جلسات التوجيه التعريفي الفردية للعمال الجدد (ربع ساعة لكل عامل).',
    placeholder: 'مثال: توعية أولية لعامل جديد',
    defaultStatus: 'Closed',
    quantityLabel: 'العدد',
  },
  weekly: {
    id: 'weekly',
    titleAr: 'المحاضرة الأسبوعية',
    titleEn: 'Weekly Lecture',
    description: 'سجل المحاضرات الأسبوعية للسلامة (إجمالي الساعات = عدد الحضور × 0.5 ساعة).',
    placeholder: 'مثال: محاضرة السلامة الأسبوعية لمشرفي Zones 02-09',
    defaultStatus: 'Closed',
    quantityLabel: 'عدد الحضور',
  },
  minutes: {
    id: 'minutes',
    titleAr: 'محاضر الاجتماعات',
    titleEn: 'Minutes of Meeting',
    description: 'توثيق القرارات وبنود العمل والمسؤولين وتواريخ الإغلاق ونسبة التزام كل شركة.',
    placeholder: 'مثال: محضر مراجعة خطة الرفع الثقيل',
    defaultStatus: 'Open',
    quantityLabel: 'عدد البنود',
    codePrefix: 'MOM',
  },
  evaluation: {
    id: 'evaluation',
    titleAr: 'تقييم الموظفين',
    titleEn: 'Employee Evaluation',
    description: 'ترتيب الموظفين بناءً على التقارير المرفوعة خلال الشهر (نقطة لكل تقرير).',
    placeholder: 'مثال: تقييم شهري — أحمد محمود حسن',
    defaultStatus: 'Pass',
    quantityLabel: 'النقاط',
  },
  accident: {
    id: 'accident',
    titleAr: 'الحوادث والإصابات',
    titleEn: 'Accidents',
    description: 'تسجيل الحوادث والتحقيق (الأسباب المباشرة والجذرية) وربطها بالتصاريح النشطة والـ QR.',
    placeholder: 'مثال: انزلاق عامل أثناء فك شدة خشبية',
    defaultStatus: 'Open',
    quantityLabel: 'عدد المصابين',
    codePrefix: 'ACC',
  },
  near_miss: {
    id: 'near_miss',
    titleAr: 'الحوادث الوشيكة (Near Miss)',
    titleEn: 'Near Miss',
    description: 'رصد الحوادث الوشيكة والأسباب والإجراءات التصحيحية والوقائية ومعدل الإغلاق.',
    placeholder: 'مثال: سقوط أداة من سقالة بدون إصابة',
    defaultStatus: 'Open',
    quantityLabel: 'العدد',
    codePrefix: 'NM',
  },
  ncr: {
    id: 'ncr',
    titleAr: 'تقارير عدم المطابقة (NCR)',
    titleEn: 'NCR',
    description: 'تسجيل تقارير عدم المطابقة مع تاريخ الاستحقاق (+1/+3/+7/+14 يوم) والتصنيف البسيط/الحرج.',
    placeholder: 'مثال: NCR-2026-014 — سقالة بدون لوح حماية',
    defaultStatus: 'Open',
    quantityLabel: 'العدد',
    codePrefix: 'NCR',
  },
  observation: {
    id: 'observation',
    titleAr: 'ملاحظات السلامة',
    titleEn: 'Safety Observations',
    description: 'رصد الظروف غير الآمنة والتصرفات غير الآمنة والإجراءات التصحيحية ومعدل الإغلاق.',
    placeholder: 'مثال: منطقة تخزين غير مرتبة في B11',
    defaultStatus: 'Open',
    quantityLabel: 'العدد',
    codePrefix: 'OBS',
  },
  scaffolds: {
    id: 'scaffolds',
    titleAr: 'فحص السقالات',
    titleEn: 'Scaffolds',
    description: 'سجل السقالات (Cup Lock / Tube / Frame) والحمولة والمبنى والدور وحالة التركيب/الفك.',
    placeholder: 'مثال: سقالة واجهة B10 — بطاقة خضراء',
    defaultStatus: 'Pass',
    quantityLabel: 'الوحدات',
    codePrefix: 'SC',
  },
  first_aid: {
    id: 'first_aid',
    titleAr: 'الإسعافات الأولية',
    titleEn: 'First Aid',
    description: 'تسجيل حالات الإسعاف الأولي ونوع الإصابة والعلاج والإجراء المتخذ.',
    placeholder: 'مثال: جرح سطحي باليد اليمنى — إسعاف بالموقع',
    defaultStatus: 'Closed',
    quantityLabel: 'العدد',
    codePrefix: 'FA',
  },
  power_tools: {
    id: 'power_tools',
    titleAr: 'العدد والأدوات الكهربائية',
    titleEn: 'Power Tools',
    description: 'فحص العدد الكهربائية وتطبيق كود الألوان الشهري (قفل أحمر تلقائي للمرفوض).',
    placeholder: 'مثال: صاروخ قطع Bosch — مفحوص',
    defaultStatus: 'Pass',
    quantityLabel: 'عدد الأدوات',
    codePrefix: 'PT',
  },
  heavy_equipment: {
    id: 'heavy_equipment',
    titleAr: 'المعدات الثقيلة',
    titleEn: 'Heavy Equipment',
    description: 'فحص الحفارات واللوادر والأوناش والرخص والشهادات وكود الألوان الشهري.',
    placeholder: 'مثال: حفار CAT 320 — فحص يومي',
    defaultStatus: 'Pass',
    quantityLabel: 'العدد',
    codePrefix: 'HE',
  },
  lifting_equipment: {
    id: 'lifting_equipment',
    titleAr: 'معدات الرفع',
    titleEn: 'Lifting Equipment',
    description: 'سجل الأوناش والرافعات وقاعدة صلاحية المعايرة كل 6 شهور وتنبيه 30 يوم.',
    placeholder: 'مثال: ونش برج T2 — شهادة سارية',
    defaultStatus: 'Pass',
    quantityLabel: 'العدد',
    codePrefix: 'LE',
  },
  lifting_accessories: {
    id: 'lifting_accessories',
    titleAr: 'ملحقات الرفع (Slings & Shackles)',
    titleEn: 'Lifting Accessories',
    description: 'متابعة الوايرات والأقفال والأحزمة وشهادات المعايرة وترميز الألوان الشهري.',
    placeholder: 'مثال: طقم وايرات 5 طن — لون أخضر',
    defaultStatus: 'Pass',
    quantityLabel: 'عدد القطع',
    codePrefix: 'LA',
  },
  safety_harness: {
    id: 'safety_harness',
    titleAr: 'أحزمة الأمان (Safety Harness)',
    titleEn: 'Safety Harness',
    description: 'فحص صلاحية أحزمة العمل على المرتفعات ورباطات الامتصاص وربطها بالعامل.',
    placeholder: 'مثال: حزام أمان كامل — فريق الحدادة B3',
    defaultStatus: 'Pass',
    quantityLabel: 'عدد الأحزمة',
    codePrefix: 'SH',
  },
  vehicles: {
    id: 'vehicles',
    titleAr: 'فحص المركبات',
    titleEn: 'Vehicles',
    description: 'فحص الشاحنات وسيارات النقل والخدمة ورخص السائقين داخل المشروع.',
    placeholder: 'مثال: سيارة نقل عمال لوحة 4821',
    defaultStatus: 'Pass',
    quantityLabel: 'العدد',
    codePrefix: 'VE',
  },
  electric_panels: {
    id: 'electric_panels',
    titleAr: 'لوحات الكهرباء',
    titleEn: 'Electric Panels',
    description: 'متابعة قواطع التسريب الأرضي (RCD) والأقفال والتأريض وكود الألوان.',
    placeholder: 'مثال: لوحة DB-04 في Zone 02',
    defaultStatus: 'Pass',
    quantityLabel: 'عدد اللوحات',
    codePrefix: 'EP',
  },
  fire_extinguishers: {
    id: 'fire_extinguishers',
    titleAr: 'طفايات الحريق',
    titleEn: 'Fire Extinguishers',
    description: 'فحص ضغط الطفايات وصلاحية التعبئة وتنبيه 30 يوم قبل الانتهاء.',
    placeholder: 'مثال: طفاية بودرة 6 كجم — نقطة B11',
    defaultStatus: 'Pass',
    quantityLabel: 'عدد الطفايات',
    codePrefix: 'FE',
  },
  store_inspection: {
    id: 'store_inspection',
    titleAr: 'تفتيش المخازن',
    titleEn: 'Store Inspection',
    description: 'فحص الترتيب والتهوية وتخزين المواد الكيميائية والوقود.',
    placeholder: 'مثال: تفتيش مخزن المواد القابلة للاشتعال',
    defaultStatus: 'Pass',
    quantityLabel: 'العدد',
    codePrefix: 'SI',
  },
  store_stock: {
    id: 'store_stock',
    titleAr: 'أرصدة المخازن (Store Stock)',
    titleEn: 'Store Stock',
    description: 'إدارة الوارد والمنصرف لمهمات الوقاية (PPE) مع خصم لحظي وربط مباشر بالـ QR.',
    placeholder: 'مثال: خوذ أمان بيضاء',
    defaultStatus: 'Pass',
    quantityLabel: 'الكمية',
  },
  clinic: {
    id: 'clinic',
    titleAr: 'العيادة والأدوية',
    titleEn: 'Clinic',
    description: 'أرصدة الأدوية وصلاحيتها وصرف العلاج مع عزل التشخيص الطبي عن الـ QR العام.',
    placeholder: 'مثال: صرف علاج / جرد أدوية',
    defaultStatus: 'Closed',
    quantityLabel: 'الكمية',
  },
  contractor_violation: {
    id: 'contractor_violation',
    titleAr: 'مخالفات المقاولين',
    titleEn: 'Contractor Violations',
    description: 'توثيق مخالفات شركات المقاولين والخصومات المالية (ج.م) والإجراءات التصحيحية.',
    placeholder: 'مثال: مخالفة شركة السلام — تأخير إزالة المخلفات',
    defaultStatus: 'Open',
    quantityLabel: 'عدد المخالفات',
    codePrefix: 'CV',
  },
  employee_violation: {
    id: 'employee_violation',
    titleAr: 'مخالفات العاملين (NCW)',
    titleEn: 'Employee Violations',
    description: 'تسجيل مخالفات العمال والإنذارات وقائمة الفحص F-P-SF-01-07 القابلة للطباعة.',
    placeholder: 'مثال: عدم ارتداء حزام الأمان على السقالة',
    defaultStatus: 'Open',
    quantityLabel: 'العدد',
    codePrefix: 'NCW',
  },
  contractor_eval: {
    id: 'contractor_eval',
    titleAr: 'تقييم المقاولين',
    titleEn: 'Contractor Eval',
    description: 'تقييم تلقائي (بمعادلة الخصومات المعتمدة) وتقييم يدوي من 6 معايير لشركات المقاولين.',
    placeholder: 'مثال: تقييم شركة المغربل — ديسمبر 2026',
    defaultStatus: 'Pass',
    quantityLabel: 'الدرجة من 100',
  },
};

export const INSPECTION_MODULE_IDS: PortalModuleId[] = [
  'power_tools',
  'heavy_equipment',
  'lifting_equipment',
  'lifting_accessories',
  'safety_harness',
  'vehicles',
  'electric_panels',
  'fire_extinguishers',
  'store_inspection',
];

export const SAFETY_COLOR_CODES: Array<{
  value: SafetyColorCode;
  labelAr: string;
  swatch: string;
}> = [
  { value: '', labelAr: 'بدون لون', swatch: 'bg-slate-200 border-slate-300' },
  { value: 'Green', labelAr: 'أخضر (Green)', swatch: 'bg-emerald-600 border-emerald-700' },
  { value: 'Yellow', labelAr: 'أصفر (Yellow)', swatch: 'bg-amber-400 border-amber-500' },
  { value: 'Brown', labelAr: 'بني (Brown)', swatch: 'bg-amber-800 border-amber-900' },
  { value: 'Blue', labelAr: 'أزرق (Blue)', swatch: 'bg-blue-600 border-blue-700' },
  { value: 'Red', labelAr: 'أحمر — مرفوض (Red)', swatch: 'bg-red-600 border-red-700' },
];

export const NCW_CHECKLIST_ITEMS: Array<{ key: string; ar: string; en: string }> = [
  { key: 'ppe', ar: 'عدم ارتداء مهمات الوقاية الشخصية المناسبة', en: 'Failure to wear proper PPE' },
  { key: 'harness', ar: 'العمل على ارتفاع بدون حزام أمان / ربط صحيح', en: 'Working at height without harness / tie-off' },
  { key: 'scaffold', ar: 'استخدام سقالة غير مفحوصة أو بطاقة حمراء', en: 'Using uninspected / red-tagged scaffold' },
  { key: 'permit', ar: 'بدء عمل بدون تصريح عمل ساري (PTW)', en: 'Working without valid Permit to Work' },
  { key: 'lifting', ar: 'الوقوف أو المرور أسفل حمل معلق', en: 'Standing/passing under suspended load' },
  { key: 'electric', ar: 'توصيلات كهربائية غير آمنة أو بدون تأريض/RCD', en: 'Unsafe electrical connections / missing RCD' },
  { key: 'tools', ar: 'استخدام عدة أو معدة غير مفحوصة / بدون واقي', en: 'Using uninspected or unguarded tool/equipment' },
  { key: 'housekeeping', ar: 'سوء النظافة والترتيب بموقع العمل', en: 'Poor housekeeping / obstructed access' },
  { key: 'fire', ar: 'إشعال أو عمل ساخن بدون طفاية أو مراقب حريق', en: 'Hot work without fire watch/extinguisher' },
  { key: 'smoking', ar: 'التدخين في غير الأماكن المخصصة', en: 'Smoking outside designated areas' },
  { key: 'behavior', ar: 'مخالفة تعليمات السلامة أو سلوك غير آمن', en: 'Disobeying safety instructions / unsafe act' },
];

export const HSE_INSTRUCTIONS_BILINGUAL: Array<{ ar: string; en: string }> = [
  { ar: 'ارتداء مهمات الوقاية الشخصية (PPE) في جميع الأوقات داخل الموقع.', en: 'Wear mandatory PPE at all times inside the site.' },
  { ar: 'الالتزام الكامل بإجراءات وتعليمات السلامة والصحة المهنية.', en: 'Follow all HSE procedures and safe work instructions.' },
  { ar: 'الإبلاغ الفوري عن أي خطر أو حادث أو حادث وشيك.', en: 'Report any hazard, accident, or near miss immediately.' },
  { ar: 'تطبيق إجراءات العزل والتأمين (LOTO) قبل صيانة أي معدة.', en: 'Apply Lockout/Tagout (LOTO) before equipment maintenance.' },
  { ar: 'عدم تنفيذ أي عمل إلا بعد التدريب وتصريح عمل ساري (PTW).', en: 'Do not start work without training and a valid PTW.' },
  { ar: 'استخدام العدد والمعدات السليمة والمفحوصة للغرض المخصص لها.', en: 'Use inspected tools and equipment properly.' },
  { ar: 'الحفاظ على نظافة وترتيب مكان العمل والممرات الآمنة.', en: 'Maintain good housekeeping and clear walkways.' },
  { ar: 'يُمنع الجري أو المزاح الخطر داخل مناطق العمل.', en: 'No running or horseplay inside work areas.' },
  { ar: 'معرفة مخارج الطوارئ ونقاط التجمع ومواقع طفايات الحريق.', en: 'Know emergency exits, assembly points, and fire extinguishers.' },
  { ar: 'التخلص الآمن من المخلفات والمواد الخطرة في الأماكن المخصصة.', en: 'Dispose of waste and hazardous materials safely.' },
];

export const STATUS_LABELS: Record<WorkerStatus, string> = {
  Active: 'نشط',
  Resigned: 'استقال',
  Excluded: 'استبعاد',
};

export const STATUS_LABELS_EN: Record<WorkerStatus, string> = {
  Active: 'Active',
  Resigned: 'Resigned',
  Excluded: 'Excluded',
};

export const PERMIT_STATUS_LABELS: Record<PermitStatus, string> = {
  Open: 'مفتوح',
  Delivered: 'تم التسليم',
  Closed: 'مغلق',
  Cancelled: 'ملغى',
};

export const PORTAL_STATUS_LABELS: Record<PortalEntryStatus, string> = {
  Open: 'مفتوح',
  InProgress: 'قيد المتابعة',
  Closed: 'مغلق',
  Pass: 'مطابق / سليم',
  Fail: 'مرفوض / غير مطابق',
};

export const SEVERITY_LABELS: Record<PortalSeverity, string> = {
  Low: 'منخفض',
  Medium: 'متوسط',
  High: 'عالي',
  Critical: 'حرج',
};

export const RECORD_KIND_LABELS: Record<RecordKind, string> = {
  training: 'تدريب',
  incident: 'حادث / مخالفة',
  ppe: 'مهمات وقاية PPE',
};

export const COMMON_WORK_TYPES = [
  'Cold',
  'Hot',
  'Work at Height',
  'Lifting Works',
  'Confined Spaces',
  'Concrete Pouring',
  'Excavation',
  'Night Shift',
  'Risk Analysis Card',
  'Electrical',
];

export const COMMON_JOBS = [
  'عامل',
  'كهربائي',
  'سباك',
  'نجار',
  'حداد',
  'سائق',
  'فني لحام',
  'مشرف سلامة',
  'مهندس موقع',
];

export const COMMON_HEALTH = [
  'سليم',
  'سكر',
  'ضغط',
  'قلب',
  'حساسية',
  'ربو',
];

export const COMMON_KIN = [
  'أب',
  'أم',
  'أخ',
  'أخت',
  'زوجة',
  'زوج',
  'صديق',
];

export const INJURY_NATURES = ['جروح', 'كسور', 'حروق', 'سحجات', 'إصابة عضلية', 'أخرى'];
export const ACCIDENT_CLASSES = ['Medical Treatment', 'Restricted Work', 'Lost Time'];
export const SCAFFOLD_TYPES = ['Cup Lock', 'Tube', 'Frame'];
export const SCAFFOLD_LOADS = ['Light Duty', 'Medium Duty', 'Heavy Duty'];
export const FIRST_AID_ACTIONS = ['علاج بالموقع (Treated On Site)', 'تحويل للمستشفى (Sent To Hospital)', 'راحة ومتابعة (Rest + Follow Up)'];
export const EMP_VIOLATION_ACTIONS = ['إنذار كتابي', 'خصم يوم', 'خصم يومين', 'خصم 3 أيام', 'استبعاد نهائي'];
export const STORE_CATEGORIES = ['PPE (مهمات وقاية)', 'أدوات ومعدات', 'سلامة وإطفاء', 'خامات ومواد'];
export const INVENTORY_UNITS = ['قطعة', 'زوج', 'علبة', 'شريط', 'زجاجة', 'طقم', 'كجم', 'لتر'];

