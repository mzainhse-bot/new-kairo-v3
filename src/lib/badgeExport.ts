import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { QRCodeSVG } from 'qrcode.react';
import { HSE_INSTRUCTIONS_BILINGUAL, type PublicCard, type Worker } from '../types';
import { buildQrUrl, resolveWorkerQrId, safePhotoSrc } from './validation';
import { RMED_LOGO_SRC } from '../components/RmedLogo';

/** Standard ISO/IEC 7810 ID-1 (CR80) card physical dimensions */
export const CR80_WIDTH_MM = 85.6;
export const CR80_HEIGHT_MM = 54;
/** 300 DPI pixel equivalents for CR80 landscape */
export const CR80_PX_W = 1011;
export const CR80_PX_H = 638;

export type BadgeSideMode = 'front' | 'back' | 'both';
export type SinglePdfLayout = 'pages' | 'side-by-side';

export interface BadgeExportOptions {
  qrBaseUrl: string;
  companyLabel?: string;
  sideMode?: BadgeSideMode;
  pdfLayout?: SinglePdfLayout;
  onProgress?: (current: number, total: number, label: string) => void;
}

const dataUrlCache = new Map<string, string>();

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

function sanitizeFileSegment(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

export function buildBadgeFileName(
  worker: Worker | PublicCard,
  ext: 'png' | 'pdf',
  side?: BadgeSideMode,
): string {
  const idPart = sanitizeFileSegment(worker.code || worker.docId || 'worker', 'worker');
  const namePart = sanitizeFileSegment(worker.name || worker.nameEn || 'ID', 'ID');
  if (ext === 'png' && side === 'back') {
    return `ID-Card-Back-${idPart}-${namePart}.png`;
  }
  return `ID-Card-${idPart}-${namePart}.${ext}`;
}

async function resolveImageAsDataUrl(src?: string | null): Promise<string> {
  const clean = String(src || '').trim();
  if (!clean) return '';
  if (clean.startsWith('data:image/')) return clean;
  if (dataUrlCache.has(clean)) return dataUrlCache.get(clean) || '';

  // Try fetch -> blob -> FileReader (works cleanly for same-origin assets & CORS-enabled remote photos)
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(clean, {
      mode: clean.startsWith('/') || clean.startsWith(window.location.origin) ? 'same-origin' : 'cors',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (resp.ok) {
      const blob = await resp.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      if (dataUrl.startsWith('data:image/')) {
        dataUrlCache.set(clean, dataUrl);
        return dataUrl;
      }
    }
  } catch {
    // Fallback to crossOrigin Image + canvas
  }

  try {
    const dataUrl = await new Promise<string>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
      const timer = window.setTimeout(() => resolve(''), 4000);
      img.onload = () => {
        window.clearTimeout(timer);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || 300;
          canvas.height = img.naturalHeight || 300;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve('');
          ctx.drawImage(img, 0, 0);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve('');
        }
      };
      img.onerror = () => {
        window.clearTimeout(timer);
        resolve('');
      };
      img.src = clean;
    });
    if (dataUrl.startsWith('data:image/')) {
      dataUrlCache.set(clean, dataUrl);
      return dataUrl;
    }
  } catch {
    // Ignore CORS failure gracefully so card export still completes with clean placeholder
  }

  return '';
}

function getPreferredFontFamily(): string {
  return `'Cairo', 'Tajawal', 'Noto Sans Arabic', 'Segoe UI', Tahoma, Arial, sans-serif`;
}

function isHealthyStatus(health: string): boolean {
  const n = health.trim().toLowerCase();
  return n === 'سليم' || n === 'healthy' || n === 'fit' || n === 'لائق';
}

