import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileWarning,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import type {
  DailyCountRecord,
  HseRecord,
  NavViewId,
  Permit,
  PortalEntry,
  Worker,
} from '../types';
import type { DashboardSummaryCounts } from '../lib/hseService';
import type { ProjectBaselineValues } from '../lib/baselineService';
import {
  computeExecutiveDashboardData,
  type ExecutiveDashboardData,
  type FollowUpRow,
  type MonthlyDelta,
  type NcrMonthlyPoint,
  type PermitSectorSlice,
  type WeeklyObservationPoint,
} from '../lib/dashboardAnalytics';
import { getTodayIso } from '../lib/validation';

interface ExecutiveDashboardViewProps {
  workers: Worker[];
  records: HseRecord[];
  permits: Permit[];
  portalEntries: PortalEntry[];
  dailyCounts: DailyCountRecord[];
  dailyTotalHeadcount: number;
  summaryCounts: DashboardSummaryCounts | null;
  publishedSafeManHours?: number | null;
  baselineValues?: ProjectBaselineValues | null;
  globalSearch: string;
  onNavigate: (view: NavViewId) => void;
}

const GLASS_CARD =
  'bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl rounded-2xl transition-colors';

function RadialRing({
  pct,
  size = 64,
  stroke = 6,
  fromColor = '#10b981',
  toColor = '#22d3ee',
  gradientId,
  label,
}: {
  pct: number | null;
  size?: number;
  stroke?: number;
  fromColor?: string;
  toColor?: string;
  gradientId: string;
  label?: string;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = pct === null ? 0 : Math.max(0, Math.min(100, pct));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className="relative shrink-0 inline-flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={fromColor} />
            <stop offset="100%" stopColor={toColor} />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={stroke}
        />
        {pct !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={`url(#${gradientId})`}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className="transition-all duration-500"
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-none">
        <span className="font-mono tabular-nums font-bold text-white text-sm">
          {label ?? (pct !== null ? `${pct}%` : '—')}
        </span>
      </div>
    </div>
  );
}

function DeltaBadge({
  delta,
  lowerIsBetter = false,
  compact = false,
}: {
  delta: MonthlyDelta;
  lowerIsBetter?: boolean;
  compact?: boolean;
}) {
  if (delta.percent === null) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
        لا مقارنة سابقة
      </span>
    );
  }
  const isZero = delta.percent === 0;
  const isPositive = delta.percent > 0;
  const isGood = lowerIsBetter ? !isPositive : isPositive;
  const colorCls = isZero
    ? 'text-slate-300 bg-white/5 border-white/10'
    : isGood
      ? 'text-emerald-300 bg-emerald-500/15 border-emerald-400/25'
      : 'text-rose-300 bg-rose-500/15 border-rose-400/25';

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-mono tabular-nums text-[11px] font-semibold ${colorCls}`}
    >
      {!isZero &&
        (isPositive ? (
          <ArrowUpRight className="w-3 h-3 shrink-0" />
        ) : (
          <ArrowDownRight className="w-3 h-3 shrink-0" />
        ))}
      <span>
        {isPositive ? `+${delta.percent}%` : `${delta.percent}%`}
        {!compact &&
          (isZero ? ' ثابت' : isPositive ? ' زيادة' : ' انخفاض')}
      </span>
    </span>
  );
}

function SparklineSvg({ values }: { values: number[] }) {
  const width = 128;
  const height = 34;
  if (values.length < 2) {
    return (
      <div className="h-[34px] flex items-center text-[11px] text-slate-400">
        بانتظار تسجيل أيام إضافية
      </div>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * (width - 6) + 3;
    const y = height - 4 - ((v - min) / span) * (height - 10);
    return { x, y };
  });
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const area = `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${height} L ${pts[0].x.toFixed(1)} ${height} Z`;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[34px] overflow-visible">
      <defs>
        <linearGradient id="safeHoursSpark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="rgba(251,191,36,0.45)" />
          <stop offset="100%" stopColor="rgba(251,191,36,0.0)" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#safeHoursSpark)" />
      <path
        d={line}
        fill="none"
        stroke="#fbbf24"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx={pts[pts.length - 1].x}
        cy={pts[pts.length - 1].y}
        r="3"
        fill="#fde68a"
        stroke="#78350f"
        strokeWidth="1"
      />
    </svg>
  );
}

function WeeklyDualLineChart({ data }: { data: WeeklyObservationPoint[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 340;
  const height = 165;
  const padX = 28;
  const padTop = 18;
  const padBottom = 30;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;
  const maxVal = Math.max(2, ...data.flatMap((d) => [d.observed, d.corrected]));
  const hasAnyData = data.some((d) => d.observed > 0 || d.corrected > 0);

  const toCoords = (vals: number[]) =>
    vals.map((v, i) => ({
      x: data.length <= 1 ? width / 2 : padX + (i / (data.length - 1)) * innerW,
      y: padTop + innerH - (v / maxVal) * innerH,
      v,
    }));

  const obsPts = toCoords(data.map((d) => d.observed));
  const corPts = toCoords(data.map((d) => d.corrected));
  const toPath = (pts: Array<{ x: number; y: number }>) =>
    pts.reduce((acc, p, i) => {
      if (i === 0) return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      const prev = pts[i - 1];
      const cp = (prev.x + p.x) / 2;
      return `${acc} C ${cp.toFixed(1)} ${prev.y.toFixed(1)}, ${cp.toFixed(1)} ${p.y.toFixed(1)}, ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    }, '');

  const hovered = hoverIdx !== null ? data[hoverIdx] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-3 text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 rounded bg-sky-400" />
            المرصودة
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 rounded bg-emerald-400" />
            المصححة
          </span>
        </div>
        {hovered ? (
          <span className="font-mono tabular-nums text-sky-200">
            {hovered.label}: {hovered.observed} / {hovered.corrected}
          </span>
        ) : !hasAnyData ? (
          <span className="text-slate-400">لا توجد ملاحظات خلال 6 أسابيع</span>
        ) : null}
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[165px]">
        {[0, 0.5, 1].map((t) => {
          const y = padTop + innerH * (1 - t);
          return (
            <g key={t}>
              <line
                x1={padX}
                x2={width - padX}
                y1={y}
                y2={y}
                stroke="rgba(255,255,255,0.08)"
                strokeDasharray="3 4"
              />
              <text
                x={padX - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 text-[9px] font-mono"
              >
                {Math.round(maxVal * t)}
              </text>
            </g>
          );
        })}

        <path d={toPath(obsPts)} fill="none" stroke="#38bdf8" strokeWidth="2.5" strokeLinecap="round" />
        <path d={toPath(corPts)} fill="none" stroke="#10b981" strokeWidth="2.5" strokeLinecap="round" />

        {data.map((d, i) => (
          <g
            key={d.key}
            className="cursor-pointer"
            onMouseEnter={() => setHoverIdx(i)}
            onMouseLeave={() => setHoverIdx(null)}
          >
            <rect
              x={obsPts[i].x - innerW / Math.max(1, data.length * 2)}
              y={padTop}
              width={innerW / Math.max(1, data.length)}
              height={innerH + 10}
              fill="transparent"
            />
            <circle
              cx={obsPts[i].x}
              cy={obsPts[i].y}
              r={hoverIdx === i ? 4.5 : 3}
              fill="#38bdf8"
              stroke="#0f172a"
              strokeWidth="1.5"
            />
            <circle
              cx={corPts[i].x}
              cy={corPts[i].y}
              r={hoverIdx === i ? 4.5 : 3}
              fill="#10b981"
              stroke="#0f172a"
              strokeWidth="1.5"
            />
            <text
              x={obsPts[i].x}
              y={height - 8}
              textAnchor="middle"
              className="fill-slate-400 text-[9px]"
            >
              {d.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function MiniNcrTrendChart({ data }: { data: NcrMonthlyPoint[] }) {
  const width = 260;
  const height = 56;
  const padX = 12;
  const padY = 8;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2 - 12;
  const maxVal = Math.max(1, ...data.map((d) => d.total));
  const pts = data.map((d, i) => ({
    x: data.length <= 1 ? width / 2 : padX + (i / (data.length - 1)) * innerW,
    y: padY + innerH - (d.total / maxVal) * innerH,
    d,
  }));
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const area = `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${padY + innerH} L ${pts[0].x.toFixed(1)} ${padY + innerH} Z`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[58px]">
      <defs>
        <linearGradient id="ncrMiniTrend" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="rgba(251,146,60,0.4)" />
          <stop offset="100%" stopColor="rgba(251,146,60,0)" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#ncrMiniTrend)" />
      <path d={line} fill="none" stroke="#fb923c" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {pts.map((p) => (
        <g key={p.d.key}>
          <circle cx={p.x} cy={p.y} r="2.2" fill="#fed7aa" />
          <text x={p.x} y={height - 2} textAnchor="middle" className="fill-slate-400 text-[8.5px]">
            {p.d.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

function PermitSectorDonut({ sectors, total }: { sectors: PermitSectorSlice[]; total: number }) {
  const size = 128;
  const stroke = 18;
  const radius = (size - stroke) / 2;
  const circ = 2 * Math.PI * radius;
  const positive = sectors.filter((s) => s.count > 0);
  const sumCount = positive.reduce((s, p) => s + p.count, 0);

  let cumulative = 0;
  return (
    <div className="flex flex-col sm:flex-row xl:flex-col items-center gap-4">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth={stroke}
          />
          {sumCount > 0 &&
            positive.map((slice) => {
              const frac = slice.count / sumCount;
              const dash = frac * circ;
              const offset = -cumulative * circ;
              cumulative += frac;
              return (
                <circle
                  key={slice.id}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={slice.color}
                  strokeWidth={stroke}
                  strokeDasharray={`${dash} ${circ}`}
                  strokeDashoffset={offset}
                />
              );
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center leading-tight">
          <span className="font-mono tabular-nums text-2xl font-extrabold text-white">
            {total}
          </span>
          <span className="text-[10px] text-slate-400">تصريح</span>
        </div>
      </div>

      <div className="w-full space-y-1.5">
        {sectors.map((s) => (
          <div key={s.id} className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-2.5 h-2.5 rounded-sm shrink-0"
                style={{ backgroundColor: s.color }}
              />
              <span className="text-slate-200 truncate">{s.labelAr}</span>
            </div>
            <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
              <span className="text-slate-400 text-[11px]">{s.count}</span>
              <span className="text-white font-bold w-9 text-left">{s.pct}%</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const TONE_BADGE: Record<'emerald' | 'amber' | 'red' | 'sky' | 'slate', string> = {
  emerald: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
  amber: 'bg-amber-500/15 text-amber-300 border-amber-400/30',
  red: 'bg-rose-500/15 text-rose-300 border-rose-400/30',
  sky: 'bg-sky-500/15 text-sky-300 border-sky-400/30',
  slate: 'bg-white/10 text-slate-300 border-white/15',
};

export function ExecutiveDashboardView({
  workers,
  records,
  permits,
  portalEntries,
  dailyCounts,
  dailyTotalHeadcount,
  summaryCounts,
  publishedSafeManHours,
  baselineValues,
  globalSearch,
  onNavigate,
}: ExecutiveDashboardViewProps) {
  const today = getTodayIso();
  const [tableFilter, setTableFilter] = useState<'all' | 'permit' | 'violation' | 'ncr'>('all');

  const data: ExecutiveDashboardData = useMemo(
    () =>
      computeExecutiveDashboardData({
        workers,
        records,
        permits,
        portalEntries,
        dailyCounts,
        dailyTotalHeadcount,
        summaryCounts,
        publishedSafeManHours,
        baselineValues,
        today,
      }),
    [
      workers,
      records,
      permits,
      portalEntries,
      dailyCounts,
      dailyTotalHeadcount,
      summaryCounts,
      publishedSafeManHours,
      baselineValues,
      today,
    ],
  );

  const normalizedQuery = globalSearch.trim().toLowerCase();

  const filteredFeed = useMemo(() => {
    const base = normalizedQuery
      ? data.liveFeed.filter((item) =>
          `${item.code} ${item.title} ${item.contractor} ${item.location} ${item.badgeLabel}`
            .toLowerCase()
            .includes(normalizedQuery),
        )
      : data.liveFeed;
    return base.slice(0, 8);
  }, [data.liveFeed, normalizedQuery]);

  const filteredRows: FollowUpRow[] = useMemo(() => {
    let rows = data.followUpRows;
    if (tableFilter !== 'all') {
      rows = rows.filter((r) => r.category === tableFilter);
    }
    if (normalizedQuery) {
      rows = rows.filter((r) =>
        `${r.code} ${r.operationLabel} ${r.description} ${r.contractor} ${r.supervisor} ${r.statusLabel}`
          .toLowerCase()
          .includes(normalizedQuery),
      );
    }
    return rows.slice(0, 12);
  }, [data.followUpRows, tableFilter, normalizedQuery]);

  const ncrTotal = data.ncr.total;
  const ncrOpenPct = ncrTotal > 0 ? Math.round((data.ncr.open / ncrTotal) * 100) : 0;
  const ncrClosedPct = ncrTotal > 0 ? 100 - ncrOpenPct : 0;

  return (
    <div className="space-y-5 text-white">
      {/* Row 1 — 6 Equal Horizontal KPI Cards */}
      <section
        aria-label="مؤشرات الأداء الرئيسية"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4"
      >
        {/* 1. Compliance Rate */}
        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className={`${GLASS_CARD} p-4 text-right hover:border-emerald-400/40 cursor-pointer flex flex-col justify-between gap-3`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-300 leading-snug">
                نسبة الالتزام بالسلامة
              </div>
              <div className="mt-2 font-mono tabular-nums text-2xl font-extrabold text-white">
                {data.compliance.pct !== null ? `${data.compliance.pct}%` : '—'}
              </div>
            </div>
            <RadialRing
              pct={data.compliance.pct}
              size={58}
              stroke={6}
              fromColor="#10b981"
              toColor="#22d3ee"
              gradientId="kpiComplianceRing"
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] pt-2 border-t border-white/10">
            {data.compliance.deltaPct !== null ? (
              <span
                className={`inline-flex items-center gap-0.5 font-mono tabular-nums font-bold ${
                  data.compliance.deltaPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {data.compliance.deltaPct >= 0 ? `+${data.compliance.deltaPct}% تحسن` : `${data.compliance.deltaPct}% تراجع`}
              </span>
            ) : (
              <span className="text-slate-400">
                {data.compliance.totalTracked > 0
                  ? `${data.compliance.compliantCount} من ${data.compliance.totalTracked}`
                  : 'لا سجلات تتبع بعد'}
              </span>
            )}
          </div>
        </button>

        {/* 2. Subcontractor Violations (Strictly Independent) */}
        <button
          type="button"
          onClick={() => onNavigate('contractor_violation')}
          className={`${GLASS_CARD} p-4 text-right hover:border-rose-400/40 cursor-pointer flex flex-col justify-between gap-3`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-300 leading-snug">
                مخالفات المقاولين
              </div>
              <div className="mt-2 font-mono tabular-nums text-3xl font-extrabold text-white">
                {data.violations.total}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-400/25 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5 text-rose-300" />
            </div>
          </div>
          <div className="space-y-1.5 pt-2 border-t border-white/10 text-[11px]">
            <div className="flex items-center justify-between text-slate-300 font-mono tabular-nums">
              <span>حرجة: {data.violations.critical}</span>
              <span>مغلقة: {data.violations.closed}</span>
            </div>
            <div className="flex items-center justify-between gap-1">
              <span className="font-mono tabular-nums font-bold text-emerald-300">
                الغلق: {data.violations.closurePct !== null ? `${data.violations.closurePct}%` : '—'}
              </span>
              <DeltaBadge delta={data.violations.monthlyDelta} lowerIsBetter compact />
            </div>
          </div>
        </button>

        {/* 3. Non-Conformance Reports — NCR (Strictly Independent) */}
        <button
          type="button"
          onClick={() => onNavigate('ncr')}
          className={`${GLASS_CARD} p-4 text-right hover:border-amber-400/40 cursor-pointer flex flex-col justify-between gap-3`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-300 leading-snug">
                حالات عدم المطابقة (NCR)
              </div>
              <div className="mt-2 font-mono tabular-nums text-3xl font-extrabold text-white">
                {data.ncr.total}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center shrink-0">
              <FileWarning className="w-5 h-5 text-amber-300" />
            </div>
          </div>
          <div className="space-y-1.5 pt-2 border-t border-white/10 text-[11px]">
            <div className="flex items-center justify-between text-slate-300 font-mono tabular-nums">
              <span>مفتوحة: {data.ncr.open}</span>
              <span>مغلقة: {data.ncr.closed}</span>
            </div>
            <div className="flex items-center justify-between gap-1">
              <span className="font-mono tabular-nums font-bold text-emerald-300">
                الغلق: {data.ncr.closurePct !== null ? `${data.ncr.closurePct}%` : '—'}
              </span>
              <DeltaBadge delta={data.ncr.monthlyDelta} lowerIsBetter compact />
            </div>
          </div>
        </button>

        {/* 4. Active Permits */}
        <button
          type="button"
          onClick={() => onNavigate('daily_count')}
          className={`${GLASS_CARD} p-4 text-right hover:border-sky-400/40 cursor-pointer flex flex-col justify-between gap-3`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-300 leading-snug">
                تصاريح العمل النشطة
              </div>
              <div className="mt-2 font-mono tabular-nums text-3xl font-extrabold text-white">
                {data.permits.activeTotal}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/25 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5 text-sky-300" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10 text-[11px] font-mono tabular-nums text-slate-300">
            <span className="text-orange-300">ساخن: {data.permits.hotCount}</span>
            <span className="text-sky-300">بارد ومرتفعات: {data.permits.coldAndHeightCount}</span>
          </div>
        </button>

        {/* 5. Active Workforce */}
        <button
          type="button"
          onClick={() => onNavigate('workers')}
          className={`${GLASS_CARD} p-4 text-right hover:border-cyan-400/40 cursor-pointer flex flex-col justify-between gap-3`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-300 leading-snug">
                العمالة النشطة بالموقع
              </div>
              <div className="mt-2 font-mono tabular-nums text-3xl font-extrabold text-white">
                {data.workforce.activeTotal.toLocaleString('en-US')}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/25 flex items-center justify-center shrink-0">
              <Users className="w-5 h-5 text-cyan-300" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10 text-[11px] text-slate-300">
            <span>الوردية الحالية</span>
            <span className="font-mono tabular-nums font-bold text-cyan-300">
              {data.workforce.currentShiftCount.toLocaleString('en-US')} عامل
            </span>
          </div>
        </button>

        {/* 6. Safe Man Hours (LTI-Free) — Gold + Sparkline */}
        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className={`${GLASS_CARD} p-4 text-right border-amber-400/25 hover:border-amber-400/50 cursor-pointer flex flex-col justify-between gap-2`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-amber-200 leading-snug">
                ساعات العمل الآمنة (LTI-Free)
              </div>
              <div className="mt-1.5 font-mono tabular-nums text-2xl font-extrabold text-amber-400">
                {data.safeHours.source === 'none'
                  ? '—'
                  : data.safeHours.total.toLocaleString('en-US')}
              </div>
              {data.safeHours.source === 'baseline' && (
                <div className="mt-0.5 text-[10px] leading-tight text-amber-200/85 font-mono tabular-nums">
                  افتتاحي {data.safeHours.baselineHours.toLocaleString('en-US')} +{' '}
                  {data.safeHours.addedSinceBaseline.toLocaleString('en-US')} ساعة
                  {data.safeHours.baselineDate ? ` (بعد ${data.safeHours.baselineDate})` : ''}
                </div>
              )}
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4 text-amber-300" />
            </div>
          </div>
          <SparklineSvg values={data.safeHours.sparkline} />
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/10 text-[11px]">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-200 font-mono tabular-nums font-semibold">
              <TrendingUp className="w-3 h-3" />
              +{data.safeHours.weeklyAdded.toLocaleString('en-US')} ساعة
            </span>
            <span className="text-slate-400 text-[10px]">آخر 7 أيام</span>
          </div>
        </button>
      </section>

      {/* Row 2 — 4 Analytical Cards */}
      <section
        aria-label="التحليلات التفصيلية"
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4"
      >
        {/* 2.1 Weekly Safety Observations Dual Line Chart */}
        <article className={`${GLASS_CARD} p-5 flex flex-col justify-between gap-3`}>
          <div>
            <h2 className="text-sm font-bold text-white">معدل رصد ملاحظات السلامة الأسبوعي</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              مقارنة الملاحظات المرصودة مقابل الإجراءات المصححة
            </p>
          </div>
          <WeeklyDualLineChart data={data.weeklyObservations} />
        </article>

        {/* 2.2 Subcontractor Violations — Independent Card */}
        <article className={`${GLASS_CARD} p-5 flex flex-col gap-4`}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white">مخالفات المقاولين</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">Subcontractor Violations</p>
            </div>
            <DeltaBadge delta={data.violations.monthlyDelta} lowerIsBetter />
          </div>

          <div className="flex items-center gap-4">
            <RadialRing
              pct={data.violations.closurePct}
              size={76}
              stroke={8}
              fromColor="#fb7185"
              toColor="#10b981"
              gradientId="violClosureRing"
            />
            <div className="space-y-1 text-xs">
              <div className="font-bold text-white">نسبة غلق المخالفات</div>
              <div className="font-mono tabular-nums text-slate-300">
                معالجة <strong className="text-emerald-300">{data.violations.closed}</strong> من{' '}
                <strong className="text-white">{data.violations.total}</strong>
              </div>
              {data.violations.totalFines > 0 && (
                <div className="font-mono tabular-nums text-[11px] text-amber-300">
                  غرامات: {data.violations.totalFines.toLocaleString('en-US')} ج.م
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-white/10">
            <div className="text-[11px] font-semibold text-slate-300">التوزيع حسب المقاول</div>
            {data.violations.byContractor.length === 0 ? (
              <div className="text-xs text-slate-400 py-3 text-center">
                لا توجد مخالفات مقاولين مسجلة بعد.
              </div>
            ) : (
              data.violations.byContractor.map((c) => {
                const maxC = Math.max(1, data.violations.byContractor[0].total);
                const widthPct = Math.round((c.total / maxC) * 100);
                return (
                  <button
                    key={c.contractor}
                    type="button"
                    onClick={() => onNavigate('contractor_violation')}
                    className="w-full text-right space-y-1 group cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-200 truncate group-hover:text-white">
                        {c.contractor}
                      </span>
                      <span className="font-mono tabular-nums text-slate-300 shrink-0">
                        {c.total} ({c.closurePct}% غلق)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-l from-rose-400 to-amber-400 relative"
                        style={{ width: `${widthPct}%` }}
                      >
                        <div
                          className="h-full rounded-full bg-emerald-400"
                          style={{ width: `${c.closurePct}%` }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </article>

        {/* 2.3 NCR — Independent Card */}
        <article className={`${GLASS_CARD} p-5 flex flex-col gap-4`}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white">حالات عدم المطابقة (NCR)</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">Non-Conformance Reports</p>
            </div>
            <DeltaBadge delta={data.ncr.monthlyDelta} lowerIsBetter />
          </div>

          <div className="flex items-center gap-4">
            <RadialRing
              pct={data.ncr.closurePct}
              size={76}
              stroke={8}
              fromColor="#f59e0b"
              toColor="#10b981"
              gradientId="ncrClosureRing"
            />
            <div className="space-y-1 text-xs">
              <div className="font-bold text-white">نسبة غلق الـ NCR</div>
              <div className="font-mono tabular-nums text-slate-300">
                مغلقة <strong className="text-emerald-300">{data.ncr.closed}</strong> من{' '}
                <strong className="text-white">{data.ncr.total}</strong>
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                جديدة هذا الشهر: {data.ncr.monthlyDelta.currentMonthCount}
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-white/10">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
              <span className="text-amber-300">مفتوحة: {data.ncr.open} ({ncrOpenPct}%)</span>
              <span className="text-emerald-300">مغلقة: {data.ncr.closed} ({ncrClosedPct}%)</span>
            </div>
            <div className="h-2.5 rounded-full bg-white/10 overflow-hidden flex">
              {ncrTotal > 0 ? (
                <>
                  <div
                    className="h-full bg-amber-400 transition-all"
                    style={{ width: `${ncrOpenPct}%` }}
                  />
                  <div
                    className="h-full bg-emerald-400 transition-all"
                    style={{ width: `${ncrClosedPct}%` }}
                  />
                </>
              ) : (
                <div className="h-full w-full bg-white/5" />
              )}
            </div>
            <div className="pt-1">
              <div className="text-[10px] text-slate-400 mb-1">الاتجاه الشهري (آخر 6 أشهر)</div>
              <MiniNcrTrendChart data={data.ncr.monthlyTrend} />
            </div>
          </div>
        </article>

        {/* 2.4 Permits Distribution Donut Chart */}
        <article className={`${GLASS_CARD} p-5 flex flex-col justify-between gap-3`}>
          <div>
            <h2 className="text-sm font-bold text-white">توزيع تصاريح العمل حسب القطاع</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {data.permits.activeTotal > 0
                ? 'التصاريح النشطة الحالية حسب نوع العمل'
                : 'لا توجد تصاريح مفتوحة حالياً — عرض السجل المتاح'}
            </p>
          </div>
          <PermitSectorDonut
            sectors={data.permits.sectors}
            total={
              data.permits.activeTotal > 0
                ? data.permits.activeTotal
                : data.permits.sectors.reduce((s, x) => s + x.count, 0)
            }
          />
        </article>
      </section>

      {/* Row 3 — Live Feed (Right in RTL) & Follow-Up Table (Left in RTL) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Right: Live Feed */}
        <article className={`${GLASS_CARD} xl:col-span-5 p-5 flex flex-col gap-4`}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white">
                آخر بلاغات السلامة، عدم المطابقة NCR، والمخالفات
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">تحديث مباشر من قاعدة البيانات</p>
            </div>
            <span className="font-mono tabular-nums text-[11px] px-2.5 py-1 rounded-full bg-white/10 text-slate-200 shrink-0">
              {filteredFeed.length}
            </span>
          </div>

          {filteredFeed.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-center text-slate-400 text-xs gap-2">
              <ShieldCheck className="w-8 h-8 text-emerald-400/70" />
              <span>لا توجد بلاغات مطابقة للبحث أو مسجلة حالياً.</span>
            </div>
          ) : (
            <ul className="space-y-2.5 max-h-[420px] overflow-y-auto pl-1">
              {filteredFeed.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.targetView)}
                    className="w-full text-right p-3.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 transition-colors cursor-pointer space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${TONE_BADGE[item.tone]}`}
                      >
                        {item.isClosed ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <AlertTriangle className="w-3 h-3" />
                        )}
                        {item.badgeLabel}
                      </span>
                      <span className="font-mono tabular-nums text-[10px] text-slate-400">
                        {item.date || '—'}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-white line-clamp-2">{item.title}</div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                      <span className="truncate">
                        {item.contractor} · {item.location}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-emerald-300 shrink-0">
                        {item.closurePct}% معالجة
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          item.closurePct === 100
                            ? 'bg-emerald-400'
                            : item.closurePct > 0
                              ? 'bg-amber-400'
                              : 'bg-rose-400/80'
                        }`}
                        style={{ width: `${Math.max(8, item.closurePct)}%` }}
                      />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </article>

        {/* Left: Follow-Up Table */}
        <article className={`${GLASS_CARD} xl:col-span-7 p-5 flex flex-col gap-4`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white">
                جدول المتابعة (تصاريح، مخالفات، وتقارير NCR)
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                عرض موحّد لمتابعة نسب الغلق والحالات النشطة
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white/5 border border-white/10 w-fit">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'permit', label: 'تصاريح' },
                  { id: 'violation', label: 'مخالفات' },
                  { id: 'ncr', label: 'NCR' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTableFilter(tab.id)}
                  className={`px-3 py-1 text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${
                    tableFilter === tab.id
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto -mx-2 px-2">
            {filteredRows.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                لا توجد سجلات متابعة مطابقة حالياً.
              </div>
            ) : (
              <table className="w-full text-right border-collapse min-w-[640px]">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] text-slate-400">
                    <th className="py-2.5 px-2 font-semibold">الرمز</th>
                    <th className="py-2.5 px-2 font-semibold">نوع العملية</th>
                    <th className="py-2.5 px-2 font-semibold">الوصف / النشاط</th>
                    <th className="py-2.5 px-2 font-semibold">المقاول</th>
                    <th className="py-2.5 px-2 font-semibold">المشرف</th>
                    <th className="py-2.5 px-2 font-semibold">نسبة الغلق / الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {filteredRows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => onNavigate(row.targetView)}
                      className="hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-2 font-mono tabular-nums font-bold text-amber-300 whitespace-nowrap">
                        {row.code}
                      </td>
                      <td className="py-3 px-2 text-slate-200 whitespace-nowrap">
                        {row.operationLabel}
                      </td>
                      <td className="py-3 px-2 text-white max-w-[200px] truncate" title={row.description}>
                        {row.description}
                      </td>
                      <td className="py-3 px-2 text-slate-300 whitespace-nowrap">
                        {row.contractor}
                      </td>
                      <td className="py-3 px-2 text-slate-300 whitespace-nowrap">
                        {row.supervisor}
                      </td>
                      <td className="py-3 px-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${TONE_BADGE[row.tone]}`}
                        >
                          <span className="font-mono tabular-nums">{row.closurePct}%</span>
                          <span>·</span>
                          <span>{row.statusLabel}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </article>
      </section>
    </div>
  );
}
