import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Award,
  Building2,
  Clock,
  Crown,
  Info,
  Minus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { HseRecord, NavViewId, Permit, PortalEntry } from '../types';
import type { AppUserRole } from '../lib/authErrors';
import {
  LEADERBOARD_POINT_WEIGHTS,
  loadLeaderboardData,
  type LeaderboardCategory,
  type LeaderboardEntry,
} from '../lib/leaderboardService';
import { formatRelativeTimeAr } from '../lib/userProfileService';
import { NewKairoBackdrop } from './NewKairoBackdrop';
import { RmedLogo } from './RmedLogo';

interface LeaderboardViewProps {
  currentUser: User;
  currentRole: AppUserRole;
  permits?: Permit[];
  records?: HseRecord[];
  portalEntries?: PortalEntry[];
  globalSearch?: string;
  onNavigate?: (view: NavViewId) => void;
  embedded?: boolean;
  standalone?: boolean;
  onBack?: () => void;
}

const GLASS_CARD =
  'bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl text-white';

const ROLE_DISPLAY: Record<AppUserRole, { labelAr: string; cls: string }> = {
  ADMIN: {
    labelAr: 'مدير نظام',
    cls: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
  },
  SUPERVISOR: {
    labelAr: 'مشرف سلامة',
    cls: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
  },
  MEDICAL: {
    labelAr: 'مسؤول طبي',
    cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
  },
  EMPLOYEE: {
    labelAr: 'مسؤول سلامة',
    cls: 'bg-purple-500/20 text-purple-200 border-purple-400/40',
  },
  VISITOR: {
    labelAr: 'قيد المراجعة',
    cls: 'bg-white/10 text-slate-200 border-white/25',
  },
};