function Cr80FrontTemplate({
  worker,
  qrUrl,
  companyLabel,
  logoDataUrl,
  photoDataUrl,
}: {
  worker: Worker | PublicCard;
  qrUrl: string;
  companyLabel: string;
  logoDataUrl: string;
  photoDataUrl: string;
}) {
  const displayNameAr = (worker.name || '').trim();
  const displayNameEn = (worker.nameEn || '').trim();
  const primaryName = displayNameAr || displayNameEn || '—';
  const secondaryName = displayNameAr && displayNameEn ? displayNameEn : '';
  const phone = getPrivateField(worker, 'phone');
  const nationalId = getPrivateField(worker, 'nationalId');
  const emergency = getPrivateField(worker, 'emergency');
  const relationship = getPrivateField(worker, 'kin');
  const healthRaw = getPrivateField(worker, 'health');
  const healthLabel = healthRaw === 'سليم' ? 'Healthy' : healthRaw || '—';

  const statusBg =
    worker.status === 'Active'
      ? worker.isRehab
        ? '#c27803'
        : '#1d7f38'
      : '#b91c1c';
  const statusLabel =
    worker.status === 'Active' && worker.isRehab ? 'Active · Rehab' : worker.status;
  const healthBg = !healthRaw
    ? '#475569'
    : isHealthyStatus(healthRaw)
      ? '#1d7f38'
      : '#c27803';
  const footerTitle = companyLabel.toUpperCase().includes('RMED')
    ? companyLabel.toUpperCase()
    : `RMED • ${companyLabel.toUpperCase()}`;

  const officialCode = resolveWorkerQrId(worker) || worker.code || worker.docId || '—';
  const font = getPreferredFontFamily();
  const fields: Array<{ label: string; value: string; mono?: boolean; dir?: 'ltr' | 'rtl' | 'auto' }> = [
    { label: 'EMPLOYEE ID', value: officialCode, mono: true, dir: 'ltr' },
    { label: 'NATIONAL ID', value: nationalId || '—', mono: true, dir: 'ltr' },
    { label: 'PHONE', value: phone || '—', mono: true, dir: 'ltr' },
    { label: 'EMERGENCY', value: emergency || '—', mono: true, dir: 'ltr' },
    { label: 'START DATE', value: worker.hireDate || '—', mono: true, dir: 'ltr' },
    { label: 'COMPANY', value: worker.company || 'RMED', dir: 'auto' },
  ];

  return createElement(
    'div',
    {
      dir: 'ltr',
      style: {
        width: `${CR80_PX_W}px`,
        height: `${CR80_PX_H}px`,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderRadius: '26px',
        border: '5px solid #e2bc4b',
        backgroundColor: '#0c2342',
        backgroundImage: 'linear-gradient(155deg, #12335e 0%, #0a1e39 58%, #071528 100%)',
        color: '#ffffff',
        fontFamily: font,
      },
    },
    // Top header bar
    createElement(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '18px 28px 14px',
          borderBottom: '2px solid rgba(226,188,75,0.45)',
          gap: '16px',
        },
      },
      createElement(
        'div',
        {
          style: {
            backgroundColor: '#ffffff',
            border: '3px solid #e2bc4b',
            borderRadius: '14px',
            padding: '6px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: '62px',
          },
        },
        logoDataUrl
          ? createElement('img', {
              src: logoDataUrl,
              alt: 'RMED',
              style: { height: '48px', width: 'auto', display: 'block', objectFit: 'contain' },
            })
          : createElement(
              'span',
              {
                style: { color: '#0c2342', fontWeight: 900, fontSize: '26px', letterSpacing: '0.08em' },
              },
              'RMED',
            ),
      ),
      createElement(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            justifyContent: 'center',
            flex: 1,
            minWidth: 0,
          },
        },
        createElement(
          'div',
          {
            style: {
              fontSize: '18px',
              fontWeight: 900,
              letterSpacing: '0.16em',
              color: '#f2d06b',
              textTransform: 'uppercase',
            },
          },
          companyLabel || 'RMED HSE MANAGEMENT',
        ),
        createElement(
          'div',
          {
            style: {
              fontSize: '14px',
              fontWeight: 700,
              color: '#cbd5e1',
              marginTop: '3px',
              letterSpacing: '0.06em',
            },
          },
          'NEWKAIRO PROJECT · OFFICIAL SITE ID CARD',
        ),
      ),
    ),
    // Main body: Photo+QR column (right) & Identity+Grid (left)
    createElement(
      'div',
      {
        style: {
          flex: 1,
          display: 'flex',
          padding: '16px 28px 16px',
          gap: '22px',
          alignItems: 'stretch',
          minHeight: 0,
        },
      },
      // Left details column
      createElement(
        'div',
        {
          style: {
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '12px',
          },
        },
        // Name block
        createElement(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
          createElement(
            'div',
            {
              dir: 'auto',
              style: {
                fontSize: primaryName.length > 26 ? '28px' : '34px',
                fontWeight: 900,
                color: '#f5d878',
                lineHeight: 1.2,
                textAlign: 'right',
                overflow: 'hidden',
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis',
              },
            },
            primaryName,
          ),
          secondaryName
            ? createElement(
                'div',
                {
                  dir: 'ltr',
                  style: {
                    fontSize: '16px',
                    fontWeight: 700,
                    color: '#e2e8f0',
                    textAlign: 'right',
                    textTransform: 'uppercase',
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                    textOverflow: 'ellipsis',
                  },
                },
                secondaryName,
              )
            : null,
        ),
        // Gold job banner
        createElement(
          'div',
          {
            dir: 'auto',
            style: {
              borderRadius: '12px',
              padding: '8px 18px',
              textAlign: 'center',
              fontSize: '21px',
              fontWeight: 900,
              color: '#091b34',
              backgroundImage: 'linear-gradient(180deg, #f8e08a 0%, #e5be49 62%, #d2a428 100%)',
              overflow: 'hidden',
              whiteSpace: 'nowrap',
              textOverflow: 'ellipsis',
            },
          },
          worker.job || '—',
        ),
        // 2x3 details grid
        createElement(
          'div',
          {
            style: {
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '10px',
            },
          },
          ...fields.map((f, idx) =>
            createElement(
              'div',
              {
                key: idx,
                style: {
                  border: '2px solid rgba(226,188,75,0.55)',
                  backgroundColor: 'rgba(18,48,87,0.82)',
                  borderRadius: '12px',
                  padding: '7px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: '6px',
                  minHeight: '62px',
                },
              },
              createElement(
                'span',
                {
                  style: {
                    fontSize: '11.5px',
                    fontWeight: 800,
                    color: '#f2d06b',
                    letterSpacing: '0.06em',
                    lineHeight: 1.2,
                    whiteSpace: 'nowrap',
                    display: 'block',
                    marginBottom: '2px',
                  },
                },
                f.label,
              ),
              createElement(
                'span',
                {
                  dir: f.dir || 'auto',
                  style: {
                    fontSize: f.mono
                      ? f.value.length > 18
                        ? '13.5px'
                        : f.value.length > 13
                          ? '15.5px'
                          : '17.5px'
                      : f.value.length > 26
                        ? '13px'
                        : f.value.length > 18
                          ? '15px'
                          : '17px',
                    fontWeight: 800,
                    color: '#ffffff',
                    lineHeight: 1.2,
                    fontFamily: f.mono ? 'monospace' : font,
                    whiteSpace: f.mono ? 'nowrap' : 'normal',
                    wordBreak: f.mono ? 'normal' : 'break-word',
                    textAlign: 'center',
                    maxWidth: '100%',
                  },
                },
                f.value,
              ),
            ),
          ),
        ),
        // Bottom Status / Relationship / Health strip
        createElement(
          'div',
          {
            style: {
              display: 'grid',
              gridTemplateColumns: '1fr 1fr 1fr',
              gap: '10px',
            },
          },
          createElement(
            'div',
            {
              style: {
                border: '2px solid rgba(226,188,75,0.55)',
                backgroundColor: 'rgba(18,48,87,0.72)',
                borderRadius: '12px',
                padding: '6px 10px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              },
            },
            createElement(
              'span',
              {
                style: {
                  fontSize: '11px',
                  fontWeight: 800,
                  color: '#f2d06b',
                  whiteSpace: 'nowrap',
                  lineHeight: 1.2,
                  marginBottom: '1px',
                },
              },
              'STATUS',
            ),
            createElement(
              'span',
              {
                style: {
                  width: '100%',
                  borderRadius: '999px',
                  backgroundColor: statusBg,
                  color: '#ffffff',
                  fontSize: '14.5px',
                  fontWeight: 800,
                  textAlign: 'center',
                  padding: '3px 8px',
                  boxSizing: 'border-box',
                  whiteSpace: 'nowrap',
                },
              },
              statusLabel,
            ),
          ),
          createElement(
            'div',
            {
              style: {
                border: '2px solid rgba(226,188,75,0.55)',
                backgroundColor: 'rgba(18,48,87,0.72)',
                borderRadius: '12px',
                padding: '6px 8px',
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              },
            },
            createElement(
              'span',
              {
                style: {
                  fontSize: '11px',
                  fontWeight: 800,
                  color: '#f2d06b',
                  whiteSpace: 'nowrap',
                  lineHeight: 1.2,
                  marginBottom: '1px',
                },
              },
              'RELATIONSHIP',
            ),
            createElement(
              'span',
              {
                dir: 'auto',
                style: {
                  fontSize: relationship.length > 18 ? '11.5px' : relationship.length > 12 ? '13px' : '14px',
                  fontWeight: 800,
                  color: '#ffffff',
                  whiteSpace: 'nowrap',
                  wordBreak: 'normal',
                  textAlign: 'center',
                  lineHeight: 1.2,
                  maxWidth: '100%',
                },
              },
              relationship || '—',
            ),
          ),
          createElement(
            'div',
            {
              style: {
                border: '2px solid rgba(226,188,75,0.55)',
                backgroundColor: 'rgba(18,48,87,0.72)',
                borderRadius: '12px',
                padding: '6px 10px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '5px',
              },
            },
            createElement('span', { style: { fontSize: '11px', fontWeight: 800, color: '#f2d06b' } }, 'HEALTH'),
            createElement(
              'span',
              {
                dir: 'auto',
                style: {
                  width: '100%',
                  borderRadius: '999px',
                  backgroundColor: healthBg,
                  color: '#ffffff',
                  fontSize: '15px',
                  fontWeight: 800,
                  textAlign: 'center',
                  padding: '3px 8px',
                  boxSizing: 'border-box',
                },
              },
              healthLabel,
            ),
          ),
        ),
      ),
      // Right Photo + QR column
      createElement(
        'div',
        {
          style: {
            width: '220px',
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          },
        },
        // Photo frame
        createElement(
          'div',
          {
            style: {
              width: '220px',
              height: '218px',
              border: '4px solid #e2bc4b',
              borderRadius: '16px',
              overflow: 'hidden',
              backgroundColor: '#123057',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            },
          },
          photoDataUrl
            ? createElement('img', {
                src: photoDataUrl,
                alt: primaryName,
                style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
              })
            : createElement(
                'div',
                {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#f2d06b',
                    fontSize: '18px',
                    fontWeight: 800,
                  },
                },
                'RMED ID',
              ),
        ),
        // QR Box
        createElement(
          'div',
          {
            style: {
              flex: 1,
              backgroundColor: '#ffffff',
              borderRadius: '16px',
              padding: '8px 10px 10px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '3px',
              border: '2px solid #e2bc4b',
            },
          },
          createElement(QRCodeSVG, {
            value: qrUrl,
            size: 146,
            level: 'M',
            includeMargin: false,
            bgColor: '#ffffff',
            fgColor: '#0b1f3b',
          }),
          createElement(
            'div',
            {
              style: {
                fontSize: '14px',
                fontWeight: 900,
                color: '#0b1f3b',
                fontFamily: 'monospace',
                marginTop: '3px',
                lineHeight: 1.15,
                whiteSpace: 'nowrap',
              },
            },
            officialCode,
          ),
          createElement(
            'div',
            {
              style: {
                fontSize: '8.5px',
                fontWeight: 800,
                color: '#9a720a',
                letterSpacing: '0.05em',
                textTransform: 'uppercase',
                whiteSpace: 'nowrap',
                lineHeight: 1.15,
                marginTop: '1px',
                marginBottom: '2px',
              },
            },
            'SCAN FOR FULL FILE',
          ),
        ),
      ),
    ),
    // Bottom gold footer bar
    createElement(
      'div',
      {
        style: {
          padding: '10px 24px',
          textAlign: 'center',
          fontSize: '14px',
          fontWeight: 900,
          letterSpacing: '0.1em',
          color: '#091b34',
          textTransform: 'uppercase',
          backgroundImage: 'linear-gradient(90deg, #d8ab2f 0%, #f5d878 50%, #d8ab2f 100%)',
        },
      },
      `${footerTitle} • IF FOUND PLEASE RETURN TO RMED`,
    ),
  );
}

