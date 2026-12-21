import { useState, type FormEvent } from 'react';
import {
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
} from 'firebase/auth';
import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  ShieldCheck,
  X,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import {
  isValidEmailAddress,
  mapEmailSignInErrorAr,
  mapGoogleSignInErrorAr,
  mapPasswordResetErrorAr,
} from '../lib/authErrors';
import { RmedLogo } from './RmedLogo';

interface AuthLoginModalProps {
  open: boolean;
  initialMode?: 'signin' | 'reset';
  onClose: () => void;
}

export function AuthLoginModal({
  open,
  initialMode = 'signin',
  onClose,
}: AuthLoginModalProps) {
  const [mode, setMode] = useState<'signin' | 'reset'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!open) return null;

  const resetMessages = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleClose = () => {
    setPassword('');
    resetMessages();
    onClose();
  };

  const switchMode = (next: 'signin' | 'reset') => {
    setMode(next);
    setPassword('');
    resetMessages();
  };

  const handleGoogleLogin = async () => {
    resetMessages();
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
      handleClose();
    } catch (err) {
      setErrorMsg(mapGoogleSignInErrorAr(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSignIn = async (e: FormEvent) => {
    e.preventDefault();
    resetMessages();
    const cleanEmail = email.trim();
    if (!isValidEmailAddress(cleanEmail)) {
      setErrorMsg('صيغة البريد الإلكتروني غير صحيحة.');
      return;
    }
    if (!password) {
      setErrorMsg('يرجى إدخال كلمة المرور.');
      return;
    }
    setSubmitting(true);
    try {
      await signInWithEmailAndPassword(auth, cleanEmail, password);
      setPassword('');
      handleClose();
    } catch (err) {
      setPassword('');
      setErrorMsg(mapEmailSignInErrorAr(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordReset = async (e: FormEvent) => {
    e.preventDefault();
    resetMessages();
    const cleanEmail = email.trim();
    if (!isValidEmailAddress(cleanEmail)) {
      setErrorMsg('صيغة البريد الإلكتروني غير صحيحة. يرجى كتابته بشكل سليم (مثال: name@company.com).');
      return;
    }
    setSubmitting(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setSuccessMsg(
        'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني (إذا كان الحساب مسجلاً). يرجى مراجعة البريد الوارد ورسائل البريد غير المرغوب فيه (Spam).',
      );
    } catch (err) {
      setErrorMsg(mapPasswordResetErrorAr(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="rmed-glass-theme fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={handleClose}
    >
      <div
        className="bg-slate-900/65 backdrop-blur-lg rounded-2xl border border-white/20 w-full max-w-md overflow-hidden shadow-2xl text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-slate-950/45 border-b border-white/15 px-6 py-4 flex items-center justify-between text-white">
          <RmedLogo variant="dark" showSubtext />
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-extrabold text-[#0f223d] flex items-center gap-2">
              {mode === 'signin' ? (
                <>
                  <LogIn className="w-5 h-5 text-[#f97316]" />
                  تسجيل الدخول إلى RMED
                </>
              ) : (
                <>
                  <KeyRound className="w-5 h-5 text-[#f97316]" />
                  إعادة تعيين كلمة المرور
                </>
              )}
            </h2>
            <p className="text-xs text-slate-500">
              {mode === 'signin'
                ? 'استخدم حساب Google المعتمد أو البريد الإلكتروني المسجّل في Firebase Auth.'
                : 'أدخل بريدك الإلكتروني المسجّل وسيرسل لك النظام رابطاً رسمياً آمناً لإعادة تعيين كلمة المرور.'}
            </p>
          </div>

          {errorMsg && (
            <div className="px-3.5 py-2.5 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded-lg leading-relaxed">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="px-3.5 py-3 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2 leading-relaxed">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {mode === 'signin' ? (
            <div className="space-y-4">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleGoogleLogin()}
                className="w-full py-2.5 px-4 text-sm font-bold text-white bg-[#0f223d] hover:bg-[#19355c] disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <LogIn className="w-4 h-4 text-[#f5c842]" />
                المتابعة بحساب Google
              </button>

              <div className="flex items-center gap-3 text-[11px] text-slate-400">
                <div className="h-px flex-1 bg-slate-200" />
                <span>أو عبر البريد الإلكتروني</span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>

              <form onSubmit={(e) => void handleEmailSignIn(e)} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="auth-email" className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    البريد الإلكتروني
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    dir="ltr"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="auth-password" className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-slate-400" />
                      كلمة المرور
                    </label>
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="text-[11px] font-bold text-[#f97316] hover:underline cursor-pointer"
                    >
                      نسيت كلمة المرور؟
                    </button>
                  </div>
                  <input
                    id="auth-password"
                    type="password"
                    dir="ltr"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-sm font-bold text-[#0f223d] bg-[#f5ecd0] hover:bg-[#efe0b0] border border-[#d4af37] disabled:opacity-50 rounded-xl cursor-pointer transition-colors"
                >
                  {submitting ? 'جاري تسجيل الدخول...' : 'دخول بالبريد الإلكتروني'}
                </button>
              </form>
            </div>
          ) : (
            <form onSubmit={(e) => void handlePasswordReset(e)} className="space-y-4">
              <div className="space-y-1">
                <label htmlFor="reset-email" className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  البريد الإلكتروني المسجّل
                </label>
                <input
                  id="reset-email"
                  type="email"
                  dir="ltr"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-bold text-white bg-[#f97316] hover:bg-[#ea580c] disabled:opacity-50 rounded-xl cursor-pointer transition-colors"
              >
                {submitting ? 'جاري إرسال الرابط...' : 'إرسال رابط إعادة التعيين'}
              </button>

              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="w-full py-2 text-xs font-bold text-slate-600 hover:text-[#0f223d] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                العودة إلى تسجيل الدخول
              </button>
            </form>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-start gap-2 text-[11px] text-slate-500 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              يبدأ أي مستخدم جديد تلقائياً بدور <strong dir="ltr">VISITOR</strong> (بانتظار اعتماد المدير)، ولا يستخدم النظام أي كلمات مرور نصية من النظام القديم.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
