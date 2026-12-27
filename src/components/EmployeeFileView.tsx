import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CreditCard,
  Database,
  Download,
  ExternalLink,
  FileText,
  Info,
  Maximize2,
  Pencil,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  PORTAL_MODULES,
  STATUS_LABELS,
  type HseRecord,
  type PortalEntry,
  type Worker,
} from '../types';
import { extractQrLookupToken, readLocalWorkerIdCardFront } from '../lib/validation';
import {
  loadWorker360FromMigrated,
  type Worker360MigratedResult,
} from '../lib/v3MigratedAdapter';
import {
  evaluateStrictWorkerOwnership,
  isRecordOwnedByWorker,
  toWorker360Identity,
} from '../lib/worker360';
import { WorkerPhoto } from './WorkerPhoto';
import { WorkerHistorical360Tab } from './WorkerHistorical360Tab';
import { BadgeBackCard, BadgeCard, BadgeDownloadButton } from './BadgeCard';

interface EmployeeFileViewProps {
  workers: Worker[];
  records: HseRecord[];
  portalEntries: PortalEntry[];
  qrBaseUrl?: string;
  companyLabel?: string;
  onOpenProfile: (code: string, worker?: Worker) => void;
  onPrintBadge: (code: string) => void;
  onEditWorker?: (worker: Worker) => void;
  /** Authorized roles only (e.g., verified Admin / Medical). Defaults to false. */
  canViewMedical?: boolean;
  /** Authorized roles only (e.g., verified Admin). Defaults to false. */
  canViewPii?: boolean;
}

interface TimelineItem {
  id: string;
  date: string;
  category: string;
  color: string;
  title: string;
  detail: string;
  matchType?: 'id' | 'name';
}

