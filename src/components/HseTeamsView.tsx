import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Network,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { HseRecord, Permit, PortalEntry } from '../types';
import {
  buildOrgTree,
  compressTeamImage,
  computeOnSiteStatusMap,
  deleteHseCompany,
  deleteHseTeamMember,
  getDescendantIds,
  loadHseTeams,
  PRIMARY_RMED_COMPANY_ID,
  saveHseCompany,
  saveHseTeamMember,
  type HseCompany,
  type HseTeamMember,
  type HseTeamsSnapshot,
  type OnSiteStatus,
  type OrgTreeNode,
} from '../lib/hseTeamsService';

interface HseTeamsViewProps {
  user: User;
  isAdmin: boolean;
  permits: Permit[];
  records: HseRecord[];
  portalEntries: PortalEntry[];
  globalSearch?: string;
}

function getInitials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'HS';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

function AvatarCircle({
  src,
  name,
  size = 'md',
  isOnSite,
  accent = 'amber',
}: {
  src?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg';
  isOnSite?: boolean;
  accent?: 'amber' | 'sky';
}) {
  const sizeCls =
    size === 'lg'
      ? 'w-14 h-14 text-base'
      : size === 'sm'
        ? 'w-10 h-10 text-xs'
        : 'w-12 h-12 text-sm';
  const ringCls =
    accent === 'amber'
      ? 'ring-2 ring-amber-400/50 bg-gradient-to-br from-amber-500/30 to-slate-800 text-amber-200'
      : 'ring-2 ring-sky-400/40 bg-gradient-to-br from-sky-500/25 to-slate-800 text-sky-200';

  return (
    <div className="relative shrink-0">
      {src ? (
        <img
          src={src}
          alt={name}
          className={`${sizeCls} rounded-full object-cover ${ringCls}`}
        />
      ) : (
        <div
          className={`${sizeCls} rounded-full flex items-center justify-center font-extrabold ${ringCls}`}
        >
          {getInitials(name)}
        </div>
      )}
      {typeof isOnSite === 'boolean' && (
        <span
          title={isOnSite ? 'متواجد في الموقع اليوم' : 'غير مسجّل نشاط اليوم'}
          className={`absolute -bottom-0.5 -left-0.5 w-3.5 h-3.5 rounded-full border-2 border-slate-900 ${
            isOnSite ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]' : 'bg-slate-500'
          }`}
        />
      )}
    </div>
  );
}

function CompanyLogo({
  logoUrl,
  name,
  isPrimary,
  size = 'md',
}: {
  logoUrl?: string;
  name: string;
  isPrimary?: boolean;
  size?: 'sm' | 'md';
}) {
  const dim = size === 'sm' ? 'w-9 h-9 text-xs' : 'w-12 h-12 text-sm';
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={name}
        className={`${dim} rounded-xl object-cover border border-white/20 bg-white/10 shrink-0`}
      />
    );
  }
  return (
    <div
      className={`${dim} rounded-xl flex items-center justify-center font-extrabold shrink-0 border ${
        isPrimary
          ? 'bg-gradient-to-br from-amber-500/30 to-orange-600/20 border-amber-400/40 text-amber-200'
          : 'bg-white/10 border-white/20 text-slate-200'
      }`}
    >
      {getInitials(name)}
    </div>
  );
}

