import {
  type DailyCountRecord,
  type HseRecord,
  type NavViewId,
  type Permit,
  type PortalEntry,
  type PortalSeverity,
  type Worker,
} from '../types';
import type { DashboardSummaryCounts } from './hseService';
import {
  calcRecordSafeHours,
  computeSafeManHoursWithBaseline,
  type ProjectBaselineValues,
} from './baselineService';

export interface MonthlyDelta {
  currentMonthCount: number;
  prevMonthCount: number;
  /** Percentage change vs previous month; null when previous month has 0 records (honest baseline). */
  percent: number | null;
}

export interface ViolationContractorStat {
  contractor: string;
  total: number;
  closed: number;
  critical: number;
  closurePct: number;
}

export interface WeeklyObservationPoint {
  key: string;
  label: string;
  observed: number;
  corrected: number;
}

export interface NcrMonthlyPoint {
  key: string;
  label: string;
  total: number;
  closed: number;
}

export interface PermitSectorSlice {
  id: 'hot' | 'height' | 'confined' | 'lifting' | 'other';
  labelAr: string;
  count: number;
  pct: number;
  color: string;
}

export interface LiveFeedItem {
  id: string;
  code: string;
  kind: 'violation' | 'ncr' | 'observation' | 'near_miss' | 'accident' | 'emp_violation' | 'incident';
  badgeLabel: string;
  tone: 'red' | 'amber' | 'sky' | 'emerald' | 'slate';
  title: string;
  contractor: string;
  location: string;
  date: string;
  closurePct: number;
  isClosed: boolean;
  severity: PortalSeverity;
  targetView: NavViewId;
}

export interface FollowUpRow {
  id: string;
  code: string;
  category: 'permit' | 'violation' | 'ncr';
  operationLabel: string;
  description: string;
  contractor: string;
  supervisor: string;
  date: string;
  closurePct: number;
  statusLabel: string;
  tone: 'emerald' | 'amber' | 'red' | 'sky' | 'slate';
  targetView: NavViewId;
}

export interface ExecutiveDashboardData {
  today: string;
  accidentsCount: number;
  ltiFree: boolean;
  // Row 1 — 6 KPIs
  compliance: {
    totalTracked: number;
    compliantCount: number;
    pct: number | null;
    deltaPct: number | null;
  };
  violations: {
    total: number;
    open: number;
    critical: number;
    closed: number;
    closurePct: number | null;
    monthlyDelta: MonthlyDelta;
    totalFines: number;
    byContractor: ViolationContractorStat[];
  };
  ncr: {
    total: number;
    open: number;
    closed: number;
    closurePct: number | null;
    monthlyDelta: MonthlyDelta;
    monthlyTrend: NcrMonthlyPoint[];
  };
  permits: {
    activeTotal: number;
    hotCount: number;
    coldAndHeightCount: number;
    sectors: PermitSectorSlice[];
  };
  workforce: {
    activeTotal: number;
    currentShiftCount: number;
    coveredByPermits: number;
    isServerTotal: boolean;
  };
  safeHours: {
    total: number;
    source: 'baseline' | 'published' | 'dailyCounts' | 'none';
    baselineHours: number;
    addedSinceBaseline: number;
    baselineDate: string;
    weeklyAdded: number;
    sparkline: number[];
    sparklineLabels: string[];
  };
  // Row 2 — Weekly observations dual-line chart
  weeklyObservations: WeeklyObservationPoint[];
  // Row 3 — Live feed & Follow-up table
  liveFeed: LiveFeedItem[];
  followUpRows: FollowUpRow[];
}

function isClosedStatus(status: string | undefined): boolean {
  return status === 'Closed' || status === 'Pass';
}

