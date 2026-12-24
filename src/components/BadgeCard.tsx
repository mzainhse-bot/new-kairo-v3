import { QRCodeSVG } from 'qrcode.react';
import { HSE_INSTRUCTIONS_BILINGUAL, type PublicCard, type Worker } from '../types';
import { buildQrUrl } from '../lib/validation';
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
  const qrUrl = buildQrUrl(qrBaseUrl, worker.docId || worker.code);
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
            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-2 py-1.5 text-center flex flex-col justify-center">
              <span className="text-[8.5px] font-bold text-[#e8c65c] leading-none">Phone</span>
              <span className="text-[11px] font-extrabold font-mono tabular-nums text-white mt-1 truncate">
                {phone || '—'}
              </span>
            </div>

            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-2 py-1.5 text-center flex flex-col justify-center">
              <span className="text-[8.5px] font-bold text-[#e8c65c] leading-none">Start Date</span>
              <span className="text-[11px] font-extrabold font-mono tabular-nums text-white mt-1 truncate">
                {worker.hireDate || '—'}
              </span>
            </div>

            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-2 py-1.5 text-center flex flex-col justify-center">
              <span className="text-[8.5px] font-bold text-[#e8c65c] leading-none">National ID</span>
              <span className="text-[10.5px] font-extrabold font-mono tabular-nums text-white mt-1 truncate">
                {nationalId || '—'}
              </span>
            </div>

            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-2 py-1.5 text-center flex flex-col justify-center">
              <span className="text-[8.5px] font-bold text-[#e8c65c] leading-none">Employee Code</span>
              <span className="text-[11px] font-extrabold font-mono tabular-nums text-white mt-1 truncate">
                {worker.code}
              </span>
            </div>

            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-2 py-1.5 text-center flex flex-col justify-center">
              <span className="text-[8.5px] font-bold text-[#e8c65c] leading-none">Emergency</span>
              <span className="text-[11px] font-extrabold font-mono tabular-nums text-white mt-1 truncate">
                {emergency || '—'}
              </span>
            </div>

            <div className="border border-[#e2bc4b]/55 bg-[#123057]/75 rounded-md px-2 py-1.5 text-center flex flex-col justify-center">
              <span className="text-[8.5px] font-bold text-[#e8c65c] leading-none">Company</span>
              <span className="text-[11px] font-extrabold text-white mt-1 truncate" dir="auto">
                {worker.company || 'RMED'}
              </span>
            </div>
          </div>
        </div>

        {/* Right column: Photo + QR Card */}
        <div className="w-[104px] shrink-0 flex flex-col gap-2">
          <div className="border-[2px] border-[#e2bc4b] rounded-lg overflow-hidden bg-white aspect-[4/4.6] flex items-center justify-center">
            <WorkerPhoto
              src={worker.photoUrl}
              alt={worker.name}
              className="w-full h-full"
              compact
            />
          </div>

          <div className="bg-white rounded-lg p-1.5 flex flex-col items-center justify-center flex-1">
            <QRCodeSVG
              value={qrUrl}
              size={74}
              level="M"
              includeMargin={false}
              bgColor="#ffffff"
              fgColor="#0b1f3b"
            />
            <span className="text-[9.5px] font-extrabold font-mono tabular-nums text-[#0b1f3b] leading-tight mt-1">
              {worker.code}
            </span>
            <span className="text-[6.2px] font-extrabold text-[#9a720a] tracking-wide uppercase leading-none mt-0.5 whitespace-nowrap">
              Scan For Full File
            </span>
          </div>
        </div>
      </div>

      {/* Bottom 3-column Status / Relationship / Health row */}
      <div className="px-3.5 pb-2.5 grid grid-cols-3 gap-2">
        <div className="border border-[#e2bc4b]/55 bg-[#123057]/60 rounded-md px-2 py-1.5 flex flex-col items-center justify-center gap-1">
          <span className="text-[8.5px] font-bold text-[#e8c65c] leading-none">Status</span>
          <span
            className={`w-full rounded-full py-0.5 px-1.5 text-center text-[10px] font-extrabold text-white truncate ${statusPillBg}`}
          >
            {statusLabel}
          </span>
        </div>

        <div className="border border-[#e2bc4b]/55 bg-[#123057]/60 rounded-md px-2 py-1.5 flex flex-col items-center justify-center gap-1">
          <span className="text-[8.5px] font-bold text-[#e8c65c] leading-none">Relationship</span>
          <span className="text-[11px] font-extrabold text-white truncate max-w-full" dir="auto">
            {relationship || '—'}
          </span>
        </div>

        <div className="border border-[#e2bc4b]/55 bg-[#123057]/60 rounded-md px-2 py-1.5 flex flex-col items-center justify-center gap-1">
          <span className="text-[8.5px] font-bold text-[#e8c65c] leading-none">Health</span>
          <span
            className={`w-full rounded-full py-0.5 px-1.5 text-center text-[10px] font-extrabold text-white truncate ${healthPillBg}`}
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
export function BadgeBackCard({ companyLabel = 'RMED HSE MANAGEMENT SYSTEM' }: { companyLabel?: string }) {
  return (
    <div
      className="badge-print-card w-full max-w-[440px] rounded-xl overflow-hidden border-[1.5px] border-[#e2bc4b] bg-[#0c2342] text-white flex flex-col select-none shadow-md"
      style={{
        backgroundImage: 'linear-gradient(155deg, #102d54 0%, #0a1e39 60%, #08182e 100%)',
      }}
      dir="rtl"
    >
      <div className="px-4 pt-2.5 pb-2 flex items-center justify-between gap-2 border-b border-[#e2bc4b]/35">
        <div className="text-right min-w-0">
          <div className="text-[11px] font-extrabold text-[#e8c65c] leading-tight">
            تعليمات إدارة السلامة
          </div>
          <div className="text-[8px] font-bold tracking-wider text-slate-200 uppercase" dir="ltr">
            HSE Management Instructions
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
}
