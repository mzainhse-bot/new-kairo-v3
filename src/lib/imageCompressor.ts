import { MAX_PHOTO_DATA_URL_LENGTH } from './validation';

/**
 * Center-crops and compresses an image or video frame into a crisp CR80-ready
 * portrait JPEG Data URL strictly kept under MAX_PHOTO_DATA_URL_LENGTH (~48 KB).
 */
export function compressPortraitSource(
  source: HTMLImageElement | HTMLVideoElement,
  sourceWidth: number,
  sourceHeight: number,
  mirrorHorizontal = false,
): string {
  if (!sourceWidth || !sourceHeight) {
    throw new Error('تعذّر قراءة أبعاد الصورة.');
  }

  const attempts: Array<{ w: number; h: number; q: number }> = [
    { w: 280, h: 340, q: 0.7 },
    { w: 280, h: 340, q: 0.64 },
    { w: 240, h: 292, q: 0.58 },
    { w: 200, h: 244, q: 0.52 },
  ];

  const targetRatio = 280 / 340;
  const srcRatio = sourceWidth / sourceHeight;
  let sx = 0;
  let sy = 0;
  let sw = sourceWidth;
  let sh = sourceHeight;

  if (srcRatio > targetRatio) {
    sw = Math.round(sourceHeight * targetRatio);
    sx = Math.round((sourceWidth - sw) / 2);
  } else if (srcRatio < targetRatio) {
    sh = Math.round(sourceWidth / targetRatio);
    sy = Math.round((sourceHeight - sh) / 2);
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('المتصفح لا يدعم معالجة الصورة.');
  }

  for (const { w, h, q } of attempts) {
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    if (mirrorHorizontal) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
    ctx.restore();

    const dataUrl = canvas.toDataURL('image/jpeg', q);
    if (dataUrl.length <= MAX_PHOTO_DATA_URL_LENGTH) {
      return dataUrl;
    }
  }

  throw new Error('حجم الصورة لا يزال كبيراً بعد الضغط. جرّب التقاط صورة أخرى.');
}

export async function compressImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('الملف المختار ليس صورة. اختر صورة بصيغة JPG أو PNG أو WebP.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('حجم الملف كبير جداً (أقصى حد 15 ميجابايت قبل الضغط).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذّر تحميل الصورة المختارة.'));
      el.src = objectUrl;
    });
    return compressPortraitSource(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function estimateDataUrlKb(dataUrl: string): number {
  const base64Part = dataUrl.split(',')[1] || '';
  return Math.max(1, Math.round((base64Part.length * 0.75) / 1024));
}

export { compressImageCanvas } from './readOptimizer';
