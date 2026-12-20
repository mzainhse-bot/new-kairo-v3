/**
 * Phase 9.3C — Historical Analytics Registry & Aggregate-Only Cache
 * Pure TypeScript module (zero Firestore imports).
 *
 * SECURITY & PRIVACY:
 *   - Caches ONLY aggregate COUNT integers, timestamps, and load statuses in sessionStorage.
 *   - ZERO document IDs, ZERO worker names, ZERO PII, ZERO medical data, ZERO passwords.
 *   - ZERO hardcoded mock numbers or sample-based totals.
 */

export type LegacyAnalyticsGroupId =
  | 'operations'
  | 'safety_violations'
  | 'equipment'
  | 'transactions';

export interface LegacyAnalyticsCollectionDef {
  collection: string;
  labelAr: string;
  labelEn: string;
  groupId: LegacyAnalyticsGroupId;
  barColor: string;
  noteAr?: string;
}

export interface LegacyAnalyticsGroupDef {
  id: LegacyAnalyticsGroupId;
  labelAr: string;
  labelEn: string;
  descriptionAr: string;
}

export const LEGACY_ANALYTICS_GROUPS: LegacyAnalyticsGroupDef[] = [
  {
    id: 'operations',
    labelAr: 'العمليات والتصاريح والعمالة',
    labelEn: 'Operations, Permits & Workforce',
    descriptionAr: 'السجلات الأساسية للعمال والتوعية الأولية والتدريب وتصاريح العمل اليومية.',
  },
  {
    id: 'safety_violations',
    labelAr: 'السلامة والمخالفات وعدم المطابقة',
    labelEn: 'Safety, Violations & NCR',
    descriptionAr: 'مخالفات المقاولين والأفراد، تقارير NCR، الملاحظات، وشبه الحوادث (على مستوى الموقع).',
  },
  {
    id: 'equipment',
    labelAr: 'المعدات والفحوصات الدورية',
    labelEn: 'Equipment & Inspections',
    descriptionAr: 'فحوصات المعدات والأدوات والسقالات والمركبات ولوحات الكهرباء وطفايات الحريق.',
  },
  {
    id: 'transactions',
    labelAr: 'معاملات المخزن والعيادة',
    labelEn: 'Store & Clinic Transactions',
    descriptionAr: 'عدد الحركات التاريخية الإجمالي فقط — بدون قراءة تفاصيل طبية أو شخصية.',
  },
];

/**
 * Exact 18 verified legacy collections requested for Phase 9.3C Historical Analytics.
 * Every collection name matches actual existing collections on rmed-c2cbd/(default).
 */
export const LEGACY_ANALYTICS_COLLECTIONS: LegacyAnalyticsCollectionDef[] = [
  // Operations, Permits & Workforce (4)
  {
    collection: 'permits',
    labelAr: 'تصاريح العمل',
    labelEn: 'Permits (PTW)',
    groupId: 'operations',
    barColor: 'bg-[#0f223d]',
  },
  {
    collection: 'workers',
    labelAr: 'العمال',
    labelEn: 'Workers',
    groupId: 'operations',
    barColor: 'bg-emerald-600',
  },
  {
    collection: 'induction',
    labelAr: 'التعريف بالموقع',
    labelEn: 'Induction',
    groupId: 'operations',
    barColor: 'bg-teal-600',
  },
  {
    collection: 'train',
    labelAr: 'التدريبات',
    labelEn: 'Training',
    groupId: 'operations',
    barColor: 'bg-blue-600',
  },

  // Safety, Violations & NCR (5)
  {
    collection: 'violations',
    labelAr: 'مخالفات المقاولين',
    labelEn: 'Contractor Violations',
    groupId: 'safety_violations',
    barColor: 'bg-red-600',
  },
  {
    collection: 'employeeViolations',
    labelAr: 'مخالفات العاملين',
    labelEn: 'Employee Violations',
    groupId: 'safety_violations',
    barColor: 'bg-rose-600',
  },
  {
    collection: 'ncr',
    labelAr: 'تقارير عدم المطابقة',
    labelEn: 'NCR',
    groupId: 'safety_violations',
    barColor: 'bg-orange-600',
  },
  {
    collection: 'observations',
    labelAr: 'ملاحظات السلامة',
    labelEn: 'Safety Observations',
    groupId: 'safety_violations',
    barColor: 'bg-amber-500',
  },
  {
    collection: 'nearMiss',
    labelAr: 'شبه الحوادث',
    labelEn: 'Near Miss',
    groupId: 'safety_violations',
    barColor: 'bg-amber-600',
    noteAr: 'على مستوى الموقع/الشركة (بقرار Phase 9.3B).',
  },

  // Equipment & Inspections (7)
  {
    collection: 'powerTools',
    labelAr: 'العدد الكهربائية',
    labelEn: 'Power Tools',
    groupId: 'equipment',
    barColor: 'bg-sky-600',
  },
  {
    collection: 'electricPanels',
    labelAr: 'لوحات الكهرباء',
    labelEn: 'Electric Panels',
    groupId: 'equipment',
    barColor: 'bg-indigo-600',
  },
  {
    collection: 'fireExtinguishers',
    labelAr: 'طفايات الحريق',
    labelEn: 'Fire Extinguishers',
    groupId: 'equipment',
    barColor: 'bg-red-500',
  },
  {
    collection: 'liftingEquipment',
    labelAr: 'معدات الرفع',
    labelEn: 'Lifting Equipment',
    groupId: 'equipment',
    barColor: 'bg-cyan-700',
  },
  {
    collection: 'heavyEquipment',
    labelAr: 'المعدات الثقيلة',
    labelEn: 'Heavy Equipment',
    groupId: 'equipment',
    barColor: 'bg-slate-700',
  },
  {
    collection: 'vehicles',
    labelAr: 'المركبات',
    labelEn: 'Vehicles',
    groupId: 'equipment',
    barColor: 'bg-slate-600',
  },
  {
    collection: 'scaffolds',
    labelAr: 'السقالات',
    labelEn: 'Scaffolds',
    groupId: 'equipment',
    barColor: 'bg-violet-600',
  },

  // Transactions (2)
  {
    collection: 'storeTransactions',
    labelAr: 'معاملات المخزن (PPE)',
    labelEn: 'Store Transactions',
    groupId: 'transactions',
    barColor: 'bg-[#d4af37]',
  },
  {
    collection: 'clinicTransactions',
    labelAr: 'معاملات العيادة',
    labelEn: 'Clinic Transactions',
    groupId: 'transactions',
    barColor: 'bg-purple-700',
    noteAr: 'عدد إجمالي فقط (COUNT) بدون أي بيانات طبية أو شخصية.',
  },
];

