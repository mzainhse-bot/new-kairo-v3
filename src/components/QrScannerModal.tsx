import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertTriangle,
  Camera,
  ImageUp,
  Keyboard,
  Loader2,
  QrCode,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { extractQrLookupToken } from '../lib/validation';

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onScan: (token: string) => void;
}

const READER_ELEMENT_ID = 'rmed-qr-reader';

function formatCameraErrorAr(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  const name = (err as { name?: string } | null)?.name || '';
  const combined = `${name} ${msg}`.toLowerCase();

  if (combined.includes('notallowed') || combined.includes('permission') || combined.includes('denied')) {
    return 'تم رفض إذن الكاميرا. اسمح للمتصفح بالوصول إلى الكاميرا من إعدادات الموقع أو استخدم رفع صورة الـ QR أو الإدخال اليدوي بالأسفل.';
  }
  if (combined.includes('notfound') || combined.includes('no camera') || combined.includes('devicesnotfound')) {
    return 'لم يتم العثور على كاميرا متاحة على هذا الجهاز. يمكنك رفع صورة كود الـ QR أو إدخال كود العامل يدوياً بالأسفل.';
  }
  if (combined.includes('notreadable') || combined.includes('trackstart') || combined.includes('in use')) {
    return 'الكاميرا مستخدمة حالياً بواسطة تطبيق آخر. أغلق التطبيق الآخر ثم أعد المحاولة أو استخدم رفع الصورة/الإدخال اليدوي.';
  }
  if (combined.includes('insecure') || combined.includes('https')) {
    return 'المتصفح يتطلب اتصالاً آمناً (HTTPS) لتشغيل الكاميرا. استخدم رفع صورة الـ QR أو الإدخال اليدوي بالأسفل.';
  }
  return 'تعذّر تشغيل الكاميرا الخلفية على هذا الجهاز. يمكنك رفع صورة الـ QR أو إدخال كود العامل يدوياً بالأسفل.';
}

