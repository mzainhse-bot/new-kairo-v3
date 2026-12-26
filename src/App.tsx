import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Camera,
  Globe,
  HardHat,
  KeyRound,
  LogIn,
  QrCode,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { auth, testConnection } from './lib/firebase';
import { resolveUserRole } from './lib/hseService';
import { registerPendingVisitorIfMissing } from './lib/userRolesService';
import {
  formatPortalCount,
  loadPublicPortalStats,
  type PublicPortalStats,
} from './lib/publicStatsService';
import type { AppUserRole } from './lib/authErrors';
import {
  appRoleToCanonicalRole,
  buildActivePermissions,
  DEFAULT_PERMISSIONS_MATRIX,
  loadPermissionsMatrix,
  PermissionsContext,
  type PermissionsMatrix,
} from './lib/permissionsService';
import type { QrSettings, Worker } from './types';
import { extractQrLookupToken } from './lib/validation';
import { ErrorBoundary } from './components/ErrorBoundary';
import { QrProfileView } from './components/QrProfileView';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthLoginModal } from './components/AuthLoginModal';
import { VisitorPendingScreen } from './components/VisitorPendingScreen';
import { NewKairoBackdrop } from './components/NewKairoBackdrop';
import { RmedLogo } from './components/RmedLogo';
import { PortalModuleView } from './components/PortalModuleView';
import { QrScannerModal } from './components/QrScannerModal';

type PortalLang = 'ar' | 'en';

const COPY = {
  ar: {
    dir: 'rtl' as const,
    navHome: 'الرئيسية',
    navPermits: 'التحقق من التصاريح',
    navSearch: 'البحث السريع',
    navSupport: 'الدعم الفني',
    signInBtn: 'تسجيل الدخول',
    kicker: 'بوابة الزوار والموظفين · مشروع NEWKAIRO',
    title: 'منصة RMED لإدارة السلامة والصحة المهنية',
    subtitle: 'بوابة مشروع NEWKAIRO - حي الأعمال والتجزئة (G Developments)',
    ctaPrimary: 'تسجيل الدخول إلى RMED',
    ctaSecondary: 'التحقق السريع عبر رمز QR للعمال',
    qrLabel: 'افتح ملف أي عامل أو تحقق من صلاحية الكارنيه مباشرة',
    qrSubmit: 'عرض الملف',
    securityNote: 'يبدأ أي مستخدم جديد تلقائياً بدور VISITOR بانتظار اعتماد الإدارة.',
    statsHeading: 'مؤشرات المشروع المباشرة',
    statsWorkers: 'العمال المقيدون',
    statsPermits: 'تصاريح العمل',
    statsTraining: 'سجلات التدريب',
    statsSafeHours: 'ساعات العمل الآمنة',
    statsSafeHoursUnit: 'ساعة',
    statsStatus: 'حالة المشروع',
    statusActive: 'نشط',
    statusPaused: 'متوقف مؤقتاً',
    statsUnpublishedNote: 'تُعرض الأرقام الفعلية بعد نشرها من لوحة الإدارة.',
    supportTitle: 'الدعم الفني وحسابات المستخدمين',
    supportDesc: 'لتفعيل الحسابات الجديدة أو طلب صلاحيات إشرافية، تواصل مع مسؤول السلامة (HSE Admin) أو أعد تعيين كلمة المرور عبر بريدك المسجّل.',
    resetLink: 'نسيت كلمة المرور / إعادة تعيين كلمة المرور',
    loading: 'جاري تجهيز منصة RMED...',
    langToggle: 'EN',
  },
  en: {
    dir: 'ltr' as const,
    navHome: 'Home',
    navPermits: 'Permit Check',
    navSearch: 'Quick Search',
    navSupport: 'Support',
    signInBtn: 'Sign In',
    kicker: 'Visitors & Staff Portal · NEWKAIRO Project',
    title: 'RMED HSE Management Platform',
    subtitle: 'NEWKAIRO Project Portal — Business & Retail District (G Developments)',
    ctaPrimary: 'Sign In to RMED',
    ctaSecondary: 'Quick Worker QR Verification',
    qrLabel: 'Open any worker file or verify badge validity directly',
    qrSubmit: 'View File',
    securityNote: 'Every new user starts automatically as VISITOR pending admin approval.',
    statsHeading: 'Project Live Indicators',
    statsWorkers: 'Registered Workers',
    statsPermits: 'Work Permits',
    statsTraining: 'Training Records',
    statsSafeHours: 'Safe Man Hours',
    statsSafeHoursUnit: 'hrs',
    statsStatus: 'Project Status',
    statusActive: 'Active',
    statusPaused: 'Paused',
    statsUnpublishedNote: 'Verified counts appear here once published by Admin.',
    supportTitle: 'Technical Support & Accounts',
    supportDesc: 'To activate a new account or request supervisor privileges, contact the HSE Admin or reset your password via your registered email.',
    resetLink: 'Forgot Password / Reset Password',
    loading: 'Preparing RMED Platform...',
    langToggle: 'AR',
  },
} as const;