function useCairoClock() {
  const formatNow = () => {
    try {
      const now = new Date();
      const dateStr = new Intl.DateTimeFormat('ar-EG', {
        timeZone: 'Africa/Cairo',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(now);
      const timeStr = new Intl.DateTimeFormat('ar-EG', {
        timeZone: 'Africa/Cairo',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }).format(now);
      return `${dateStr} • ${timeStr}`;
    } catch {
      return new Date().toLocaleString('ar-EG');
    }
  };
  const [label, setLabel] = useState(formatNow);
  useEffect(() => {
    const id = window.setInterval(() => setLabel(formatNow()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return label;
}

function AvatarCircle({
  entry,
  sizeCls,
  ringCls,
}: {
  entry: LeaderboardEntry;
  sizeCls: string;
  ringCls: string;
}) {
  const initial = (entry.displayName || entry.email || 'R').trim().charAt(0).toUpperCase();
  return (
    <div
      className={`${sizeCls} rounded-full overflow-hidden flex items-center justify-center font-extrabold text-white bg-slate-950/70 border-4 shrink-0 shadow-lg ${ringCls}`}
    >
      {entry.photoURL ? (
        <img
          src={entry.photoURL}
          alt={entry.displayName}
          className="w-full h-full object-cover"
        />
      ) : (
        <span>{initial}</span>
      )}
    </div>
  );
}

function PodiumSlot({
  rank,
  entry,
  onSelect,
}: {
  rank: 1 | 2 | 3;
  entry: LeaderboardEntry | null;
  onSelect: (e: LeaderboardEntry) => void;
}) {
  const theme =
    rank === 1
      ? {
          wrapperOrder: 'order-1 md:order-2 md:-mt-5',
          cardBorder:
            'border-amber-400/60 bg-gradient-to-b from-amber-500/20 via-slate-900/65 to-slate-900/75 shadow-[0_0_40px_rgba(245,158,11,0.28)]',
          ring: 'border-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.45)]',
          avatarSize: 'w-24 h-24 text-3xl',
          badgeCls: 'bg-amber-500/25 text-amber-200 border-amber-400/50',
          pointsCls: 'text-amber-300',
          pedestalCls:
            'h-12 bg-gradient-to-b from-amber-400/35 to-amber-600/15 border-t border-amber-300/50 text-amber-200',
          label: 'المركز الأول',
        }
      : rank === 2
        ? {
            wrapperOrder: 'order-2 md:order-1',
            cardBorder:
              'border-slate-300/45 bg-gradient-to-b from-slate-300/15 via-slate-900/60 to-slate-900/75 shadow-[0_0_28px_rgba(203,213,225,0.16)]',
            ring: 'border-slate-300 shadow-[0_0_18px_rgba(226,232,240,0.3)]',
            avatarSize: 'w-20 h-20 text-2xl',
            badgeCls: 'bg-slate-200/20 text-slate-100 border-slate-300/40',
            pointsCls: 'text-slate-100',
            pedestalCls:
              'h-9 bg-gradient-to-b from-slate-300/30 to-slate-500/15 border-t border-slate-200/45 text-slate-100',
            label: 'المركز الثاني',
          }
        : {
            wrapperOrder: 'order-3 md:order-3',
            cardBorder:
              'border-orange-400/45 bg-gradient-to-b from-orange-600/18 via-slate-900/60 to-slate-900/75 shadow-[0_0_28px_rgba(234,88,12,0.16)]',
            ring: 'border-orange-400/80 shadow-[0_0_18px_rgba(251,146,60,0.28)]',
            avatarSize: 'w-20 h-20 text-2xl',
            badgeCls: 'bg-orange-500/20 text-orange-200 border-orange-400/40',
            pointsCls: 'text-orange-300',
            pedestalCls:
              'h-7 bg-gradient-to-b from-orange-500/30 to-orange-800/15 border-t border-orange-300/40 text-orange-200',
            label: 'المركز الثالث',
          };

  if (!entry) {
    return (
      <div className={`${theme.wrapperOrder} flex flex-col`}>
        <div
          className={`flex-1 rounded-t-2xl border border-dashed border-white/20 bg-slate-950/35 backdrop-blur-sm p-5 text-center flex flex-col items-center justify-center gap-2.5 min-h-[220px]`}
        >
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-bold rounded-full border ${theme.badgeCls}`}
          >
            #{rank} • {theme.label}
          </span>
          <div className="w-16 h-16 rounded-full border-2 border-dashed border-white/20 bg-white/5 flex items-center justify-center text-white/30">
            <Trophy className="w-6 h-6" />
          </div>
          <div className="text-xs font-bold text-slate-200/80">في انتظار منافس نشط</div>
          <p className="text-[11px] text-slate-300/60 max-w-[190px] leading-relaxed">
            يُملأ هذا المركز تلقائياً عند تسجيل أنشطة فعلية إضافية في المنصة.
          </p>
        </div>
        <div
          className={`${theme.pedestalCls} rounded-b-xl flex items-center justify-center font-mono font-extrabold text-sm`}
        >
          #{rank}
        </div>
      </div>
    );
  }

  const roleInfo = ROLE_DISPLAY[entry.role] || ROLE_DISPLAY.VISITOR;

  return (
    <div className={`${theme.wrapperOrder} flex flex-col`}>
      <button
        type="button"
        onClick={() => onSelect(entry)}
        className={`group flex-1 text-center rounded-t-2xl border backdrop-blur-md p-5 sm:p-6 flex flex-col items-center gap-3 transition-transform duration-200 hover:-translate-y-1 cursor-pointer ${theme.cardBorder}`}
        title="اضغط لعرض تفاصيل النقاط الفعلية"
      >
        {/* Top rank badge & trophy/crown */}
        <div className="flex items-center justify-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold border ${theme.badgeCls}`}
          >
            {rank === 1 ? (
              <Crown className="w-3.5 h-3.5 text-amber-300" />
            ) : (
              <Trophy className="w-3.5 h-3.5" />
            )}
            #{rank} • {theme.label}
          </span>
        </div>

        {/* Avatar with floating crown on #1 */}
        <div className="relative pt-2">
          {rank === 1 && (
            <Crown
              className="w-8 h-8 text-amber-300 fill-amber-400/70 absolute -top-3 left-1/2 -translate-x-1/2 drop-shadow-[0_0_10px_rgba(251,191,36,0.8)]"
              aria-hidden="true"
            />
          )}
          <AvatarCircle entry={entry} sizeCls={theme.avatarSize} ringCls={theme.ring} />
        </div>

        {/* Identity */}
        <div className="space-y-1 min-w-0 w-full">
          <div className={`${rank === 1 ? 'text-lg sm:text-xl' : 'text-base sm:text-lg'} font-extrabold text-white truncate`}>
            {entry.displayName}
          </div>
          <div className="text-xs text-slate-200/80 flex items-center justify-center gap-1 truncate">
            <Building2 className="w-3.5 h-3.5 shrink-0 text-slate-300/80" />
            <span className="truncate">{entry.company}</span>
          </div>
        </div>

        {/* Role & excellence badges */}
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <span className={`inline-flex items-center px-2.5 py-0.5 text-[11px] font-bold rounded-md border ${roleInfo.cls}`}>
            {roleInfo.labelAr}
          </span>
          {rank === 1 && entry.points > 0 && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-bold rounded-md border bg-amber-400/20 text-amber-100 border-amber-300/50">
              <Award className="w-3 h-3 text-amber-300" />
              وسام التميز
            </span>
          )}
        </div>

        {/* Points */}
        <div className="mt-auto pt-2 border-t border-white/10 w-full space-y-0.5">
          <div className={`text-2xl sm:text-3xl font-extrabold font-mono tabular-nums ${theme.pointsCls}`} dir="ltr">
            {entry.points > 0 ? `+${entry.points.toLocaleString('en-US')}` : '0'}
          </div>
          <div className="text-[11px] font-semibold text-slate-200/80">
            نقطة ({entry.totalActions.toLocaleString('en-US')} عملية فعلية)
          </div>
        </div>
      </button>

      {/* Metallic translucent pedestal step */}
      <div
        className={`${theme.pedestalCls} rounded-b-xl flex items-center justify-center gap-1.5 font-mono font-extrabold text-sm tracking-wide`}
      >
        <Sparkles className="w-3.5 h-3.5 opacity-80" />
        #{rank}
      </div>
    </div>
  );
}

function TrendBadge({ entry }: { entry: LeaderboardEntry }) {
  if (entry.trendPercent === null) {
    if (entry.recentPoints > 0) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-400/35 whitespace-nowrap">
          <ArrowUpRight className="w-3.5 h-3.5" />
          نشاط جديد
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white/10 text-slate-300 border border-white/15 whitespace-nowrap">
        <Minus className="w-3.5 h-3.5" />
        قيد التتبع
      </span>
    );
  }
  if (entry.trendPercent > 0) {
    return (
      <span
        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 whitespace-nowrap"
        dir="ltr"
      >
        <ArrowUpRight className="w-3.5 h-3.5" />+{entry.trendPercent}%
      </span>
    );
  }
  if (entry.trendPercent < 0) {
    return (
      <span
        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-rose-500/20 text-rose-200 border border-rose-400/35 whitespace-nowrap"
        dir="ltr"
      >
        <ArrowDownRight className="w-3.5 h-3.5" />
        {entry.trendPercent}%
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-white/10 text-slate-200 border border-white/20 whitespace-nowrap"
      dir="ltr"
    >
      <Minus className="w-3.5 h-3.5" />
      0%
    </span>
  );
}

export function LeaderboardView({
  currentUser,
  currentRole,
  permits = [],
  records = [],
  portalEntries = [],
  globalSearch = '',
  onNavigate,
  embedded = false,
  standalone = false,
  onBack,
}: LeaderboardViewProps) {
  const isAuthorized = currentRole === 'ADMIN' || currentRole === 'SUPERVISOR';
  const clockLabel = useCairoClock();

  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPartialDirectory, setIsPartialDirectory] = useState(false);

  const [localSearch, setLocalSearch] = useState('');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [showAllInTable, setShowAllInTable] = useState(false);
  const [showFormula, setShowFormula] = useState(false);
  const [selectedEntry, setSelectedEntry] = useState<LeaderboardEntry | null>(null);

  const effectiveSearch = (localSearch || globalSearch).trim().toLowerCase();

  const fetchData = useCallback(async (forceRefresh = false) => {
    if (!isAuthorized) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await loadLeaderboardData({
        currentUser,
        currentRole,
        permits,
        records,
        portalEntries,
        forceRefresh,
      });
      setEntries(result.entries);
      setIsPartialDirectory(result.isPartialDirectory);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'تعذّر تحميل بيانات المستخدمين ونقاط النشاط حالياً.',
      );
    } finally {
      setLoading(false);
    }
  }, [isAuthorized, currentUser, currentRole, permits, records, portalEntries]);

  const didInitLeaderboardRef = useRef(false);
  useEffect(() => {
    if (didInitLeaderboardRef.current) return;
    didInitLeaderboardRef.current = true;
    void fetchData(false);
    // Intentionally run once on mount; manual refresh button passes forceRefresh=true.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const companyOptions = useMemo(() => {
    const set = new Set<string>();
    for (const e of entries) {
      if (e.company && e.company.trim()) set.add(e.company.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [entries]);

  const filteredEntries = useMemo(() => {
    return entries.filter((e) => {
      if (companyFilter !== 'ALL' && e.company !== companyFilter) return false;
      if (!effectiveSearch) return true;
      const roleAr = ROLE_DISPLAY[e.role]?.labelAr || '';
      const hay = `${e.displayName} ${e.email} ${e.company} ${e.role} ${roleAr}`.toLowerCase();
      return hay.includes(effectiveSearch);
    });
  }, [entries, companyFilter, effectiveSearch]);

  const activeUsersCount = useMemo(
    () => entries.filter((e) => e.active || e.totalActions > 0).length,
    [entries],
  );

  // Top 3 podium automatically selects the top 3 real users with points (or highest ranked entries overall)
  const top3 = useMemo(() => {
    const pool = companyFilter === 'ALL' && !effectiveSearch ? entries : filteredEntries;
    const withRank = pool.slice(0, 3);
    return {
      first: withRank[0] ?? null,
      second: withRank[1] ?? null,
      third: withRank[2] ?? null,
    };
  }, [entries, filteredEntries, companyFilter, effectiveSearch]);

  const tableRows = useMemo(() => {
    if (showAllInTable) return filteredEntries;
    const topUids = new Set(
      [top3.first?.uid, top3.second?.uid, top3.third?.uid].filter(Boolean) as string[],
    );
    return filteredEntries.filter((e) => !topUids.has(e.uid));
  }, [filteredEntries, showAllInTable, top3]);

  const content = !isAuthorized ? (
    <div className={`${GLASS_CARD} p-10 text-center space-y-3`}>
      <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
      <h2 className="text-lg font-extrabold">هذه الصفحة مخصصة للمشرفين والمديرين</h2>
      <p className="text-sm text-slate-200/80 max-w-md mx-auto">
        صفحة «المستخدمون ونقاط النشاط» متاحة فقط لحسابات المدير (`ADMIN`) والمشرف (`SUPERVISOR`).
      </p>
    </div>
  ) : (
    <div className="space-y-6 text-white">
      {/* Glass Filters & Controls Toolbar */}
      <section className={`${GLASS_CARD} p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3`}>
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-300 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="بحث بالاسم، الشركة، أو الدور..."
              className="w-full pr-9 pl-3 py-2 text-xs bg-white/10 border border-white/20 text-white placeholder-white/60 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400/60"
            />
          </div>

          <select
            value={companyFilter}
            onChange={(e) => setCompanyFilter(e.target.value)}
            aria-label="تصفية حسب الشركة"
            className="px-3 py-2 text-xs font-semibold bg-white/10 border border-white/20 text-white rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400/60 cursor-pointer"
          >
            <option value="ALL" className="bg-slate-900 text-white">
              كل الشركات ({companyOptions.length})
            </option>
            {companyOptions.map((c) => (
              <option key={c} value={c} className="bg-slate-900 text-white">
                {c}
              </option>
            ))}
          </select>

          <span className="inline-flex items-center gap-1.5 px-3 py-2 text-[11px] font-semibold bg-slate-950/40 border border-white/15 text-slate-200 rounded-xl whitespace-nowrap">
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            {clockLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowFormula((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 rounded-xl cursor-pointer transition-colors"
          >
            <Info className="w-3.5 h-3.5" />
            معادلة النقاط
          </button>

          {!embedded && currentRole === 'ADMIN' && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('users_roles')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl cursor-pointer transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
              إدارة الأدوار
            </button>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchData(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 rounded-xl cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>
      </section>

      {/* Transparent Scoring Formula Strip */}
      {showFormula && (
        <section className="bg-slate-950/60 backdrop-blur-md border border-amber-400/30 rounded-2xl p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-extrabold text-amber-300">
              آلية احتساب النقاط التراكمية من التفاعل الفعلي في المنصة
            </span>
            <button
              type="button"
              onClick={() => setShowFormula(false)}
              className="text-slate-300 hover:text-white cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(Object.keys(LEADERBOARD_POINT_WEIGHTS) as LeaderboardCategory[]).map((cat) => {
              const info = LEADERBOARD_POINT_WEIGHTS[cat];
              return (
                <div
                  key={cat}
                  className="bg-white/5 border border-white/10 rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="text-slate-200 truncate">{info.labelAr}</span>
                  <span className="font-mono font-bold text-amber-300 whitespace-nowrap" dir="ltr">
                    +{info.points}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-300/80">
            تُحتسب كل عملية فعلية مرة واحدة فقط دون تكرار عبر التصاريح، الملاحظات، التدريبات، تقارير NCR، وسجل النشاط.
          </p>
        </section>
      )}

      {isPartialDirectory && (
        <div className="bg-sky-500/15 backdrop-blur-md border border-sky-400/35 rounded-xl px-4 py-2.5 text-xs text-sky-100 flex items-center gap-2">
          <Info className="w-4 h-4 text-sky-300 shrink-0" />
          <span>
            تُعرض الترتيبات الحالية بناءً على سجل النشاط الفعلي المسموح بعرضه لدورك الإشرافي (`SUPERVISOR`) لحماية خصوصية بيانات المستخدمين.
          </span>
        </div>
      )}

      {error && (
        <div className="bg-rose-500/20 backdrop-blur-md border border-rose-400/40 rounded-xl px-4 py-3 text-xs font-semibold text-rose-100">
          {error}
        </div>
      )}

      {/* Top 3 Podium Card */}
      <section className={`${GLASS_CARD} p-5 sm:p-7 space-y-6`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white flex items-center gap-2">
              <Trophy className="w-5 h-5 text-amber-400" />
              منصة تكريم أعلى 3 موظفي الشهر
            </h2>
            <p className="text-xs text-slate-200/80 mt-0.5">
              يتم ترتيب المراكز تلقائياً بناءً على النقاط الفعلية المكتسبة من عمليات السلامة في المنصة.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[11px] font-bold">
            <Sparkles className="w-3.5 h-3.5" />
            تحديث تلقائي حسب النقاط
          </span>
        </div>

        {loading && entries.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-200/80">
            جاري حساب الترتيب والنقاط من السجلات الفعلية...
          </div>
        ) : (
          /* RTL 3-col grid: DOM child 1 = Right (#2 Silver), DOM child 2 = Center (#1 Gold), DOM child 3 = Left (#3 Bronze) */
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5 items-end pt-2">
            <PodiumSlot rank={2} entry={top3.second} onSelect={setSelectedEntry} />
            <PodiumSlot rank={1} entry={top3.first} onSelect={setSelectedEntry} />
            <PodiumSlot rank={3} entry={top3.third} onSelect={setSelectedEntry} />
          </div>
        )}
      </section>

      {/* All Users Leaderboard Table */}
      <section className={`${GLASS_CARD} overflow-hidden`}>
        <div className="p-5 border-b border-white/15 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-amber-400" />
              قائمة ترتيب المستخدمين والمشرفين ({activeUsersCount.toLocaleString('en-US')} مستخدم نشط)
            </h2>
            <p className="text-[11px] text-slate-200/80">
              {showAllInTable
                ? 'عرض الترتيب الشامل لجميع المستخدمين المطابقين للبحث.'
                : 'يعرض هذا الجدول المراكز من #4 وما بعده مع إمكانية إظهار الترتيب الشامل.'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowAllInTable((v) => !v)}
            className="px-3.5 py-1.5 text-xs font-bold text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl cursor-pointer transition-colors"
          >
            {showAllInTable ? 'عرض #4 وما بعده فقط' : `عرض الكل (${filteredEntries.length})`}
          </button>
        </div>

        {loading && entries.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-200/80">جاري تحميل القائمة...</div>
        ) : tableRows.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="text-sm font-bold text-white">
              {filteredEntries.length === 0
                ? 'لا يوجد مستخدمون مطابقون للبحث أو الفلتر الحالي'
                : 'جميع المستخدمين النشطين معروضون حالياً في منصة التتويج أعلاه'}
            </div>
            <p className="text-xs text-slate-200/80 max-w-md mx-auto">
              {filteredEntries.length === 0
                ? 'جرّب تغيير نص البحث أو اختيار كل الشركات.'
                : 'عند انضمام ومشاركة مستخدمين إضافيين سيظهرون تلقائياً في المراكز #4 وما بعده.'}
            </p>
            {filteredEntries.length > 0 && !showAllInTable && (
              <button
                type="button"
                onClick={() => setShowAllInTable(true)}
                className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-xl cursor-pointer transition-colors"
              >
                عرض تفاصيل الأعضاء في الجدول
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-950/45 border-b border-white/15 text-xs font-bold text-slate-200/80">
                <tr>
                  <th className="py-3.5 px-4 whitespace-nowrap">الترتيب</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">المستخدم والاسم</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">اسم الشركة</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">الدور الوظيفي</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">النقاط</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">حالة النشاط</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {tableRows.map((entry) => {
                  const roleInfo = ROLE_DISPLAY[entry.role] || ROLE_DISPLAY.VISITOR;
                  const rankBadge =
                    entry.rank === 1
                      ? 'bg-amber-500/25 text-amber-200 border-amber-400/50'
                      : entry.rank === 2
                        ? 'bg-slate-300/20 text-white border-slate-300/40'
                        : entry.rank === 3
                          ? 'bg-orange-500/25 text-orange-200 border-orange-400/45'
                          : 'bg-white/10 text-slate-200 border-white/20';
                  return (
                    <tr
                      key={entry.uid}
                      onClick={() => setSelectedEntry(entry)}
                      className="hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center justify-center min-w-[40px] px-2.5 py-1 rounded-lg text-xs font-extrabold font-mono border ${rankBadge}`}
                          dir="ltr"
                        >
                          #{entry.rank}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <AvatarCircle
                            entry={entry}
                            sizeCls="w-10 h-10 text-sm"
                            ringCls="border-white/25"
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-white truncate flex items-center gap-1.5">
                              <span className="truncate">{entry.displayName}</span>
                              {entry.uid === currentUser.uid && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/35 shrink-0">
                                  أنت
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-200/70 truncate">
                              {entry.lastActivityAt
                                ? `آخر نشاط: ${formatRelativeTimeAr(entry.lastActivityAt)}`
                                : entry.email || 'بدون أنشطة مسجلة بعد'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-200 whitespace-nowrap">
                        {entry.company}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-bold border ${roleInfo.cls}`}
                        >
                          {roleInfo.labelAr}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-mono font-extrabold text-amber-300 tabular-nums" dir="ltr">
                          {entry.points > 0 ? `+${entry.points.toLocaleString('en-US')}` : '0'}
                          <span className="text-xs font-sans font-semibold text-slate-200/80 mr-1">
                            {' '}نقطة
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <TrendBadge entry={entry} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Detailed Points Breakdown Modal */}
      {selectedEntry && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSelectedEntry(null)}
        >
          <div
            className="w-full max-w-lg bg-slate-900/95 backdrop-blur-xl border border-white/20 shadow-2xl rounded-2xl p-6 text-white space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <AvatarCircle
                  entry={selectedEntry}
                  sizeCls="w-14 h-14 text-xl"
                  ringCls={
                    selectedEntry.rank === 1
                      ? 'border-amber-400'
                      : selectedEntry.rank === 2
                        ? 'border-slate-300'
                        : selectedEntry.rank === 3
                          ? 'border-orange-400'
                          : 'border-white/25'
                  }
                />
                <div className="min-w-0">
                  <div className="text-base font-extrabold text-white truncate">
                    {selectedEntry.displayName}
                  </div>
                  <div className="text-xs text-slate-300 truncate">{selectedEntry.company}</div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-[11px] font-mono font-bold text-amber-300">
                      المركز #{selectedEntry.rank}
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${(ROLE_DISPLAY[selectedEntry.role] || ROLE_DISPLAY.VISITOR).cls}`}>
                      {(ROLE_DISPLAY[selectedEntry.role] || ROLE_DISPLAY.VISITOR).labelAr}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEntry(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="bg-slate-950/50 border border-white/15 rounded-xl p-3.5 text-center">
                <div className="text-[11px] text-slate-300">إجمالي النقاط</div>
                <div className="text-2xl font-extrabold font-mono text-amber-300 mt-0.5" dir="ltr">
                  +{selectedEntry.points.toLocaleString('en-US')}
                </div>
              </div>
              <div className="bg-slate-950/50 border border-white/15 rounded-xl p-3.5 text-center">
                <div className="text-[11px] text-slate-300">إجمالي العمليات الفعلية</div>
                <div className="text-2xl font-extrabold font-mono text-white mt-0.5">
                  {selectedEntry.totalActions.toLocaleString('en-US')}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-200">تفصيل النقاط حسب نوع النشاط:</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {(Object.keys(LEADERBOARD_POINT_WEIGHTS) as LeaderboardCategory[]).map((cat) => {
                  const info = LEADERBOARD_POINT_WEIGHTS[cat];
                  const count = selectedEntry.breakdown[cat] || 0;
                  const pts = count * info.points;
                  return (
                    <div
                      key={cat}
                      className={`rounded-xl px-3 py-2 border flex items-center justify-between gap-2 ${
                        count > 0
                          ? 'bg-white/10 border-white/20 text-white'
                          : 'bg-slate-950/35 border-white/10 text-slate-400'
                      }`}
                    >
                      <span className="truncate">
                        {info.shortAr} ({count})
                      </span>
                      <span className={`font-mono font-bold ${count > 0 ? 'text-amber-300' : 'text-slate-500'}`} dir="ltr">
                        +{pts}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-white/10 text-[11px] text-slate-300">
              <span>
                آخر نشاط:{' '}
                {selectedEntry.lastActivityAt
                  ? formatRelativeTimeAr(selectedEntry.lastActivityAt)
                  : 'لا يوجد'}
              </span>
              <TrendBadge entry={selectedEntry} />
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (!standalone) return content;

  return (
    <div className="rmed-glass-theme relative isolate min-h-screen flex flex-col text-white">
      <NewKairoBackdrop variant="dashboard" />
      <header className="sticky top-0 z-30 bg-slate-900/60 backdrop-blur-lg border-b border-white/15 text-white px-4 sm:px-6 py-2.5 min-h-16 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <RmedLogo variant="dark" size="md" />
          <div className="min-w-0">
            <div className="text-sm sm:text-base font-extrabold text-white truncate">
              RMED V3 • المستخدمون ونقاط النشاط
            </div>
            <div className="text-[11px] text-slate-200/80 truncate">
              NEWKAIRO - حي الأعمال والتجزئة • G Developments
            </div>
          </div>
        </div>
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
      <main className="flex-1 max-w-[1600px] w-full mx-auto p-4 sm:p-6">
        {content}
      </main>
    </div>
  );
}