function Cr80BackTemplate({
  companyLabel,
  logoDataUrl,
}: {
  companyLabel: string;
  logoDataUrl: string;
}) {
  const font = getPreferredFontFamily();
  return createElement(
    'div',
    {
      dir: 'rtl',
      style: {
        width: `${CR80_PX_W}px`,
        height: `${CR80_PX_H}px`,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderRadius: '26px',
        border: '5px solid #e2bc4b',
        backgroundColor: '#0c2342',
        backgroundImage: 'linear-gradient(155deg, #12335e 0%, #0a1e39 58%, #071528 100%)',
        color: '#ffffff',
        fontFamily: font,
      },
    },
    // Header
    createElement(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 28px 10px',
          borderBottom: '2px solid rgba(226,188,75,0.45)',
          gap: '16px',
        },
      },
      createElement(
        'div',
        {
          style: {
            flex: 1,
            minWidth: 0,
            textAlign: 'right',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: '8px',
          },
        },
        createElement(
          'div',
          {
            style: {
              fontSize: '18px',
              fontWeight: 900,
              color: '#f2d06b',
              lineHeight: 1.3,
              whiteSpace: 'nowrap',
              marginBottom: '2px',
            },
          },
          'تعليمات إدارة السلامة والصحة المهنية',
        ),
        createElement(
          'div',
          {
            dir: 'ltr',
            style: {
              fontSize: '11.5px',
              fontWeight: 700,
              color: '#e2e8f0',
              letterSpacing: '0.09em',
              lineHeight: 1.25,
              marginTop: '2px',
              whiteSpace: 'nowrap',
              textAlign: 'right',
            },
          },
          'HSE MANAGEMENT SAFETY INSTRUCTIONS',
        ),
      ),
      createElement(
        'div',
        {
          style: {
            backgroundColor: '#ffffff',
            border: '3px solid #e2bc4b',
            borderRadius: '12px',
            padding: '5px 14px',
            height: '52px',
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          },
        },
        logoDataUrl
          ? createElement('img', {
              src: logoDataUrl,
              alt: 'RMED',
              style: { height: '40px', width: 'auto', display: 'block', objectFit: 'contain' },
            })
          : createElement('span', { style: { color: '#0c2342', fontWeight: 900, fontSize: '20px' } }, 'RMED'),
      ),
    ),
    // 10 bilingual instructions in a crisp 2-column grid for CR80 landscape readability
    createElement(
      'div',
      {
        style: {
          flex: 1,
          padding: '14px 24px',
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: '8px 14px',
          alignContent: 'center',
        },
      },
      ...HSE_INSTRUCTIONS_BILINGUAL.map((inst, idx) =>
        createElement(
          'div',
          {
            key: idx,
            style: {
              display: 'flex',
              alignItems: 'flex-start',
              gap: '10px',
              backgroundColor: 'rgba(18,48,87,0.72)',
              border: '1.5px solid rgba(226,188,75,0.32)',
              borderRadius: '10px',
              padding: '8px 12px',
            },
          },
          createElement(
            'div',
            {
              style: {
                width: '28px',
                height: '28px',
                borderRadius: '999px',
                backgroundColor: '#e5be49',
                color: '#091b34',
                fontWeight: 900,
                fontSize: '14px',
                fontFamily: 'monospace',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                marginTop: '2px',
              },
            },
            String(idx + 1),
          ),
          createElement(
            'div',
            { style: { flex: 1, minWidth: 0 } },
            createElement(
              'div',
              { style: { fontSize: '13.5px', fontWeight: 800, color: '#ffffff', lineHeight: 1.3 } },
              inst.ar,
            ),
            createElement(
              'div',
              {
                dir: 'ltr',
                style: {
                  fontSize: '10.5px',
                  fontWeight: 600,
                  color: 'rgba(242,208,107,0.92)',
                  textAlign: 'left',
                  lineHeight: 1.25,
                  marginTop: '2px',
                },
              },
              inst.en,
            ),
          ),
        ),
      ),
    ),
    // Footer
    createElement(
      'div',
      {
        dir: 'ltr',
        style: {
          padding: '10px 24px',
          textAlign: 'center',
          fontSize: '13px',
          fontWeight: 900,
          letterSpacing: '0.09em',
          color: '#091b34',
          textTransform: 'uppercase',
          backgroundImage: 'linear-gradient(90deg, #d8ab2f 0%, #f5d878 50%, #d8ab2f 100%)',
        },
      },
      `${companyLabel.toUpperCase()} • THIS CARD IS PROPERTY OF RMED • IF FOUND PLEASE RETURN`,
    ),
  );
}

