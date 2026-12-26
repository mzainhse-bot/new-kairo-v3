import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { sendPasswordResetEmail, type User } from 'firebase/auth';
import {
  Activity,
  ArrowRight,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileCheck2,
  GraduationCap,
  KeyRound,
  Mail,
  Phone,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  User as UserIcon,
} from 'lucide-react';
import type { HseRecord, Permit, PortalEntry } from '../types';
import { auth } from '../lib/firebase';
import { mapPasswordResetErrorAr, type AppUserRole } from '../lib/authErrors';
import { formatShortUid, ROLE_META } from '../lib/userRolesService';
import {
  compressAvatarToDataUrl,
  computeUserActivityAnalytics,
  formatRelativeTimeAr,
  loadMyUserProfile,
  saveMyUserProfile,
  type MonthlyActivityPoint,
  type UserProfileDoc,
} from '../lib/userProfileService';
import { NewKairoBackdrop } from './NewKairoBackdrop';
import { RmedLogo } from './RmedLogo';

interface MyProfileViewProps {
  user: User;
  role: AppUserRole;
  permits?: Permit[];
  records?: HseRecord[];
  portalEntries?: PortalEntry[];
  /** When true (non-admin standalone view), renders the NEWKAIRO blurred backdrop and a back button. */
  standalone?: boolean;
  onBack?: () => void;
}

