export interface EgyptianIdInfo {
  valid: boolean;
  error?: string;
  nationalId: string;
  birthDate?: string; // YYYY-MM-DD
  age?: number;
  governorate?: string;
  gender?: 'ذكر' | 'أنثى';
  ageEligible?: boolean;
  ageError?: string;
}

const GOVERNORATES: Record<string, string> = {
  '01': 'القاهرة',
  '02': 'الإسكندرية',
  '03': 'بورسعيد',
  '04': 'السويس',
  '11': 'دمياط',
  '12': 'الدقهلية',
  '13': 'الشرقية',
  '14': 'القليوبية',
  '15': 'كفر الشيخ',
  '16': 'الغربية',
  '17': 'المنوفية',
  '18': 'البحيرة',
  '19': 'الإسماعيلية',
  '21': 'الجيزة',
  '22': 'بني سويف',
  '23': 'الفيوم',
  '24': 'المنيا',
  '25': 'أسيوط',
  '26': 'سوهاج',
  '27': 'قنا',
  '28': 'أسوان',
  '29': 'الأقصر',
  '31': 'البحر الأحمر',
  '32': 'الوادي الجديد',
  '33': 'مطروح',
  '34': 'شمال سيناء',
  '35': 'جنوب سيناء',
  '88': 'خارج جمهورية مصر العربية',
};

export function calculateAgeYears(birthDateIso: string, referenceDate = new Date()): number {
  const [y, m, d] = birthDateIso.split('-').map(Number);
  let age = referenceDate.getFullYear() - y;
  const monthDiff = referenceDate.getMonth() + 1 - m;
  if (monthDiff < 0 || (monthDiff === 0 && referenceDate.getDate() < d)) {
    age--;
  }
  return age;
}

/**
 * Validates and extracts birth date, age, governorate, and gender
 * from an official 14-digit Egyptian National ID.
 * Also enforces the HSE working age gate: 18 <= age <= 60.
 */
export function parseEgyptianNationalId(raw: string): EgyptianIdInfo {
  const cleaned = String(raw || '').replace(/\s+/g, '').replace(/[٠-٩]/g, (d) =>
    String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)),
  );

  if (!cleaned) {
    return {
      valid: false,
      nationalId: '',
      error: 'رقم البطاقة (الرقم القومي) مطلوب.',
    };
  }

  if (!/^\d+$/.test(cleaned)) {
    return {
      valid: false,
      nationalId: cleaned,
      error: 'الرقم القومي يجب أن يحتوي على أرقام فقط.',
    };
  }

  if (cleaned.length !== 14) {
    return {
      valid: false,
      nationalId: cleaned,
      error: `الرقم القومي يجب أن يتكون من 14 رقماً (الحالي: ${cleaned.length}).`,
    };
  }

  const centuryDigit = cleaned[0];
  if (centuryDigit !== '2' && centuryDigit !== '3') {
    return {
      valid: false,
      nationalId: cleaned,
      error: 'الرقم الأول من البطاقة غير صحيح (يجب أن يكون 2 أو 3).',
    };
  }

  const yearPrefix = centuryDigit === '2' ? 1900 : 2000;
  const year = yearPrefix + Number(cleaned.slice(1, 3));
  const month = Number(cleaned.slice(3, 5));
  const day = Number(cleaned.slice(5, 7));

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return {
      valid: false,
      nationalId: cleaned,
      error: 'تاريخ الميلاد المستخرج من الرقم القومي غير صالح.',
    };
  }

  const dateObj = new Date(Date.UTC(year, month - 1, day));
  if (
    dateObj.getUTCFullYear() !== year ||
    dateObj.getUTCMonth() !== month - 1 ||
    dateObj.getUTCDate() !== day
  ) {
    return {
      valid: false,
      nationalId: cleaned,
      error: 'تاريخ الميلاد في الرقم القومي غير موجود في التقويم.',
    };
  }

  const now = new Date();
  if (dateObj.getTime() > now.getTime()) {
    return {
      valid: false,
      nationalId: cleaned,
      error: 'تاريخ الميلاد في الرقم القومي لا يمكن أن يكون في المستقبل.',
    };
  }

  const govCode = cleaned.slice(7, 9);
  const governorate = GOVERNORATES[govCode];
  if (!governorate) {
    return {
      valid: false,
      nationalId: cleaned,
      error: `كود المحافظة (${govCode}) غير صالح في الرقم القومي المصري.`,
    };
  }

  const genderDigit = Number(cleaned[12]);
  const gender: 'ذكر' | 'أنثى' = genderDigit % 2 === 1 ? 'ذكر' : 'أنثى';
  const birthDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const age = calculateAgeYears(birthDate, now);

  let ageEligible = true;
  let ageError: string | undefined;
  if (age < 18) {
    ageEligible = false;
    ageError = `مرفوض: عمر العامل ${age} سنة (أقل من الحد الأدنى المسموح به وهو 18 سنة).`;
  } else if (age > 60) {
    ageEligible = false;
    ageError = `مرفوض: عمر العامل ${age} سنة (أكبر من الحد الأقصى المسموح به وهو 60 سنة).`;
  }

  return {
    valid: true,
    nationalId: cleaned,
    birthDate,
    age,
    governorate,
    gender,
    ageEligible,
    ageError,
  };
}