async function waitForNodeImagesAndFonts(container: HTMLElement): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Ignore font loading errors
    }
  }
  const imgs = Array.from(container.querySelectorAll('img'));
  await Promise.all(
    imgs.map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 2500);
        img.onload = () => {
          window.clearTimeout(timer);
          resolve();
        };
        img.onerror = () => {
          window.clearTimeout(timer);
          resolve();
        };
      });
    }),
  );
  // Allow two animation frames so SVG QR + Arabic shaping fully paint
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

async function renderNodeToCr80Png(element: React.ReactElement): Promise<string> {
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '0';
  host.style.width = `${CR80_PX_W}px`;
  host.style.height = `${CR80_PX_H}px`;
  host.style.pointerEvents = 'none';
  host.style.zIndex = '-1';
  host.style.backgroundColor = 'transparent';
  document.body.appendChild(host);

  const root = createRoot(host);
  try {
    root.render(element);
    await waitForNodeImagesAndFonts(host);
    const target = (host.firstElementChild as HTMLElement) || host;
    const dataUrl = await toPng(target, {
      width: CR80_PX_W,
      height: CR80_PX_H,
      canvasWidth: CR80_PX_W,
      canvasHeight: CR80_PX_H,
      pixelRatio: 1,
      cacheBust: false,
      skipAutoScale: true,
      backgroundColor: '#0c2342',
    });
    return dataUrl;
  } finally {
    root.unmount();
    host.remove();
  }
}

