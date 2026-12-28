import { forwardRef, useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, FileDown, ImageDown, Loader2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { HSE_INSTRUCTIONS_BILINGUAL, type PublicCard, type Worker } from '../types';
import { buildQrUrl, resolveWorkerQrId } from '../lib/validation';
import { downloadWorkerBadgePdf, downloadWorkerBadgePng } from '../lib/badgeExport';
import { WorkerPhoto } from './WorkerPhoto';
import { RmedLogo } from './RmedLogo';

interface BadgeCardProps {
  worker: Worker | PublicCard;
  qrBaseUrl: string;
  companyLabel?: string;
}

function getPrivateField<K extends 'nationalId' | 'phone' | 'emergency' | 'kin' | 'health'>(
  worker: Worker | PublicCard,
  key: K,
): string {
  if (key in worker) {
    const val = (worker as Worker)[key];
    return typeof val === 'string' && val.trim() ? val.trim() : '';
  }
  return '';
}

function isHealthyStatus(health: string): boolean {
  const normalized = health.trim().toLowerCase();
  return normalized === 'سليم' || normalized === 'healthy' || normalized === 'fit' || normalized === 'لائق';
}

export function BadgeCard({
  worker,
  qrBaseUrl,
  companyLabel = 'HSE MANAGEMENT SYSTEM',
}: BadgeCardProps) {
  const liveOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : qrBaseUrl;
  const officialCode = resolveWorkerQrId(worker) || worker.code;
  const qrUrl = buildQrUrl(liveOrigin, officialCode);
  const displayName = worker.nameEn?.trim() || worker.name;
  const phone = getPrivateField(worker, 'phone');
  const nationalId = getPrivateField(worker, 'nationalId');
  const emergency = getPrivateField(worker, 'emergency');
  const relationship = getPrivateField(worker, 'kin');
  const healthRaw = getPrivateField(worker, 'health');
  const healthLabel = healthRaw === 'سليم' ? 'Healthy' : healthRaw || '—';

  const statusPillBg =
    worker.status === 'Active'
      ? worker.isRehab
        ? 'bg-[#c27803]'
        : 'bg-[#1d7f38]'
      : 'bg-[#b91c1c]';
  const statusLabel =
    worker.status === 'Active' && worker.isRehab ? 'Active · Rehab' : worker.status;

  const healthPillBg = !healthRaw
    ? 'bg-slate-600/70'
    : isHealthyStatus(healthRaw)
      ? 'bg-[#1d7f38]'
      : 'bg-[#c27803]';

  const footerTitle = companyLabel.toUpperCase().includes('RMED')
    ? companyLabel.toUpperCase()
    : `RMED • ${companyLabel.toUpperCase()}`;

  return (
    <div
      className="rmed-keep-light badge-print-card w-full max-w-[440px] rounded-xl overflow-hidden border-[1.5px] border-[#e2bc4b] bg-[#0c2342] text-white flex flex-col select-none shadow-md"
      style={{
        backgroundImage: 'linear-gradient(155deg, #102d54 0%, #0a1e39 60%, #08182e 100%)',
      }}
      dir="ltr"
    >
      {/* Top centered RMED header */}
      <div className="px-4 pt-3 pb-2 flex flex-col items-center">
        <div className="bg-white border-[1.5px] border-[#e2bc4b] rounded-lg px-3 py-1 flex items-center justify-center shrink-0 shadow-xs">
          <RmedLogo variant="light" size="badge" />
        </div>
        <div className="text-[9.5px] font-extrabold tracking-[0.2em] text-[#e8c65c] uppercase mt-1.5 text-center">
          {companyLabel || 'HSE MANAGEMENT SYSTEM'}
        </div>
        <div
          className="w-full h-px mt-2"
          style={{
            background:
              'linear-gradient(90deg, rgba(226,188,75,0) 0%, rgba(226,188,75,0.45) 50%, rgba(226,188,75,0) 100%)',
          }}
        />
      </div>

      {/* Main 2-column content: Left Info + Right Photo/QR */}
      <div className="px-3.5 pb-2.5 flex gap-3 items-stretch">
        {/* Left column */}
        <div className="flex-1 min-w-0 flex flex-col gap-2">
          {/* Worker Name */}
          <div
            className="text-[17px] sm:text-[19px] font-extrabold text-[#e8c65c] leading-tight text-right line-clamp-2 min-h-[2.4em] flex items-end justify-end"
            dir="auto"
          >
            {displayName}
          </div>

          {/* Gold Metallic Job Banner */}
          <div
            className="rounded-md px-3 py-1.5 text-center font-extrabold text-[12px] text-[#0a1f3c] truncate shadow-xs"
            style={{
              background: 'linear-gradient(180deg, #f8e08a 0%, #e5be49 60%, #d2a428 100%)',
            }}
            dir="auto"
          >
            {worker.job || '—'}
          </div>

          {/* 3x2 bordered field grid */}
          <div className="grid grid-cols-2 gap-1.5 flex-1">
            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-1.5 py-2 text-center flex flex-col justify-center gap-1">
              <span className="text-[8px] font-bold text-[#e8c65c] leading-tight whitespace-nowrap mb-0.5">
                PHONE
              </span>
              <span className="text-[10px] font-extrabold font-mono tabular-nums text-white leading-tight whitespace-nowrap">
                {phone || '—'}
              </span>
            </div>

            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-1.5 py-2 text-center flex flex-col justify-center gap-1">
              <span className="text-[8px] font-bold text-[#e8c65c] leading-tight whitespace-nowrap mb-0.5">
                START DATE
              </span>
              <span className="text-[10px] font-extrabold font-mono tabular-nums text-white leading-tight whitespace-nowrap">
                {worker.hireDate || '—'}
              </span>
            </div>

            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-1.5 py-2 text-center flex flex-col justify-center gap-1">
              <span className="text-[8px] font-bold text-[#e8c65c] leading-tight whitespace-nowrap mb-0.5">
                NATIONAL ID
              </span>
              <span className="text-[9.5px] font-extrabold font-mono tabular-nums text-white leading-tight whitespace-nowrap">
                {nationalId || '—'}
              </span>
            </div>

            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-1.5 py-2 text-center flex flex-col justify-center gap-1">
              <span className="text-[8px] font-bold text-[#e8c65c] leading-tight whitespace-nowrap mb-0.5">
                EMPLOYEE ID
              </span>
              <span className="text-[10px] font-extrabold font-mono tabular-nums text-white leading-tight whitespace-nowrap">
                {officialCode}
              </span>
            </div>

            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-1.5 py-2 text-center flex flex-col justify-center gap-1">
              <span className="text-[8px] font-bold text-[#e8c65c] leading-tight whitespace-nowrap mb-0.5">
                EMERGENCY
              </span>
              <span className="text-[10px] font-extrabold font-mono tabular-nums text-white leading-tight whitespace-nowrap">
                {emergency || '—'}
              </span>
            </div>

            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-1.5 py-2 text-center flex flex-col justify-center gap-1">
              <span className="text-[8px] font-bold text-[#e8c65c] leading-tight whitespace-nowrap mb-0.5">
                COMPANY
              </span>
              <span className="text-[9.5px] font-extrabold text-white leading-tight whitespace-normal break-words" dir="auto">
                {worker.company || 'RMED'}
              </span>
            </div>
          </div>
        </div>

        {/* Right column: Photo + QR Card */}
        <div className="w-[104px] shrink-0 flex flex-col gap-2">
          <div className="border-[2px] border-[#e2bc4b] rounded-lg overflow-hidden bg-white aspect-[4/4.4] flex items-center justify-center">
            <WorkerPhoto
              src={worker.photoUrl}
              alt={worker.name}
              className="w-full h-full"
              compact
            />
          </div>

          <div className="bg-white rounded-lg p-1.5 pb-2 flex flex-col items-center justify-center gap-0.5 flex-1">
            <QRCodeSVG
              value={qrUrl}
              size={68}
              level="M"
              includeMargin={false}
              bgColor="#ffffff"
              fgColor="#0b1f3b"
            />
            <span className="text-[9px] font-extrabold font-mono tabular-nums text-[#0b1f3b] leading-tight mt-1 whitespace-nowrap">
              {officialCode}
            </span>
            <span className="text-[5.8px] font-extrabold text-[#9a720a] tracking-wide uppercase leading-none mt-0.5 mb-0.5 whitespace-nowrap">
              SCAN FOR FULL FILE
            </span>
          </div>
        </div>
      </div>

      {/* Bottom 3-column Status / Relationship / Health row */}
      <div className="px-3.5 pb-2.5 grid grid-cols-3 gap-2">
        <div className="border border-[#e2bc4b]/55 bg-[#123057]/60 rounded-md px-1.5 py-1.5 flex flex-col items-center justify-center gap-1.5">
          <span className="text-[8px] font-bold text-[#e8c65c] leading-tight whitespace-nowrap">STATUS</span>
          <span
            className={`w-full rounded-full py-0.5 px-1.5 text-center text-[9.5px] font-extrabold text-white whitespace-nowrap ${statusPillBg}`}
          >
            {statusLabel}
          </span>
        </div>

        <div className="border border-[#e2bc4b]/55 bg-[#123057]/60 rounded-md px-1.5 py-1.5 flex flex-col items-center justify-center gap-1.5 min-w-0">
          <span className="text-[8px] font-bold text-[#e8c65c] leading-tight whitespace-nowrap">RELATIONSHIP</span>
          <span className="text-[8.5px] font-extrabold text-white leading-tight whitespace-nowrap text-center max-w-full" dir="auto">
            {relationship || '—'}
          </span>
        </div>

        <div className="border border-[#e2bc4b]/55 bg-[#123057]/60 rounded-md px-1.5 py-1.5 flex flex-col items-center justify-center gap-1.5">
          <span className="text-[8px] font-bold text-[#e8c65c] leading-tight whitespace-nowrap">HEALTH</span>
          <span
            className={`w-full rounded-full py-0.5 px-1.5 text-center text-[9.5px] font-extrabold text-white whitespace-nowrap ${healthPillBg}`}
            dir="auto"
          >
            {healthLabel}
          </span>
        </div>
      </div>

      {/* Full-width Gold Footer */}
      <div
        className="px-3 py-1.5 text-center text-[8px] font-extrabold tracking-wider text-[#0a1f3c] uppercase"
        style={{
          background: 'linear-gradient(90deg, #d8ab2f 0%, #f5d878 50%, #d8ab2f 100%)',
        }}
      >
        {footerTitle} • IF FOUND PLEASE RETURN TO RMED
      </div>
    </div>
  );
}

/**
 * Official dark-navy & gold ID Card Back reproducing legacy #cardBack
 * with the 10 numbered bilingual HSE safety instructions.
 */
export const BadgeBackCard = forwardRef<
  HTMLDivElement,
  { companyLabel?: string }
>(function BadgeBackCard(
  { companyLabel = 'RMED HSE MANAGEMENT SYSTEM' },
  ref,
) {
  return (
    <div
      ref={ref}
      className="badge-print-card w-full max-w-[440px] rounded-xl overflow-hidden border-[1.5px] border-[#e2bc4b] bg-[#0c2342] text-white flex flex-col select-none shadow-md"
      style={{
        backgroundImage: 'linear-gradient(155deg, #102d54 0%, #0a1e39 60%, #08182e 100%)',
      }}
      dir="rtl"
    >
      <div className="px-4 pt-2.5 pb-2 flex items-center justify-between gap-2 border-b border-[#e2bc4b]/35">
        <div className="flex-1 text-right min-w-0 flex flex-col gap-1.5">
          <div className="text-[9.5px] sm:text-[10px] font-extrabold text-[#e8c65c] leading-snug whitespace-nowrap">
            تعليمات إدارة السلامة والصحة المهنية
          </div>
          <div className="text-[7.5px] font-bold tracking-wider text-slate-200 uppercase leading-tight whitespace-nowrap mt-0.5" dir="ltr">
            HSE MANAGEMENT SAFETY INSTRUCTIONS
          </div>
        </div>
        <div className="bg-white border border-[#e2bc4b] rounded-md px-2 py-0.5 shrink-0">
          <RmedLogo variant="light" size="badgeSm" />
        </div>
      </div>

      <ol className="px-3.5 py-2 space-y-1 flex-1 text-[8px] leading-[1.25]">
        {HSE_INSTRUCTIONS_BILINGUAL.map((inst, idx) => (
          <li
            key={idx}
            className="flex items-start gap-1.5 bg-[#123057]/55 border border-[#e2bc4b]/25 rounded px-2 py-1"
          >
            <span className="w-3.5 h-3.5 rounded-full bg-[#e5be49] text-[#0a1f3c] font-mono font-extrabold text-[7.5px] flex items-center justify-center shrink-0 mt-0.5">
              {idx + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-bold text-white">{inst.ar}</div>
              <div className="text-[6.8px] text-[#e8c65c]/90 font-medium text-left" dir="ltr">
                {inst.en}
              </div>
            </div>
          </li>
        ))}
      </ol>

      <div
        className="px-3 py-1.5 text-center text-[7px] font-extrabold tracking-wider text-[#0a1f3c] uppercase"
        style={{
          background: 'linear-gradient(90deg, #d8ab2f 0%, #f5d878 50%, #d8ab2f 100%)',
        }}
        dir="ltr"
      >
        {companyLabel.toUpperCase()} • THIS CARD IS PROPERTY OF RMED • IF FOUND PLEASE RETURN
      </div>
    </div>
  );
});

interface BadgeDownloadButtonProps {
  worker: Worker | PublicCard;
  qrBaseUrl: string;
  companyLabel?: string;
  label?: string;
  className?: string;
  align?: 'left' | 'right';
}

/**
 * Print-ready ID Card download menu (0 extra Firestore reads):
 * - PNG (300 DPI — CR80: 85.6mm × 54mm = 1011 × 638 px)
 * - PDF (CR80: 85.6mm × 54mm — Front & Back in 2 printable pages)
 */
export function BadgeDownloadButton({
  worker,
  qrBaseUrl,
  companyLabel = 'RMED HSE MANAGEMENT',
  label = 'تحميل الكارنيه للطباعة',
  className = '',
  align = 'left',
}: BadgeDownloadButtonProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'png' | 'png_back' | 'pdf' | 'pdf_side' | null>(null);
  const [isDownloadingBack, setIsDownloadingBack] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const handleExport = async (mode: 'png' | 'png_back' | 'pdf' | 'pdf_side') => {
    if (mode === 'png_back' && isDownloadingBack) return;
    setBusy(mode);
    if (mode === 'png_back') setIsDownloadingBack(true);
    setFeedback(null);
    try {
      const opts = { qrBaseUrl, companyLabel };
      const fileName =
        mode === 'png'
          ? await downloadWorkerBadgePng(worker, { ...opts, sideMode: 'front' })
          : mode === 'png_back'
            ? await downloadWorkerBadgePng(worker, { ...opts, sideMode: 'back' })
            : await downloadWorkerBadgePdf(worker, {
                ...opts,
                sideMode: 'both',
                pdfLayout: mode === 'pdf_side' ? 'side-by-side' : 'pages',
              });
      setFeedback({ type: 'ok', text: `تم تحميل: ${fileName}` });
      setOpen(false);
      window.setTimeout(() => setFeedback(null), 3500);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذّر تصدير الكارنيه.',
      });
    } finally {
      setBusy(null);
      if (mode === 'png_back') setIsDownloadingBack(false);
    }
  };

  return (
    <div ref={menuRef} className="relative inline-flex flex-col items-stretch no-print">
      <div className="inline-flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={busy !== null || isDownloadingBack}
          onClick={() => setOpen((p) => !p)}
          className={
            className ||
            'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#0f223d] bg-[#f5d878] hover:bg-[#e8c65c] border border-[#d4af37] rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap shadow-xs transition-colors'
          }
        >
          {busy && busy !== 'png_back' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          <span>{busy && busy !== 'png_back' ? 'جاري التجهيز...' : label}</span>
          <ChevronDown className="w-3.5 h-3.5 opacity-80" />
        </button>

        <button
          type="button"
          disabled={busy !== null || isDownloadingBack}
          onClick={() => void handleExport('png_back')}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-[#0f2a4d] hover:bg-[#0a1f3a] border border-[#d4af37]/70 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap shadow-xs transition-colors"
          title="تحميل ضهر الكارنيه كصورة عالية الجودة (PNG — 300 DPI)"
        >
          {isDownloadingBack ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f5d878]" />
          ) : (
            <ImageDown className="w-3.5 h-3.5 text-[#f5d878]" />
          )}
          <span>{isDownloadingBack ? 'جاري التحميل...' : 'تحميل الضهر (صورة)'}</span>
        </button>
      </div>

      {open && (
        <div
          dir="rtl"
          className={`absolute top-full mt-1.5 z-50 w-72 bg-white text-slate-900 border border-slate-200 rounded-xl shadow-2xl overflow-hidden ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="px-3 py-2 bg-[#0c2342] text-white text-[11px] font-bold flex items-center justify-between">
            <span>CR80 (85.6 × 54 mm)</span>
            <span className="text-[#f5d878] font-mono">300 DPI</span>
          </div>
          <div className="p-1.5 space-y-1">
            <button
              type="button"
              disabled={busy !== null || isDownloadingBack}
              onClick={() => void handleExport('png')}
              className="w-full text-right px-3 py-2.5 rounded-lg hover:bg-slate-100 flex items-start gap-2.5 cursor-pointer transition-colors disabled:opacity-50"
            >
              <ImageDown className="w-4 h-4 text-[#0f2a4d] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-[#0f2a4d]">
                  صورة الوش عالية الجودة (PNG — 300 DPI)
                </div>
                <div className="text-[10.5px] text-slate-500 mt-0.5">
                  مقاس 1011 × 638 بكسل للطباعة الفورية والوضوح الكامل
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy !== null || isDownloadingBack}
              onClick={() => void handleExport('png_back')}
              className="w-full text-right px-3 py-2.5 rounded-lg hover:bg-slate-100 flex items-start gap-2.5 cursor-pointer transition-colors disabled:opacity-50"
            >
              <ImageDown className="w-4 h-4 text-[#0c2342] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-[#0f2a4d]">
                  صورة الضهر عالية الجودة (PNG — 300 DPI)
                </div>
                <div className="text-[10.5px] text-slate-500 mt-0.5">
                  تعليمات السلامة ثنائية اللغة بمقاس 1011 × 638 بكسل
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy !== null || isDownloadingBack}
              onClick={() => void handleExport('pdf')}
              className="w-full text-right px-3 py-2.5 rounded-lg hover:bg-slate-100 flex items-start gap-2.5 cursor-pointer transition-colors disabled:opacity-50"
            >
              <FileDown className="w-4 h-4 text-[#c27803] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-[#0f2a4d]">
                  ملف للطباعة (PDF — وجه وظهر صفحتين)
                </div>
                <div className="text-[10.5px] text-slate-500 mt-0.5">
                  مقاس CR80 الفعلي (85.6×54mm) لطابعات الكارنيهات
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy !== null || isDownloadingBack}
              onClick={() => void handleExport('pdf_side')}
              className="w-full text-right px-3 py-2.5 rounded-lg hover:bg-slate-100 flex items-start gap-2.5 cursor-pointer transition-colors disabled:opacity-50"
            >
              <FileDown className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-[#0f2a4d]">
                  ملف للطباعة (PDF — وجه بجانب ظهر)
                </div>
                <div className="text-[10.5px] text-slate-500 mt-0.5">
                  ورقة واحدة بعلامات قص جاهزة للمطبعة
                </div>
              </div>
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          dir="rtl"
          className={`mt-1.5 text-[10.5px] font-bold px-2.5 py-1 rounded-md border whitespace-nowrap max-w-[260px] truncate ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-red-50 text-red-800 border-red-200'
          }`}
          title={feedback.text}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
}
