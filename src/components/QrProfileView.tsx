import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Camera,
  ClipboardCheck,
  CreditCard,
  Eye,
  FileText,
  GraduationCap,
  HardHat,
  Info,
  Maximize2,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  STATUS_LABELS,
  STATUS_LABELS_EN,
  type HseRecord,
  type PublicCard,
  type Worker,
} from '../types';
import {
  findCachedMigratedAssetByCode,
  findCachedWorkerByAnyId,
  isLikelyAssetQrCode,
  loadPublicQrAssetByCode,
  loadPublicQrProfile,
  loadWorker360FromMigrated,
  loadWorkerPrivateDetails,
  workerToPublicCard,
} from '../lib/hseService';
import type {
  SafetyPermitCardData,
  Worker360MigratedResult,
  Worker360UnifiedItem,
} from '../lib/v3MigratedAdapter';
import { isRecordOwnedByWorker } from '../lib/worker360';
import {
  buildQrUrl,
  extractQrLookupToken,
  formatTimestamp,
  readLocalWorkerIdCardFront,
  resolveWorkerQrId,
} from '../lib/validation';
import { WorkerPhoto } from './WorkerPhoto';
import { BadgeBackCard, BadgeCard, BadgeDownloadButton } from './BadgeCard';
import { RmedLogo } from './RmedLogo';
import { usePermissions } from '../lib/permissionsService';
import {
  isQuotaError,
  QUOTA_EXCEEDED_MESSAGE_AR,
  QuotaExceededError,
} from '../lib/readOptimizer';
import { NewKairoBackdrop } from './NewKairoBackdrop';
import { QrScannerModal } from './QrScannerModal';

interface QrProfileViewProps {
  code: string;
  isAdmin: boolean;
  qrBaseUrl: string;
  companyLabel?: string;
  initialWorker?: Worker | null;
  onSearchCode: (newCode: string) => void;
  onBackHome: () => void;
}