function triggerDownloadDataUrl(dataUrl: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function renderWorkerCr80FrontPng(
  worker: Worker | PublicCard,
  qrBaseUrl: string,
  companyLabel = 'RMED HSE MANAGEMENT',
): Promise<string> {
  const liveOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : qrBaseUrl;
  const qrUrl = buildQrUrl(liveOrigin, resolveWorkerQrId(worker));
  const [logoDataUrl, photoDataUrl] = await Promise.all([
    resolveImageAsDataUrl(RMED_LOGO_SRC),
    resolveImageAsDataUrl(safePhotoSrc(worker.photoUrl)),
  ]);
  return renderNodeToCr80Png(
    createElement(Cr80FrontTemplate, {
      worker,
      qrUrl,
      companyLabel,
      logoDataUrl,
      photoDataUrl,
    }),
  );
}

export async function renderCr80BackPng(
  companyLabel = 'RMED HSE MANAGEMENT',
): Promise<string> {
  const logoDataUrl = await resolveImageAsDataUrl(RMED_LOGO_SRC);
  return renderNodeToCr80Png(
    createElement(Cr80BackTemplate, {
      companyLabel,
      logoDataUrl,
    }),
  );
}

/**
 * Downloads a crisp 300 DPI PNG ID card (CR80: 85.6mm × 54mm = 1011 × 638 px).
 * Zero extra Firestore reads.
 */
export async function downloadWorkerBadgePng(
  worker: Worker | PublicCard,
  options: BadgeExportOptions,
): Promise<string> {
  const side = options.sideMode || 'front';
  const companyLabel = options.companyLabel || 'RMED HSE MANAGEMENT';
  const pngUrl =
    side === 'back'
      ? await renderCr80BackPng(companyLabel)
      : await renderWorkerCr80FrontPng(worker, options.qrBaseUrl, companyLabel);
  const fileName = buildBadgeFileName(worker, 'png', side);
  triggerDownloadDataUrl(pngUrl, fileName);
  return fileName;
}

/**
 * Downloads a print-ready CR80 PDF (85.6mm × 54mm) for one worker.
 * - pdfLayout === 'pages' (default): Front on page 1, Back on page 2.
 * - pdfLayout === 'side-by-side': Front & Back side by side on a single printable sheet.
 * Zero extra Firestore reads.
 */
export async function downloadWorkerBadgePdf(
  worker: Worker | PublicCard,
  options: BadgeExportOptions,
): Promise<string> {
  const companyLabel = options.companyLabel || 'RMED HSE MANAGEMENT';
  const sideMode = options.sideMode || 'both';
  const layout = options.pdfLayout || 'pages';
  const frontPng =
    sideMode === 'back'
      ? ''
      : await renderWorkerCr80FrontPng(worker, options.qrBaseUrl, companyLabel);
  const backPng = sideMode === 'front' ? '' : await renderCr80BackPng(companyLabel);

  let doc: jsPDF;
  if (sideMode === 'both' && layout === 'side-by-side') {
    const gap = 6;
    const pad = 6;
    const sheetW = CR80_WIDTH_MM * 2 + gap + pad * 2;
    const sheetH = CR80_HEIGHT_MM + pad * 2;
    doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [sheetW, sheetH] });
    doc.setDrawColor(148, 163, 184);
    doc.setLineDashPattern([1.5, 1.5], 0);
    doc.setLineWidth(0.25);
    doc.addImage(frontPng, 'PNG', pad, pad, CR80_WIDTH_MM, CR80_HEIGHT_MM, undefined, 'FAST');
    doc.rect(pad, pad, CR80_WIDTH_MM, CR80_HEIGHT_MM);
    doc.addImage(backPng, 'PNG', pad + CR80_WIDTH_MM + gap, pad, CR80_WIDTH_MM, CR80_HEIGHT_MM, undefined, 'FAST');
    doc.rect(pad + CR80_WIDTH_MM + gap, pad, CR80_WIDTH_MM, CR80_HEIGHT_MM);
  } else {
    doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [CR80_WIDTH_MM, CR80_HEIGHT_MM] });
    if (frontPng) {
      doc.addImage(frontPng, 'PNG', 0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM, undefined, 'FAST');
    }
    if (backPng) {
      if (frontPng) doc.addPage([CR80_WIDTH_MM, CR80_HEIGHT_MM], 'landscape');
      doc.addImage(backPng, 'PNG', 0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM, undefined, 'FAST');
    }
  }

  const fileName = buildBadgeFileName(worker, 'pdf');
  doc.save(fileName);
  return fileName;
}

