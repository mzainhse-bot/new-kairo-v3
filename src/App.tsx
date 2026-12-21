import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { KeyRound, LogIn, QrCode, Search } from 'lucide-react';
import { auth, testConnection } from './lib/firebase';
import { resolveUserRole } from './lib/hseService';
import type { AppUserRole } from './lib/authErrors';
import type { QrSettings } from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { QrProfileView } from './components/QrProfileView';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthLoginModal } from './components/AuthLoginModal';
import { VisitorPendingScreen } from './components/VisitorPendingScreen';
import { RmedLogo } from './components/RmedLogo';

function readInitialCode(): string {
  const params = new URLSearchParams(window.location.search);
  return (params.get('code') || params.get('id') || '').trim();
}

function AppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<AppUserRole>('VISITOR');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'signin' | 'reset'>('signin');

  const [activeCode, setActiveCode] = useState<string>(() => readInitialCode());
  const [lookupInput, setLookupInput] = useState('');
  const [qrSettings, setQrSettings] = useState<QrSettings>({
    baseUrl: typeof window !== 'undefined' ? window.location.origin : '',
    companyLabel: 'RMED HSE MANAGEMENT',
  });

  const isAdmin = userRole === 'ADMIN';

  const refreshCurrentUserRole = useCallback(async (targetUser: User | null) => {
    if (!targetUser) {
      setUserRole('VISITOR');
      return;
    }
    const role = await resolveUserRole(
      targetUser.uid,
      targetUser.email,
      targetUser.emailVerified,
    );
    setUserRole(role);
  }, []);

  useEffect(() => {
    void testConnection();
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      await refreshCurrentUserRole(currentUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, [refreshCurrentUserRole]);

  useEffect(() => {
    const handlePopState = () => {
      setActiveCode(readInitialCode());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateToCode = (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    const url = new URL(window.location.href);
    url.searchParams.set('code', trimmed);
    window.history.pushState({}, '', url.toString());
    setActiveCode(trimmed);
  };

  const navigateHome = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('code');
    url.searchParams.delete('id');
    window.history.pushState({}, '', url.toString());
    setActiveCode('');
  };

  const openAuthModal = (mode: 'signin' | 'reset') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  };

  const handleLookupSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!lookupInput.trim()) return;
    navigateToCode(lookupInput.trim());
  };

  // Public QR badge route: opens immediately without forcing login
  if (activeCode) {
    return (
      <QrProfileView
        code={activeCode}
        isAdmin={isAdmin}
        qrBaseUrl={qrSettings.baseUrl || window.location.origin}
        companyLabel={qrSettings.companyLabel}
        onSearchCode={navigateToCode}
        onBackHome={navigateHome}
      />
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#f4f6f9] flex flex-col items-center justify-center gap-4 p-6">
        <RmedLogo variant="light" size="lg" />
        <div className="text-sm font-semibold text-slate-600">جاري تجهيز نظام RMED...</div>
      </div>
    );
  }

  if (user && isAdmin) {
    return (
      <AdminDashboard
        user={user}
        onOpenProfile={navigateToCode}
        onQrSettingsChanged={setQrSettings}
      />
    );
  }

  // Signed-in non-admin (defaults to VISITOR — pending admin approval in /userRoles/{uid})
  if (user && !isAdmin) {
    return (
      <VisitorPendingScreen
        user={user}
        role={userRole}
        onSignOut={async () => {
          await signOut(auth);
        }}
        onRefreshRole={() => refreshCurrentUserRole(user)}
        onLookupCode={navigateToCode}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f6f9] flex flex-col">
      <div className="hazard-stripe" />

      {/* Clean 3-zone top bar */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <RmedLogo variant="light" size="md" />

          <nav className="hidden sm:flex items-center gap-6 text-sm font-semibold text-slate-600">
            <a href="#qr-lookup" className="hover:text-[#0f2a4d] whitespace-nowrap shrink-0">
              فحص كارنيه QR
            </a>
            <a href="#overview" className="hover:text-[#0f2a4d] whitespace-nowrap shrink-0">
              مزايا النظام
            </a>
          </nav>

          <button
            type="button"
            onClick={() => openAuthModal('signin')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            تسجيل الدخول
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 space-y-10">
        {/* Balanced 2-column Hero */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-8 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <h1
                className="text-3xl sm:text-4xl font-extrabold text-[#0f2a4d] leading-tight"
                style={{ textWrap: 'balance' }}
              >
                إدارة ملفات السلامة والكارنيهات الذكية المرتبطة بـ QR
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                اربط بيانات العمال والتدريبات والحوادث ومهمات الوقاية (PPE) مباشرة برابط الـ QR المطبوع على الكارنيه مع استهلاك منخفض جداً لقاعدة Firebase المجانية وحماية كاملة للبيانات الشخصية.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-[#0f2a4d] hover:bg-[#0a1f3a] rounded-lg cursor-pointer"
              >
                <LogIn className="w-4 h-4 text-[#f5c842]" />
                دخول المشرفين والإدارة
              </button>
              <button
                type="button"
                onClick={() => openAuthModal('reset')}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-[#0f2a4d] bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
              >
                <KeyRound className="w-4 h-4 text-[#f97316]" />
                نسيت كلمة المرور / إعادة تعيين كلمة المرور
              </button>
            </div>

            {/* Instant public QR code lookup */}
            <div id="qr-lookup" className="space-y-3 pt-4 border-t border-slate-100">
              <label htmlFor="qr-search" className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <QrCode className="w-4 h-4 text-[#0f2a4d]" />
                افتح ملف أي عامل عبر كود الكارنيه
              </label>
              <form onSubmit={handleLookupSubmit} className="flex gap-2">
                <input
                  id="qr-search"
                  type="text"
                  dir="ltr"
                  value={lookupInput}
                  onChange={(e) => setLookupInput(e.target.value)}
                  placeholder="RM-9751"
                  className="flex-1 px-4 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] whitespace-nowrap cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                  عرض الملف
                </button>
              </form>
            </div>
          </div>

          <div className="lg:col-span-6 relative rounded-2xl overflow-hidden border border-slate-200 min-h-[280px] bg-[#0f223d]">
            <img
              src="/src/assets/images/rmed_hse_hero_1797683406337.jpg"
              alt="فريق مهندسي السلامة والصحة المهنية في موقع العمل"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0a1f3a]/85 via-[#0a1f3a]/25 to-transparent flex flex-col justify-end p-6 text-white">
              <div className="text-lg font-bold">مسح فوري · قراءة واحدة لكل كارنيه</div>
              <div className="text-xs text-slate-200 mt-1">
                بيانات التدريب والمخالفات والـ PPE تتحدث لحظياً دون استنزاف حصة Firebase اليومية.
              </div>
            </div>
          </div>
        </section>

        {/* Clean 3-column architectural summary */}
        <section id="overview" className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
            <h2 className="text-base font-bold text-[#0f2a4d]">01. ربط مباشر بكود الـ QR</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              كل عامل يُحفظ بكوده الموحد كمعرّف مباشر، وعند طباعة الكارنيه يولّد النظام رمز QR يفتح ملفه الفوري مع خيار تخصيص رابط الاستضافة الخارجي.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
            <h2 className="text-base font-bold text-[#0f2a4d]">02. توفير أقصى للباقة المجانية</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              بدلاً من مسح مئات المستندات في كل زيارة، يقرأ ملف الكارنيه مستنداً واحداً وسجلاته فقط مما يضاعف قدرة الباقة المجانية عشرات المرات.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
            <h2 className="text-base font-bold text-[#0f2a4d]">03. عزل البيانات الحساسة</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              الرقم القومي وأرقام الهواتف والحالة الصحية تبقى محمية للمشرفين المسجلين فقط، بينما يعرض المسح العام بطاقة السلامة والتدريبات ومهمات الوقاية.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white py-5 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
        <RmedLogo variant="light" size="sm" />
        <span>RMED • HSE Management System</span>
      </footer>

      {authModalOpen && (
        <AuthLoginModal
          open
          initialMode={authModalMode}
          onClose={() => setAuthModalOpen(false)}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