export type LegacyAnalyticsEntryStatus =
  | 'NOT_LOADED'
  | 'LOADED'
  | 'EMPTY_COLLECTION'
  | 'PERMISSION_DENIED'
  | 'QUOTA_EXCEEDED'
  | 'QUERY_ERROR'
  | 'CONNECTION_ERROR';

export interface LegacyAnalyticsEntry {
  collection: string;
  status: LegacyAnalyticsEntryStatus;
  count: number | null;
  source: 'network' | 'cache' | 'none';
  updatedAt: string | null;
  errorMessage?: string;
}

export interface LegacyAnalyticsSnapshot {
  projectId: string;
  databaseId: string;
  readOnly: true;
  updatedAt: string | null;
  entries: Record<string, LegacyAnalyticsEntry>;
  quotaTripped: boolean;
}

export const LEGACY_ANALYTICS_CACHE_KEY = 'rmed_legacy_analytics_counts_v1';

export function createEmptyLegacyAnalyticsSnapshot(
  projectId = 'rmed-c2cbd',
  databaseId = '(default)',
): LegacyAnalyticsSnapshot {
  const entries: Record<string, LegacyAnalyticsEntry> = {};
  for (const item of LEGACY_ANALYTICS_COLLECTIONS) {
    entries[item.collection] = {
      collection: item.collection,
      status: 'NOT_LOADED',
      count: null,
      source: 'none',
      updatedAt: null,
    };
  }
  return {
    projectId,
    databaseId,
    readOnly: true,
    updatedAt: null,
    entries,
    quotaTripped: false,
  };
}

/**
 * Loads cached aggregate COUNT integers ONLY from sessionStorage.
 * Validates shape strictly so corrupted entries never leak or fabricate numbers.
 */