/**
 * Bulk A4 PDF export (210 × 297 mm) ready for print shop cutting.
 * - sideMode === 'both': Front + Back side-by-side per worker (4 workers / 8 faces per A4 page).
 * - sideMode === 'front' | 'back': 2 columns × 4 rows (8 CR80 cards per A4 page).
 * Zero extra Firestore reads.
 */
export async function downloadBulkBadgesA4Pdf(
  workers: Array<Worker | PublicCard>,
  options: BadgeExportOptions,
): Promise<string> {
  if (workers.length === 0) {
    throw new Error('لم يتم تحديد أي عامل للطباعة.');
  }
  const companyLabel = options.companyLabel || 'RMED HSE MANAGEMENT';
  const sideMode = options.sideMode || 'both';
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const gapX = 8;
  const gapY = 9;
  const cols = 2;
  const rows = 4;
  const totalGridW = CR80_WIDTH_MM * cols + gapX;
  const startX = (pageW - totalGridW) / 2;
  const startY = 20;

  const drawCutBorder = (x: number, y: number) => {
    doc.setDrawColor(148, 163, 184);
    doc.setLineDashPattern([1.6, 1.6], 0);
    doc.setLineWidth(0.25);
    doc.rect(x - 0.5, y - 0.5, CR80_WIDTH_MM + 1, CR80_HEIGHT_MM + 1);
  };

  const drawPageHeader = (pageNum: number, totalPages: number) => {
    doc.setLineDashPattern([], 0);
    doc.setFontSize(9);
    doc.setTextColor(15, 34, 61);
    doc.text(
      `RMED HSE ID CARDS — CR80 (85.6 × 54 mm) · A4 Print Sheet ${pageNum}/${totalPages}`,
      pageW / 2,
      12,
      { align: 'center' },
    );
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Cut along dashed lines · 100% scale (no fit-to-page) · ${workers.length} worker(s)`,
      pageW / 2,
      pageH - 10,
      { align: 'center' },
    );
  };

  // Pre-render shared Back card ONCE (massive speedup & memory savings)
  const backPng = sideMode === 'front' ? '' : await renderCr80BackPng(companyLabel);

  if (sideMode === 'both') {
    const perPage = rows; // 4 workers (Front + Back side-by-side) per A4 page
    const totalPages = Math.ceil(workers.length / perPage);
    for (let i = 0; i < workers.length; i++) {
      const worker = workers[i];
      const pageIdx = Math.floor(i / perPage);
      const rowIdx = i % perPage;
      if (rowIdx === 0) {
        if (pageIdx > 0) doc.addPage('a4', 'portrait');
        drawPageHeader(pageIdx + 1, totalPages);
      }
      options.onProgress?.(i + 1, workers.length, worker.name || worker.code);
      const frontPng = await renderWorkerCr80FrontPng(worker, options.qrBaseUrl, companyLabel);
      const y = startY + rowIdx * (CR80_HEIGHT_MM + gapY);
      const leftX = startX;
      const rightX = startX + CR80_WIDTH_MM + gapX;

      doc.addImage(frontPng, 'PNG', leftX, y, CR80_WIDTH_MM, CR80_HEIGHT_MM, undefined, 'FAST');
      drawCutBorder(leftX, y);
      doc.addImage(backPng, 'PNG', rightX, y, CR80_WIDTH_MM, CR80_HEIGHT_MM, undefined, 'FAST');
      drawCutBorder(rightX, y);
    }
  } else {
    const perPage = cols * rows; // 8 cards per A4 page
    const totalPages = Math.ceil(workers.length / perPage);
    for (let i = 0; i < workers.length; i++) {
      const worker = workers[i];
      const pageIdx = Math.floor(i / perPage);
      const slot = i % perPage;
      const rowIdx = Math.floor(slot / cols);
      const colIdx = slot % cols;
      if (slot === 0) {
        if (pageIdx > 0) doc.addPage('a4', 'portrait');
        drawPageHeader(pageIdx + 1, totalPages);
      }
      options.onProgress?.(i + 1, workers.length, worker.name || worker.code);
      const imgPng =
        sideMode === 'back'
          ? backPng
          : await renderWorkerCr80FrontPng(worker, options.qrBaseUrl, companyLabel);
      const x = startX + colIdx * (CR80_WIDTH_MM + gapX);
      const y = startY + rowIdx * (CR80_HEIGHT_MM + gapY);
      doc.addImage(imgPng, 'PNG', x, y, CR80_WIDTH_MM, CR80_HEIGHT_MM, undefined, 'FAST');
      drawCutBorder(x, y);
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const fileName = `ID-Cards-Bulk-A4-${workers.length}-workers-${today}.pdf`;
  doc.save(fileName);
  return fileName;
}