function MemberOrgCard({
  member,
  status,
  isAdmin,
  isPrimary,
  onEdit,
  onDelete,
  onAddSubordinate,
}: {
  member: HseTeamMember;
  status?: OnSiteStatus;
  isAdmin: boolean;
  isPrimary?: boolean;
  onEdit: (m: HseTeamMember) => void;
  onDelete: (m: HseTeamMember) => void;
  onAddSubordinate: (m: HseTeamMember) => void;
}) {
  const isOnSite = Boolean(status?.isOnSite);

  return (
    <div
      className={`group relative w-64 max-w-[85vw] rounded-2xl border backdrop-blur-md p-3.5 text-right transition-all hover:-translate-y-0.5 ${
        isPrimary
          ? 'bg-slate-900/70 border-amber-400/30 hover:border-amber-400/60 shadow-[0_8px_28px_rgba(0,0,0,0.35)]'
          : 'bg-slate-900/65 border-white/20 hover:border-sky-400/50 shadow-[0_8px_24px_rgba(0,0,0,0.28)]'
      }`}
    >
      <div className="flex items-start gap-3">
        <AvatarCircle
          src={member.photoUrl}
          name={member.name}
          size="md"
          isOnSite={isOnSite}
          accent={isPrimary ? 'amber' : 'sky'}
        />
        <div className="min-w-0 flex-1">
          <div className="font-extrabold text-sm text-white truncate" title={member.name}>
            {member.name}
          </div>
          <div
            className={`text-[11px] font-semibold truncate mt-0.5 ${
              isPrimary ? 'text-amber-300' : 'text-sky-300'
            }`}
            title={member.roleTitle}
          >
            {member.roleTitle || 'عضو فريق السلامة'}
          </div>
          {member.autoSynced && (
            <span className="inline-block mt-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
              مزامنة تلقائية
            </span>
          )}
        </div>
      </div>

      {/* Status + Phone */}
      <div className="mt-3 pt-2.5 border-t border-white/10 space-y-2">
        <div
          className={`flex items-center justify-between gap-2 text-[11px] px-2.5 py-1 rounded-lg border ${
            isOnSite
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
              : 'bg-white/5 border-white/10 text-slate-300'
          }`}
        >
          <span className="flex items-center gap-1.5 font-semibold truncate">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isOnSite ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'
              }`}
            />
            {isOnSite ? 'متواجد في الموقع' : 'غير مسجّل نشاط اليوم'}
          </span>
          {isOnSite && status?.lastActivityTime && (
            <span className="text-[10px] text-emerald-300 font-bold shrink-0">
              {status.lastActivityTime}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          {member.phone ? (
            <a
              href={`tel:${member.phone}`}
              dir="ltr"
              className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-200 hover:text-amber-300 bg-white/5 hover:bg-white/10 border border-white/15 px-2.5 py-1 rounded-lg transition-colors"
            >
              <Phone className="w-3 h-3 text-emerald-400" />
              {member.phone}
            </a>
          ) : (
            <span className="text-[10px] text-slate-400">بدون رقم هاتف</span>
          )}

          {isAdmin && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onAddSubordinate(member)}
                title="إضافة مرؤوس تحت هذا العضو"
                className="p-1.5 rounded-lg bg-white/5 hover:bg-amber-500/20 text-amber-300 border border-white/10 cursor-pointer transition-colors"
              >
                <UserPlus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onEdit(member)}
                title="تعديل بيانات العضو"
                className="p-1.5 rounded-lg bg-white/5 hover:bg-sky-500/20 text-sky-300 border border-white/10 cursor-pointer transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDelete(member)}
                title="حذف العضو"
                className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 text-rose-300 border border-white/10 cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function OrgTreeBranch({
  node,
  statusMap,
  isAdmin,
  isPrimary,
  onEdit,
  onDelete,
  onAddSubordinate,
}: {
  node: OrgTreeNode;
  statusMap: Map<string, OnSiteStatus>;
  isAdmin: boolean;
  isPrimary?: boolean;
  onEdit: (m: HseTeamMember) => void;
  onDelete: (m: HseTeamMember) => void;
  onAddSubordinate: (m: HseTeamMember) => void;
}) {
  const hasChildren = node.children.length > 0;
  const lineColor = isPrimary ? 'bg-amber-400/40' : 'bg-white/25';

  return (
    <li className="relative flex flex-col items-center">
      <MemberOrgCard
        member={node.member}
        status={statusMap.get(node.member.id)}
        isAdmin={isAdmin}
        isPrimary={isPrimary}
        onEdit={onEdit}
        onDelete={onDelete}
        onAddSubordinate={onAddSubordinate}
      />

      {hasChildren && (
        <>
          {/* Vertical stem down from parent */}
          <div className={`w-px h-6 ${lineColor}`} />
          <ul className="relative flex items-start justify-center gap-4 flex-nowrap pt-5">
            {node.children.length > 1 && (
              <div
                aria-hidden="true"
                className={`absolute top-0 right-16 left-16 h-px ${lineColor}`}
              />
            )}
            {node.children.map((child) => (
              <div key={child.member.id} className="relative flex flex-col items-center">
                {/* Vertical connector up to horizontal bar */}
                <div
                  aria-hidden="true"
                  className={`w-px h-5 -mt-5 ${lineColor}`}
                />
                <OrgTreeBranch
                  node={child}
                  statusMap={statusMap}
                  isAdmin={isAdmin}
                  isPrimary={isPrimary}
                  onEdit={onEdit}
                  onDelete={onDelete}
                  onAddSubordinate={onAddSubordinate}
                />
              </div>
            ))}
          </ul>
        </>
      )}
    </li>
  );
}

export function HseTeamsView({
  user,
  isAdmin,
  permits,
  records,
  portalEntries,
  globalSearch = '',
}: HseTeamsViewProps) {
  const [snapshot, setSnapshot] = useState<HseTeamsSnapshot>({
    companies: [],
    members: [],
    fetchedAt: 0,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [dataSource, setDataSource] = useState<'cache' | 'network'>('cache');
  const [localSearch, setLocalSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [expandedCompanyIds, setExpandedCompanyIds] = useState<Record<string, boolean>>({});

  // Company modal state
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<HseCompany | null>(null);
  const [coName, setCoName] = useState('');
  const [coScope, setCoScope] = useState('');
  const [coNotes, setCoNotes] = useState('');
  const [coLogoUrl, setCoLogoUrl] = useState('');
  const [coSaving, setCoSaving] = useState(false);
  const [coUploading, setCoUploading] = useState(false);
  const coLogoInputRef = useRef<HTMLInputElement | null>(null);

  // Member modal state
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<HseTeamMember | null>(null);
  const [memCompanyId, setMemCompanyId] = useState(PRIMARY_RMED_COMPANY_ID);
  const [memName, setMemName] = useState('');
  const [memRoleTitle, setMemRoleTitle] = useState('');
  const [memPhone, setMemPhone] = useState('');
  const [memReportsTo, setMemReportsTo] = useState('');
  const [memWorkerCode, setMemWorkerCode] = useState('');
  const [memLinkedEmail, setMemLinkedEmail] = useState('');
  const [memPhotoUrl, setMemPhotoUrl] = useState('');
  const [memSaving, setMemSaving] = useState(false);
  const [memUploading, setMemUploading] = useState(false);
  const memPhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Delete confirmation modal state (no window.alert/confirm)
  const [confirmDelete, setConfirmDelete] = useState<
    | { type: 'company'; item: HseCompany }
    | { type: 'member'; item: HseTeamMember }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 4000);
  }, []);

  const fetchTeams = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setErrorMsg(null);
    try {
      const res = await loadHseTeams(force);
      setSnapshot(res.snapshot);
      setDataSource(res.source);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر تحميل بيانات فرق السلامة.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const didInitTeamsRef = useRef(false);

  useEffect(() => {
    if (didInitTeamsRef.current) return;
    didInitTeamsRef.current = true;
    void fetchTeams(false);
  }, [fetchTeams]);

  // Zero-read live On-Site status matching
  const statusMap = useMemo(
    () => computeOnSiteStatusMap(snapshot.members, { permits, records, portalEntries }),
    [snapshot.members, permits, records, portalEntries],
  );

  const searchQuery = (localSearch || globalSearch || '').trim().toLowerCase();

  const membersByCompany = useMemo(() => {
    const map = new Map<string, HseTeamMember[]>();
    for (const m of snapshot.members) {
      const list = map.get(m.companyId) || [];
      list.push(m);
      map.set(m.companyId, list);
    }
    return map;
  }, [snapshot.members]);

  const primaryCompany = useMemo(
    () =>
      snapshot.companies.find((c) => c.id === PRIMARY_RMED_COMPANY_ID || c.isPrimaryRmed) || {
        id: PRIMARY_RMED_COMPANY_ID,
        docType: 'company' as const,
        name: 'RMED — فريق السلامة الرئيسي',
        workScope: 'الإدارة الرئيسية للسلامة والصحة المهنية والبيئة — مشروع NEWKAIRO',
        isPrimaryRmed: true,
      },
    [snapshot.companies],
  );

  const primaryMembers = useMemo(() => {
    const all = membersByCompany.get(primaryCompany.id) || [];
    if (!searchQuery) return all;
    return all.filter(
      (m) =>
        m.name.toLowerCase().includes(searchQuery) ||
        m.roleTitle.toLowerCase().includes(searchQuery) ||
        (m.phone || '').includes(searchQuery),
    );
  }, [membersByCompany, primaryCompany.id, searchQuery]);

  const primaryTree = useMemo(() => buildOrgTree(primaryMembers), [primaryMembers]);

  // Contractor companies that have at least 1 HSE team member
  const contractorCompaniesWithTeams = useMemo(() => {
    return snapshot.companies
      .filter((c) => !c.isPrimaryRmed && c.id !== PRIMARY_RMED_COMPANY_ID)
      .filter((c) => (membersByCompany.get(c.id) || []).length > 0)
      .filter((c) => {
        if (!searchQuery) return true;
        if (
          c.name.toLowerCase().includes(searchQuery) ||
          c.workScope.toLowerCase().includes(searchQuery)
        ) {
          return true;
        }
        return (membersByCompany.get(c.id) || []).some(
          (m) =>
            m.name.toLowerCase().includes(searchQuery) ||
            m.roleTitle.toLowerCase().includes(searchQuery) ||
            (m.phone || '').includes(searchQuery),
        );
      });
  }, [snapshot.companies, membersByCompany, searchQuery]);

  // All companies for the bottom directory table
  const directoryCompanies = useMemo(() => {
    return snapshot.companies.filter((c) => {
      if (!searchQuery) return true;
      return (
        c.name.toLowerCase().includes(searchQuery) ||
        c.workScope.toLowerCase().includes(searchQuery) ||
        (membersByCompany.get(c.id) || []).some((m) =>
          m.name.toLowerCase().includes(searchQuery),
        )
      );
    });
  }, [snapshot.companies, membersByCompany, searchQuery]);

  const kpis = useMemo(() => {
    const totalCompanies = snapshot.companies.length;
    const companiesWithTeam = snapshot.companies.filter(
      (c) => (membersByCompany.get(c.id) || []).length > 0,
    ).length;
    const totalMembers = snapshot.members.length;
    const onSiteToday = snapshot.members.filter((m) => statusMap.get(m.id)?.isOnSite).length;
    const onSitePct = totalMembers > 0 ? Math.round((onSiteToday / totalMembers) * 100) : 0;
    return { totalCompanies, companiesWithTeam, totalMembers, onSiteToday, onSitePct };
  }, [snapshot.companies, snapshot.members, membersByCompany, statusMap]);

  // Eligible direct-manager options inside the same company (excludes self & descendants)
  const eligibleManagers = useMemo(() => {
    const sameCompany = snapshot.members.filter((m) => m.companyId === memCompanyId);
    if (!editingMember) return sameCompany;
    const descendants = getDescendantIds(sameCompany, editingMember.id);
    return sameCompany.filter((m) => m.id !== editingMember.id && !descendants.has(m.id));
  }, [snapshot.members, memCompanyId, editingMember]);

  const toggleCompanyExpand = (companyId: string) => {
    setExpandedCompanyIds((prev) => ({ ...prev, [companyId]: !(prev[companyId] ?? true) }));
  };

  const openAddCompany = () => {
    setEditingCompany(null);
    setCoName('');
    setCoScope('');
    setCoNotes('');
    setCoLogoUrl('');
    setCompanyModalOpen(true);
  };

  const openEditCompany = (company: HseCompany) => {
    setEditingCompany(company);
    setCoName(company.name);
    setCoScope(company.workScope || '');
    setCoNotes(company.notes || '');
    setCoLogoUrl(company.logoUrl || '');
    setCompanyModalOpen(true);
  };

  const openAddMember = (companyId?: string, reportsToId?: string) => {
    setEditingMember(null);
    setMemCompanyId(companyId || PRIMARY_RMED_COMPANY_ID);
    setMemName('');
    setMemRoleTitle('');
    setMemPhone('');
    setMemReportsTo(reportsToId || '');
    setMemWorkerCode('');
    setMemLinkedEmail('');
    setMemPhotoUrl('');
    setMemberModalOpen(true);
  };

  const openEditMember = (member: HseTeamMember) => {
    setEditingMember(member);
    setMemCompanyId(member.companyId);
    setMemName(member.name);
    setMemRoleTitle(member.roleTitle);
    setMemPhone(member.phone || '');
    setMemReportsTo(member.reportsTo || '');
    setMemWorkerCode(member.workerCode || '');
    setMemLinkedEmail(member.linkedEmail || '');
    setMemPhotoUrl(member.photoUrl || '');
    setMemberModalOpen(true);
  };

  const handleCoLogoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCoUploading(true);
    try {
      const compressed = await compressTeamImage(file);
      setCoLogoUrl(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر ضغط شعار الشركة.');
    } finally {
      setCoUploading(false);
      e.target.value = '';
    }
  };

  const handleMemPhotoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMemUploading(true);
    try {
      const compressed = await compressTeamImage(file);
      setMemPhotoUrl(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر ضغط صورة العضو.');
    } finally {
      setMemUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmitCompany = async () => {
    if (!coName.trim()) {
      setErrorMsg('يرجى إدخال اسم الشركة.');
      return;
    }
    setCoSaving(true);
    setErrorMsg(null);
    try {
      const res = await saveHseCompany(
        {
          id: editingCompany?.id,
          name: coName,
          workScope: coScope,
          notes: coNotes,
          logoUrl: coLogoUrl,
          isPrimaryRmed: editingCompany?.isPrimaryRmed,
        },
        user.uid,
      );
      setSnapshot(res.snapshot);
      setCompanyModalOpen(false);
      showToast(editingCompany ? 'تم تحديث بيانات الشركة بنجاح.' : 'تمت إضافة الشركة بنجاح.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر حفظ بيانات الشركة.');
    } finally {
      setCoSaving(false);
    }
  };

  const handleSubmitMember = async () => {
    if (!memName.trim() || !memRoleTitle.trim()) {
      setErrorMsg('يرجى إدخال اسم العضو والمسمى الوظيفي.');
      return;
    }
    setMemSaving(true);
    setErrorMsg(null);
    try {
      const res = await saveHseTeamMember(
        {
          id: editingMember?.id,
          companyId: memCompanyId,
          name: memName,
          roleTitle: memRoleTitle,
          phone: memPhone,
          reportsTo: memReportsTo,
          workerCode: memWorkerCode,
          linkedEmail: memLinkedEmail,
          photoUrl: memPhotoUrl,
        },
        user.uid,
      );
      setSnapshot(res.snapshot);
      setExpandedCompanyIds((prev) => ({ ...prev, [memCompanyId]: true }));
      setMemberModalOpen(false);
      showToast(editingMember ? 'تم تحديث بيانات العضو بنجاح.' : 'تمت إضافة العضو إلى الهيكل التنظيمي.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر حفظ بيانات العضو.');
    } finally {
      setMemSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      if (confirmDelete.type === 'company') {
        const next = await deleteHseCompany(confirmDelete.item.id);
        setSnapshot(next);
        showToast('تم حذف الشركة وجميع أفراد فريقها.');
      } else {
        const next = await deleteHseTeamMember(confirmDelete.item.id);
        setSnapshot(next);
        showToast('تم حذف العضو وتحديث روابط الهيكل التنظيمي.');
      }
      setConfirmDelete(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر تنفيذ الحذف.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div dir="rtl" className="space-y-6 text-white">
      {/* Feedback Banners */}
      {toastMsg && (
        <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/20 backdrop-blur-md px-4 py-2.5 text-sm font-bold text-emerald-100 flex items-center justify-between gap-3">
          <span>{toastMsg}</span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            className="p-1 hover:bg-white/10 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-400/40 bg-rose-500/20 backdrop-blur-md px-4 py-2.5 text-sm font-bold text-rose-100 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="p-1 hover:bg-white/10 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header & Actions */}
      <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-500/30 to-orange-600/20 border border-amber-400/40 flex items-center justify-center shrink-0">
            <Network className="w-6 h-6 text-amber-300" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-extrabold text-white">
              فرق السلامة والشركات بالمشروع
            </h1>
            <p className="text-xs text-slate-300 mt-1">
              الهيكل الإداري والتنظيمي المرن لفريق السلامة الرئيسي RMED وفرق المقاولين • دليل جميع الشركات العاملة
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-300 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="بحث بالاسم أو الشركة أو الهاتف..."
              className="w-56 sm:w-64 pr-9 pl-3 py-2 text-xs bg-white/10 text-white placeholder:text-slate-300 border border-white/20 focus:border-amber-400/60 rounded-xl focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => void fetchTeams(true)}
            disabled={refreshing}
            title={dataSource === 'cache' ? 'تحديث البيانات (محمّل من الكاش المحلي)' : 'تحديث البيانات'}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 border border-white/20 text-white cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            تحديث
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                onClick={openAddCompany}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 border border-sky-400/40 text-sky-200 cursor-pointer"
              >
                <Building2 className="w-3.5 h-3.5" />
                إضافة شركة
              </button>
              <button
                type="button"
                onClick={() => openAddMember(PRIMARY_RMED_COMPANY_ID)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 shadow-lg cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                إضافة عضو سلامة
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-300 font-semibold">
            <span>إجمالي الشركات المسجّلة</span>
            <Building2 className="w-4 h-4 text-sky-300" />
          </div>
          <div className="text-2xl font-extrabold text-white mt-2">{kpis.totalCompanies}</div>
        </div>

        <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-300 font-semibold">
            <span>شركات لديها فريق سلامة</span>
            <ShieldCheck className="w-4 h-4 text-amber-300" />
          </div>
          <div className="text-2xl font-extrabold text-amber-300 mt-2">{kpis.companiesWithTeam}</div>
        </div>

        <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-300 font-semibold">
            <span>إجمالي أفراد السلامة</span>
            <Users className="w-4 h-4 text-indigo-300" />
          </div>
          <div className="text-2xl font-extrabold text-white mt-2">{kpis.totalMembers}</div>
        </div>

        <div className="bg-slate-900/55 backdrop-blur-md border border-emerald-400/30 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-emerald-200 font-semibold">
            <span>متواجدون بالموقع اليوم</span>
            <UserCheck className="w-4 h-4 text-emerald-300" />
          </div>
          <div className="flex items-baseline gap-2 mt-2">
            <span className="text-2xl font-extrabold text-emerald-300">{kpis.onSiteToday}</span>
            <span className="text-xs font-bold text-emerald-200/80">
              من {kpis.totalMembers} ({kpis.onSitePct}%)
            </span>
          </div>
        </div>
      </div>

      {/* SECTION 1: Hero Primary Org Chart — RMED */}
      <section className="bg-slate-900/55 backdrop-blur-md border border-amber-400/30 rounded-2xl overflow-hidden shadow-[0_12px_40px_rgba(0,0,0,0.3)]">
        <div className="p-5 border-b border-white/15 bg-gradient-to-l from-amber-500/15 via-slate-900/40 to-transparent flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <CompanyLogo
              logoUrl={primaryCompany.logoUrl}
              name="RMED"
              isPrimary
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-extrabold text-white">
                  الهيكل الإداري لفريق السلامة الرئيسي — RMED
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/35">
                  الفريق الرئيسي
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5 truncate">
                {primaryCompany.workScope || 'الإدارة الرئيسية للسلامة والصحة المهنية والبيئة — NEWKAIRO'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-slate-100">
              {(membersByCompany.get(primaryCompany.id) || []).length} عضو
            </span>
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => openEditCompany(primaryCompany)}
                  title="تعديل بيانات RMED"
                  className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 border border-white/15 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => openAddMember(primaryCompany.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  إضافة عضو لـ RMED
                </button>
              </>
            )}
          </div>
        </div>

        <div className="p-6 overflow-x-auto">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-300">
              جارٍ تحميل الهيكل التنظيمي...
            </div>
          ) : primaryTree.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <Users className="w-10 h-10 text-amber-300/60 mx-auto" />
              <div className="text-sm font-bold text-slate-200">
                لا يوجد أعضاء مسجّلون في فريق RMED الرئيسي حتى الآن
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => openAddMember(primaryCompany.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold bg-amber-500 hover:bg-amber-400 text-slate-950 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  إضافة أول عضو في RMED
                </button>
              )}
            </div>
          ) : (
            <div className="min-w-max flex justify-center py-2">
              <ul className="flex items-start justify-center gap-8">
                {primaryTree.map((root) => (
                  <OrgTreeBranch
                    key={root.member.id}
                    node={root}
                    statusMap={statusMap}
                    isAdmin={isAdmin}
                    isPrimary
                    onEdit={openEditMember}
                    onDelete={(m) => setConfirmDelete({ type: 'member', item: m })}
                    onAddSubordinate={(m) => openAddMember(m.companyId, m.id)}
                  />
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      {/* SECTION 2: Contractor / Company HSE Team Cards (Expand/Collapse) */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-300" />
            فرق السلامة للشركات والمقاولين
            <span className="text-xs font-bold text-slate-300">
              ({contractorCompaniesWithTeams.length})
            </span>
          </h2>
        </div>

        {contractorCompaniesWithTeams.length === 0 ? (
          <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-6 text-center text-xs text-slate-300">
            لا توجد فرق سلامة مسجّلة لشركات مقاولين حالياً. عند تسجيل أي عامل بمسمى سلامة سيتم إضافته وشركته تلقائياً هنا.
          </div>
        ) : (
          <div className="space-y-3.5">
            {contractorCompaniesWithTeams.map((company) => {
              const allCoMembers = membersByCompany.get(company.id) || [];
              const onSiteCount = allCoMembers.filter((m) => statusMap.get(m.id)?.isOnSite).length;
              const isExpanded = expandedCompanyIds[company.id] ?? true;
              const tree = buildOrgTree(allCoMembers);

              return (
                <div
                  key={company.id}
                  className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl overflow-hidden"
                >
                  <div className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleCompanyExpand(company.id)}
                      className="flex items-center gap-3.5 text-right min-w-0 flex-1 cursor-pointer"
                    >
                      <CompanyLogo logoUrl={company.logoUrl} name={company.name} />
                      <div className="min-w-0">
                        <div className="font-extrabold text-sm sm:text-base text-white truncate">
                          {company.name}
                        </div>
                        <div className="text-xs text-slate-300 truncate mt-0.5">
                          {company.workScope || 'مقاول بالمشروع'}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-slate-100">
                        {allCoMembers.length} عضو
                      </span>
                      <span
                        className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${
                          onSiteCount > 0
                            ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                            : 'bg-white/5 border-white/10 text-slate-300'
                        }`}
                      >
                        متواجد اليوم: {onSiteCount}/{allCoMembers.length}
                      </span>

                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => openAddMember(company.id)}
                            title="إضافة عضو لهذه الشركة"
                            className="p-2 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-400/30 cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditCompany(company)}
                            title="تعديل بيانات الشركة"
                            className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-slate-200 border border-white/15 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete({ type: 'company', item: company })}
                            title="حذف الشركة"
                            className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => toggleCompanyExpand(company.id)}
                        className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 cursor-pointer"
                        aria-label={isExpanded ? 'طي البطاقة' : 'عرض الهيكل'}
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="p-5 pt-3 border-t border-white/10 overflow-x-auto bg-slate-950/25">
                      <div className="min-w-max flex justify-center py-2">
                        <ul className="flex items-start justify-center gap-6">
                          {tree.map((root) => (
                            <OrgTreeBranch
                              key={root.member.id}
                              node={root}
                              statusMap={statusMap}
                              isAdmin={isAdmin}
                              onEdit={openEditMember}
                              onDelete={(m) => setConfirmDelete({ type: 'member', item: m })}
                              onAddSubordinate={(m) => openAddMember(m.companyId, m.id)}
                            />
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 3: Directory of ALL Project Companies */}
      <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl overflow-hidden">
        <div className="p-5 border-b border-white/15 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Building2 className="w-5 h-5 text-amber-300" />
              دليل جميع الشركات العاملة بالمشروع
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              يعرض جميع الشركات المسجّلة سواء كان لديها فريق سلامة أم لا
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={openAddCompany}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 border border-white/20 text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              تسجيل شركة جديدة
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-white/5 text-slate-300 border-b border-white/10">
              <tr>
                <th className="py-3 px-4 font-bold">الشركة</th>
                <th className="py-3 px-4 font-bold">نطاق العمل</th>
                <th className="py-3 px-4 font-bold">فريق السلامة</th>
                <th className="py-3 px-4 font-bold">نسبة التواجد اليوم</th>
                {isAdmin && <th className="py-3 px-4 font-bold text-left">إجراءات</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {directoryCompanies.map((c) => {
                const mems = membersByCompany.get(c.id) || [];
                const onSiteCount = mems.filter((m) => statusMap.get(m.id)?.isOnSite).length;
                const pct = mems.length > 0 ? Math.round((onSiteCount / mems.length) * 100) : 0;

                return (
                  <tr key={c.id} className="hover:bg-white/5 transition-colors">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <CompanyLogo
                          logoUrl={c.logoUrl}
                          name={c.name}
                          isPrimary={c.isPrimaryRmed}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-white flex items-center gap-1.5">
                            <span>{c.name}</span>
                            {c.isPrimaryRmed && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/30">
                                رئيسي
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-300 max-w-xs truncate">
                      {c.workScope || '—'}
                    </td>
                    <td className="py-3 px-4">
                      {mems.length > 0 ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 font-bold">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          لديها فريق ({mems.length})
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-slate-300 font-semibold">
                          لا يوجد فريق سلامة
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 min-w-[160px]">
                      {mems.length > 0 ? (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-bold">
                            <span className="text-emerald-300">{pct}%</span>
                            <span className="text-slate-300">
                              {onSiteCount}/{mems.length}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-l from-emerald-400 to-teal-300 transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openAddMember(c.id)}
                            title="إضافة عضو سلامة"
                            className="p-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-400/30 cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditCompany(c)}
                            title="تعديل الشركة"
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-200 border border-white/15 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {!c.isPrimaryRmed && c.id !== PRIMARY_RMED_COMPANY_ID && (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete({ type: 'company', item: c })}
                              title="حذف الشركة"
                              className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/30 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {directoryCompanies.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 5 : 4} className="py-8 text-center text-slate-400">
                    لا توجد شركات مطابقة للبحث.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal: Add / Edit Company */}
      {companyModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900/95 border border-white/20 rounded-2xl p-5 text-white space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/15 pb-3">
              <h3 className="text-base font-extrabold">
                {editingCompany ? 'تعديل بيانات الشركة' : 'إضافة شركة جديدة'}
              </h3>
              <button
                type="button"
                onClick={() => setCompanyModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-4">
              <CompanyLogo
                logoUrl={coLogoUrl}
                name={coName || 'CO'}
                isPrimary={editingCompany?.isPrimaryRmed}
              />
              <div className="space-y-1.5">
                <input
                  ref={coLogoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleCoLogoFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => coLogoInputRef.current?.click()}
                  disabled={coUploading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/20 border border-white/20 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {coUploading ? 'جارٍ الضغط...' : 'رفع شعار الشركة'}
                </button>
                <div className="text-[10px] text-slate-400">
                  يُضغط تلقائياً بحد أقصى 400px وجودة 0.7
                </div>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-200 mb-1">اسم الشركة *</label>
                <input
                  type="text"
                  value={coName}
                  onChange={(e) => setCoName(e.target.value)}
                  placeholder="مثال: شركة النيل للمقاولات"
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-200 mb-1">نطاق العمل في المشروع</label>
                <input
                  type="text"
                  value={coScope}
                  onChange={(e) => setCoScope(e.target.value)}
                  placeholder="مثال: أعمال مدنية / كهرباء / حديد..."
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-200 mb-1">ملاحظات</label>
                <textarea
                  rows={2}
                  value={coNotes}
                  onChange={(e) => setCoNotes(e.target.value)}
                  placeholder="ملاحظات اختيارية..."
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/15">
              <button
                type="button"
                onClick={() => setCompanyModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 border border-white/15 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleSubmitCompany()}
                disabled={coSaving || coUploading}
                className="px-5 py-2 rounded-xl text-xs font-extrabold bg-amber-500 hover:bg-amber-400 text-slate-950 cursor-pointer disabled:opacity-60"
              >
                {coSaving ? 'جارٍ الحفظ...' : 'حفظ الشركة'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add / Edit HSE Member */}
      {memberModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-slate-900/95 border border-white/20 rounded-2xl p-5 text-white space-y-4 shadow-2xl my-6">
            <div className="flex items-center justify-between border-b border-white/15 pb-3">
              <h3 className="text-base font-extrabold">
                {editingMember ? 'تعديل بيانات عضو السلامة' : 'إضافة عضو لفريق السلامة'}
              </h3>
              <button
                type="button"
                onClick={() => setMemberModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-4">
              <AvatarCircle
                src={memPhotoUrl}
                name={memName || 'HS'}
                size="lg"
                accent={memCompanyId === PRIMARY_RMED_COMPANY_ID ? 'amber' : 'sky'}
              />
              <div className="space-y-1.5">
                <input
                  ref={memPhotoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleMemPhotoFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => memPhotoInputRef.current?.click()}
                  disabled={memUploading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/20 border border-white/20 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {memUploading ? 'جارٍ الضغط...' : 'رفع صورة شخصية (اختياري)'}
                </button>
                <div className="text-[10px] text-slate-400">
                  تُضغط تلقائياً بحد أقصى 400px وجودة 0.7
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-200 mb-1">الشركة / الفريق *</label>
                <select
                  value={memCompanyId}
                  onChange={(e) => {
                    setMemCompanyId(e.target.value);
                    setMemReportsTo('');
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-white/20 text-white focus:outline-none focus:border-amber-400"
                >
                  {snapshot.companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-200 mb-1">الاسم الكامل *</label>
                <input
                  type="text"
                  value={memName}
                  onChange={(e) => setMemName(e.target.value)}
                  placeholder="مثال: م. أحمد محمد"
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-200 mb-1">المسمى الوظيفي *</label>
                <input
                  type="text"
                  value={memRoleTitle}
                  onChange={(e) => setMemRoleTitle(e.target.value)}
                  placeholder="مثال: مدير السلامة / مشرف HSE"
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-200 mb-1">رقم الهاتف</label>
                <input
                  type="tel"
                  dir="ltr"
                  value={memPhone}
                  onChange={(e) => setMemPhone(e.target.value)}
                  placeholder="010xxxxxxxx"
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400 text-left"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-200 mb-1">
                  يتبع إلى (المدير المباشر)
                </label>
                <select
                  value={memReportsTo}
                  onChange={(e) => setMemReportsTo(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-white/20 text-white focus:outline-none focus:border-amber-400"
                >
                  <option value="">— رأس الهيكل (مستوى أعلى) —</option>
                  {eligibleManagers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.roleTitle})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-200 mb-1">
                  كود العامل (لربط النشاط اليومي)
                </label>
                <input
                  type="text"
                  value={memWorkerCode}
                  onChange={(e) => setMemWorkerCode(e.target.value)}
                  placeholder="اختياري — مثال: RM-102"
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-200 mb-1">
                  البريد الإلكتروني (لربط النشاط)
                </label>
                <input
                  type="email"
                  dir="ltr"
                  value={memLinkedEmail}
                  onChange={(e) => setMemLinkedEmail(e.target.value)}
                  placeholder="اختياري — name@company.com"
                  className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400 text-left"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/15">
              <button
                type="button"
                onClick={() => setMemberModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 border border-white/15 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleSubmitMember()}
                disabled={memSaving || memUploading}
                className="px-5 py-2 rounded-xl text-xs font-extrabold bg-amber-500 hover:bg-amber-400 text-slate-950 cursor-pointer disabled:opacity-60"
              >
                {memSaving ? 'جارٍ الحفظ...' : 'حفظ العضو'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Delete */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-slate-900/95 border border-rose-400/40 rounded-2xl p-5 text-white space-y-4 shadow-2xl">
            <h3 className="text-base font-extrabold text-rose-200">تأكيد الحذف</h3>
            <p className="text-xs text-slate-200 leading-relaxed">
              {confirmDelete.type === 'company'
                ? `هل أنت متأكد من حذف شركة "${confirmDelete.item.name}" وجميع أعضاء فريق السلامة التابعين لها؟`
                : `هل أنت متأكد من حذف العضو "${confirmDelete.item.name}"؟ سيتم تحويل أي مرؤوسين مرتبطين به تلقائياً إلى المستوى الأعلى.`}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                disabled={deleting}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 border border-white/15 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
                className="px-4 py-2 rounded-xl text-xs font-extrabold bg-rose-500 hover:bg-rose-400 text-white cursor-pointer disabled:opacity-60"
              >
                {deleting ? 'جارٍ الحذف...' : 'حذف نهائي'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
