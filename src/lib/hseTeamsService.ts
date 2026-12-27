import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import type { HseRecord, Permit, PortalEntry } from '../types';
import { CAIRO_TIMEZONE } from './activityLogService';
import { db } from './firebase';
import {
  CACHE_TTL,
  cachedFetch,
  compressImageCanvas,
  isQuotaError,
  peekCache,
  recordNetworkQuery,
  tripQuotaCircuit,
  updateCacheEntry,
} from './readOptimizer';
import { MIGRATED_ROOT } from './v3MigratedAdapter';
import {
  sbDeleteDoc,
  sbGetCollection,
  sbUpsertDoc,
  USE_SUPABASE,
} from './supabaseAdapter';

export const HSE_TEAMS_COL = 'hseTeams';
export const PRIMARY_RMED_COMPANY_ID = 'co-rmed';
export const HSE_TEAMS_CACHE_KEY = 'v3:hseTeams:v1';
const STORAGE_PREFIX = 'rmed_ro_cache_v2:';

export const DEFAULT_RMED_COMPANY: HseCompany = {
  id: PRIMARY_RMED_COMPANY_ID,
  docType: 'company',
  name: 'RMED — فريق السلامة الرئيسي',
  workScope: 'الإدارة الرئيسية للسلامة والصحة المهنية والبيئة — مشروع NEWKAIRO',
  logoUrl: '',
  isPrimaryRmed: true,
  notes: 'الفريق الرئيسي للسلامة والصحة المهنية بالمشروع',
  order: 0,
  updatedAt: '',
  createdAt: '',
};

export interface HseCompany {
  id: string;
  docType: 'company';
  name: string;
  workScope: string;
  logoUrl?: string;
  isPrimaryRmed?: boolean;
  notes?: string;
  order?: number;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface HseTeamMember {
  id: string;
  docType: 'member';
  companyId: string;
  name: string;
  roleTitle: string;
  phone?: string;
  photoUrl?: string;
  reportsTo?: string;
  nationalId?: string;
  workerCode?: string;
  linkedUserId?: string;
  linkedEmail?: string;
  autoSynced?: boolean;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface HseTeamsSnapshot {
  companies: HseCompany[];
  members: HseTeamMember[];
  fetchedAt: number;
}

export interface OnSiteStatus {
  isOnSite: boolean;
  lastActivityTime?: string;
  lastActivityLabel?: string;
  todayUploadsCount: number;
}

export interface OrgTreeNode {
  member: HseTeamMember;
  children: OrgTreeNode[];
  depth: number;
}

export interface HseCompanyInput {
  id?: string;
  name: string;
  workScope: string;
  logoUrl?: string;
  notes?: string;
  isPrimaryRmed?: boolean;
}

export interface HseTeamMemberInput {
  id?: string;
  companyId: string;
  name: string;
  roleTitle: string;
  phone?: string;
  photoUrl?: string;
  reportsTo?: string;
  nationalId?: string;
  workerCode?: string;
  linkedUserId?: string;
  linkedEmail?: string;
  autoSynced?: boolean;
}

export const SAFETY_KEYWORDS_AR = [
  'سلامة',
  'صحة مهنية',
  'سيفتي',
  'مشرف سلامة',
  'مهندس سلامة',
  'أخصائي سلامة',
  'اخصائي سلامة',
  'مدير سلامة',
] as const;

export const SAFETY_KEYWORDS_EN = ['hse', 'safety', 'ehs'] as const;

/**
 * Normalizes Arabic & English text for reliable matching and deduplication.
 */
export function normalizeText(raw: string | undefined | null): string {
  if (!raw) return '';
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/[\u0617-\u061A\u064B-\u0652\u0640]/g, '') // strip diacritics & tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeArabicName(raw: string | undefined | null): string {
  return normalizeText(raw);
}

export function normalizePhone(raw: string | undefined | null): string {
  return String(raw || '').replace(/[^\d+]/g, '').trim();
}

/**
 * Returns true if the given job title indicates a safety/HSE role.
 */
export function isSafetyJobTitle(jobTitle: string | undefined | null): boolean {
  const norm = normalizeText(jobTitle);
  if (!norm) return false;
  for (const kw of SAFETY_KEYWORDS_AR) {
    if (norm.includes(normalizeText(kw))) return true;
  }
  const padded = ` ${norm} `;
  for (const kw of SAFETY_KEYWORDS_EN) {
    if (padded.includes(` ${kw} `) || norm === kw || norm.includes(kw)) {
      return true;
    }
  }
  return false;
}

/**
 * Compresses any uploaded company logo or member portrait strictly to
 * maxWidth = 400px, quality = 0.7 JPEG data URL.
 */
export async function compressTeamImage(file: File): Promise<string> {
  return compressImageCanvas(file, 400, 0.7);
}

export function getCairoTodayIso(refDate: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: CAIRO_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(refDate);
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    return refDate.toISOString().slice(0, 10);
  }
}