function ActivityAreaChart({
  series,
}: {
  series: MonthlyActivityPoint[];
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const width = 640;
  const height = 210;
  const padX = 36;
  const padTop = 30;
  const padBottom = 38;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;

  const maxVal = Math.max(1, ...series.map((s) => s.count));
  const coords = series.map((pt, idx) => {
    const x =
      series.length === 1
        ? width / 2
        : padX + (idx / (series.length - 1)) * innerW;
    const y = padTop + innerH - (pt.count / maxVal) * innerH;
    return { ...pt, x, y };
  });

  // Smooth cubic bezier path
  const linePath = coords.reduce((acc, pt, idx) => {
    if (idx === 0) return `M ${pt.x} ${pt.y}`;
    const prev = coords[idx - 1];
    const cpX = (prev.x + pt.x) / 2;
    return `${acc} C ${cpX} ${prev.y}, ${cpX} ${pt.y}, ${pt.x} ${pt.y}`;
  }, '');

  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x} ${padTop + innerH} L ${coords[0].x} ${padTop + innerH} Z`
      : '';

  const hovered = activeIdx !== null ? coords[activeIdx] : null;
  const milestones = coords.filter((c) => c.milestone);

  return (
    <div className="space-y-3">
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[360px] h-auto block"
          role="img"
          aria-label="مخطط تطور النشاط والالتزام بالسلامة شهرياً"
        >
          <defs>
            <linearGradient id="rmedActivityFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Horizontal guide lines */}
          {[0, 0.5, 1].map((frac) => {
            const y = padTop + innerH * (1 - frac);
            const labelVal = Math.round(maxVal * frac);
            return (
              <g key={frac}>
                <line
                  x1={padX}
                  x2={width - padX}
                  y1={y}
                  y2={y}
                  stroke="rgba(255,255,255,0.1)"
                  strokeDasharray={frac === 0 ? undefined : '4 4'}
                  strokeWidth="1"
                />
                <text
                  x={padX - 8}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="10"
                  fill="#e2e8f0"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {labelVal}
                </text>
              </g>
            );
          })}

          {areaPath && <path d={areaPath} fill="url(#rmedActivityFill)" />}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="#f59e0b"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          )}

          {/* Data points & X-axis labels */}
          {coords.map((pt, idx) => {
            const isHovered = activeIdx === idx;
            const hasMilestone = Boolean(pt.milestone);
            return (
              <g
                key={pt.monthKey}
                className="cursor-pointer"
                onMouseEnter={() => setActiveIdx(idx)}
                onMouseLeave={() => setActiveIdx(null)}
                onClick={() => setActiveIdx((cur) => (cur === idx ? null : idx))}
              >
                <circle cx={pt.x} cy={pt.y} r="14" fill="transparent" />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isHovered ? 6 : hasMilestone ? 5 : 3.5}
                  fill={isHovered ? '#fde68a' : '#f59e0b'}
                  stroke="#0f172a"
                  strokeWidth="2"
                >
                  <title>
                    {`${pt.label}: ${pt.count} عملية${pt.milestone ? ` (${pt.milestone})` : ''}`}
                  </title>
                </circle>
                <text
                  x={pt.x}
                  y={height - 12}
                  textAnchor="middle"
                  fontSize="10"
                  fill={isHovered ? '#fde68a' : '#e2e8f0'}
                  fontWeight={isHovered ? '700' : '500'}
                >
                  {pt.label}
                </text>
              </g>
            );
          })}

          {/* Dynamic hover callout */}
          {hovered && (
            <g>
              <rect
                x={Math.min(width - 140, Math.max(8, hovered.x - 66))}
                y={Math.max(2, hovered.y - 36)}
                width="132"
                height="26"
                rx="6"
                fill="#0f172a"
                stroke="rgba(251,191,36,0.5)"
                strokeWidth="1"
              />
              <text
                x={Math.min(width - 74, Math.max(74, hovered.x))}
                y={Math.max(19, hovered.y - 19)}
                textAnchor="middle"
                fontSize="10"
                fill="#fde68a"
                fontWeight="700"
              >
                {`${hovered.label} · ${hovered.count} نشاط`}
              </text>
            </g>
          )}
        </svg>
      </div>

      {/* Milestone legend strictly from real data */}
      {milestones.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-200/80 pt-2 border-t border-white/15">
          {milestones.map((m) => (
            <span key={m.monthKey} className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
              <strong className="text-amber-300">{m.label}:</strong>
              <span>{m.milestone}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function MyProfileView({
  user,
  role,
  permits = [],
  records = [],
  portalEntries = [],
  standalone = false,
  onBack,
}: MyProfileViewProps) {
  const [profile, setProfile] = useState<UserProfileDoc | null>(null);
  const [displayName, setDisplayName] = useState(user.displayName || user.email?.split('@')[0] || '');
  const [contactEmail, setContactEmail] = useState(user.email || '');
  const [phone, setPhone] = useState('');
  const [photoURL, setPhotoURL] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [resetBanner, setResetBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const lastLoadedUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (!user?.uid || lastLoadedUidRef.current === user.uid) return;
    lastLoadedUidRef.current = user.uid;
    let active = true;
    void loadMyUserProfile(user).then((docData) => {
      if (!active) return;
      if (docData) {
        setProfile(docData);
        setDisplayName(docData.displayName || user.displayName || '');
        setContactEmail(docData.email || user.email || '');
        setPhone(docData.phone || '');
        setPhotoURL(docData.photoURL || '');
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [user]);

  const joinDate = useMemo(() => {
    if (profile?.createdAt && typeof profile.createdAt.toDate === 'function') {
      return profile.createdAt.toDate();
    }
    if (user.metadata?.creationTime) {
      const d = new Date(user.metadata.creationTime);
      if (Number.isFinite(d.getTime())) return d;
    }
    return null;
  }, [profile?.createdAt, user.metadata?.creationTime]);

  const formattedJoinDate = joinDate
    ? new Intl.DateTimeFormat('ar-EG', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }).format(joinDate)
    : '—';

  const analytics = useMemo(
    () =>
      computeUserActivityAnalytics(user.uid, joinDate, {
        permits,
        records,
        portalEntries,
      }),
    [user.uid, joinDate, permits, records, portalEntries],
  );

  const roleMeta = ROLE_META[role] || ROLE_META.VISITOR;
  const darkRoleBadgeCls: Record<AppUserRole, string> = {
    ADMIN: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
    SUPERVISOR: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
    MEDICAL: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
    EMPLOYEE: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40',
    VISITOR: 'bg-white/10 text-slate-200 border-white/25',
  };
  const roleBadgeCls = darkRoleBadgeCls[role] || darkRoleBadgeCls.VISITOR;
  const initials = (displayName || user.email || 'R').trim().charAt(0).toUpperCase();

  const handleAvatarFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBanner(null);
    setCompressing(true);
    try {
      const compressed = await compressAvatarToDataUrl(file);
      setPhotoURL(compressed);
      setBanner({
        type: 'ok',
        text: 'تم تجهيز الصورة بنجاح — اضغط «تحديث البيانات الشخصية» لحفظها في حسابك.',
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذّر معالجة الصورة.',
      });
    } finally {
      setCompressing(false);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setSaving(true);
    try {
      const saved = await saveMyUserProfile(user, {
        displayName,
        email: contactEmail,
        phone,
        photoURL,
      });
      setProfile((prev) => ({
        ...saved,
        createdAt: saved.createdAt ?? prev?.createdAt ?? null,
      }));
      setBanner({
        type: 'ok',
        text: 'تم تحديث وحفظ بياناتك الشخصية بنجاح.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذّر حفظ التغييرات.';
      setBanner({
        type: 'err',
        text: msg.includes('Missing or insufficient permissions')
          ? 'صلاحية التحديث غير متاحة حالياً. تأكد من تسجيل الدخول بحسابك الشخصي.'
          : msg,
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordReset = async () => {
    setResetBanner(null);
    if (!user.email) {
      setResetBanner({
        type: 'err',
        text: 'لا يوجد بريد إلكتروني مرتبط بحساب المصادقة لإرسال رابط إعادة التعيين.',
      });
      return;
    }
    setResetSending(true);
    try {
      await sendPasswordResetEmail(auth, user.email);
      setResetBanner({
        type: 'ok',
        text: `تم إرسال رابط تغيير كلمة المرور الآمن إلى بريدك المسجّل (${user.email}).`,
      });
    } catch (err) {
      setResetBanner({
        type: 'err',
        text: mapPasswordResetErrorAr(err),
      });
    } finally {
      setResetSending(false);
    }
  };

  const handleCopyUid = async () => {
    try {
      await navigator.clipboard.writeText(user.uid);
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 1500);
    } catch {
      // Clipboard may be blocked in restricted iframe
    }
  };

  const content = (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <UserIcon className="w-6 h-6 text-amber-400" />
            <span>الملف الشخصي</span>
          </h1>
          <p className="text-xs text-slate-200/80 mt-1">
            إدارة بياناتك الشخصية ومراجعة مؤشرات نشاطك والتزامك بالسلامة منذ انضمامك.
          </p>
        </div>
        {standalone && onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl cursor-pointer self-start sm:self-auto transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
            العودة
          </button>
        )}
      </div>

      {/* Main 2-column responsive layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Right / Top: Profile Identity & Self-Service Card */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="xl:col-span-4 bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl text-white p-6 space-y-5"
        >
          {/* Circular Avatar + Change Photo */}
          <div className="flex flex-col items-center text-center gap-3">
            <div className="relative">
              <div className="w-24 h-24 rounded-full border-4 border-amber-400/70 bg-slate-950/70 text-white overflow-hidden flex items-center justify-center text-3xl font-extrabold shadow-md">
                {photoURL ? (
                  <img
                    src={photoURL}
                    alt={displayName || 'صورة المستخدم'}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span>{initials}</span>
                )}
              </div>
              <button
                type="button"
                disabled={compressing}
                onClick={() => fileInputRef.current?.click()}
                className="absolute -bottom-1 -left-1 w-9 h-9 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 border-2 border-slate-900 flex items-center justify-center shadow cursor-pointer disabled:opacity-60 transition-colors"
                title="تعديل الصورة"
                aria-label="تعديل الصورة"
              >
                <Camera className="w-4 h-4" />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => void handleAvatarFile(e)}
                className="hidden"
              />
            </div>

            <button
              type="button"
              disabled={compressing}
              onClick={() => fileInputRef.current?.click()}
              className="text-xs font-bold text-amber-300 hover:text-amber-200 hover:underline cursor-pointer disabled:opacity-50"
            >
              {compressing ? 'جاري ضغط الصورة...' : 'تعديل الصورة'}
            </button>

            <div className="space-y-1.5">
              <div className="text-lg font-extrabold text-white">
                {displayName || 'مستخدم RMED'}
              </div>
              <div className="flex flex-col items-center gap-1">
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-md border ${roleBadgeCls}`}
                  dir="ltr"
                  title={roleMeta.labelAr}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {role}
                </span>
                <span className="text-[10px] text-slate-200/70">
                  الدور الوظيفي للقراءة فقط (يُعدّله المدير فقط)
                </span>
              </div>
            </div>
          </div>

          {banner && (
            <div
              className={`px-3.5 py-2.5 text-xs font-semibold rounded-xl border leading-relaxed ${
                banner.type === 'ok'
                  ? 'bg-emerald-500/20 border-emerald-400/35 text-emerald-100'
                  : 'bg-rose-500/20 border-rose-400/35 text-rose-100'
              }`}
            >
              {banner.text}
            </div>
          )}

          {resetBanner && (
            <div
              className={`px-3.5 py-2.5 text-xs font-semibold rounded-xl border leading-relaxed flex items-start gap-2 ${
                resetBanner.type === 'ok'
                  ? 'bg-sky-500/20 border-sky-400/35 text-sky-100'
                  : 'bg-rose-500/20 border-rose-400/35 text-rose-100'
              }`}
            >
              {resetBanner.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-sky-300" />}
              <span>{resetBanner.text}</span>
            </div>
          )}

          {/* Editable fields */}
          <div className="space-y-3 pt-3 border-t border-white/15">
            <div className="space-y-1">
              <label htmlFor="profile-name" className="text-xs font-bold text-slate-200/80 flex items-center gap-1.5">
                <UserIcon className="w-3.5 h-3.5 text-slate-200/70" />
                الاسم الكامل
              </label>
              <input
                id="profile-name"
                type="text"
                required
                maxLength={120}
                disabled={loading}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white/10 border border-white/20 text-white placeholder-white/60 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400/60"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="profile-email" className="text-xs font-bold text-slate-200/80 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-slate-200/70" />
                البريد الإلكتروني للعرض / التواصل
              </label>
              <input
                id="profile-email"
                type="email"
                dir="ltr"
                maxLength={160}
                disabled={loading}
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="name@company.com"
                className="w-full px-3.5 py-2 text-sm bg-white/10 border border-white/20 text-white placeholder-white/60 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400/60"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="profile-phone" className="text-xs font-bold text-slate-200/80 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-slate-200/70" />
                رقم الهاتف
              </label>
              <input
                id="profile-phone"
                type="tel"
                dir="ltr"
                maxLength={30}
                disabled={loading}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+20 100 000 0000"
                className="w-full px-3.5 py-2 text-sm font-mono bg-white/10 border border-white/20 text-white placeholder-white/60 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400/60"
              />
            </div>
          </div>

          {/* Read-only Metadata */}
          <div className="bg-slate-950/40 border border-white/15 rounded-xl p-3.5 space-y-2 text-xs text-slate-200">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200/80">
                <Calendar className="w-3.5 h-3.5 text-amber-400/80" />
                تاريخ الانضمام
              </span>
              <span className="font-bold text-white">{formattedJoinDate}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-200/80">معرّف الحساب (UID)</span>
              <button
                type="button"
                onClick={() => void handleCopyUid()}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 font-mono text-[11px] text-white cursor-pointer transition-colors"
                dir="ltr"
                title={user.uid}
              >
                <span>{formatShortUid(user.uid)}</span>
                {copiedUid ? (
                  <Check className="w-3 h-3 text-emerald-300" />
                ) : (
                  <Copy className="w-3 h-3 text-amber-300" />
                )}
              </button>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="space-y-2.5 pt-1">
            <button
              type="submit"
              disabled={saving || loading || compressing}
              className="w-full py-2.5 px-4 text-sm font-bold text-slate-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-xl cursor-pointer transition-colors"
            >
              {saving ? 'جاري التحديث...' : 'تحديث البيانات الشخصية'}
            </button>

            <button
              type="button"
              disabled={resetSending}
              onClick={() => void handlePasswordReset()}
              className="w-full py-2.5 px-4 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/20 disabled:opacity-50 rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              {resetSending ? 'جاري إرسال الرابط...' : 'تغيير كلمة المرور'}
            </button>
          </div>
        </form>

        {/* Left / Main: 4 KPI Cards + Activity Chart + Timeline */}
        <div className="xl:col-span-8 space-y-6">
          {/* 4 Glass KPI Cards */}
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl text-white p-4 sm:p-5 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-200/80 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-orange-400" />
                النقاط التراكمية
              </div>
              <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-white">
                {analytics.activityPoints.toLocaleString('en-US')}
              </div>
            </div>

            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl text-white p-4 sm:p-5 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-200/80 flex items-center gap-1.5">
                <FileCheck2 className="w-3.5 h-3.5 text-sky-400" />
                التصاريح المرتبطة
              </div>
              <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-white">
                {analytics.permitsCount.toLocaleString('en-US')}
              </div>
            </div>

            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl text-white p-4 sm:p-5 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-200/80 flex items-center gap-1.5">
                <GraduationCap className="w-3.5 h-3.5 text-emerald-400" />
                سجلات التدريب
              </div>
              <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-white">
                {analytics.trainingCount.toLocaleString('en-US')}
              </div>
            </div>

            <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl text-white p-4 sm:p-5 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-200/80 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                ملاحظات / شبه حوادث
              </div>
              <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-white">
                {analytics.safetyReportsCount.toLocaleString('en-US')}
              </div>
            </div>
          </section>

          {/* Monthly Activity & Safety Commitment Chart */}
          <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl text-white p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold text-white">
                  تطور النشاط والالتزام بالسلامة (منذ الاشتراك حتى اليوم)
                </h2>
                <p className="text-[11px] text-slate-200/80 mt-0.5">
                  مبني بالكامل على السجلات الفعلية المرتبطة بمعرّف حسابك في قاعدة البيانات.
                </p>
              </div>
              {analytics.growthPercent !== null ? (
                <span
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-md text-xs font-extrabold font-mono border ${
                    analytics.growthPercent >= 0
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35'
                      : 'bg-amber-500/20 text-amber-200 border-amber-400/35'
                  }`}
                  dir="ltr"
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  {analytics.growthPercent >= 0 ? `+${analytics.growthPercent}%` : `${analytics.growthPercent}%`}
                </span>
              ) : (
                <span className="text-[11px] font-semibold text-slate-200/70">
                  تظهر نسبة النمو عند توفر نشاط في شهرين أو أكثر
                </span>
              )}
            </div>

            <ActivityAreaChart series={analytics.monthlySeries} />
          </section>

          {/* Recent Activity Timeline */}
          <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl text-white p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-400" />
                سجل النشاط الأخير
              </h2>
              <span className="text-[11px] font-semibold text-slate-200/80">
                آخر {analytics.timeline.length} عملية
              </span>
            </div>

            {analytics.timeline.length === 0 ? (
              <div className="py-8 text-center space-y-1.5 text-xs text-slate-200/80 bg-slate-950/40 rounded-xl border border-white/15">
                <div className="font-bold text-white">لا توجد أنشطة مسجلة باسم حسابك حتى الآن</div>
                <p>
                  {role === 'ADMIN'
                    ? 'ستظهر هنا أحدث التصاريح وملاحظات السلامة والتدريبات التي تسجلها في النظام.'
                    : 'ستظهر أنشطتك وإحصائياتك تلقائياً بعد اعتماد دورك وبدء تسجيل العمليات.'}
                </p>
              </div>
            ) : (
              <ol className="divide-y divide-white/10">
                {analytics.timeline.map((item) => {
                  const iconCls =
                    item.kind === 'permit'
                      ? 'bg-sky-500/20 text-sky-300'
                      : item.kind === 'training'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : item.kind === 'safety'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-white/10 text-slate-200';
                  return (
                    <li key={item.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${iconCls}`}>
                          {item.kind === 'permit' ? (
                            <FileCheck2 className="w-4 h-4" />
                          ) : item.kind === 'training' ? (
                            <GraduationCap className="w-4 h-4" />
                          ) : item.kind === 'safety' ? (
                            <ShieldAlert className="w-4 h-4" />
                          ) : (
                            <Activity className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-bold text-white truncate">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-slate-200/80 mt-0.5">
                            {item.moduleLabel}
                            {item.reference ? ` · ${item.reference}` : ''}
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-slate-200/80 whitespace-nowrap shrink-0 mt-1">
                        {formatRelativeTimeAr(item.date)}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      </div>
    </div>
  );

  if (!standalone) return content;

  return (
    <div className="rmed-glass-theme relative isolate min-h-screen flex flex-col text-white">
      <NewKairoBackdrop variant="dashboard" />
      <header className="sticky top-0 z-30 bg-slate-900/60 backdrop-blur-lg border-b border-white/15 text-white h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
        <RmedLogo variant="dark" size="md" />
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl cursor-pointer transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
            العودة
          </button>
        )}
      </header>
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6">
        {content}
      </main>
    </div>
  );
}