function readInitialCode(): string {
  const params = new URLSearchParams(window.location.search);
  const direct =
    params.get('code') ||
    params.get('id') ||
    params.get('workerId') ||
    params.get('worker_id') ||
    params.get('employeeId') ||
    params.get('employee_id') ||
    params.get('empId') ||
    params.get('qrCode') ||
    params.get('qr') ||
    params.get('nationalId') ||
    params.get('nid') ||
    params.get('legacyId') ||
    params.get('worker') ||
    '';
  if (direct.trim()) return extractQrLookupToken(direct);
  if (window.location.hash) {
    const hashToken = extractQrLookupToken(window.location.hash);
    if (hashToken && !hashToken.startsWith('#')) return hashToken;
  }
  const path = window.location.pathname || '';
  if (/\/(?:workers?|qr|badge|card|profile|employee)\//i.test(path)) {
    return extractQrLookupToken(window.location.href);
  }
  return '';
}

function readIsPublicObsMode(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.get('public') === '1' || params.get('mode') === 'report';
}

function AppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<AppUserRole>('VISITOR');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'signin' | 'reset'>('signin');
  const [lang, setLang] = useState<PortalLang>('ar');

  const [activeCode, setActiveCode] = useState<string>(() => readInitialCode());
  const [activeWorker, setActiveWorker] = useState<Worker | null>(null);
  const [isPublicObs, setIsPublicObs] = useState<boolean>(() => readIsPublicObsMode());
  const [lookupInput, setLookupInput] = useState('');
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [publicStats, setPublicStats] = useState<PublicPortalStats | null>(null);
  const [permissionsMatrix, setPermissionsMatrix] = useState<PermissionsMatrix>(DEFAULT_PERMISSIONS_MATRIX);
  const [qrSettings, setQrSettings] = useState<QrSettings>({
    baseUrl: typeof window !== 'undefined' ? window.location.origin : '',
    companyLabel: 'RMED HSE MANAGEMENT',
  });

  const qrInputRef = useRef<HTMLInputElement | null>(null);
  const isAdmin = userRole === 'ADMIN';
  const canEnterDashboard =
    Boolean(user) && (isAdmin || userRole === 'SUPERVISOR' || userRole === 'EMPLOYEE');
  const activePermissions = buildActivePermissions(
    appRoleToCanonicalRole(userRole, user?.email, user?.emailVerified),
    permissionsMatrix,
    user,
    userRole !== 'VISITOR' || !user,
  );
  const t = COPY[lang];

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
    if (role === 'VISITOR') {
      void registerPendingVisitorIfMissing(targetUser);
    }
  }, []);

  const didInitRef = useRef(false);

  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    void testConnection();
    let active = true;
    void loadPublicPortalStats(false).then((stats) => {
      if (active) setPublicStats(stats);
    });
    void loadPermissionsMatrix(false).then((matrix) => {
      if (active) setPermissionsMatrix(matrix);
    });
    return () => {
      active = false;
    };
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
      setActiveWorker(null);
      setIsPublicObs(readIsPublicObsMode());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateToCode = (code: string, worker?: Worker) => {
    const trimmed = extractQrLookupToken(code);
    if (!trimmed) return;
    const url = new URL(window.location.href);
    url.searchParams.set('code', trimmed);
    window.history.pushState({}, '', url.toString());
    setActiveWorker(worker || null);
    setActiveCode(trimmed);
  };

  const navigateHome = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('code');
    url.searchParams.delete('id');
    window.history.pushState({}, '', url.toString());
    setActiveWorker(null);
    setActiveCode('');
  };

  const openAuthModal = (mode: 'signin' | 'reset') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  };

  const handleLookupSubmit = (e: FormEvent) => {
    e.preventDefault();
    const token = extractQrLookupToken(lookupInput);
    if (!token) return;
    navigateToCode(token);
  };

  const focusQrLookup = () => {
    const section = document.getElementById('qr-lookup');
    section?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => qrInputRef.current?.focus(), 250);
  };

  // Public QR badge route: opens immediately without forcing login
  if (activeCode) {
    return (
      <PermissionsContext.Provider value={activePermissions}>
        <QrProfileView
          code={activeCode}
          isAdmin={isAdmin}
          qrBaseUrl={(typeof window !== 'undefined' && window.location?.origin) || qrSettings.baseUrl || ''}
          companyLabel={qrSettings.companyLabel}
          initialWorker={activeWorker}
          onSearchCode={(nextCode) => navigateToCode(nextCode)}
          onBackHome={navigateHome}
        />
      </PermissionsContext.Provider>
    );
  }

  if (!authReady) {
    return (
      <PermissionsContext.Provider value={activePermissions}>
        <div className="rmed-glass-theme relative isolate min-h-screen flex flex-col items-center justify-center gap-4 p-6">
          <NewKairoBackdrop variant="hero" />
          <div className="backdrop-blur-md bg-slate-900/65 border border-white/15 rounded-2xl px-8 py-6 flex flex-col items-center gap-4 text-white">
            <RmedLogo variant="dark" size="lg" />
            <div className="text-sm font-semibold text-slate-200">{t.loading}</div>
          </div>
        </div>
      </PermissionsContext.Provider>
    );
  }

  if (user && canEnterDashboard) {
    return (
      <PermissionsContext.Provider value={activePermissions}>
        <AdminDashboard
          user={user}
          userRole={userRole}
          onMatrixChanged={setPermissionsMatrix}
          onOpenProfile={navigateToCode}
          onQrSettingsChanged={setQrSettings}
        />
      </PermissionsContext.Provider>
    );
  }

  // Public / Guest Quick Reporting Mode for Safety Observations (Navigation Lock — NO new route/page/tab)
  if (isPublicObs && !(user && isAdmin)) {
    return (
      <PermissionsContext.Provider value={activePermissions}>
        <div dir="rtl" className="rmed-glass-theme relative isolate min-h-screen text-white p-4 sm:p-6">
          <NewKairoBackdrop variant="hero" />
          <div className="max-w-5xl mx-auto">
            <PortalModuleView
              moduleId="observation"
              entries={[]}
              workers={[]}
              globalSearch=""
              onOpenProfile={() => {}}
              onRefresh={async () => {}}
              isPublicGuestMode
            />
          </div>
        </div>
      </PermissionsContext.Provider>
    );
  }

  // Signed-in non-admin (defaults to VISITOR — pending admin approval in /userRoles/{uid})
  if (user && !isAdmin) {
    return (
      <PermissionsContext.Provider value={activePermissions}>
        <VisitorPendingScreen
          user={user}
          role={userRole}
          onSignOut={async () => {
            await signOut(auth);
          }}
          onRefreshRole={() => refreshCurrentUserRole(user)}
          onLookupCode={navigateToCode}
        />
      </PermissionsContext.Provider>
    );
  }

  const projectIsActive = !publicStats || publicStats.projectStatus === 'ACTIVE';

  return (
    <PermissionsContext.Provider value={activePermissions}>
    <div dir={t.dir} className="rmed-glass-theme relative isolate min-h-screen flex flex-col text-white">
      <NewKairoBackdrop variant="hero" />

      {/* Transparent Glass Header */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-slate-950/45 border-b border-white/15">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a href="#hero" className="shrink-0">
            <RmedLogo variant="dark" size="md" />
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-slate-100">
            <a href="#hero" className="hover:text-[#f5d878] transition-colors whitespace-nowrap shrink-0">
              {t.navHome}
            </a>
            <button
              type="button"
              onClick={focusQrLookup}
              className="hover:text-[#f5d878] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t.navPermits}
            </button>
            <button
              type="button"
              onClick={focusQrLookup}
              className="hover:text-[#f5d878] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t.navSearch}
            </button>
            <a href="#support" className="hover:text-[#f5d878] transition-colors whitespace-nowrap shrink-0">
              {t.navSupport}
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-lg cursor-pointer whitespace-nowrap"
              aria-label="Switch language"
            >
              <Globe className="w-3.5 h-3.5" />
              <span className="font-mono">{t.langToggle}</span>
            </button>
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-[#0f223d] bg-[#f5d878] hover:bg-[#e8c65c] rounded-lg whitespace-nowrap cursor-pointer transition-colors"
            >
              <LogIn className="w-4 h-4" />
              {t.signInBtn}
            </button>
          </div>
        </div>
      </header>

      {/* Main Hero Glassmorphism Layout + Floating Stats Card */}
      <main id="hero" className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 flex flex-col justify-between gap-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end my-auto">
          {/* Primary Glassmorphism Hero Card */}
          <section className="lg:col-span-7 backdrop-blur-md bg-slate-900/65 border border-white/15 rounded-2xl p-6 sm:p-9 space-y-6 shadow-2xl">
            <div className="space-y-3">
              <div className="text-xs font-bold text-[#f5d878] tracking-wide">
                {t.kicker}
              </div>
              <h1
                className="text-3xl sm:text-4xl lg:text-[42px] font-extrabold text-white leading-[1.2]"
                style={{ textWrap: 'balance' }}
              >
                {t.title}
              </h1>
              <p className="text-sm sm:text-base text-slate-200 leading-relaxed max-w-2xl">
                {t.subtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-extrabold text-[#0f223d] bg-[#f5d878] hover:bg-[#ecc755] rounded-xl cursor-pointer transition-colors"
              >
                <LogIn className="w-4 h-4" />
                {t.ctaPrimary}
              </button>
              {activePermissions.canSearchQr && (
                <button
                  type="button"
                  onClick={focusQrLookup}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-bold text-white bg-white/10 hover:bg-white/20 border border-white/25 rounded-xl cursor-pointer transition-colors"
                >
                  <QrCode className="w-4 h-4 text-[#f5d878]" />
                  {t.ctaSecondary}
                </button>
              )}
            </div>

            {/* Inline Quick QR Worker Lookup */}
            {activePermissions.canSearchQr && (
            <div id="qr-lookup" className="pt-5 border-t border-white/15 space-y-2.5">
              <label
                htmlFor="qr-search"
                className="text-xs font-semibold text-slate-200 flex items-center gap-1.5"
              >
                <HardHat className="w-4 h-4 text-[#f5d878]" />
                {t.qrLabel}
              </label>
              <form onSubmit={handleLookupSubmit} className="flex flex-col sm:flex-row gap-2">
                <input
                  ref={qrInputRef}
                  id="qr-search"
                  type="text"
                  dir="ltr"
                  value={lookupInput}
                  onChange={(e) => setLookupInput(e.target.value)}
                  placeholder="RM-9751"
                  className="flex-1 px-4 py-2.5 text-sm font-mono text-white placeholder:text-slate-400 bg-slate-950/55 border border-white/20 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#f5d878]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm font-bold text-white bg-[#f97316] hover:bg-[#ea580c] rounded-xl whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Search className="w-4 h-4" />
                  {t.qrSubmit}
                </button>
                <button
                  type="button"
                  onClick={() => setQrScannerOpen(true)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-bold text-[#0f223d] bg-[#f5d878] hover:bg-[#e8c65c] rounded-xl whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Camera className="w-4 h-4" />
                  {lang === 'ar' ? 'مسح بالكاميرا' : 'Scan QR'}
                </button>
              </form>
            </div>
            )}

            <div className="pt-2 flex items-start gap-2 text-xs text-slate-300 leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
              <span>{t.securityNote}</span>
            </div>
          </section>

          {/* Floating Glass Stats Card (Bottom Corner on Desktop) */}
          <aside className="lg:col-span-5 lg:self-end backdrop-blur-md bg-slate-900/70 border border-white/15 rounded-2xl p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/15">
              <h2 className="text-xs font-bold text-slate-200">{t.statsHeading}</h2>
              <span
                className={`text-xs font-extrabold ${
                  projectIsActive ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {t.statsStatus}: {projectIsActive ? t.statusActive : t.statusPaused}
              </span>
            </div>

            {/* Highlighted Safe Man Hours */}
            <div className="rounded-xl bg-white/5 border border-[#f5d878]/35 px-4 py-3.5 flex items-baseline justify-between gap-3">
              <div className="text-xs font-bold text-[#f5d878]">{t.statsSafeHours}</div>
              <div className="flex items-baseline gap-1.5" dir="ltr">
                <span className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-emerald-300">
                  {publicStats ? `+${formatPortalCount(publicStats.safeManHours, lang)}` : '—'}
                </span>
                <span className="text-xs font-bold text-[#f5d878]/90">{t.statsSafeHoursUnit}</span>
              </div>
            </div>

            {/* 3 Honest Project Counters */}
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl bg-white/5 border border-white/10 px-2 py-3">
                <div className="text-[11px] font-medium text-slate-300">{t.statsWorkers}</div>
                <div className="text-lg sm:text-xl font-extrabold font-mono tabular-nums text-white mt-1">
                  {formatPortalCount(publicStats?.workersCount, lang)}
                </div>
              </div>
              <div className="rounded-xl bg-white/5 border border-white/10 px-2 py-3">
                <div className="text-[11px] font-medium text-slate-300">{t.statsPermits}</div>
                <div className="text-lg sm:text-xl font-extrabold font-mono tabular-nums text-white mt-1">
                  {formatPortalCount(publicStats?.permitsCount, lang)}
                </div>
              </div>
              <div className="rounded-xl bg-white/5 border border-white/10 px-2 py-3">
                <div className="text-[11px] font-medium text-slate-300">{t.statsTraining}</div>
                <div className="text-lg sm:text-xl font-extrabold font-mono tabular-nums text-white mt-1">
                  {formatPortalCount(publicStats?.trainingCount, lang)}
                </div>
              </div>
            </div>

            {!publicStats && (
              <p className="text-[11px] text-slate-400 text-center">
                {t.statsUnpublishedNote}
              </p>
            )}
          </aside>
        </div>
      </main>

      {/* Glass Support Footer */}
      <footer id="support" className="backdrop-blur-md bg-slate-950/60 border-t border-white/15 py-5 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-slate-300">
          <div className="flex items-center gap-3">
            <RmedLogo variant="dark" size="sm" />
            <div className="space-y-0.5">
              <div className="font-bold text-white">{t.supportTitle}</div>
              <div className="text-[11px] text-slate-300 max-w-xl leading-relaxed">{t.supportDesc}</div>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => openAuthModal('reset')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#f5d878] bg-white/10 hover:bg-white/20 border border-white/20 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {t.resetLink}
            </button>
          </div>
        </div>
      </footer>

      {authModalOpen && (
        <AuthLoginModal
          open
          initialMode={authModalMode}
          onClose={() => setAuthModalOpen(false)}
        />
      )}

      <QrScannerModal
        open={qrScannerOpen}
        onClose={() => setQrScannerOpen(false)}
        onScan={(token) => navigateToCode(token)}
      />
    </div>
    </PermissionsContext.Provider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
