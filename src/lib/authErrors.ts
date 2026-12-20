/**
 * Pure Firebase Auth error mapping and email validation helpers (Arabic UI).
 * Never mentions, hints at, or logs legacy plaintext passwords.
 */

export type AppUserRole = 'ADMIN' | 'SUPERVISOR' | 'EMPLOYEE' | 'MEDICAL' | 'VISITOR';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmailAddress(raw: string): boolean {
  return EMAIL_PATTERN.test(raw.trim());
}

function getFirebaseAuthErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code?: unknown }).code || '').trim().toLowerCase();
  }
  const msg = error instanceof Error ? error.message : String(error || '');
  const match = msg.match(/\(?(auth\/[a-z0-9-]+)\)?/i);
  return match ? match[1].toLowerCase() : '';
}

export function mapPasswordResetErrorAr(error: unknown): string {
  const code = getFirebaseAuthErrorCode(error);
  switch (code) {
    case 'auth/invalid-email':
      return 'صيغة البريد الإلكتروني غير صحيحة. يرجى التأكد من كتابته بشكل سليم (مثال: name@company.com).';
    case 'auth/missing-email':
      return 'يرجى إدخال البريد الإلكتروني أولاً.';
    case 'auth/user-not-found':
      return 'هذا البريد الإلكتروني غير مسجل حالياً في النظام الجديد. تواصل مع مدير النظام لتفعيل حسابك أو استخدم تسجيل الدخول بحساب Google المعتمد.';
    case 'auth/too-many-requests':
      return 'تم إرسال عدد كبير من الطلبات خلال وقت قصير. يرجى الانتظار بضع دقائق ثم المحاولة مرة أخرى.';
    case 'auth/network-request-failed':
      return 'تعذّر الاتصال بخدمة المصادقة. يرجى التحقق من اتصال الإنترنت والمحاولة مجدداً.';
    case 'auth/operation-not-allowed':
      return 'ميزة إعادة تعيين كلمة المرور غير مفعّلة حالياً في إعدادات Firebase Auth. يرجى التواصل مع مدير النظام.';
    default:
      return 'تعذّر إرسال رابط إعادة تعيين كلمة المرور حالياً. يرجى المحاولة لاحقاً أو التواصل مع مدير النظام.';
  }
}

export function mapEmailSignInErrorAr(error: unknown): string {
  const code = getFirebaseAuthErrorCode(error);
  switch (code) {
    case 'auth/invalid-email':
      return 'صيغة البريد الإلكتروني غير صحيحة.';
    case 'auth/missing-password':
      return 'يرجى إدخال كلمة المرور.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'بيانات الدخول غير صحيحة أو الحساب غير مفعّل بعد. يمكنك استخدام خيار «نسيت كلمة المرور؟» لإعادة التعيين عبر بريدك.';
    case 'auth/too-many-requests':
      return 'تم إيقاف محاولات الدخول مؤقتاً لتعدد المحاولات. يرجى الانتظار قليلاً أو إعادة تعيين كلمة المرور.';
    case 'auth/user-disabled':
      return 'تم تعطيل هذا الحساب. يرجى التواصل مع مدير النظام.';
    case 'auth/network-request-failed':
      return 'تعذّر الاتصال بخدمة المصادقة. تحقق من اتصال الإنترنت.';
    case 'auth/operation-not-allowed':
      return 'تسجيل الدخول بالبريد الإلكتروني غير مفعّل حالياً في Firebase Auth. يمكنك استخدام Google Sign-In.';
    default:
      return 'تعذّر تسجيل الدخول حالياً. يرجى المحاولة مجدداً.';
  }
}

export function mapGoogleSignInErrorAr(error: unknown): string {
  const code = getFirebaseAuthErrorCode(error);
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'تم إلغاء نافذة تسجيل الدخول بحساب Google.';
  }
  if (code === 'auth/popup-blocked') {
    return 'المتصفح حجب نافذة تسجيل الدخول. يرجى السماح بالنوافذ المنبثقة ثم إعادة المحاولة.';
  }
  if (code === 'auth/network-request-failed') {
    return 'تعذّر الاتصال بخدمة Google للمصادقة. تحقق من اتصال الإنترنت.';
  }
  return 'تعذّر تسجيل الدخول بحساب Google حالياً.';
}
