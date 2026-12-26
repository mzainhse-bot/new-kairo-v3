import { useEffect, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  Camera,
  Clock,
  LogOut,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import type { AppUserRole } from '../lib/authErrors';
import { usePermissions } from '../lib/permissionsService';
import { loadCompactSnapshot } from '../lib/v3MigratedAdapter';
import { RmedLogo } from './RmedLogo';
import { NewKairoBackdrop } from './NewKairoBackdrop';
import { MyProfileView } from './MyProfileView';
import { TodayActivityView } from './TodayActivityView';
import { QrScannerModal } from './QrScannerModal';

interface VisitorPendingScreenProps {
  user: User;
  role: AppUserRole;
  onSignOut: () => Promise<void>;
  onRefreshRole: () => Promise<void>;
  onLookupCode: (code: string) => void;
}

export function VisitorPendingScreen({
  user,
  role,
  onSignOut,
  onRefreshRole,
  onLookupCode,
}: VisitorPendingScreenProps) {
  const perms = usePermissions();
  const [lookupInput, setLookupInput] = useState('');
  const [checking, setChecking] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showActivityToday, setShowActivityToday] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Hydrate the 1-read / 6-hour Compact Snapshot so visitor QR lookups take 0 extra reads.
  useEffect(() => {
    void loadCompactSnapshot({ forceRefresh: false });
  }, []);

  const handleRecheck = async () => {
    setChecking(true);
    try {
      await onRefreshRole();
    } finally {
      setChecking(false);
    }
  };

  const handleLookup = (e: FormEvent) => {
    e.preventDefault();
    if (!lookupInput.trim()) return;
    onLookupCode(lookupInput.trim());
  };

  const isApprovedNonAdmin = role !== 'VISITOR' && role !== 'ADMIN';
  const shortUid = user.uid ? `${user.uid.slice(0, 6)}…${user.uid.slice(-4)}` : '—';

  if (showProfile) {
    return (
      <MyProfileView
        user={user}
        role={role}
        standalone
        onBack={() => setShowProfile(false)}
      />
    );
  }

  if (showActivityToday && role === 'SUPERVISOR') {
    return (
      <TodayActivityView
        currentUser={user}
        currentRole={role}
        standalone
        onBack={() => setShowActivityToday(false)}
      />
    );
  }

  return (
    <div className="rmed-glass-theme relative isolate min-h-screen flex flex-col text-white">
      <NewKairoBackdrop variant="hero" />

      <header className="backdrop-blur-lg bg-slate-900/60 border-b border-white/15">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <RmedLogo variant="dark" size="md" />
          <div className="flex items-center gap-2">
            {role === 'SUPERVISOR' && (
              <button
                type="button"
                onClick={() => setShowActivityToday(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/40 rounded-lg cursor-pointer"
              >
                <Activity className="w-4 h-4" />
                لوحة المشرفين (اليوم)
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowProfile(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#0f223d] bg-amber-400 hover:bg-amber-300 rounded-lg cursor-pointer"
            >
              <UserIcon className="w-4 h-4" />
              الملف الشخصي
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/25 rounded-lg cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              تسجيل الخروج
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-12 space-y-6">
        <section className="bg-white/95 backdrop-blur-md border border-white/40 rounded-2xl p-8 text-center space-y-5 shadow-2xl">
          <div className="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto">
            {isApprovedNonAdmin ? (
              <ShieldCheck className="w-8 h-8 text-emerald-700" />
            ) : (
              <Clock className="w-8 h-8 text-amber-600" />
            )}
          </div>

          <div className="space-y-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                isApprovedNonAdmin
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-900 border-amber-200'
              }`}
              dir="ltr"
            >
              {role}
            </span>
            <h1 className="text-2xl font-extrabold text-[#0f223d]">
              {isApprovedNonAdmin
                ? 'تم اعتماد حسابك — بانتظار إتاحة واجهة الدور'
                : 'حسابك قيد المراجعة بانتظار اعتماد المدير'}
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed max-w-md mx-auto">
              {isApprovedNonAdmin
                ? `حسابك معتمد حالياً بدور ${role}. لوحة الإدارة الكاملة متاحة فقط لدور ADMIN، ويمكنك الاستمرار في فحص بطاقات QR العامة أدناه.`
                : 'أهلاً بك في منصة RMED. حرصاً على أمان البيانات، تبدأ جميع الحسابات الجديدة تلقائياً بدور VISITOR ولا تُمنح صلاحيات إدارية أو إشرافية أو طبية إلا بعد اعتماد مدير النظام.'}
            </p>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 space-y-1 max-w-md mx-auto">
            <div>
              البريد الإلكتروني:{' '}
              <span className="font-mono font-bold text-[#0f223d]" dir="ltr">
                {user.email || '—'}
              </span>
            </div>
            <div>
              معرّف الحساب المختصر (UID):{' '}
              <span className="font-mono font-bold text-slate-700" dir="ltr">
                {shortUid}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 pt-1">
              للمساعدة في تسريع الاعتماد، يرجى مشاركة بريدك الإلكتروني مع مسؤول السلامة (HSE Admin).
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleRecheck()}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-bold text-white bg-[#0f223d] hover:bg-[#19355c] disabled:opacity-50 rounded-xl cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
              {checking ? 'جاري التحقق...' : 'تحديث حالة الحساب'}
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-bold text-[#0f223d] bg-white hover:bg-slate-50 border border-slate-300 rounded-xl cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              تسجيل الخروج
            </button>
          </div>
        </section>

        {/* Public QR lookup remains available to VISITOR when enabled in permissions matrix */}
        {perms.canSearchQr && (
          <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
            <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <QrCode className="w-4 h-4 text-[#0f223d]" />
              صلاحيتك الحالية تتيح لك البحث العام عن بطاقة QR لكود العامل
            </div>
            <form onSubmit={handleLookup} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                dir="ltr"
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                placeholder="RM-9751"
                className="flex-1 px-4 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm font-bold text-white bg-[#0f223d] rounded-lg hover:bg-[#0a1f3a] cursor-pointer"
              >
                <Search className="w-4 h-4" />
                عرض الملف
              </button>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-bold text-[#0f223d] bg-[#f5d878] hover:bg-[#e8c65c] rounded-lg cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                مسح QR
              </button>
            </form>
          </section>
        )}
      </main>

      <footer className="backdrop-blur-md bg-slate-950/60 border-t border-white/15 py-4 flex flex-col items-center justify-center gap-1.5 text-xs text-slate-200">
        <RmedLogo variant="dark" size="sm" />
        <span>RMED • NEWKAIRO (G Developments)</span>
      </footer>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={(token) => onLookupCode(token)}
      />
    </div>
  );
}