export function loadCachedLegacyAnalyticsSnapshot(
  projectId = 'rmed-c2cbd',
  databaseId = '(default)',
): LegacyAnalyticsSnapshot {
  const base = createEmptyLegacyAnalyticsSnapshot(projectId, databaseId);
  try {
    if (typeof sessionStorage === 'undefined') return base;
    const raw = sessionStorage.getItem(LEGACY_ANALYTICS_CACHE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<LegacyAnalyticsSnapshot>;
    if (!parsed || typeof parsed !== 'object' || !parsed.entries) return base;
    if (parsed.projectId && parsed.projectId !== projectId) return base;

    for (const def of LEGACY_ANALYTICS_COLLECTIONS) {
      const candidate = parsed.entries[def.collection];
      if (!candidate || typeof candidate !== 'object') continue;
      const isCountValid =
        typeof candidate.count === 'number' &&
        Number.isFinite(candidate.count) &&
        candidate.count >= 0;
      const allowedStatus: LegacyAnalyticsEntryStatus =
        candidate.status === 'LOADED' ||
        candidate.status === 'EMPTY_COLLECTION' ||
        candidate.status === 'PERMISSION_DENIED' ||
        candidate.status === 'QUOTA_EXCEEDED' ||
        candidate.status === 'QUERY_ERROR' ||
        candidate.status === 'CONNECTION_ERROR'
          ? candidate.status
          : 'NOT_LOADED';
      if (allowedStatus === 'NOT_LOADED') continue;
      base.entries[def.collection] = {
        collection: def.collection,
        status: allowedStatus,
        count: isCountValid ? Math.trunc(candidate.count as number) : null,
        source: isCountValid ? 'cache' : 'none',
        updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : null,
        errorMessage:
          typeof candidate.errorMessage === 'string' ? candidate.errorMessage.slice(0, 200) : undefined,
      };
    }
    base.updatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null;
    base.quotaTripped = Boolean(parsed.quotaTripped);
    return base;
  } catch {
    return base;
  }
}

/**
 * Persists strictly aggregate COUNT integers & timestamps to sessionStorage.
 * Strips any unexpected fields before serialization.
 */
export function saveCachedLegacyAnalyticsSnapshot(snapshot: LegacyAnalyticsSnapshot): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    const safeEntries: Record<string, LegacyAnalyticsEntry> = {};
    for (const def of LEGACY_ANALYTICS_COLLECTIONS) {
      const e = snapshot.entries[def.collection];
      if (!e || e.status === 'NOT_LOADED') continue;
      safeEntries[def.collection] = {
        collection: def.collection,
        status: e.status,
        count: typeof e.count === 'number' && Number.isFinite(e.count) && e.count >= 0
          ? Math.trunc(e.count)
          : null,
        source: e.source,
        updatedAt: e.updatedAt,
        ...(e.errorMessage ? { errorMessage: e.errorMessage.slice(0, 200) } : {}),
      };
    }
    const payload: LegacyAnalyticsSnapshot = {
      projectId: snapshot.projectId,
      databaseId: snapshot.databaseId,
      readOnly: true,
      updatedAt: snapshot.updatedAt,
      entries: safeEntries,
      quotaTripped: snapshot.quotaTripped,
    };
    sessionStorage.setItem(LEGACY_ANALYTICS_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore sessionStorage restrictions (e.g., private browsing quota)
  }
}

export function clearCachedLegacyAnalyticsSnapshot(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(LEGACY_ANALYTICS_CACHE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export interface LegacyAnalyticsSummary {
  totalCollections: number;
  loadedCollections: number;
  pendingCollections: number;
  errorCollections: number;
  loadedTotalDocs: number | null;
  maxLoadedCount: number;
  groupTotals: Record<LegacyAnalyticsGroupId, { loaded: number; total: number; docs: number | null }>;
}

/**
 * Computes honest summaries strictly from loaded COUNT integers.
 * Returns `loadedTotalDocs: null` when ZERO collections have been loaded yet (never 0 pretending to be real!).
 */
export function summarizeLegacyAnalytics(snapshot: LegacyAnalyticsSnapshot): LegacyAnalyticsSummary {
  let loadedCollections = 0;
  let pendingCollections = 0;
  let errorCollections = 0;
  let docsSum = 0;
  let maxLoadedCount = 0;

  const groupTotals: LegacyAnalyticsSummary['groupTotals'] = {
    operations: { loaded: 0, total: 0, docs: null },
    safety_violations: { loaded: 0, total: 0, docs: null },
    equipment: { loaded: 0, total: 0, docs: null },
    transactions: { loaded: 0, total: 0, docs: null },
  };

  for (const def of LEGACY_ANALYTICS_COLLECTIONS) {
    const g = groupTotals[def.groupId];
    g.total += 1;
    const entry = snapshot.entries[def.collection];
    if (!entry || entry.status === 'NOT_LOADED') {
      pendingCollections += 1;
      continue;
    }
    if (
      (entry.status === 'LOADED' || entry.status === 'EMPTY_COLLECTION') &&
      typeof entry.count === 'number'
    ) {
      loadedCollections += 1;
      g.loaded += 1;
      g.docs = (g.docs ?? 0) + entry.count;
      docsSum += entry.count;
      if (entry.count > maxLoadedCount) maxLoadedCount = entry.count;
    } else {
      errorCollections += 1;
    }
  }

  return {
    totalCollections: LEGACY_ANALYTICS_COLLECTIONS.length,
    loadedCollections,
    pendingCollections,
    errorCollections,
    loadedTotalDocs: loadedCollections > 0 ? docsSum : null,
    maxLoadedCount,
    groupTotals,
  };
}