export function EmployeeFileView({
  workers,
  records,
  portalEntries,
  qrBaseUrl,
  companyLabel = 'RMED HSE MANAGEMENT',
  onOpenProfile,
  onPrintBadge,
  onEditWorker,
  canViewMedical = false,
  canViewPii = false,
}: EmployeeFileViewProps) {
  const [query, setQuery] = useState('');
  const [selectedCode, setSelectedCode] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'v3' | 'legacy360'>('v3');
  const [showBadgePreview, setShowBadgePreview] = useState(false);
  const [unified360, setUnified360] = useState<Worker360MigratedResult | null>(null);
  const [loading360, setLoading360] = useState(false);
  const [idCardLightboxOpen, setIdCardLightboxOpen] = useState(false);
  const [idCardZoom, setIdCardZoom] = useState(1);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title: string } | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);

  const liveQrBaseUrl =
    (typeof window !== 'undefined' && window.location?.origin) || qrBaseUrl || '';

  useEffect(() => {
    if (!idCardLightboxOpen && !lightboxImage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIdCardLightboxOpen(false);
        setLightboxImage(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [idCardLightboxOpen, lightboxImage]);

  const matches = useMemo(() => {
    const raw = query.trim();
    if (!raw) return workers.slice(0, 12);
    const q = raw.toLowerCase();
    const token = extractQrLookupToken(raw).toLowerCase();
    return workers.filter((w) => {
      const fields = [
        w.name,
        w.nameEn,
        w.code,
        w.docId,
        w.workerId,
        w.employeeId,
        w.qrCode,
        w.legacyId,
        w.nationalId,
        w.phone,
      ];
      return fields.some((f) => {
        const val = String(f || '').toLowerCase();
        return val && (val.includes(q) || (token && val.includes(token)));
      });
    });
  }, [workers, query]);

  const worker = useMemo(
    () => workers.find((w) => w.code === selectedCode) || matches[0] || null,
    [workers, selectedCode, matches],
  );

  const fetchUnified360 = useCallback(async (target: Worker, forceRefresh = false) => {
    setLoading360(true);
    try {
      const res = await loadWorker360FromMigrated(target, {
        includeClinic: canViewMedical,
        forceRefresh,
      });
      setUnified360(res);
    } catch {
      // Keep local cached timeline visible
    } finally {
      setLoading360(false);
    }
  }, [canViewMedical]);

  const lastFetchedWorkerKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!worker) {
      lastFetchedWorkerKeyRef.current = null;
      setUnified360(null);
      return;
    }
    const stableKey = `${worker.docId || ''}|${worker.code || ''}|${worker.nationalId || ''}|${canViewMedical ? 'M' : 'P'}`;
    if (lastFetchedWorkerKeyRef.current === stableKey) return;
    lastFetchedWorkerKeyRef.current = stableKey;
    void fetchUnified360(worker, false);
  }, [worker, canViewMedical, fetchUnified360]);

  const { timeline, ambiguousEntries } = useMemo<{
    timeline: TimelineItem[];
    ambiguousEntries: PortalEntry[];
  }>(() => {
    if (!worker) return { timeline: [], ambiguousEntries: [] };
    const map = new Map<string, TimelineItem>();
    const ambiguous: PortalEntry[] = [];
    const ownershipTarget = toWorker360Identity(worker);

    if (worker.hireDate) {
      map.set('hire', {
        id: 'hire',
        date: worker.hireDate,
        category: 'تعيين وتوعية أولية',
        color: 'bg-emerald-100 text-emerald-800',
        title: `تعيين العامل (${worker.job})`,
        detail: `${worker.company || 'RMED'} · توعية أولية (0.25 ساعة)`,
        matchType: 'id',
      });
    }

    records.forEach((r) => {
      const m = evaluateStrictWorkerOwnership(
        {
          workerCode: r.workerCode,
          workerId: r.workerId,
          nationalId: r.nationalId,
          workerName: r.workerName,
        },
        ownershipTarget,
      );
      if (!m.owned) return;
      map.set(`rec-${r.id}`, {
        id: `rec-${r.id}`,
        date: r.date,
        category: r.kind === 'training' ? 'تدريب' : r.kind === 'ppe' ? 'مخزن PPE' : 'مخالفة / حادث',
        color:
          r.kind === 'training'
            ? 'bg-blue-100 text-blue-800'
            : r.kind === 'ppe'
              ? 'bg-amber-100 text-amber-800'
              : 'bg-red-100 text-red-800',
        title: r.title,
        detail: [r.location, r.subtitle, r.notes].filter(Boolean).join(' · '),
        matchType: m.matchType === 'NAME_FALLBACK' ? 'name' : 'id',
      });
    });

    portalEntries.forEach((e) => {
      const allowFullNameMatch = [
        'employee_violation',
        'observation',
        'near_miss',
        'accident',
        'clinic',
        'first_aid',
        'store_stock',
        'induction',
        'weekly',
      ].includes(e.module);
      const m = evaluateStrictWorkerOwnership(
        {
          workerCode: e.workerCode,
          workerId: e.workerId,
          nationalId: e.nationalId,
          workerName: e.workerName,
        },
        ownershipTarget,
        { allowFullNameMatch },
      );
      if (!m.owned) return;
      if (m.matchType === 'NAME_FALLBACK') {
        ambiguous.push(e);
        return;
      }
      const mod = PORTAL_MODULES[e.module];
      map.set(`ent-${e.id}`, {
        id: `ent-${e.id}`,
        date: e.date,
        category: mod ? mod.titleAr || mod.titleEn : e.module,
        color:
          e.module === 'clinic'
            ? 'bg-purple-100 text-purple-800'
            : e.module === 'accident' || e.module === 'employee_violation'
              ? 'bg-red-100 text-red-800'
              : 'bg-slate-100 text-slate-800',
        title: e.title,
        detail: [e.location, e.notes].filter(Boolean).join(' · '),
        matchType: 'id',
      });
    });

    if (unified360) {
      for (const item of unified360.items) {
        if (!item.ownerRef || !isRecordOwnedByWorker(item.ownerRef, ownershipTarget)) {
          continue;
        }
        const key = `u360-${item.sourceCol}-${item.id}`;
        if (map.has(key)) continue;
        map.set(key, {
          id: key,
          date: item.date,
          category: item.sectionLabelAr,
          color:
            item.section === 'clinic'
              ? 'bg-purple-100 text-purple-800'
              : item.section === 'violations' || item.section === 'incidents'
                ? 'bg-red-100 text-red-800'
                : item.section === 'training' || item.section === 'induction'
                  ? 'bg-blue-100 text-blue-800'
                  : item.section === 'ppe'
                    ? 'bg-amber-100 text-amber-800'
                    : item.section === 'permits'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-100 text-slate-800',
          title: item.title,
          detail: [item.location, item.detail].filter(Boolean).join(' · '),
          matchType: item.match.matchType === 'NAME_FALLBACK' ? 'name' : 'id',
        });
      }
    }

    return {
      timeline: Array.from(map.values()).sort((a, b) => (b.date || '').localeCompare(a.date || '')),
      ambiguousEntries: ambiguous,
    };
  }, [worker, records, portalEntries, unified360]);

  const handleExportCsv = () => {
    if (!worker) return;
    const header = 'Date,Category,Title,Detail';
    const rows = timeline.map((t) =>
      [t.date, t.category, t.title, t.detail]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(','),
    );
    const csv = `\uFEFF${header}\n${rows.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rmed-employee-file-${worker.code}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#0f223d]">
            ملف العامل الكامل <span className="text-[#f97316] text-base">· Employee Files</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            ابحث بالاسم أو الكود أو الرقم القومي أو التليفون لعرض الخط الزمني الكامل (تدريبات، مخالفات، حوادث، مخزن، عيادة).
          </p>
        </div>

        {worker && (
          <div className="no-print flex flex-wrap items-center gap-2">
            <BadgeDownloadButton
              worker={worker}
              qrBaseUrl={liveQrBaseUrl}
              companyLabel={companyLabel}
              align="left"
            />
            <button
              type="button"
              onClick={() => void fetchUnified360(worker, true)}
              disabled={loading360}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#0f223d] bg-white border border-slate-300 rounded-lg cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading360 ? 'animate-spin' : ''}`} />
              تحديث التجميعة
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#0f223d] bg-white border border-slate-300 rounded-lg cursor-pointer"
            >
              <Download className="w-4 h-4" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-[#0f223d] rounded-lg cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              طباعة الملف
            </button>
          </div>
        )}
      </div>

      {/* Read-Only Auto-Aggregation Notice */}
      <div className="no-print bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-xl px-4 py-3 text-xs text-slate-100 flex items-start gap-2.5">
        <Info className="w-4 h-4 text-[#f5d878] shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <span className="font-extrabold text-[#f5d878]">شاشة عرض وتجميع تلقائي فقط (Read-Only): </span>
          جميع بيانات هذا الملف تُجمع تلقائياً من الأقسام الأخرى (المخالفات، الملاحظات، الحوادث، التدريب، التوعية الأولية، التصاريح، المخزن/PPE، العيادة)، وأي إضافة أو تعديل يتم من القسم المختص فقط.
        </div>
      </div>

      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="relative max-w-lg">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="بحث بالاسم، الكود، الرقم القومي، رابط QR، أو رقم الهاتف..."
            className="w-full pr-9 pl-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f223d]"
          />
        </div>

        {matches.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {matches.slice(0, 10).map((m) => (
              <button
                key={m.code}
                type="button"
                onClick={() => setSelectedCode(m.code)}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg border cursor-pointer ${
                  worker?.code === m.code
                    ? 'bg-[#0f223d] text-white border-[#0f223d]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-[#f97316]'
                }`}
              >
                {m.name} ({m.code})
              </button>
            ))}
          </div>
        )}
      </div>

      {!worker ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
          لا يوجد عامل مطابق للبحث.
        </div>
      ) : (
        <div className="space-y-5">
          <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <WorkerPhoto src={worker.photoUrl} alt={worker.name} className="w-16 h-20 rounded-xl border border-slate-200" />
              <div>
                <h2 className="text-xl font-extrabold text-[#0f223d]">{worker.name}</h2>
                <div className="text-xs text-slate-600 mt-1 space-y-0.5">
                  <div>
                    الكود: <span className="font-mono font-bold">{worker.code}</span> · المهنة: {worker.job} · الشركة: {worker.company || '—'}
                  </div>
                  <div>
                    {worker.idType === 'foreign' ? 'جواز السفر / الإقامة' : 'الرقم القومي'}:{' '}
                    <span className="font-mono">{worker.nationalId || '—'}</span>
                    {worker.idType === 'foreign' && worker.nationality
                      ? ` (${worker.nationality})`
                      : worker.age
                        ? ` (${worker.age} سنة · ${worker.governorate || ''})`
                        : ''}
                  </div>
                  <div>
                    الهاتف: <span className="font-mono">{worker.phone || '—'}</span> · الطوارئ: <span className="font-mono">{worker.emergency || '—'}</span> ({worker.kin || '—'}) · الحالة الطبية: {worker.health || '—'}
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span className={worker.status === 'Active' ? 'text-emerald-700' : 'text-red-700'}>
                    {STATUS_LABELS[worker.status]}
                  </span>
                  {worker.isRehab && <span className="text-amber-800">· إعادة توعية وتأهيل</span>}
                </div>
              </div>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2">
              {onEditWorker && (
                <button
                  type="button"
                  onClick={() => onEditWorker(worker)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-[#f97316] hover:bg-[#ea580c] text-white rounded-lg cursor-pointer transition-colors"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  تعديل البيانات
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowBadgePreview((p) => !p)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-slate-100 text-[#0f223d] border border-slate-300 rounded-lg cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                {showBadgePreview ? 'إخفاء معاينة الكارنيه' : 'معاينة الكارنيه'}
              </button>
              <button
                type="button"
                onClick={() => onOpenProfile(worker.docId || worker.code, worker)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-[#0f223d] text-white rounded-lg cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                صفحة QR
              </button>
              <button
                type="button"
                onClick={() => onPrintBadge(worker.code)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-[#f5ecd0] text-[#0f223d] border border-[#d4af37] rounded-lg cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5" />
                استوديو الطباعة
              </button>
            </div>
          </section>

          {showBadgePreview && (
            <section className="no-print bg-white border border-slate-200 rounded-xl p-5 flex flex-col items-center gap-4">
              <div className="flex flex-col lg:flex-row items-center justify-center gap-4 w-full overflow-x-auto">
                <BadgeCard worker={worker} qrBaseUrl={liveQrBaseUrl} companyLabel={companyLabel} />
                <BadgeBackCard companyLabel={companyLabel} />
              </div>
              <BadgeDownloadButton
                worker={worker}
                qrBaseUrl={liveQrBaseUrl}
                companyLabel={companyLabel}
                align="right"
              />
            </section>
          )}

          {/* Admin-only National ID Card / Passport (Front & Back Images) */}
          {canViewPii && (() => {
            const idCardImg =
              worker.idCardFrontImage || readLocalWorkerIdCardFront(worker.code);
            const idCardBackImg = worker.idCardBackImage || '';
            if (!idCardImg && !idCardBackImg) return null;
            return (
              <section className="no-print bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 text-white space-y-3 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-white">
                    <CreditCard className="w-4 h-4 text-[#f97316]" />
                    <span>صور البطاقة الشخصية / جواز السفر</span>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-bold">
                    <ShieldCheck className="w-3 h-3" />
                    محمية في QR العام — للمشرفين فقط
                  </span>
                </div>
                <div className="flex flex-wrap items-start gap-4">
                  {idCardImg && (
                    <div className="flex flex-col gap-2 w-full sm:w-64">
                      <img
                        src={idCardImg}
                        alt="صورة البطاقة الشخصية (الوجه الأمامي)"
                        onClick={() => {
                          setIdCardZoom(1);
                          setIdCardLightboxOpen(true);
                        }}
                        className="w-full aspect-[1.58/1] rounded-xl object-cover border border-white/25 cursor-zoom-in shadow-md bg-slate-950"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setIdCardZoom(1);
                          setIdCardLightboxOpen(true);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-[11px] font-bold rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-white cursor-pointer transition-colors"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        الوجه الأمامي بملء الشاشة
                      </button>
                    </div>
                  )}
                  {idCardBackImg && (
                    <div className="flex flex-col gap-2 w-full sm:w-64">
                      <img
                        src={idCardBackImg}
                        alt="صورة البطاقة الشخصية (الوجه الخلفي)"
                        onClick={() => {
                          setLightboxZoom(1);
                          setLightboxImage({
                            src: idCardBackImg,
                            title: `صورة الهوية (الوجه الخلفي) — ${worker.name} (${worker.code})`,
                          });
                        }}
                        className="w-full aspect-[1.58/1] rounded-xl object-cover border border-white/25 cursor-zoom-in shadow-md bg-slate-950"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setLightboxZoom(1);
                          setLightboxImage({
                            src: idCardBackImg,
                            title: `صورة الهوية (الوجه الخلفي) — ${worker.name} (${worker.code})`,
                          });
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-[11px] font-bold rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white cursor-pointer transition-colors"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        الوجه الخلفي بملء الشاشة
                      </button>
                    </div>
                  )}
                </div>
              </section>
            );
          })()}

          {/* Admin/Medical-only Medical Questionnaire Images (protected from Public QR) */}
          {(canViewPii || canViewMedical) &&
            Array.isArray(worker.medicalQuestionnaireImages) &&
            worker.medicalQuestionnaireImages.length > 0 && (
              <section className="no-print bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 text-white space-y-3 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-white">
                    <FileText className="w-4 h-4 text-[#f97316]" />
                    <span>
                      صور الاستبيان الطبي ({worker.medicalQuestionnaireImages.length})
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-bold">
                    <ShieldCheck className="w-3 h-3" />
                    محمية في QR العام — للمشرفين فقط
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  {worker.medicalQuestionnaireImages.slice(0, 2).map((imgSrc, idx) => (
                    <div
                      key={`${worker.code}-medq-${idx}`}
                      className="flex flex-col gap-2 w-full sm:w-56"
                    >
                      <img
                        src={imgSrc}
                        alt={`صورة الاستبيان الطبي ${idx + 1}`}
                        onClick={() => {
                          setLightboxZoom(1);
                          setLightboxImage({
                            src: imgSrc,
                            title: `الاستبيان الطبي (${idx + 1}) — ${worker.name} (${worker.code})`,
                          });
                        }}
                        className="w-full h-40 rounded-xl object-cover border border-white/25 cursor-zoom-in shadow-md bg-slate-950"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setLightboxZoom(1);
                          setLightboxImage({
                            src: imgSrc,
                            title: `الاستبيان الطبي (${idx + 1}) — ${worker.name} (${worker.code})`,
                          });
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white cursor-pointer transition-colors"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        عرض صورة {idx + 1} بملء الشاشة
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

          {/* Phase 9.3B Tab Switcher: V3 Local Timeline vs Legacy Worker 360 (Read-Only) */}
          <div className="no-print flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
            <button
              type="button"
              onClick={() => setActiveTab('v3')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg border cursor-pointer ${
                activeTab === 'v3'
                  ? 'bg-[#0f223d] text-white border-[#0f223d]'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#f97316]'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              الخط الزمني الحالي ({timeline.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('legacy360')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg border cursor-pointer ${
                activeTab === 'legacy360'
                  ? 'bg-[#0f223d] text-white border-[#0f223d]'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#f97316]'
              }`}
            >
              <Database className="w-3.5 h-3.5 text-[#f5c842]" />
              السجل التاريخي 360° (rmed-c2cbd · Read Only)
            </button>
          </div>

          {activeTab === 'legacy360' ? (
            <WorkerHistorical360Tab
              worker={worker}
              canViewMedical={canViewMedical}
              canViewPii={canViewPii}
            />
          ) : (
            <>
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-[#0f223d]">
                    الخط الزمني الموحّد ({timeline.length} حدث)
                  </h3>
                  {unified360 && (
                    <span className="text-[11px] font-semibold text-slate-500">
                      {unified360.fromCache ? 'من الكاش المحلي (0 Reads)' : `مجمّع من ${unified360.sourcesScanned.length} قسم`}
                    </span>
                  )}
                </div>
                {timeline.length === 0 ? (
                  <div className="text-sm text-slate-500">لا توجد سجلات موثّقة مرتبطة بهذا العامل بعد.</div>
                ) : (
                  <div className="space-y-3">
                    {timeline.map((t) => (
                      <div key={t.id} className="p-3.5 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`px-2 py-0.5 text-[10px] font-bold rounded ${t.color}`}>
                              {t.category}
                            </span>
                            {t.matchType && (
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${
                                  t.matchType === 'id'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {t.matchType === 'id' ? 'تطابق معرّف' : 'تطابق بالاسم'}
                              </span>
                            )}
                            <span className="font-bold text-sm text-slate-900">{t.title}</span>
                          </div>
                          {t.detail && <div className="text-xs text-slate-600">{t.detail}</div>}
                        </div>
                        <div className="font-mono text-xs text-slate-500 shrink-0" dir="ltr">
                          {t.date || '—'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {ambiguousEntries.length > 0 && (
                <section className="bg-amber-50 border border-amber-300 rounded-xl p-5 space-y-3">
                  <div className="text-sm font-bold text-amber-950">
                    سجلات غامضة تحتاج مراجعة المدير ({ambiguousEntries.length}) — تطابق اسم فقط بدون كود
                  </div>
                  <p className="text-xs text-amber-900">
                    لم يتم دمج هذه السجلات تلقائياً في ملف العامل لأنها تفتقر إلى كود عامل مطابق؛ يرجى مراجعتها يدوياً من المدير.
                  </p>
                  <div className="space-y-2">
                    {ambiguousEntries.map((e) => (
                      <div key={e.id} className="bg-white border border-amber-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="px-2 py-0.5 bg-amber-100 text-amber-900 font-bold rounded ml-2">
                            AMBIGUOUS_NAME_ONLY
                          </span>
                          <span className="font-bold text-slate-900">{e.title}</span>
                        </div>
                        <div className="font-mono text-slate-500" dir="ltr">
                          {e.date || '—'} · id:{e.id}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* Fullscreen Lightbox for Admin-Only National ID Card Image */}
      {canViewPii && idCardLightboxOpen && worker && (() => {
        const idCardImg =
          worker.idCardFrontImage || readLocalWorkerIdCardFront(worker.code);
        if (!idCardImg) return null;
        return (
          <div
            className="fixed inset-0 z-[70] bg-black/95 backdrop-blur-md flex flex-col p-4"
            onClick={() => setIdCardLightboxOpen(false)}
          >
            <div
              className="flex items-center justify-between text-white pb-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="text-sm font-bold">
                صورة البطاقة الشخصية (الوجه الأمامي) — {worker.name} ({worker.code})
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIdCardZoom((z) => Math.max(1, z - 0.25))}
                  className="p-2 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                  title="تصغير"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIdCardZoom((z) => Math.min(3, z + 0.25))}
                  className="p-2 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                  title="تكبير"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIdCardLightboxOpen(false)}
                  className="p-2 rounded-lg bg-red-600/80 hover:bg-red-700 cursor-pointer"
                  title="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div
              className="flex-1 flex items-center justify-center overflow-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <img
                src={idCardImg}
                alt="صورة البطاقة الشخصية (الوجه الأمامي)"
                style={{ transform: `scale(${idCardZoom})` }}
                className="max-h-[82vh] max-w-[92vw] object-contain rounded-xl transition-transform duration-150"
              />
            </div>
          </div>
        );
      })()}

      {/* Fullscreen Lightbox for Medical Questionnaire Images */}
      {(canViewPii || canViewMedical) && lightboxImage && (
        <div
          className="fixed inset-0 z-[70] bg-black/95 backdrop-blur-md flex flex-col p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="flex items-center justify-between text-white pb-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-sm font-bold">{lightboxImage.title}</div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setLightboxZoom((z) => Math.max(1, z - 0.25))}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                title="تصغير"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxZoom((z) => Math.min(3, z + 0.25))}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                title="تكبير"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-2 rounded-lg bg-red-600/80 hover:bg-red-700 cursor-pointer"
                title="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div
            className="flex-1 flex items-center justify-center overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxImage.src}
              alt={lightboxImage.title}
              style={{ transform: `scale(${lightboxZoom})` }}
              className="max-h-[82vh] max-w-[92vw] object-contain rounded-xl transition-transform duration-150"
            />
          </div>
        </div>
      )}
    </div>
  );
}