export function QrScannerModal({ open, onClose, onScan }: QrScannerModalProps) {
  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'active' | 'error'>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [decodingImage, setDecodingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const runningRef = useRef(false);
  const handledRef = useRef(false);
  const mountedRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopAndClearScanner = useCallback(async () => {
    const instance = scannerRef.current;
    if (!instance) return;
    try {
      if (runningRef.current || instance.isScanning) {
        await instance.stop();
      }
    } catch {
      // Ignore stop errors if camera was already halted
    } finally {
      runningRef.current = false;
    }
    try {
      instance.clear();
    } catch {
      // Ignore DOM clear errors
    }
  }, []);

  const handleDecodedValue = useCallback(
    async (decodedText: string) => {
      if (handledRef.current) return;
      console.log('[QR SCANNED]', decodedText);
      const token = extractQrLookupToken(decodedText);
      if (!token) {
        setManualError('الكود الممسوح لا يحتوي على معرّف عامل صالح. حاول مرة أخرى أو أدخل الكود يدوياً.');
        return;
      }
      handledRef.current = true;
      await stopAndClearScanner();
      onClose();
      onScan(token);
    },
    [onClose, onScan, stopAndClearScanner],
  );

  const startCamera = useCallback(async () => {
    if (!open) return;
    setCameraError(null);
    setCameraState('starting');
    handledRef.current = false;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      if (mountedRef.current) {
        setCameraState('error');
        setCameraError(
          'المتصفح الحالي لا يدعم تشغيل الكاميرا مباشرة. استخدم رفع صورة كود الـ QR أو الإدخال اليدوي بالأسفل.',
        );
      }
      return;
    }

    await stopAndClearScanner();

    try {
      const container = document.getElementById(READER_ELEMENT_ID);
      if (!container) {
        throw new Error('scanner container missing');
      }
      const instance = new Html5Qrcode(READER_ELEMENT_ID, { verbose: false });
      scannerRef.current = instance;

      await instance.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 220, height: 220 },
          aspectRatio: 1.0,
        },
        (decodedText) => {
          void handleDecodedValue(decodedText);
        },
        () => {
          // Ignore per-frame decode misses while scanning
        },
      );

      runningRef.current = true;
      if (mountedRef.current) {
        setCameraState('active');
      } else {
        await stopAndClearScanner();
      }
    } catch (err) {
      runningRef.current = false;
      if (mountedRef.current) {
        setCameraState('error');
        setCameraError(formatCameraErrorAr(err));
      }
    }
  }, [handleDecodedValue, open, stopAndClearScanner]);

  useEffect(() => {
    mountedRef.current = true;
    if (!open) {
      void stopAndClearScanner();
      setCameraState('idle');
      setCameraError(null);
      setManualError(null);
      setImageError(null);
      setManualInput('');
      return;
    }

    const timer = window.setTimeout(() => {
      void startCamera();
    }, 60);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void stopAndClearScanner().finally(onClose);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      void stopAndClearScanner();
    };
  }, [open, onClose, startCamera, stopAndClearScanner]);

  const handleImageFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImageError(null);
    setManualError(null);
    setDecodingImage(true);
    try {
      await stopAndClearScanner();
      if (mountedRef.current) setCameraState('idle');

      let instance = scannerRef.current;
      if (!instance) {
        instance = new Html5Qrcode(READER_ELEMENT_ID, { verbose: false });
        scannerRef.current = instance;
      }
      const decodedText = await instance.scanFile(file, false);
      await handleDecodedValue(decodedText);
    } catch {
      if (mountedRef.current) {
        setImageError('تعذّر قراءة كود QR من الصورة المختارة. تأكد أن الكود واضح ومقروء أو أدخل الكود يدوياً.');
      }
    } finally {
      if (mountedRef.current) setDecodingImage(false);
    }
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    setManualError(null);
    const token = extractQrLookupToken(manualInput);
    if (!token) {
      setManualError('أدخل كود العامل أو رابط QR صالح (مثال: RM-9751).');
      return;
    }
    void handleDecodedValue(manualInput.trim());
  };

  const handleClose = () => {
    void stopAndClearScanner().finally(onClose);
  };

  if (!open) return null;

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label="ماسح كود QR"
    >
      <div
        className="w-full max-w-lg bg-slate-900/90 backdrop-blur-xl border border-white/20 rounded-2xl text-white shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/40 text-amber-300 flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
                مسح كود الـ QR لفتح ملف العامل
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                الكاميرا الخلفية · رفع صورة QR · أو إدخال الكود يدوياً
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
            aria-label="إغلاق الماسح"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Camera viewport */}
          <div className="relative rounded-2xl overflow-hidden border border-white/20 bg-slate-950/90 min-h-[250px] flex flex-col items-center justify-center">
            <div id={READER_ELEMENT_ID} className="w-full" />

            {cameraState === 'starting' && (
              <div className="absolute inset-0 bg-slate-950/85 flex flex-col items-center justify-center gap-2 text-xs text-slate-200 p-4 text-center">
                <Loader2 className="w-6 h-6 animate-spin text-amber-300" />
                <span>جاري تشغيل الكاميرا الخلفية...</span>
              </div>
            )}

            {cameraState === 'error' && (
              <div className="absolute inset-0 bg-slate-950/92 flex flex-col items-center justify-center gap-3 p-5 text-center">
                <AlertTriangle className="w-7 h-7 text-amber-300" />
                <p className="text-xs text-amber-100 leading-relaxed max-w-sm">
                  {cameraError}
                </p>
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  إعادة تشغيل الكاميرا
                </button>
              </div>
            )}

            {cameraState === 'idle' && !decodingImage && (
              <div className="p-6 text-center space-y-3">
                <Camera className="w-7 h-7 text-slate-400 mx-auto" />
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  تشغيل الكاميرا الخلفية
                </button>
              </div>
            )}
          </div>

          {/* Instant Fallback 1: Upload QR Image */}
          <div className="bg-white/5 border border-white/15 rounded-xl p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
                <ImageUp className="w-4 h-4 text-sky-300" />
                <span>أو قراءة كود QR من صورة محفوظة</span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleImageFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={decodingImage}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-sky-500/25 hover:bg-sky-500/35 border border-sky-300/40 rounded-lg cursor-pointer disabled:opacity-60"
              >
                {decodingImage ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ImageUp className="w-3.5 h-3.5" />
                )}
                {decodingImage ? 'جاري فك الصورة...' : 'رفع صورة QR'}
              </button>
            </div>
            {imageError && (
              <p className="text-[11px] text-amber-200 font-medium">{imageError}</p>
            )}
          </div>

          {/* Instant Fallback 2: Manual Code or URL Input */}
          <form onSubmit={handleManualSubmit} className="bg-white/5 border border-white/15 rounded-xl p-3.5 space-y-2.5">
            <label
              htmlFor="rmed-qr-manual-input"
              className="flex items-center gap-2 text-xs font-bold text-slate-100"
            >
              <Keyboard className="w-4 h-4 text-emerald-300" />
              <span>أو أدخل كود العامل / الرابط يدوياً</span>
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="rmed-qr-manual-input"
                type="text"
                dir="ltr"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="RM-9751 أو رابط QR الكامل"
                className="flex-1 px-3.5 py-2 text-xs sm:text-sm font-mono text-white placeholder:text-slate-400 bg-slate-950/60 border border-white/20 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] hover:bg-[#ea580c] rounded-xl cursor-pointer whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" />
                فتح الملف
              </button>
            </div>
            {manualError && (
              <p className="text-[11px] text-rose-200 font-medium">{manualError}</p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