function addMonthsKey(yearMonth: string, delta: number): string {
  const [yStr, mStr] = yearMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  const dt = new Date(y, m + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function monthShortLabelAr(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-');
  const dt = new Date(Number(yStr), Number(mStr) - 1, 1);
  try {
    return new Intl.DateTimeFormat('ar-EG', { month: 'short' }).format(dt);
  } catch {
    return mStr;
  }
}

function computeMonthlyDelta(dates: string[], today: string): MonthlyDelta {
  const curMonth = today.slice(0, 7);
  const prevMonth = addMonthsKey(curMonth, -1);
  let currentMonthCount = 0;
  let prevMonthCount = 0;
  for (const d of dates) {
    const ym = (d || '').slice(0, 7);
    if (ym === curMonth) currentMonthCount += 1;
    else if (ym === prevMonth) prevMonthCount += 1;
  }
  const percent =
    prevMonthCount > 0
      ? Math.round(((currentMonthCount - prevMonthCount) / prevMonthCount) * 100)
      : null;
  return { currentMonthCount, prevMonthCount, percent };
}

function classifyPermitSector(workType: string): PermitSectorSlice['id'] {
  const lower = (workType || '').toLowerCase();
  if (lower.includes('hot') || lower.includes('ساخن') || lower.includes('لحام')) return 'hot';
  if (lower.includes('height') || lower.includes('ارتفاع') || lower.includes('سقال')) return 'height';
  if (lower.includes('confined') || lower.includes('مغلق') || lower.includes('خزان')) return 'confined';
  if (lower.includes('lift') || lower.includes('رفع') || lower.includes('ونش')) return 'lifting';
  return 'other';
}

function getIsoWeekKey(dateStr: string): string | null {
  if (!dateStr || dateStr.length < 10) return null;
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  // Saturday-start site week aligned with Egypt Sat-Fri workweek
  const diffToSat = (d.getDay() + 1) % 7;
  d.setDate(d.getDate() - diffToSat);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatWeekLabelAr(startIso: string): string {
  const d = new Date(`${startIso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return startIso.slice(5);
  try {
    return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short' }).format(d);
  } catch {
    return startIso.slice(5);
  }
}

export interface ComputeExecutiveDashboardInput {
  workers: Worker[];
  records: HseRecord[];
  permits: Permit[];
  portalEntries: PortalEntry[];
  dailyCounts: DailyCountRecord[];
  dailyTotalHeadcount: number;
  summaryCounts: DashboardSummaryCounts | null;
  publishedSafeManHours?: number | null;
  baselineValues?: ProjectBaselineValues | null;
  today: string;
}

export function computeExecutiveDashboardData(
  input: ComputeExecutiveDashboardInput,
): ExecutiveDashboardData {
  const {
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
  } = input;

  // Accidents / LTI check
  const accidentsCount = portalEntries.filter((e) => e.module === 'accident').length;
  const ltiFree = accidentsCount === 0;

  // ---- 1. Subcontractor Violations (Strictly independent) ----
  const violationEntries = portalEntries.filter((e) => e.module === 'contractor_violation');
  const violClosed = violationEntries.filter((e) => isClosedStatus(e.status)).length;
  const violOpen = violationEntries.length - violClosed;
  const violCritical = violationEntries.filter(
    (e) => e.severity === 'Critical' || e.severity === 'High',
  ).length;
  const violClosurePct =
    violationEntries.length > 0 ? Math.round((violClosed / violationEntries.length) * 100) : null;
  const violMonthlyDelta = computeMonthlyDelta(
    violationEntries.map((e) => e.date),
    today,
  );
  const violTotalFines = violationEntries.reduce((s, e) => s + (e.amount || 0), 0);

  const byContractorMap = new Map<string, { total: number; closed: number; critical: number }>();
  for (const v of violationEntries) {
    const key = v.contractor?.trim() || 'غير محدد';
    const prev = byContractorMap.get(key) || { total: 0, closed: 0, critical: 0 };
    byContractorMap.set(key, {
      total: prev.total + 1,
      closed: prev.closed + (isClosedStatus(v.status) ? 1 : 0),
      critical: prev.critical + (v.severity === 'Critical' || v.severity === 'High' ? 1 : 0),
    });
  }
  const byContractor: ViolationContractorStat[] = Array.from(byContractorMap.entries())
    .map(([contractor, stats]) => ({
      contractor,
      total: stats.total,
      closed: stats.closed,
      critical: stats.critical,
      closurePct: stats.total > 0 ? Math.round((stats.closed / stats.total) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 5);

  // ---- 2. Non-Conformance Reports — NCR (Strictly independent) ----
  const ncrEntries = portalEntries.filter((e) => e.module === 'ncr');
  const ncrClosed = ncrEntries.filter((e) => isClosedStatus(e.status)).length;
  const ncrOpen = ncrEntries.length - ncrClosed;
  const ncrClosurePct =
    ncrEntries.length > 0 ? Math.round((ncrClosed / ncrEntries.length) * 100) : null;
  const ncrMonthlyDelta = computeMonthlyDelta(
    ncrEntries.map((e) => e.date),
    today,
  );

  const curMonth = today.slice(0, 7);
  const ncrTrendKeys = [-5, -4, -3, -2, -1, 0].map((d) => addMonthsKey(curMonth, d));
  const ncrMonthlyTrend: NcrMonthlyPoint[] = ncrTrendKeys.map((ym) => {
    const monthItems = ncrEntries.filter((e) => (e.date || '').slice(0, 7) === ym);
    return {
      key: ym,
      label: monthShortLabelAr(ym),
      total: monthItems.length,
      closed: monthItems.filter((e) => isClosedStatus(e.status)).length,
    };
  });

  // ---- 3. Compliance Rate (Real closure/pass rate across tracked safety & inspection entries) ----
  const COMPLIANCE_MODULES = new Set([
    'ncr',
    'observation',
    'near_miss',
    'contractor_violation',
    'employee_violation',
    'scaffolds',
    'power_tools',
    'heavy_equipment',
    'lifting_equipment',
    'lifting_accessories',
    'safety_harness',
    'vehicles',
    'electric_panels',
    'fire_extinguishers',
    'store_inspection',
  ]);
  const trackedEntries = portalEntries.filter((e) => COMPLIANCE_MODULES.has(e.module));
  const compliantCount = trackedEntries.filter((e) => isClosedStatus(e.status)).length;
  const compliancePct =
    trackedEntries.length > 0 ? Math.round((compliantCount / trackedEntries.length) * 100) : null;

  const prevMonthKey = addMonthsKey(curMonth, -1);
  const curMonthTracked = trackedEntries.filter((e) => (e.date || '').slice(0, 7) === curMonth);
  const prevMonthTracked = trackedEntries.filter((e) => (e.date || '').slice(0, 7) === prevMonthKey);
  const complianceDeltaPct =
    curMonthTracked.length > 0 && prevMonthTracked.length > 0
      ? Math.round((curMonthTracked.filter((e) => isClosedStatus(e.status)).length / curMonthTracked.length) * 100) -
        Math.round((prevMonthTracked.filter((e) => isClosedStatus(e.status)).length / prevMonthTracked.length) * 100)
      : null;

  // ---- 4. Active Permits & Sector Donut ----
  const activePermits = permits.filter((p) => p.status === 'Open' || p.status === 'Delivered');
  const hotPermitsCount = activePermits.filter((p) => classifyPermitSector(p.workType) === 'hot').length;
  const coldAndHeightCount = activePermits.length - hotPermitsCount;

  // Sector donut uses active permits first, falling back to all permits if no currently open permits
  const sectorPool = activePermits.length > 0 ? activePermits : permits;
  const sectorCounts: Record<PermitSectorSlice['id'], number> = {
    hot: 0,
    height: 0,
    confined: 0,
    lifting: 0,
    other: 0,
  };
  for (const p of sectorPool) {
    sectorCounts[classifyPermitSector(p.workType)] += 1;
  }
  const sectorTotal = sectorPool.length;
  const sectorMeta: Array<{ id: PermitSectorSlice['id']; labelAr: string; color: string }> = [
    { id: 'hot', labelAr: 'الأعمال الساخنة', color: '#f97316' },
    { id: 'height', labelAr: 'العمل على ارتفاع', color: '#38bdf8' },
    { id: 'confined', labelAr: 'الأماكن المغلقة', color: '#f59e0b' },
    { id: 'lifting', labelAr: 'الرفع الثقيل', color: '#10b981' },
    { id: 'other', labelAr: 'أعمال أخرى / بارد', color: '#94a3b8' },
  ];
  const sectors: PermitSectorSlice[] = sectorMeta
    .filter((m) => sectorCounts[m.id] > 0 || m.id !== 'other')
    .map((m) => ({
      ...m,
      count: sectorCounts[m.id],
      pct: sectorTotal > 0 ? Math.round((sectorCounts[m.id] / sectorTotal) * 100) : 0,
    }));

  // ---- 5. Workforce ----
  const activeSampleCount = workers.filter((w) => w.status === 'Active').length;
  const isServerTotal = typeof summaryCounts?.workers === 'number' && summaryCounts.workers > 0;
  const activeTotal = isServerTotal ? summaryCounts.workers : activeSampleCount;

  const todayPermits = activePermits.filter((p) => p.date === today);
  const coveredByPermits = todayPermits.reduce((sum, p) => sum + (p.workerCount || 0), 0);
  const todayDailyTotal = dailyCounts
    .filter((c) => c.date === today)
    .reduce((sum, c) => sum + (c.total || 0), 0);
  const currentShiftCount =
    todayDailyTotal > 0 ? todayDailyTotal : dailyTotalHeadcount > 0 ? dailyTotalHeadcount : coveredByPermits;

  // ---- 6. Safe Man Hours (with Baseline Values) + Sparkline + 7-day Delta ----
  const seenDaily = new Set<string>();
  const dailyHoursByDate = new Map<string, number>();
  for (const c of dailyCounts) {
    if (!c.date) continue;
    const dedupKey = c.id || `${c.date}|${(c.company || '').trim().toLowerCase()}`;
    if (seenDaily.has(dedupKey)) continue;
    seenDaily.add(dedupKey);
    dailyHoursByDate.set(c.date, (dailyHoursByDate.get(c.date) || 0) + calcRecordSafeHours(c));
  }
  const sortedDates = Array.from(dailyHoursByDate.keys()).sort();
  const safeHoursCalc = computeSafeManHoursWithBaseline(
    dailyCounts,
    baselineValues,
    publishedSafeManHours,
  );
  const safeHoursTotal = safeHoursCalc.total;
  const safeHoursSource = safeHoursCalc.source;
  const baselineCutoff = safeHoursCalc.baselineDate;

  const todayMs = new Date(`${today}T00:00:00`).getTime();
  const weeklyAdded = sortedDates.reduce((s, d) => {
    if (baselineCutoff && d <= baselineCutoff) return s;
    const dtMs = new Date(`${d}T00:00:00`).getTime();
    if (Number.isNaN(dtMs)) return s;
    const diffDays = (todayMs - dtMs) / 86_400_000;
    return diffDays >= 0 && diffDays < 7 ? s + (dailyHoursByDate.get(d) || 0) : s;
  }, 0);

  const recentDates = sortedDates.slice(-8);
  const sparkline = recentDates.map((d) => dailyHoursByDate.get(d) || 0);
  const sparklineLabels = recentDates;

  // ---- Row 2: Weekly observations vs corrected actions ----
  const OBS_MODULES = new Set(['observation', 'near_miss', 'ncr', 'contractor_violation']);
  const obsEntries = portalEntries.filter((e) => OBS_MODULES.has(e.module));
  const currentWeekStart = getIsoWeekKey(today) || today;
  const weekBuckets: string[] = [];
  const startDt = new Date(`${currentWeekStart}T00:00:00`);
  for (let i = 5; i >= 0; i -= 1) {
    const w = new Date(startDt);
    w.setDate(w.getDate() - i * 7);
    weekBuckets.push(`${w.getFullYear()}-${String(w.getMonth() + 1).padStart(2, '0')}-${String(w.getDate()).padStart(2, '0')}`);
  }
  const weekMap = new Map<string, { observed: number; corrected: number }>();
  for (const wk of weekBuckets) {
    weekMap.set(wk, { observed: 0, corrected: 0 });
  }
  for (const e of obsEntries) {
    const wk = getIsoWeekKey(e.date);
    if (!wk || !weekMap.has(wk)) continue;
    const prev = weekMap.get(wk)!;
    prev.observed += 1;
    if (isClosedStatus(e.status)) prev.corrected += 1;
  }
  const weeklyObservations: WeeklyObservationPoint[] = weekBuckets.map((wk) => {
    const val = weekMap.get(wk) || { observed: 0, corrected: 0 };
    return {
      key: wk,
      label: formatWeekLabelAr(wk),
      observed: val.observed,
      corrected: val.corrected,
    };
  });

  // ---- Row 3A: Live Feed ----
  const FEED_MODULES = new Set([
    'contractor_violation',
    'ncr',
    'observation',
    'near_miss',
    'accident',
    'employee_violation',
  ]);
  const liveFeed: LiveFeedItem[] = [];
  for (const e of portalEntries) {
    if (!FEED_MODULES.has(e.module)) continue;
    const closed = isClosedStatus(e.status);
    const inProg = e.status === 'InProgress';
    const closurePct = closed ? 100 : inProg ? 50 : 0;
    const isCritical = e.severity === 'Critical' || e.severity === 'High';

    let kind: LiveFeedItem['kind'] = 'observation';
    let badgeLabel = 'ملاحظة سلامة';
    let tone: LiveFeedItem['tone'] = closed ? 'emerald' : 'sky';

    if (e.module === 'contractor_violation') {
      kind = 'violation';
      badgeLabel = isCritical && !closed ? 'مخالفة مقاول • حرجة' : closed ? 'مخالفة مقاول • مغلقة' : 'مخالفة مقاول • مفتوحة';
      tone = closed ? 'emerald' : isCritical ? 'red' : 'amber';
    } else if (e.module === 'ncr') {
      kind = 'ncr';
      badgeLabel = closed ? 'عدم مطابقة NCR • مغلق' : inProg ? 'عدم مطابقة NCR • قيد التصحيح' : 'عدم مطابقة NCR • مفتوح';
      tone = closed ? 'emerald' : 'amber';
    } else if (e.module === 'accident') {
      kind = 'accident';
      badgeLabel = 'بلاغ حادث';
      tone = 'red';
    } else if (e.module === 'near_miss') {
      kind = 'near_miss';
      badgeLabel = closed ? 'حادث وشيك • مغلق' : 'حادث وشيك • مفتوح';
      tone = closed ? 'emerald' : 'sky';
    } else if (e.module === 'employee_violation') {
      kind = 'emp_violation';
      badgeLabel = closed ? 'مخالفة عامل • مغلقة' : 'مخالفة عامل • مفتوحة';
      tone = closed ? 'emerald' : 'amber';
    } else {
      badgeLabel = closed ? 'ملاحظة سلامة • مغلقة' : 'ملاحظة سلامة • مفتوحة';
      tone = closed ? 'emerald' : 'sky';
    }

    liveFeed.push({
      id: `entry-${e.id}`,
      code: e.reference || e.id.slice(0, 8).toUpperCase(),
      kind,
      badgeLabel,
      tone,
      title: e.title,
      contractor: e.contractor || 'غير محدد',
      location: e.location || 'الموقع العام',
      date: e.date || '',
      closurePct,
      isClosed: closed,
      severity: e.severity,
      targetView: e.module,
    });
  }

  for (const r of records) {
    if (r.kind !== 'incident') continue;
    liveFeed.push({
      id: `rec-${r.id}`,
      code: r.workerCode || r.id.slice(0, 8).toUpperCase(),
      kind: 'incident',
      badgeLabel: 'سجل مخالفة / حادث',
      tone: 'red',
      title: `${r.title}${r.workerName ? ` — ${r.workerName}` : ''}`,
      contractor: 'سجل QR',
      location: r.location || 'الموقع العام',
      date: r.date || '',
      closurePct: 100,
      isClosed: true,
      severity: 'Medium',
      targetView: 'incident',
    });
  }

  liveFeed.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  // ---- Row 3B: Follow-up Table (Permits, Violations, NCR) ----
  const followUpRows: FollowUpRow[] = [];

  for (const p of permits) {
    const isClosed = p.status === 'Closed';
    const isCancelled = p.status === 'Cancelled';
    const closurePct = isClosed ? 100 : p.status === 'Delivered' ? 50 : isCancelled ? 0 : 25;
    const statusLabel =
      p.status === 'Open'
        ? 'مفتوح'
        : p.status === 'Delivered'
          ? 'تم التسليم'
          : p.status === 'Closed'
            ? 'مغلق'
            : 'ملغى';
    const tone: FollowUpRow['tone'] = isClosed
      ? 'emerald'
      : p.status === 'Delivered'
        ? 'sky'
        : isCancelled
          ? 'slate'
          : 'amber';

    followUpRows.push({
      id: `ptw-${p.id}`,
      code: p.permitNo || p.id.slice(0, 8).toUpperCase(),
      category: 'permit',
      operationLabel: 'تصريح عمل',
      description: `${p.workType || 'أعمال عامة'} — ${p.zone || 'الموقع'}`,
      contractor: p.contractor || 'غير محدد',
      supervisor: p.supervisor || p.safetyOfficer || '—',
      date: p.date || '',
      closurePct,
      statusLabel,
      tone,
      targetView: 'daily_count',
    });
  }

  for (const v of violationEntries) {
    const closed = isClosedStatus(v.status);
    const inProg = v.status === 'InProgress';
    const isCritical = v.severity === 'Critical' || v.severity === 'High';
    followUpRows.push({
      id: `cv-${v.id}`,
      code: v.reference || v.id.slice(0, 8).toUpperCase(),
      category: 'violation',
      operationLabel: 'مخالفة مقاول',
      description: v.title,
      contractor: v.contractor || 'غير محدد',
      supervisor: v.owner || '—',
      date: v.date || '',
      closurePct: closed ? 100 : inProg ? 50 : 0,
      statusLabel: closed ? 'مغلقة' : isCritical ? 'حرجة • مفتوحة' : inProg ? 'قيد المعالجة' : 'مفتوحة',
      tone: closed ? 'emerald' : isCritical ? 'red' : 'amber',
      targetView: 'contractor_violation',
    });
  }

  for (const n of ncrEntries) {
    const closed = isClosedStatus(n.status);
    const inProg = n.status === 'InProgress';
    followUpRows.push({
      id: `ncr-${n.id}`,
      code: n.reference || n.id.slice(0, 8).toUpperCase(),
      category: 'ncr',
      operationLabel: 'عدم مطابقة NCR',
      description: n.title,
      contractor: n.contractor || 'غير محدد',
      supervisor: n.owner || '—',
      date: n.date || '',
      closurePct: closed ? 100 : inProg ? 50 : 0,
      statusLabel: closed ? 'مغلق ومعتمد' : inProg ? 'قيد التصحيح' : 'مفتوح',
      tone: closed ? 'emerald' : 'amber',
      targetView: 'ncr',
    });
  }

  followUpRows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  return {
    today,
    accidentsCount,
    ltiFree,
    compliance: {
      totalTracked: trackedEntries.length,
      compliantCount,
      pct: compliancePct,
      deltaPct: complianceDeltaPct,
    },
    violations: {
      total: violationEntries.length,
      open: violOpen,
      critical: violCritical,
      closed: violClosed,
      closurePct: violClosurePct,
      monthlyDelta: violMonthlyDelta,
      totalFines: violTotalFines,
      byContractor,
    },
    ncr: {
      total: ncrEntries.length,
      open: ncrOpen,
      closed: ncrClosed,
      closurePct: ncrClosurePct,
      monthlyDelta: ncrMonthlyDelta,
      monthlyTrend: ncrMonthlyTrend,
    },
    permits: {
      activeTotal: activePermits.length,
      hotCount: hotPermitsCount,
      coldAndHeightCount,
      sectors,
    },
    workforce: {
      activeTotal,
      currentShiftCount,
      coveredByPermits,
      isServerTotal,
    },
    safeHours: {
      total: safeHoursTotal,
      source: safeHoursSource,
      baselineHours: safeHoursCalc.baselineHours,
      addedSinceBaseline: safeHoursCalc.addedSinceBaseline,
      baselineDate: safeHoursCalc.baselineDate,
      weeklyAdded,
      sparkline,
      sparklineLabels,
    },
    weeklyObservations,
    liveFeed,
    followUpRows,
  };
}