export function formatCairoTime(value: Date | number | null | undefined): string {
  if (!value) return '';
  const dt = typeof value === 'number' ? new Date(value) : value;
  if (Number.isNaN(dt.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: CAIRO_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(dt);
  } catch {
    return dt.toISOString().slice(11, 16);
  }
}

function safeDocId(prefix: string, seed?: string): string {
  const cleanedSeed = String(seed || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
  const rand = Math.random().toString(36).slice(2, 7);
  const ts = Date.now().toString(36);
  const candidate = cleanedSeed ? `${prefix}-${cleanedSeed}-${rand}` : `${prefix}-${ts}-${rand}`;
  return candidate.replace(/[^a-zA-Z0-9_:\-\.]/g, '').slice(0, 96);
}

function ensurePrimaryRmedCompany(companies: HseCompany[]): HseCompany[] {
  const hasPrimary = companies.some(
    (c) => c.id === PRIMARY_RMED_COMPANY_ID || c.isPrimaryRmed === true,
  );
  const list = hasPrimary
    ? companies.map((c) =>
        c.id === PRIMARY_RMED_COMPANY_ID ? { ...c, isPrimaryRmed: true } : c,
      )
    : [{ ...DEFAULT_RMED_COMPANY }, ...companies];

  return list.sort((a, b) => {
    if (a.isPrimaryRmed && !b.isPrimaryRmed) return -1;
    if (!a.isPrimaryRmed && b.isPrimaryRmed) return 1;
    return a.name.localeCompare(b.name, 'ar');
  });
}

function sortMembers(members: HseTeamMember[]): HseTeamMember[] {
  return [...members].sort((a, b) => {
    const tA = a.createdAt || '';
    const tB = b.createdAt || '';
    if (tA !== tB) return tA.localeCompare(tB);
    return a.name.localeCompare(b.name, 'ar');
  });
}

function writeSnapshotCacheOptimistically(next: HseTeamsSnapshot): void {
  const updated = updateCacheEntry<HseTeamsSnapshot>(
    HSE_TEAMS_CACHE_KEY,
    () => next,
    CACHE_TTL.COLLECTION_PAGE_MS,
    true,
  );
  if (!updated) {
    try {
      if (typeof localStorage !== 'undefined') {
        const now = Date.now();
        localStorage.setItem(
          STORAGE_PREFIX + HSE_TEAMS_CACHE_KEY,
          JSON.stringify({
            value: next,
            fetchedAt: now,
            expiresAt: now + CACHE_TTL.COLLECTION_PAGE_MS,
          }),
        );
      }
    } catch {
      // Ignore storage quota issues
    }
  }
}

function safeStr(val: unknown, maxLen = 500): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function safeImg(val: unknown): string {
  const s = safeStr(val, 250000);
  if (!s) return '';
  if (/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(s) || /^https?:\/\//i.test(s)) {
    return s;
  }
  return '';
}

function mapCompanyDoc(id: string, raw: Record<string, unknown>): HseCompany {
  return {
    id,
    docType: 'company',
    name: safeStr(raw.name, 180) || id,
    workScope: safeStr(raw.workScope, 300),
    logoUrl: safeImg(raw.logoUrl),
    isPrimaryRmed: Boolean(raw.isPrimaryRmed) || id === PRIMARY_RMED_COMPANY_ID,
    notes: safeStr(raw.notes, 600),
    order: typeof raw.order === 'number' ? raw.order : 10,
    createdBy: safeStr(raw.createdBy, 128),
    createdAt: safeStr(raw.createdAt, 60),
    updatedAt: safeStr(raw.updatedAt, 60),
  };
}

function mapMemberDoc(id: string, raw: Record<string, unknown>): HseTeamMember {
  return {
    id,
    docType: 'member',
    companyId: safeStr(raw.companyId, 128) || PRIMARY_RMED_COMPANY_ID,
    name: safeStr(raw.name, 180) || id,
    roleTitle: safeStr(raw.roleTitle, 180),
    phone: safeStr(raw.phone, 40),
    photoUrl: safeImg(raw.photoUrl),
    reportsTo: safeStr(raw.reportsTo, 128),
    nationalId: safeStr(raw.nationalId, 32),
    workerCode: safeStr(raw.workerCode, 64),
    linkedUserId: safeStr(raw.linkedUserId, 128),
    linkedEmail: safeStr(raw.linkedEmail, 160).toLowerCase(),
    autoSynced: Boolean(raw.autoSynced),
    createdBy: safeStr(raw.createdBy, 128),
    createdAt: safeStr(raw.createdAt, 60),
    updatedAt: safeStr(raw.updatedAt, 60),
  };
}

export function getCachedHseTeams(): HseTeamsSnapshot | null {
  return peekCache<HseTeamsSnapshot>(HSE_TEAMS_CACHE_KEY);
}

/**
 * Loads all HSE companies & team members strictly from `migratedLegacy/hseTeams/docs`.
 * - ZERO `onSnapshot` calls
 * - 30-min localStorage cache
 */
export async function loadHseTeams(forceRefresh = false): Promise<{
  snapshot: HseTeamsSnapshot;
  source: 'cache' | 'network';
}> {
  const result = await cachedFetch<HseTeamsSnapshot>(
    HSE_TEAMS_CACHE_KEY,
    CACHE_TTL.COLLECTION_PAGE_MS,
    async () => {
      const companies: HseCompany[] = [];
      const members: HseTeamMember[] = [];

      if (USE_SUPABASE) {
        const sbRows = await sbGetCollection(HSE_TEAMS_COL, {
          limit: 1000,
          forceRefresh,
          useCache: false,
        });
        sbRows.forEach((d) => {
          const data = d.data || {};
          if (data.docType === 'company') {
            companies.push(mapCompanyDoc(d.id, data));
          } else if (data.docType === 'member') {
            members.push(mapMemberDoc(d.id, data));
          }
        });
      } else {
        const colRef = collection(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs');
        const snap = await getDocs(query(colRef, limit(250)));
        recordNetworkQuery(Math.max(1, snap.size), false, `${MIGRATED_ROOT}/${HSE_TEAMS_COL}/docs`, 'getDocs');

        snap.docs.forEach((d) => {
          const data = (d.data() || {}) as Record<string, unknown>;
          if (data.docType === 'company') {
            companies.push(mapCompanyDoc(d.id, data));
          } else if (data.docType === 'member') {
            members.push(mapMemberDoc(d.id, data));
          }
        });
      }

      return {
        companies: ensurePrimaryRmedCompany(companies),
        members: sortMembers(members),
        fetchedAt: Date.now(),
      };
    },
    {
      forceRefresh,
      persistLocal: true,
      isValidCache: (v) => Array.isArray(v?.companies) && Array.isArray(v?.members),
      shouldCache: () => true,
    },
  );

  return { snapshot: result.data, source: result.source };
}

function getCurrentSnapshotOrEmpty(): HseTeamsSnapshot {
  const cached = getCachedHseTeams();
  if (cached) return cached;
  return {
    companies: ensurePrimaryRmedCompany([]),
    members: [],
    fetchedAt: Date.now(),
  };
}

/**
 * Creates or updates a company in `migratedLegacy/hseTeams/docs` and
 * updates the 30-min local cache optimistically.
 */
export async function saveHseCompany(
  input: HseCompanyInput,
  uid: string,
): Promise<{ company: HseCompany; snapshot: HseTeamsSnapshot }> {
  const name = input.name.trim();
  if (!name) throw new Error('اسم الشركة مطلوب.');

  const nowIso = new Date().toISOString();
  const isPrimary = Boolean(input.isPrimaryRmed) || input.id === PRIMARY_RMED_COMPANY_ID;
  const companyId = isPrimary
    ? PRIMARY_RMED_COMPANY_ID
    : input.id?.trim() || safeDocId('co', name);

  const current = getCurrentSnapshotOrEmpty();
  const existing = current.companies.find((c) => c.id === companyId);

  const company: HseCompany = {
    id: companyId,
    docType: 'company',
    name: name.slice(0, 180),
    workScope: (input.workScope || '').trim().slice(0, 300),
    logoUrl: input.logoUrl !== undefined ? safeImg(input.logoUrl) : existing?.logoUrl || '',
    isPrimaryRmed: isPrimary,
    notes: (input.notes || '').trim().slice(0, 600),
    order: isPrimary ? 0 : existing?.order ?? 10,
    createdBy: existing?.createdBy || uid,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  try {
    if (USE_SUPABASE) {
      await sbUpsertDoc(
        HSE_TEAMS_COL,
        companyId,
        company as unknown as Record<string, unknown>,
        uid,
        { merge: true },
      );
    } else {
      await setDoc(doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', companyId), company, {
        merge: true,
      });
      console.log(`[SAVE OK] ${MIGRATED_ROOT}/${HSE_TEAMS_COL}/docs/${companyId}`);
    }
  } catch (err) {
    console.error('[SAVE ERROR]', HSE_TEAMS_COL, err);
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    throw err;
  }

  const nextCompanies = current.companies.some((c) => c.id === companyId)
    ? current.companies.map((c) => (c.id === companyId ? company : c))
    : [...current.companies, company];

  const snapshot: HseTeamsSnapshot = {
    companies: ensurePrimaryRmedCompany(nextCompanies),
    members: current.members,
    fetchedAt: Date.now(),
  };
  writeSnapshotCacheOptimistically(snapshot);
  return { company, snapshot };
}

/**
 * Deletes a contractor company (protects the primary RMED company) and
 * cascades deletion of its members in one batched write + optimistic cache update.
 */
export async function deleteHseCompany(companyId: string): Promise<HseTeamsSnapshot> {
  if (companyId === PRIMARY_RMED_COMPANY_ID) {
    throw new Error('لا يمكن حذف شركة RMED الرئيسية.');
  }
  const current = getCurrentSnapshotOrEmpty();
  const linkedMembers = current.members.filter((m) => m.companyId === companyId);

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', companyId));
    linkedMembers.forEach((m) => {
      batch.delete(doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', m.id));
    });
    await batch.commit();
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    throw err;
  }

  const snapshot: HseTeamsSnapshot = {
    companies: ensurePrimaryRmedCompany(current.companies.filter((c) => c.id !== companyId)),
    members: current.members.filter((m) => m.companyId !== companyId),
    fetchedAt: Date.now(),
  };
  writeSnapshotCacheOptimistically(snapshot);
  return snapshot;
}

/**
 * Checks whether setting `candidateManagerId` as `reportsTo` for `memberId`
 * would create a circular hierarchy inside the same company.
 */
export function wouldCreateCycle(
  members: HseTeamMember[],
  memberId: string | undefined,
  candidateManagerId: string | undefined,
): boolean {
  if (!memberId || !candidateManagerId) return false;
  if (memberId === candidateManagerId) return true;
  const byId = new Map(members.map((m) => [m.id, m]));
  const seen = new Set<string>([memberId]);
  let cursor: string | undefined = candidateManagerId;
  while (cursor) {
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = byId.get(cursor)?.reportsTo || undefined;
  }
  return false;
}

export function getDescendantIds(members: HseTeamMember[], rootId: string): Set<string> {
  const childrenMap = new Map<string, string[]>();
  for (const m of members) {
    if (!m.reportsTo) continue;
    const list = childrenMap.get(m.reportsTo) || [];
    list.push(m.id);
    childrenMap.set(m.reportsTo, list);
  }
  const visited = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const kids = childrenMap.get(cur) || [];
    for (const k of kids) {
      if (!visited.has(k)) {
        visited.add(k);
        stack.push(k);
      }
    }
  }
  return visited;
}

/**
 * Creates or updates a team member in `migratedLegacy/hseTeams/docs` with
 * hierarchy cycle validation and optimistic 30-min cache update.
 */
export async function saveHseTeamMember(
  input: HseTeamMemberInput,
  uid: string,
): Promise<{ member: HseTeamMember; snapshot: HseTeamsSnapshot }> {
  const name = input.name.trim();
  const roleTitle = input.roleTitle.trim();
  if (!name) throw new Error('اسم العضو مطلوب.');
  if (!roleTitle) throw new Error('المسمى الوظيفي مطلوب.');

  const current = getCurrentSnapshotOrEmpty();
  const companyId = input.companyId || PRIMARY_RMED_COMPANY_ID;
  const memberId = input.id?.trim() || safeDocId('mem');
  const existing = current.members.find((m) => m.id === memberId);

  let reportsTo = (input.reportsTo || '').trim();
  if (reportsTo) {
    const manager = current.members.find((m) => m.id === reportsTo && m.companyId === companyId);
    if (!manager) {
      reportsTo = '';
    } else if (wouldCreateCycle(current.members, existing?.id, reportsTo)) {
      throw new Error('لا يمكن ربط العضو بنفسه أو بأحد المرؤوسين التابعين له (تجنباً للتداخل الدائري).');
    }
  }

  const nowIso = new Date().toISOString();
  const member: HseTeamMember = {
    id: memberId,
    docType: 'member',
    companyId,
    name: name.slice(0, 180),
    roleTitle: roleTitle.slice(0, 180),
    phone: (input.phone || '').trim().slice(0, 40),
    photoUrl: input.photoUrl !== undefined ? safeImg(input.photoUrl) : existing?.photoUrl || '',
    reportsTo,
    nationalId: (input.nationalId ?? existing?.nationalId ?? '').trim().slice(0, 32),
    workerCode: (input.workerCode ?? existing?.workerCode ?? '').trim().slice(0, 64),
    linkedUserId: (input.linkedUserId ?? existing?.linkedUserId ?? '').trim().slice(0, 128),
    linkedEmail: (input.linkedEmail ?? existing?.linkedEmail ?? '').trim().toLowerCase().slice(0, 160),
    autoSynced: input.autoSynced ?? existing?.autoSynced ?? false,
    createdBy: existing?.createdBy || uid,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  try {
    if (USE_SUPABASE) {
      if (
        companyId === PRIMARY_RMED_COMPANY_ID &&
        !current.companies.some((c) => c.id === PRIMARY_RMED_COMPANY_ID && c.createdAt)
      ) {
        await sbUpsertDoc(
          HSE_TEAMS_COL,
          PRIMARY_RMED_COMPANY_ID,
          {
            ...DEFAULT_RMED_COMPANY,
            createdBy: uid,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          uid,
          { merge: true },
        );
      }
      await sbUpsertDoc(
        HSE_TEAMS_COL,
        memberId,
        member as unknown as Record<string, unknown>,
        uid,
        { merge: true },
      );
    } else {
      const batch = writeBatch(db);
      // Persist the primary RMED company doc on first member write if it wasn't persisted yet
      if (
        companyId === PRIMARY_RMED_COMPANY_ID &&
        !current.companies.some((c) => c.id === PRIMARY_RMED_COMPANY_ID && c.createdAt)
      ) {
        batch.set(
          doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', PRIMARY_RMED_COMPANY_ID),
          {
            ...DEFAULT_RMED_COMPANY,
            createdBy: uid,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true },
        );
      }
      batch.set(doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', memberId), member, {
        merge: true,
      });
      await batch.commit();
      console.log(`[SAVE OK] ${MIGRATED_ROOT}/${HSE_TEAMS_COL}/docs/${memberId}`);
    }
  } catch (err) {
    console.error('[SAVE ERROR]', HSE_TEAMS_COL, err);
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    throw err;
  }

  const nextMembers = current.members.some((m) => m.id === memberId)
    ? current.members.map((m) => (m.id === memberId ? member : m))
    : [...current.members, member];

  const snapshot: HseTeamsSnapshot = {
    companies: ensurePrimaryRmedCompany(current.companies),
    members: sortMembers(nextMembers),
    fetchedAt: Date.now(),
  };
  writeSnapshotCacheOptimistically(snapshot);
  return { member, snapshot };
}

/**
 * Deletes a team member and promotes any direct reports cleanly (clears `reportsTo`)
 * so the Org Chart remains intact without dangling links.
 */
export async function deleteHseTeamMember(memberId: string): Promise<HseTeamsSnapshot> {
  const current = getCurrentSnapshotOrEmpty();
  const directReports = current.members.filter((m) => m.reportsTo === memberId);

  try {
    if (USE_SUPABASE) {
      await sbDeleteDoc(HSE_TEAMS_COL, memberId);
      const nowIso = new Date().toISOString();
      for (const child of directReports) {
        await sbUpsertDoc(
          HSE_TEAMS_COL,
          child.id,
          { reportsTo: '', updatedAt: nowIso },
          undefined,
          { merge: true },
        );
      }
    } else if (directReports.length === 0) {
      await deleteDoc(doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', memberId));
    } else {
      const batch = writeBatch(db);
      batch.delete(doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', memberId));
      const nowIso = new Date().toISOString();
      directReports.forEach((child) => {
        batch.set(
          doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', child.id),
          { reportsTo: '', updatedAt: nowIso },
          { merge: true },
        );
      });
      await batch.commit();
    }
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    throw err;
  }

  const nextMembers = current.members
    .filter((m) => m.id !== memberId)
    .map((m) => (m.reportsTo === memberId ? { ...m, reportsTo: '' } : m));

  const snapshot: HseTeamsSnapshot = {
    companies: ensurePrimaryRmedCompany(current.companies),
    members: nextMembers,
    fetchedAt: Date.now(),
  };
  writeSnapshotCacheOptimistically(snapshot);
  return snapshot;
}

/**
 * Builds a cycle-safe recursive Org Chart forest for a single company's members.
 */
export function buildOrgTree(companyMembers: HseTeamMember[]): OrgTreeNode[] {
  const byId = new Map(companyMembers.map((m) => [m.id, m]));
  const childrenByParent = new Map<string, HseTeamMember[]>();
  const roots: HseTeamMember[] = [];

  for (const m of companyMembers) {
    const parentId = m.reportsTo && byId.has(m.reportsTo) && m.reportsTo !== m.id ? m.reportsTo : '';
    if (!parentId) {
      roots.push(m);
    } else {
      const arr = childrenByParent.get(parentId) || [];
      arr.push(m);
      childrenByParent.set(parentId, arr);
    }
  }

  const visited = new Set<string>();
  const buildNode = (member: HseTeamMember, depth: number): OrgTreeNode => {
    visited.add(member.id);
    const rawKids = childrenByParent.get(member.id) || [];
    const children: OrgTreeNode[] = [];
    for (const k of rawKids) {
      if (!visited.has(k.id)) {
        children.push(buildNode(k, depth + 1));
      }
    }
    return { member, children, depth };
  };

  const forest: OrgTreeNode[] = roots.map((r) => buildNode(r, 0));

  // Safety net: promote any members trapped in an unexpected cycle
  for (const m of companyMembers) {
    if (!visited.has(m.id)) {
      forest.push(buildNode(m, 0));
    }
  }

  return forest;
}

/**
 * Extracts today's cached activity entries from localStorage WITHOUT triggering
 * any Firestore read (zero extra reads).
 */
function peekCachedTodayActivities(): Array<{
  actorUid?: string;
  actorName?: string;
  actorEmail?: string;
  summary?: string;
  dateKey?: string;
  timestampMs?: number;
}> {
  const results: Array<{
    actorUid?: string;
    actorName?: string;
    actorEmail?: string;
    summary?: string;
    dateKey?: string;
    timestampMs?: number;
  }> = [];
  const today = getCairoTodayIso();
  try {
    if (typeof localStorage === 'undefined') return results;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
      const lower = key.toLowerCase();
      if (!lower.includes('activity')) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { value?: unknown };
      const val = parsed?.value;
      const list = Array.isArray(val)
        ? val
        : typeof val === 'object' && val !== null && Array.isArray((val as { entries?: unknown }).entries)
          ? (val as { entries: unknown[] }).entries
          : [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Record<string, unknown>;
        const dk = typeof entry.dateKey === 'string' ? entry.dateKey.slice(0, 10) : '';
        if (dk && dk !== today) continue;
        const tsRaw = entry.createdAtDate ?? entry.createdAt;
        let ms: number | undefined;
        if (typeof tsRaw === 'string') {
          const d = new Date(tsRaw);
          if (!Number.isNaN(d.getTime())) ms = d.getTime();
        } else if (typeof tsRaw === 'number') {
          ms = tsRaw;
        }
        results.push({
          actorUid: safeStr(entry.actorUid, 128),
          actorName: safeStr(entry.actorName, 180),
          actorEmail: safeStr(entry.actorEmail, 160).toLowerCase(),
          summary: safeStr(entry.summary, 180),
          dateKey: dk,
          timestampMs: ms,
        });
      }
    }
  } catch {
    // Ignore storage parse issues
  }
  return results;
}

function timestampToMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = new Date(val).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof val === 'object') {
    const obj = val as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === 'function') {
      try {
        return obj.toMillis();
      } catch {
        return 0;
      }
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000;
    }
  }
  return 0;
}

/**
 * Computes live "On-Site Today" status for all team members purely from
 * in-memory data + cached activity logs (**ZERO extra Firestore reads**).
 */
export function computeOnSiteStatusMap(
  members: HseTeamMember[],
  sources: {
    permits: Permit[];
    records: HseRecord[];
    portalEntries: PortalEntry[];
  },
): Map<string, OnSiteStatus> {
  const today = getCairoTodayIso();
  const statusMap = new Map<string, OnSiteStatus>();

  type ActivityPing = {
    uid: string;
    email: string;
    code: string;
    names: string[];
    ms: number;
    label: string;
  };

  const todayPings: ActivityPing[] = [];

  // 1) Permits uploaded/dated today
  for (const p of sources.permits || []) {
    const dateStr = (p.date || '').slice(0, 10);
    const createdMs = timestampToMs(p.updatedAt || p.createdAt);
    const createdIso = createdMs ? getCairoTodayIso(new Date(createdMs)) : '';
    if (dateStr !== today && createdIso !== today) continue;
    todayPings.push({
      uid: (p.createdBy || '').trim(),
      email: '',
      code: '',
      names: [p.safetyOfficer, p.supervisor, p.engineer]
        .map((n) => normalizeArabicName(n))
        .filter(Boolean),
      ms: createdMs,
      label: `تصريح ${p.permitNo || ''}`.trim(),
    });
  }

  // 2) Training / HSE records dated today
  for (const r of sources.records || []) {
    const dateStr = (r.date || '').slice(0, 10);
    const createdMs = timestampToMs(r.createdAt);
    const createdIso = createdMs ? getCairoTodayIso(new Date(createdMs)) : '';
    if (dateStr !== today && createdIso !== today) continue;
    todayPings.push({
      uid: (r.createdBy || '').trim(),
      email: '',
      code: (r.workerCode || '').trim().toUpperCase(),
      names: [normalizeArabicName(r.workerName)].filter(Boolean),
      ms: createdMs,
      label: r.title || 'سجل سلامة',
    });
  }

  // 3) Portal entries dated today
  for (const e of sources.portalEntries || []) {
    const dateStr = (e.date || '').slice(0, 10);
    const createdMs = timestampToMs(e.createdAt);
    const createdIso = createdMs ? getCairoTodayIso(new Date(createdMs)) : '';
    if (dateStr !== today && createdIso !== today) continue;
    todayPings.push({
      uid: (e.createdBy || '').trim(),
      email: '',
      code: (e.workerCode || '').trim().toUpperCase(),
      names: [normalizeArabicName(e.owner), normalizeArabicName(e.workerName)].filter(Boolean),
      ms: createdMs,
      label: e.title || 'تقرير سلامة',
    });
  }

  // 4) Cached activity logs (zero extra reads)
  for (const log of peekCachedTodayActivities()) {
    todayPings.push({
      uid: log.actorUid || '',
      email: (log.actorEmail || '').toLowerCase(),
      code: '',
      names: [normalizeArabicName(log.actorName)].filter(Boolean),
      ms: log.timestampMs || 0,
      label: log.summary || 'نشاط مسجّل',
    });
  }

  for (const m of members) {
    const mName = normalizeArabicName(m.name);
    const mUid = (m.linkedUserId || '').trim();
    const mEmail = (m.linkedEmail || '').trim().toLowerCase();
    const mCode = (m.workerCode || '').trim().toUpperCase();

    let count = 0;
    let latestMs = 0;
    let latestLabel = '';

    for (const ping of todayPings) {
      let matched = false;
      if (mUid && ping.uid && mUid === ping.uid) matched = true;
      else if (mEmail && ping.email && mEmail === ping.email) matched = true;
      else if (mCode && ping.code && mCode === ping.code) matched = true;
      else if (mName && mName.length >= 3) {
        if (ping.names.some((pn) => pn === mName || (pn.length >= 4 && (pn.includes(mName) || mName.includes(pn))))) {
          matched = true;
        }
      }
      if (matched) {
        count += 1;
        if (ping.ms >= latestMs) {
          latestMs = ping.ms;
          latestLabel = ping.label;
        }
      }
    }

    statusMap.set(m.id, {
      isOnSite: count > 0,
      todayUploadsCount: count,
      lastActivityTime: latestMs ? formatCairoTime(latestMs) : undefined,
      lastActivityLabel: latestLabel || undefined,
    });
  }

  return statusMap;
}

export interface AutoSyncWorkerPayload {
  code: string;
  name: string;
  job: string;
  company?: string;
  phone?: string;
  photoUrl?: string;
  nationalId?: string;
}

/**
 * Non-blocking auto-sync invoked whenever a worker is registered or updated in
 * Induction or Workers. If their job title matches safety/HSE keywords, adds
 * (or updates) them in `migratedLegacy/hseTeams/docs` under their company,
 * auto-creating the company if missing, deduplicating by nationalId, workerCode,
 * or normalized name + phone, and updating the 30-min cache optimistically.
 */
export async function syncWorkerToHseTeamIfSafety(
  worker: AutoSyncWorkerPayload,
  uid: string,
): Promise<{ synced: boolean; action?: 'created' | 'updated' | 'duplicate'; memberId?: string }> {
  try {
    if (!isSafetyJobTitle(worker.job)) {
      return { synced: false };
    }

    // Read cache first to avoid unnecessary reads; load once if cold
    let current = getCachedHseTeams();
    if (!current) {
      try {
        const res = await loadHseTeams(false);
        current = res.snapshot;
      } catch {
        current = getCurrentSnapshotOrEmpty();
      }
    }

    const rawCompanyName = (worker.company || '').trim();
    const normCompany = normalizeText(rawCompanyName);
    const isRmedCompany =
      !normCompany ||
      normCompany === 'rmed' ||
      normCompany.includes('rmed') ||
      normCompany.includes('ارميد') ||
      normCompany.includes('ريمد');

    let targetCompany: HseCompany | undefined;
    if (isRmedCompany) {
      targetCompany =
        current.companies.find((c) => c.id === PRIMARY_RMED_COMPANY_ID || c.isPrimaryRmed) ||
        { ...DEFAULT_RMED_COMPANY };
    } else {
      targetCompany = current.companies.find((c) => {
        const cn = normalizeText(c.name);
        return cn === normCompany || (cn.length >= 3 && (cn.includes(normCompany) || normCompany.includes(cn)));
      });
    }

    const nowIso = new Date().toISOString();
    const nextCompanies = [...current.companies];
    const batch = writeBatch(db);

    if (!targetCompany) {
      const newCompanyId = safeDocId('co', rawCompanyName);
      targetCompany = {
        id: newCompanyId,
        docType: 'company',
        name: rawCompanyName.slice(0, 180),
        workScope: 'مقاول / شركة مسجّلة تلقائياً من فريق السلامة',
        logoUrl: '',
        isPrimaryRmed: false,
        notes: 'تم إنشاء الشركة تلقائياً عند تسجيل أحد أفراد السلامة',
        order: 10,
        createdBy: uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      nextCompanies.push(targetCompany);
      batch.set(
        doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', newCompanyId),
        targetCompany,
        { merge: true },
      );
    } else if (targetCompany.id === PRIMARY_RMED_COMPANY_ID && !targetCompany.createdAt) {
      targetCompany = {
        ...targetCompany,
        createdBy: uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      batch.set(
        doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', PRIMARY_RMED_COMPANY_ID),
        targetCompany,
        { merge: true },
      );
    }

    // Deduplicate by nationalId, workerCode, or normalized name + phone
    const normNid = (worker.nationalId || '').replace(/\D/g, '');
    const normCode = (worker.code || '').trim().toUpperCase();
    const normName = normalizeArabicName(worker.name);
    const normPhone = normalizePhone(worker.phone);

    const existingMember = current.members.find((m) => {
      const mNid = (m.nationalId || '').replace(/\D/g, '');
      const mCode = (m.workerCode || '').trim().toUpperCase();
      const mName = normalizeArabicName(m.name);
      const mPhone = normalizePhone(m.phone);

      if (normNid && mNid && normNid === mNid) return true;
      if (normCode && mCode && normCode === mCode) return true;
      if (normName && mName && normName === mName) {
        if (normPhone && mPhone && normPhone === mPhone) return true;
        if (m.companyId === targetCompany!.id && !normPhone && !mPhone) return true;
      }
      return false;
    });

    if (existingMember) {
      const needsUpdate =
        existingMember.roleTitle !== worker.job.trim() ||
        (worker.phone && existingMember.phone !== worker.phone.trim()) ||
        (worker.photoUrl && existingMember.photoUrl !== worker.photoUrl) ||
        (normNid && !existingMember.nationalId) ||
        (normCode && !existingMember.workerCode);

      if (!needsUpdate) {
        return { synced: false, action: 'duplicate', memberId: existingMember.id };
      }

      const updatedMember: HseTeamMember = {
        ...existingMember,
        roleTitle: worker.job.trim().slice(0, 180) || existingMember.roleTitle,
        phone: (worker.phone || existingMember.phone || '').trim().slice(0, 40),
        photoUrl: worker.photoUrl ? safeImg(worker.photoUrl) : existingMember.photoUrl || '',
        nationalId: normNid || existingMember.nationalId || '',
        workerCode: normCode || existingMember.workerCode || '',
        updatedAt: nowIso,
      };

      batch.set(
        doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', existingMember.id),
        updatedMember,
        { merge: true },
      );
      await batch.commit();

      const nextSnapshot: HseTeamsSnapshot = {
        companies: ensurePrimaryRmedCompany(nextCompanies),
        members: sortMembers(
          current.members.map((m) => (m.id === existingMember.id ? updatedMember : m)),
        ),
        fetchedAt: Date.now(),
      };
      writeSnapshotCacheOptimistically(nextSnapshot);
      return { synced: true, action: 'updated', memberId: existingMember.id };
    }

    const newMemberId = safeDocId('mem', normCode || worker.name);
    const newMember: HseTeamMember = {
      id: newMemberId,
      docType: 'member',
      companyId: targetCompany.id,
      name: worker.name.trim().slice(0, 180),
      roleTitle: worker.job.trim().slice(0, 180),
      phone: (worker.phone || '').trim().slice(0, 40),
      photoUrl: safeImg(worker.photoUrl),
      reportsTo: '',
      nationalId: normNid,
      workerCode: normCode,
      linkedUserId: '',
      linkedEmail: '',
      autoSynced: true,
      createdBy: uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    batch.set(
      doc(db, MIGRATED_ROOT, HSE_TEAMS_COL, 'docs', newMemberId),
      newMember,
      { merge: true },
    );
    await batch.commit();

    const nextSnapshot: HseTeamsSnapshot = {
      companies: ensurePrimaryRmedCompany(nextCompanies),
      members: sortMembers([...current.members, newMember]),
      fetchedAt: Date.now(),
    };
    writeSnapshotCacheOptimistically(nextSnapshot);

    return { synced: true, action: 'created', memberId: newMemberId };
  } catch (err) {
    if (isQuotaError(err)) {
      tripQuotaCircuit(err instanceof Error ? err.message : String(err));
    }
    if (typeof console !== 'undefined') {
      console.warn('[RMED V3] Auto-sync to hseTeams skipped (non-blocking):', err);
    }
    return { synced: false };
  }
}
