import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, Link2, RefreshCcw, Trash2, Upload, X } from 'lucide-react';
import { compressImageFile, compressPortraitSource, estimateDataUrlKb } from '../lib/imageCompressor';
import { isSafePhotoDataUrl } from '../lib/validation';
import { WorkerPhoto } from './WorkerPhoto';

interface WorkerPhotoPickerProps {
  value: string;
  workerName: string;
  onChange: (value: string) => void;
}

export function WorkerPhotoPicker({ value, workerName, onChange }: WorkerPhotoPickerProps) {
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCamInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [showUrlField, setShowUrlField] = useState(false);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopStream();
    };
  }, [stopStream]);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      setCameraError(null);
      setCameraLoading(true);
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error('UNSUPPORTED');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 640 },
            height: { ideal: 800 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (err) {
        const isNotSupported = err instanceof Error && err.message === 'UNSUPPORTED';
        if (isNotSupported) {
          setCameraOpen(false);
          nativeCamInputRef.current?.click();
          return;
        }
        setCameraError(
          'تعذّر فتح الكاميرا مباشرة (تحقق من صلاحية الكاميرا في المتصفح أو استخدم زر «كاميرا الهاتف» بالأسفل).',
        );
      } finally {
        setCameraLoading(false);
      }
    },
    [stopStream],
  );

  const openCamera = () => {
    setPhotoError(null);
    setCameraOpen(true);
    void startCamera(facingMode);
  };

  const closeCamera = () => {
    stopStream();
    setCameraOpen(false);
    setCameraError(null);
  };

  const flipCamera = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    void startCamera(next);
  };

  const captureFrame = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('الكاميرا ليست جاهزة بعد، انتظر لحظة وحاول مرة أخرى.');
      return;
    }
    try {
      const dataUrl = compressPortraitSource(
        video,
        video.videoWidth,
        video.videoHeight,
        facingMode === 'user',
      );
      onChange(dataUrl);
      closeCamera();
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'تعذّر التقاط الصورة.');
    }
  };

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProcessing(true);
    setPhotoError(null);
    try {
      const dataUrl = await compressImageFile(file);
      onChange(dataUrl);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'تعذّر قراءة الصورة.');
    } finally {
      setProcessing(false);
    }
  };

  const isEmbedded = isSafePhotoDataUrl(value);

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
        <WorkerPhoto
          src={value}
          alt={workerName || 'صورة العامل'}
          className="w-24 h-28 rounded-xl border-2 border-[#d4af37] shadow-xs"
        />

        <div className="flex-1 min-w-0 space-y-2.5 w-full">
          <div>
            <div className="text-xs font-bold text-[#0f2a4d]">
              الصورة الشخصية للكارنيه وQR
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              التقط صورة بالكاميرا أو ارفعها من التليفون — تُقص وتُضغط تلقائياً لتناسب الكارنيه بسرعة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={processing}
              onClick={openCamera}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] disabled:opacity-60 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              التقاط بالكاميرا
            </button>

            <button
              type="button"
              disabled={processing}
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#0f2a4d] bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              {processing ? 'جاري الضغط...' : 'رفع من التليفون'}
            </button>

            {value && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setPhotoError(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                title="حذف الصورة"
              >
                <Trash2 className="w-3.5 h-3.5" />
                حذف
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            {isEmbedded ? (
              <span className="text-emerald-700 font-semibold">
                جاهزة للكارنيه ({estimateDataUrlKb(value)} KB مضغوطة تلقائياً)
              </span>
            ) : value ? (
              <span className="text-slate-600 truncate max-w-xs" dir="ltr">
                {value}
              </span>
            ) : (
              <span className="text-slate-400">لم تُضف صورة بعد</span>
            )}

            <button
              type="button"
              onClick={() => setShowUrlField((p) => !p)}
              className="inline-flex items-center gap-1 text-slate-500 hover:text-[#0f2a4d] cursor-pointer"
            >
              <Link2 className="w-3 h-3" />
              {showUrlField ? 'إخفاء الرابط' : 'أو رابط صورة'}
            </button>
          </div>

          {showUrlField && (
            <input
              type="url"
              dir="ltr"
              value={isEmbedded ? '' : value}
              onChange={(e) => onChange(e.target.value)}
              placeholder="https://example.com/photo.jpg"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
            />
          )}
        </div>
      </div>

      {photoError && (
        <div className="px-3 py-2 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {photoError}
        </div>
      )}

      {/* Hidden gallery & native mobile camera inputs */}
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileSelected}
        className="hidden"
      />
      <input
        ref={nativeCamInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileSelected}
        className="hidden"
      />

      {/* Live Camera Capture Overlay */}
      {cameraOpen && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/85 flex items-center justify-center p-4"
          onClick={closeCamera}
        >
          <div
            className="bg-white rounded-2xl w-full max-w-sm overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <div className="text-sm font-bold text-[#0f2a4d]">التقاط صورة العامل</div>
              <button
                type="button"
                onClick={closeCamera}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
                aria-label="إغلاق الكاميرا"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative bg-slate-950 aspect-[280/340] w-full overflow-hidden flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover ${facingMode === 'user' ? 'scale-x-[-1]' : ''}`}
              />
              {/* Subtle portrait alignment frame */}
              <div className="pointer-events-none absolute inset-6 border-2 border-dashed border-[#d4af37]/75 rounded-2xl" />
              {cameraLoading && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 text-white text-xs font-semibold">
                  جاري تشغيل الكاميرا...
                </div>
              )}
              {cameraError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-5 bg-slate-950/90 text-center gap-3">
                  <p className="text-xs text-red-200 leading-relaxed">{cameraError}</p>
                  <button
                    type="button"
                    onClick={() => {
                      closeCamera();
                      nativeCamInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#f97316] rounded-lg hover:bg-[#ea580c] cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    فتح كاميرا الهاتف مباشرة
                  </button>
                </div>
              )}
            </div>

            <div className="p-4 flex items-center justify-between gap-2 bg-slate-50 border-t border-slate-200">
              <button
                type="button"
                onClick={flipCamera}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                title="تبديل الكاميرا"
              >
                <RefreshCcw className="w-3.5 h-3.5" />
                قلب
              </button>

              <button
                type="button"
                disabled={cameraLoading || Boolean(cameraError)}
                onClick={captureFrame}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-50 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                التقاط وحفظ الصورة
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