export function QrProfileView({
  code,
  isAdmin,
  qrBaseUrl,
  companyLabel = 'RMED HSE MANAGEMENT',
  initialWorker = null,
  onSearchCode,
  onBackHome,
}: QrProfileViewProps) {
  const perms = usePermissions();
  const [loading, setLoading] = useState(true);
  const [card, setCard] = useState<PublicCard | null>(null);
  const [assetPermit, setAssetPermit] = useState<SafetyPermitCardData | null>(null);
  const [privateWorker, setPrivateWorker] = useState<Worker | null>(null);
  const [records, setRecords] = useState<HseRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isQuotaErr, setIsQuotaErr] = useState(false);
  const [searchInput, setSearchInput] = useState(code);
  const [showBadgePreview, setShowBadgePreview] = useState(false);
  const [unified360, setUnified360] = useState<Worker360MigratedResult | null>(null);
  const [loading360, setLoading360] = useState(false);
  const [idCardLightboxOpen, setIdCardLightboxOpen] = useState(false);
  const [idCardZoom, setIdCardZoom] = useState(1);
  const [scannerOpen, setScannerOpen] = useState(false);
  const lastLoadedTokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (!idCardLightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIdCardLightboxOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [idCardLightboxOpen]);

  const loadUnified360 = useCallback(async (workerObj: Worker, forceRefresh = false) => {
    setLoading360(true);
    try {
      const res = await loadWorker360FromMigrated(workerObj, {
        includeClinic: isAdmin,
        forceRefresh,
      });
      setUnified360(res);
    } catch {
      // Non-blocking: keep existing records visible
    } finally {
      setLoading360(false);
    }
  }, [isAdmin]);

  const loadData = useCallback(async (forceRefresh = false) => {
    setError(null);
    setIsQuotaErr(false);
    setAssetPermit(null);
    const lookupToken = extractQrLookupToken(code) || code;

    // Step 1 (0 Reads): instant display from passed in-memory worker or 6-hour local cache
    if (!forceRefresh) {
      if (isLikelyAssetQrCode(lookupToken)) {
        const cachedAsset = findCachedMigratedAssetByCode(lookupToken);
        if (cachedAsset) {
          setCard(null);
          setAssetPermit(cachedAsset.permitCard);
          setPrivateWorker(null);
          setRecords([]);
          setLoading(false);
          return;
        }
      }
      const seed = initialWorker || findCachedWorkerByAnyId(lookupToken);
      if (seed) {
        setCard(workerToPublicCard(seed));
        setPrivateWorker(isAdmin ? seed : null);
        setRecords([]);
        setLoading(false);
        // Only run multi-collection 360 aggregation for authenticated Admins (0 extra reads for guests!)
        if (isAdmin) {
          void loadUnified360(seed, false);
        }
        return;
      }
      const cachedAssetFallback = findCachedMigratedAssetByCode(lookupToken);
      if (cachedAssetFallback) {
        setCard(null);
        setAssetPermit(cachedAssetFallback.permitCard);
        setPrivateWorker(null);
        setRecords([]);
        setLoading(false);
        return;
      }
    }

    setLoading(true);
    setPrivateWorker(null);
    try {
      // Direct single-doc asset lookup when prefix matches VE- / HE- / LE-
      if (isLikelyAssetQrCode(lookupToken)) {
        const assetRes = await loadPublicQrAssetByCode(lookupToken, forceRefresh);
        if (assetRes) {
          setCard(null);
          setAssetPermit(assetRes.permitCard);
          setRecords([]);
          return;
        }
      }

      const result = await loadPublicQrProfile(
        lookupToken,
        forceRefresh,
        forceRefresh ? null : initialWorker,
        { guestMode: !isAdmin },
      );
      if (!result.card) {
        const fallbackAsset = await loadPublicQrAssetByCode(lookupToken, forceRefresh).catch(() => null);
        if (fallbackAsset) {
          setCard(null);
          setAssetPermit(fallbackAsset.permitCard);
          setRecords([]);
          return;
        }
      }
      setCard(result.card);
      setRecords(isAdmin ? result.records : []);
      let resolvedWorker: Worker | null = result.worker || null;
      if (result.worker && isAdmin) {
        setPrivateWorker(result.worker);
      } else if (result.card && isAdmin) {
        const priv = await loadWorkerPrivateDetails(result.card.docId || result.card.code, forceRefresh);
        setPrivateWorker(priv);
        if (priv) resolvedWorker = priv;
      }
      // Strictly Admin-only: never fire multi-collection 360 queries for unauthenticated visitors
      if (isAdmin) {
        if (resolvedWorker) {
          void loadUnified360(resolvedWorker, forceRefresh);
        } else if (result.card) {
          void loadUnified360(
            {
              docId: result.card.docId,
              code: result.card.code,
              name: result.card.name,
              nameEn: result.card.nameEn,
              job: result.card.job,
              company: result.card.company,
              hireDate: result.card.hireDate,
              status: result.card.status,
              isRehab: result.card.isRehab,
              photoUrl: result.card.photoUrl,
              trainingCount: result.card.trainingCount,
              incidentCount: result.card.incidentCount,
              ppeCount: result.card.ppeCount,
              createdBy: '',
            },
            forceRefresh,
          );
        }
      }
    } catch (err) {
      console.error('[QR LOAD ERROR]', err);
      const quotaHit =
        err instanceof QuotaExceededError ||
        (typeof err === 'object' && err !== null && 'isQuotaExceeded' in err) ||
        isQuotaError(err);
      if (quotaHit) {
        setIsQuotaErr(true);
        setError(QUOTA_EXCEEDED_MESSAGE_AR);
      } else {
        setIsQuotaErr(false);
        const errObj = err as { code?: string; message?: string } | null;
        let rawCode = typeof errObj?.code === 'string' ? errObj.code : '';
        let rawMsg = err instanceof Error ? err.message : String(err || '');
        if (rawMsg.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(rawMsg) as { error?: string; code?: string };
            if (parsed?.error) rawMsg = parsed.error;
            if (!rawCode && parsed?.code) rawCode = parsed.code;
          } catch {
            // Keep rawMsg
          }
        }
        const combined = `${rawCode} ${rawMsg}`.toLowerCase();
        if (combined.includes('permission-denied') || combined.includes('missing or insufficient permissions')) {
          setError(`تم رفض الصلاحية لقراءة بيانات العامل (permission-denied).`);
        } else if (combined.includes('not-found') || combined.includes('no document to update')) {
          setError(`المستند غير موجود في قاعدة البيانات (not-found).`);
        } else if (combined.includes('resource-exhausted') || combined.includes('quota')) {
          setIsQuotaErr(true);
          setError(`${QUOTA_EXCEEDED_MESSAGE_AR} (Quota exceeded)`);
        } else if (combined.includes('unavailable') || combined.includes('offline') || combined.includes('network')) {
          setError(`تعذّر الاتصال بالشبكة (network/unavailable): ${rawMsg}`);
        } else {
          const shortDetail = (rawCode ? `${rawCode}: ` : '') + (rawMsg || 'خطأ غير معروف').slice(0, 180);
          setError(`حدث خطأ أثناء تحميل ملف العامل (${shortDetail})`);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [code, isAdmin, initialWorker, loadUnified360]);

  useEffect(() => {
    setSearchInput(code);
    const key = `${extractQrLookupToken(code) || code}|${isAdmin ? 'A' : 'P'}`;
    if (lastLoadedTokenRef.current === key) return;
    lastLoadedTokenRef.current = key;
    void loadData(false);
  }, [code, isAdmin, loadData]);

  // Zero live onSnapshot listeners: QR profile uses 6-hour cached reads.

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const token = extractQrLookupToken(searchInput);
    if (!token) return;
    onSearchCode(token);
  };

  const ownershipTarget = privateWorker || card;

  const isOwned360Item = (item: Worker360UnifiedItem): boolean =>
    Boolean(ownershipTarget && item.ownerRef && isRecordOwnedByWorker(item.ownerRef, ownershipTarget));

  const isOwnedHseRecord = (r: HseRecord): boolean =>
    Boolean(
      ownershipTarget &&
        isRecordOwnedByWorker(
          {
            workerCode: r.workerCode,
            workerId: r.workerId,
            nationalId: r.nationalId,
            workerName: r.workerName,
          },
          ownershipTarget,
        ),
    );

  const localSyncedTrainings: HseRecord[] = (() => {
    if (!ownershipTarget?.code || typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem('rmed_worker_training_links_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (r): r is HseRecord =>
          Boolean(r) &&
          typeof r === 'object' &&
          r.kind === 'training' &&
          isOwnedHseRecord(r),
      );
    } catch {
      return [];
    }
  })();

  const trainings = (() => {
    const map = new Map<string, { id: string; title: string; subtitle?: string; location?: string; date?: string; notes?: string; isNameFallback?: boolean }>();
    for (const r of records) {
      if (r.kind === 'training' && isOwnedHseRecord(r)) map.set(r.id, r);
    }
    for (const r of localSyncedTrainings) {
      map.set(r.id, r);
    }
    for (const item of [...(unified360?.bySection.induction || []), ...(unified360?.bySection.training || [])]) {
      if (!isOwned360Item(item)) continue;
      map.set(item.id, {
        id: item.id,
        title: item.title,
        subtitle: item.sectionLabelAr,
        location: item.location,
        date: item.date,
        notes: item.detail,
        isNameFallback: item.match.matchType === 'NAME_FALLBACK',
      });
    }
    return Array.from(map.values()).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  })();

  const incidents = (() => {
    const map = new Map<string, { id: string; title: string; subtitle?: string; location?: string; date?: string; notes?: string; isNameFallback?: boolean }>();
    for (const r of records) {
      if (r.kind === 'incident' && isOwnedHseRecord(r)) map.set(r.id, r);
    }
    for (const item of [...(unified360?.bySection.violations || []), ...(unified360?.bySection.incidents || [])]) {
      if (!isOwned360Item(item)) continue;
      map.set(item.id, {
        id: item.id,
        title: item.title,
        subtitle: item.sectionLabelAr,
        location: item.location,
        date: item.date,
        notes: item.detail,
        isNameFallback: item.match.matchType === 'NAME_FALLBACK',
      });
    }
    return Array.from(map.values()).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  })();

  const observations: Worker360UnifiedItem[] = (unified360?.bySection.observations || []).filter(isOwned360Item);
  const permits360: Worker360UnifiedItem[] = (unified360?.bySection.permits || []).filter(isOwned360Item);
  const clinic360: Worker360UnifiedItem[] = isAdmin
    ? (unified360?.bySection.clinic || []).filter(isOwned360Item)
    : [];

  const ppes = (() => {
    const map = new Map<string, { id: string; title: string; quantity: number; location?: string; date?: string; notes?: string; isNameFallback?: boolean }>();
    for (const r of records) {
      if (r.kind === 'ppe' && isOwnedHseRecord(r)) map.set(r.id, r);
    }
    for (const item of unified360?.bySection.ppe || []) {
      if (!isOwned360Item(item)) continue;
      map.set(item.id, {
        id: item.id,
        title: item.title,
        quantity: item.quantity,
        location: item.location,
        date: item.date,
        notes: item.detail,
        isNameFallback: item.match.matchType === 'NAME_FALLBACK',
      });
    }
    return Array.from(map.values()).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  })();

  const badgeWorker = privateWorker || card;
  const liveQrOrigin =
    (typeof window !== 'undefined' && window.location?.origin) || qrBaseUrl;
  const qrUrl = badgeWorker ? buildQrUrl(liveQrOrigin, resolveWorkerQrId(badgeWorker)) : '';

  return (
    <div className="rmed-glass-theme relative isolate min-h-screen text-white print:bg-white print:text-slate-900">
      <NewKairoBackdrop variant="dashboard" />

      <div className="max-w-3xl mx-auto px-4 py-6 pb-16 space-y-5 print:p-0">
        {/* Compact navigation bar */}
        <div className="no-print flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold text-white bg-slate-900/60 hover:bg-slate-900/80 backdrop-blur-md border border-white/20 rounded-lg cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            {isAdmin ? 'العودة إلى لوحة الإدارة' : 'الصفحة الرئيسية'}
          </button>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {perms.canSearchQr && (
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#0f223d] bg-[#f5d878] hover:bg-[#e8c65c] rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5" />
                مسح QR
              </button>
            )}
            {card && badgeWorker && (
              <>
                <BadgeDownloadButton
                  worker={badgeWorker}
                  qrBaseUrl={liveQrOrigin}
                  companyLabel={companyLabel}
                  align="left"
                />
                <button
                  type="button"
                  onClick={() => void loadData(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading360 ? 'animate-spin' : ''}`} />
                  تحديث
                </button>
                <button
                  type="button"
                  onClick={() => setShowBadgePreview((p) => !p)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0f2a4d] bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {showBadgePreview ? 'إخفاء الكارنيه' : 'عرض الكارنيه'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Header Banner */}
        <div className="no-print bg-slate-900/55 backdrop-blur-md border border-white/20 shadow-xl text-white rounded-2xl px-6 py-5 text-center">
          <div className="flex justify-center mb-1.5">
            <RmedLogo variant="dark" size="lg" />
          </div>
          <div className="text-[11px] tracking-widest text-slate-200 uppercase mt-0.5">
            {companyLabel}
          </div>
          <div className="text-xs text-[#f5ecd0] mt-2">
            {assetPermit
              ? 'بطاقة تصريح سلامة إلكترونية مرتبطة بكود الـ QR — للعرض والتحقق فقط (Read-Only)'
              : isAdmin
                ? 'ملف العامل الإلكتروني المرتبط بكود الـ QR — للعرض والتجميع التلقائي فقط (Read-Only)'
                : 'بطاقة تحقق إلكترونية مرتبطة بكود الـ QR — للعرض فقط (Read-Only)'}
          </div>
        </div>

        {loading && (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
            <div className="text-sm font-semibold text-slate-700">جاري تحميل ملف العامل...</div>
            <div className="text-xs text-slate-500 font-mono" dir="ltr">
              {code}
            </div>
          </div>
        )}

        {!loading && error && (
          <div
            className={`rounded-xl p-6 text-center space-y-2 border ${
              isQuotaErr
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <h1 className={`text-lg font-extrabold ${isQuotaErr ? 'text-amber-900' : 'text-red-800'}`}>
              {isQuotaErr ? 'حصة القراءة اليومية مستنفدة مؤقتاً' : 'تعذّر تحميل ملف العامل'}
            </h1>
            <p className="text-sm font-semibold">{error}</p>
            <p className="text-xs opacity-80">
              {isQuotaErr
                ? 'هذا لا يعني أن العامل غير موجود — الملفات المفتوحة مسبقاً تظل متاحة من الكاش المحلي.'
                : 'تأكد من الاتصال بالإنترنت ثم حاول مرة أخرى.'}
            </p>
            <button
              type="button"
              onClick={() => {
                lastLoadedTokenRef.current = null;
                void loadData(true);
              }}
              className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#0f2a4d] text-white rounded-lg hover:bg-[#0a1f3a] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              إعادة المحاولة
            </button>
          </div>
        )}

        {!loading && !error && !card && !assetPermit && (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
            <h1 className="text-xl font-bold text-red-800">البطاقة غير موجودة</h1>
            <p className="text-sm text-slate-600">
              لم يتم العثور على بطاقة عامل أو معدة بهذا الكود (<span className="font-mono font-semibold" dir="ltr">{code}</span>).
              تأكد من كتابة الكود بشكل صحيح أو أعد مسح الـ QR.
            </p>
            {perms.canSearchQr && (
              <div className="max-w-md mx-auto space-y-2.5">
                <form onSubmit={handleSearchSubmit} className="flex gap-2">
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="مثال: RM-9751 أو VE-2026-003"
                    dir="ltr"
                    className="flex-1 px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#0f2a4d] text-white text-sm font-bold rounded-lg hover:bg-[#0a1f3a] cursor-pointer"
                  >
                    <Search className="w-4 h-4" />
                    بحث
                  </button>
                </form>
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-[#0f223d] bg-[#f5d878] hover:bg-[#e8c65c] border border-[#d4af37] rounded-lg cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  مسح كود QR بالكاميرا أو الصورة
                </button>
              </div>
            )}
          </div>
        )}

        {/* Public Read-Only Vehicle / Heavy Equipment / Lifting Equipment Permit Card */}
        {!loading && assetPermit && (
          <div className="space-y-4">
            <div className="no-print bg-slate-900/60 backdrop-blur-md border border-white/20 rounded-xl px-4 py-3 text-xs text-slate-100 flex items-start gap-2.5">
              <Info className="w-4 h-4 text-[#f5d878] shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <span className="font-extrabold text-[#f5d878]">تصريح سلامة للعرض فقط (Read-Only): </span>
                تحقق سريع من بيانات المركبة / المعدة الأساسية وحالة التوعية والسريان (البيانات الحساسة مخفية عن الزوار).
              </div>
            </div>

            <div className="bg-white text-[#0F2544] rounded-2xl overflow-hidden shadow-xl border border-slate-200" dir="ltr">
              <div className="bg-[#0F2544] px-5 py-4 flex items-center justify-between gap-3 border-b-4 border-[#EAB308]">
                <div className="min-w-0">
                  <div className="text-[11px] font-black tracking-wider text-[#FACC15] uppercase">
                    {assetPermit.headerTitle}
                  </div>
                  <div className="text-sm font-bold text-white mt-0.5 truncate" dir="rtl">
                    {assetPermit.contractor || 'NEWKAIRO Project'}
                  </div>
                </div>
                <RmedLogo variant="dark" size="sm" />
              </div>

              <div className="p-5 grid grid-cols-1 sm:grid-cols-12 gap-5 items-center">
                <div className="sm:col-span-4 flex flex-col items-center text-center gap-2">
                  <span className="px-2.5 py-0.5 rounded bg-[#0F2544] text-[#FACC15] font-mono text-[11px] font-bold">
                    CODE: {assetPermit.code}
                  </span>
                  <WorkerPhoto
                    src={assetPermit.personPhoto}
                    alt={assetPermit.personName}
                    className="w-24 h-28 rounded-xl border-2 border-[#EAB308]"
                  />
                  <div className="font-extrabold text-sm text-[#0F2544]" dir="rtl">
                    {assetPermit.personName}
                  </div>
                  <span className="px-2.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-xs font-bold text-[#0F2544]" dir="rtl">
                    {assetPermit.equipmentType}
                  </span>
                </div>

                <div className="sm:col-span-5 space-y-3 text-right" dir="rtl">
                  <div className="rounded-xl border-2 border-[#0F2544] bg-slate-50 px-4 py-2.5 text-center">
                    <div className="text-[10px] font-bold text-slate-500">{assetPermit.plateOrAssetLabel}</div>
                    <div className="text-lg font-black font-mono text-[#0F2544] mt-0.5" dir="ltr">
                      {assetPermit.plateOrAssetCode || assetPermit.code}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                    <div className="text-[10px] font-bold text-slate-500">الشركة / المقاول</div>
                    <div className="text-xs font-bold text-[#0F2544] mt-0.5">{assetPermit.contractor || '—'}</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-bold text-slate-500">محاضرة التوعية</div>
                      <div className="text-xs font-mono font-bold text-[#0F2544]" dir="ltr">
                        {assetPermit.inductionDate || '—'}
                      </div>
                    </div>
                    {assetPermit.inductionAttended ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-extrabold">
                        تم الحضور / ATTENDED
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-extrabold">
                        غير مسجلة
                      </span>
                    )}
                  </div>
                </div>

                <div className="sm:col-span-3 flex flex-col items-center gap-2">
                  <div className="p-2 bg-white border border-slate-200 rounded-xl shadow-xs">
                    <QRCodeSVG value={assetPermit.qrUrl} size={96} level="M" fgColor="#0F2544" />
                  </div>
                  <div className="font-mono text-[11px] font-bold text-[#0F2544]">{assetPermit.code}</div>
                </div>
              </div>

              <div className="bg-[#FACC15] text-[#0F2544] px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold">
                <span>RMED HSE • READ-ONLY VERIFICATION</span>
                <span className={`px-2.5 py-0.5 rounded ${assetPermit.approved ? 'bg-emerald-700 text-white' : 'bg-red-700 text-white'}`}>
                  {assetPermit.statusLabelAr} / {assetPermit.statusLabelEn}
                </span>
              </div>
            </div>
          </div>
        )}

        {!loading && card && (
          <>
            {showBadgePreview && badgeWorker && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col items-center gap-4">
                <div className="print-grid-single flex flex-col items-center gap-3 w-full overflow-x-auto print:overflow-visible">
                  <BadgeCard
                    worker={badgeWorker}
                    qrBaseUrl={liveQrOrigin}
                    companyLabel={companyLabel}
                  />
                  <BadgeBackCard companyLabel={companyLabel} />
                </div>
                <div className="no-print flex flex-wrap items-center justify-center gap-2">
                  <BadgeDownloadButton
                    worker={badgeWorker}
                    qrBaseUrl={liveQrOrigin}
                    companyLabel={companyLabel}
                    align="right"
                  />
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة المتصفح
                  </button>
                </div>
              </div>
            )}

            {/* Read-Only Auto-Aggregation Notice */}
            <div className="no-print bg-slate-900/60 backdrop-blur-md border border-white/20 rounded-xl px-4 py-3 text-xs text-slate-100 flex items-start gap-2.5">
              <Info className="w-4 h-4 text-[#f5d878] shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <span className="font-extrabold text-[#f5d878]">ملف للعرض فقط (Read-Only): </span>
                {isAdmin
                  ? 'جميع بيانات هذا الملف تُجمع تلقائياً من الأقسام الأخرى (المخالفات، الملاحظات، الحوادث، التدريب، التوعية الأولية، التصاريح، المخزن/PPE، العيادة)، وأي إضافة أو تعديل يتم من القسم المختص فقط.'
                  : 'بطاقة تحقق عامة تعرض البيانات الأساسية وحالة السريان فقط دون تسجيل دخول. البيانات الشخصية والطبية والسجلات مخفية عن الزوار.'}
              </div>
            </div>

            {/* Main Identity Card */}
            <div className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row gap-5 items-start">
                <WorkerPhoto
                  src={card.photoUrl}
                  alt={card.name}
                  className="w-28 h-32 rounded-lg border-2 border-[#d4af37]"
                />

                <div className="flex-1 min-w-0 space-y-1.5">
                  <h1 className="text-2xl font-bold text-[#0f2a4d] leading-tight">
                    {card.name}
                  </h1>
                  {card.nameEn && (
                    <p className="text-sm text-slate-500 uppercase" dir="ltr">
                      {card.nameEn}
                    </p>
                  )}
                  <div className="text-sm font-bold text-[#8a6d00] pt-1">
                    {card.job}
                  </div>
                  <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2 pt-1">
                    <span className={card.status === 'Active' ? 'text-emerald-700 font-bold' : 'text-red-700 font-bold'}>
                      {STATUS_LABELS[card.status]} ({STATUS_LABELS_EN[card.status]})
                    </span>
                    {card.isRehab && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="text-amber-800 font-bold">إعادة تأهيل (Rehabilitation)</span>
                      </>
                    )}
                    <span className="text-slate-300">·</span>
                    <span className="font-mono tabular-nums" dir="ltr">{card.code}</span>
                  </div>
                </div>

                <div className="hidden sm:flex flex-col items-center shrink-0 p-2 bg-slate-50 border border-slate-200 rounded-lg">
                  <QRCodeSVG value={qrUrl} size={78} level="M" fgColor="#0f2a4d" />
                  <span className="text-[10px] text-slate-500 font-mono mt-1" dir="ltr">
                    {card.code}
                  </span>
                </div>
              </div>

              {card.isRehab && (
                <div className="px-4 py-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs sm:text-sm font-bold flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 text-amber-700" />
                  <span>تنبيه سلامة: هذا العامل مسجّل في برنامج إعادة التوعية / إعادة التأهيل (Re-induction Required).</span>
                </div>
              )}

              {/* Public-safe summary fields */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4 pt-4 border-t border-slate-200 text-sm">
                <div>
                  <div className="text-xs text-slate-500">كود العامل</div>
                  <div className="font-bold font-mono tabular-nums text-slate-900 mt-0.5" dir="ltr">
                    {card.code}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">الشركة</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {card.company || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">تاريخ المباشرة</div>
                  <div className="font-semibold font-mono tabular-nums text-slate-900 mt-0.5" dir="ltr">
                    {card.hireDate || '—'}
                  </div>
                </div>
              </div>

              {/* Admin-only PII fields */}
              {isAdmin && privateWorker && (
                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <div className="text-xs font-bold text-[#0f2a4d]">
                    بيانات خاصة بالمشرفين (غير مرئية للعامة عند مسح QR)
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4 text-sm">
                    <div>
                      <div className="text-xs text-slate-500">الرقم القومي</div>
                      <div className="font-semibold font-mono tabular-nums text-slate-900 mt-0.5" dir="ltr">
                        {privateWorker.nationalId || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">تاريخ الميلاد</div>
                      <div className="font-semibold font-mono tabular-nums text-slate-900 mt-0.5" dir="ltr">
                        {privateWorker.birthDate || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">العمر</div>
                      <div className="font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                        {privateWorker.age ? `${privateWorker.age} سنة` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">المحافظة</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {privateWorker.governorate || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">النوع</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {privateWorker.gender || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">التليفون</div>
                      <div className="font-semibold font-mono tabular-nums text-slate-900 mt-0.5" dir="ltr">
                        {privateWorker.phone || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">رقم الطوارئ</div>
                      <div className="font-semibold font-mono tabular-nums text-slate-900 mt-0.5" dir="ltr">
                        {privateWorker.emergency || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">صلة القرابة</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {privateWorker.kin || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">الحالة الطبية</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {privateWorker.health || '—'}
                      </div>
                    </div>
                  </div>
                  {privateWorker.notes && (
                    <div className="text-sm text-slate-700 pt-2">
                      <span className="text-xs text-slate-500 block">ملاحظات</span>
                      {privateWorker.notes}
                    </div>
                  )}
                </div>
              )}

              {/* Admin-only National ID Card (Front Image) — NEVER exposed on public QR */}
              {isAdmin && card && (() => {
                const idCardImg =
                  privateWorker?.idCardFrontImage || readLocalWorkerIdCardFront(card.code);
                if (!idCardImg) return null;
                return (
                  <div className="mt-4 bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 text-white space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-extrabold text-white">
                        <CreditCard className="w-4 h-4 text-[#f97316]" />
                        <span>صورة البطاقة الشخصية (الوجه الأمامي)</span>
                      </div>
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-bold">
                        <ShieldCheck className="w-3 h-3" />
                        محمية في QR العام — للمشرفين فقط
                      </span>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                      <img
                        src={idCardImg}
                        alt="صورة البطاقة الشخصية (الوجه الأمامي)"
                        onClick={() => {
                          setIdCardZoom(1);
                          setIdCardLightboxOpen(true);
                        }}
                        className="w-full sm:w-56 aspect-[1.58/1] rounded-xl object-cover border border-white/25 cursor-zoom-in shadow-md"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setIdCardZoom(1);
                          setIdCardLightboxOpen(true);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-[#f97316] hover:bg-[#ea580c] text-white cursor-pointer transition-colors shrink-0"
                      >
                        <Maximize2 className="w-4 h-4" />
                        عرض بملء الشاشة
                      </button>
                    </div>
                  </div>
                );
              })()}

              <div className="text-[11px] text-slate-500 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <span>آخر تحديث: {formatTimestamp(card.updatedAt, true)}</span>
                <span>{isAdmin ? 'عرض إشرافي كامل (Read-Only — التعديل من الأقسام المختصة)' : 'بطاقة تحقق عامة محمية — البيانات الحساسة مخفية عن الزوار'}</span>
              </div>
            </div>

            {/* Admin-Only Detailed Sections (Hidden from unauthenticated visitors to protect privacy & quota) */}
            {isAdmin && (
            <>
            {/* Trainings & Induction Section (Read-Only Auto-Aggregated) */}
            <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h2 className="text-base font-bold text-[#0f2a4d] flex items-center gap-2">
                  <GraduationCap className="w-5 h-5" />
                  التدريبات والتوعية الأولية
                  <span className="text-xs font-mono text-slate-500 tabular-nums">({trainings.length})</span>
                </h2>
                <span className="text-[10.5px] font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-md">
                  تجميع تلقائي · عرض فقط
                </span>
              </div>

              {trainings.length === 0 ? (
                <p className="text-sm text-slate-500 py-4 text-center">لا يوجد تدريبات مسجلة</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {trainings.map((item) => {
                    const subtitleText = item.subtitle || '';
                    const isPassed = subtitleText.includes('اجتاز') && !subtitleText.includes('لم يجتز');
                    const isFailed = subtitleText.includes('لم يجتز');
                    const isPending = subtitleText.includes('قيد التقييم');
                    const hasPassBadge = isPassed || isFailed || isPending;
                    return (
                      <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="text-sm font-bold text-slate-900">{item.title}</div>
                          <div className="flex items-center gap-1.5">
                            {item.isNameFallback && (
                              <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-50 text-amber-800 border border-amber-200">
                                تطابق بالاسم
                              </span>
                            )}
                            {hasPassBadge && (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 text-[10px] font-bold rounded-full border ${
                                  isPassed
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : isFailed
                                      ? 'bg-red-50 text-red-700 border-red-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {isPassed ? 'اجتاز' : isFailed ? 'لم يجتز' : 'قيد التقييم'}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-2">
                          <span className="font-mono tabular-nums" dir="ltr">{item.date || '—'}</span>
                          {item.subtitle && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{item.subtitle}</span>
                            </>
                          )}
                          {item.location && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{item.location}</span>
                            </>
                          )}
                        </div>
                        {item.notes && <p className="text-xs text-slate-600 mt-1">{item.notes}</p>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Incidents / Violations Section (Read-Only Auto-Aggregated) */}
            <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h2 className="text-base font-bold text-[#0f2a4d] flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5" />
                  الحوادث / الإصابات / المخالفات
                  <span className="text-xs font-mono text-slate-500 tabular-nums">({incidents.length})</span>
                </h2>
                <span className="text-[10.5px] font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-md">
                  تجميع تلقائي · عرض فقط
                </span>
              </div>

              {incidents.length === 0 ? (
                <p className="text-sm text-emerald-700 font-medium py-4 text-center">
                  لا يوجد حوادث أو مخالفات — سجل نظيف
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {incidents.map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="text-sm font-bold text-slate-900">{item.title}</div>
                        {item.isNameFallback && (
                          <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-50 text-amber-800 border border-amber-200">
                            تطابق بالاسم
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-2">
                        <span className="font-mono tabular-nums" dir="ltr">{item.date || '—'}</span>
                        {item.subtitle && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.subtitle}</span>
                          </>
                        )}
                        {item.location && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.location}</span>
                          </>
                        )}
                      </div>
                      {item.notes && <p className="text-xs text-slate-600 mt-1">{item.notes}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Safety Observations Section (Read-Only) */}
            {observations.length > 0 && (
              <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h2 className="text-base font-bold text-[#0f2a4d] flex items-center gap-2">
                    <Eye className="w-5 h-5" />
                    ملاحظات السلامة
                    <span className="text-xs font-mono text-slate-500 tabular-nums">({observations.length})</span>
                  </h2>
                  <span className="text-[10.5px] font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-md">
                    تجميع تلقائي · عرض فقط
                  </span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {observations.map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="text-sm font-bold text-slate-900">{item.title}</div>
                      <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-2">
                        <span className="font-mono tabular-nums" dir="ltr">{item.date || '—'}</span>
                        {item.location && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.location}</span>
                          </>
                        )}
                      </div>
                      {item.detail && <p className="text-xs text-slate-600 mt-1">{item.detail}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Work Permits Section (Read-Only) */}
            {permits360.length > 0 && (
              <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h2 className="text-base font-bold text-[#0f2a4d] flex items-center gap-2">
                    <ClipboardCheck className="w-5 h-5" />
                    تصاريح العمل المرتبطة
                    <span className="text-xs font-mono text-slate-500 tabular-nums">({permits360.length})</span>
                  </h2>
                  <span className="text-[10.5px] font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-md">
                    تجميع تلقائي · عرض فقط
                  </span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {permits360.map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="text-sm font-bold text-slate-900">{item.title}</div>
                      <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-2">
                        <span className="font-mono tabular-nums" dir="ltr">{item.date || '—'}</span>
                        {item.location && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.location}</span>
                          </>
                        )}
                      </div>
                      {item.detail && <p className="text-xs text-slate-600 mt-1">{item.detail}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* PPE Section (Read-Only Auto-Aggregated) */}
            <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h2 className="text-base font-bold text-[#0f2a4d] flex items-center gap-2">
                  <HardHat className="w-5 h-5" />
                  مهمات الوقاية PPE من المخزن
                  <span className="text-xs font-mono text-slate-500 tabular-nums">({ppes.length})</span>
                </h2>
                <span className="text-[10.5px] font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-md">
                  تجميع تلقائي · عرض فقط
                </span>
              </div>

              {ppes.length === 0 ? (
                <p className="text-sm text-slate-500 py-4 text-center">لا يوجد PPE مسجل من المخزن</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {ppes.map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="text-sm font-bold text-slate-900">{item.title}</div>
                      <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-2">
                        <span className="font-mono tabular-nums">الكمية: {item.quantity}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums" dir="ltr">{item.date || '—'}</span>
                        {item.location && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.location}</span>
                          </>
                        )}
                      </div>
                      {item.notes && <p className="text-xs text-slate-600 mt-1">{item.notes}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Admin-Only Clinic Section (Read-Only) */}
            {isAdmin && clinic360.length > 0 && (
              <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h2 className="text-base font-bold text-[#0f2a4d] flex items-center gap-2">
                    <Stethoscope className="w-5 h-5" />
                    العيادة والإسعافات (للمشرفين فقط)
                    <span className="text-xs font-mono text-slate-500 tabular-nums">({clinic360.length})</span>
                  </h2>
                  <span className="text-[10.5px] font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-md">
                    تجميع تلقائي · عرض فقط
                  </span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {clinic360.map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="text-sm font-bold text-slate-900">{item.title}</div>
                      <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-2">
                        <span className="font-mono tabular-nums" dir="ltr">{item.date || '—'}</span>
                        {item.location && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{item.location}</span>
                          </>
                        )}
                      </div>
                      {item.detail && <p className="text-xs text-slate-600 mt-1">{item.detail}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Other Linked Records */}
            {unified360 && unified360.bySection.others.length > 0 && (
              <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h2 className="text-base font-bold text-[#0f2a4d] flex items-center gap-2">
                    <FileText className="w-5 h-5" />
                    سجلات ومرفقات أخرى مرتبطة
                    <span className="text-xs font-mono text-slate-500 tabular-nums">({unified360.bySection.others.length})</span>
                  </h2>
                </div>
                <ul className="divide-y divide-slate-100">
                  {unified360.bySection.others.map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="text-sm font-bold text-slate-900">{item.title}</div>
                      <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-2">
                        <span>{item.sectionLabelAr}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums" dir="ltr">{item.date || '—'}</span>
                      </div>
                      {item.detail && <p className="text-xs text-slate-600 mt-1">{item.detail}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
          </>
        )}

        <p className="no-print text-center text-xs text-slate-500 pt-2">
          RMED • HSE Management System
        </p>
      </div>

      {/* Fullscreen Lightbox for Admin-Only National ID Card Image */}
      {isAdmin && idCardLightboxOpen && card && (() => {
        const idCardImg =
          privateWorker?.idCardFrontImage || readLocalWorkerIdCardFront(card.code);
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
                صورة البطاقة الشخصية (الوجه الأمامي) — {card.name} ({card.code})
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
      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={(token) => {
          lastLoadedTokenRef.current = null;
          onSearchCode(token);
        }}
      />
    </div>
  );
}
