import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  CreditCard,
  FileText,
  Info,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { COMMON_HEALTH, COMMON_JOBS, COMMON_KIN, type Worker, type WorkerStatus } from '../types';
import { parseEgyptianNationalId } from '../lib/egyptianId';
import {
  computeNextSequentialWorkerCode,
  findDuplicateWorkerCodeLocal,
  formatFirestoreSaveError,
  type SaveWorkerResult,
} from '../lib/hseService';
import { getCachedHseTeams, loadHseTeams } from '../lib/hseTeamsService';
import type { NextWorkerCodeResult } from '../lib/v3MigratedAdapter';
import {
  buildQrUrl,
  getTodayIso,
  normalizeForeignIdNumber,
  normalizeWorkerCode,
  readLocalWorkerIdCardFront,
  validateForeignIdNumber,
  validateWorkerInput,
  writeLocalWorkerIdCardFront,
  type WorkerFormInput,
} from '../lib/validation';
import { WorkerPhotoPicker } from './WorkerPhotoPicker';

async function compressIdCardImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('الملف المختار ليس صورة. اختر صورة بصيغة JPG أو PNG أو WebP.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('حجم الصورة كبير جداً (الحد الأقصى 15 ميجابايت قبل الضغط).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذّر قراءة صورة الهوية / الجواز.'));
      el.src = objectUrl;
    });
    const w0 = img.naturalWidth || img.width || 1;
    const h0 = img.naturalHeight || img.height || 1;
    const attempts: Array<{ maxDim: number; q: number }> = [
      { maxDim: 1200, q: 0.72 },
      { maxDim: 1000, q: 0.62 },
      { maxDim: 800, q: 0.56 },
      { maxDim: 640, q: 0.48 },
    ];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('المتصفح لا يدعم ضغط الصور.');
    for (const { maxDim, q } of attempts) {
      const ratio = Math.min(1, maxDim / Math.max(w0, h0));
      const w = Math.max(1, Math.round(w0 * ratio));
      const h = Math.max(1, Math.round(h0 * ratio));
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      if (dataUrl.length <= 210000) return dataUrl;
    }
    throw new Error('حجم صورة الهوية لا يزال كبيراً بعد الضغط. جرّب التقاط صورة أوضح.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function compressMedicalQuestionnaireImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('الملف المختار ليس صورة. اختر صورة بصيغة JPG أو PNG أو WebP.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('حجم الصورة كبير جداً (الحد الأقصى 15 ميجابايت قبل الضغط).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذّر قراءة صورة الاستبيان الطبي.'));
      el.src = objectUrl;
    });
    const w0 = img.naturalWidth || img.width || 1;
    const h0 = img.naturalHeight || img.height || 1;
    // Resize up to 1200px max width and compress progressively to keep Supabase rows fast & compact
    const attempts: Array<{ maxWidth: number; q: number }> = [
      { maxWidth: 1200, q: 0.72 },
      { maxWidth: 1200, q: 0.58 },
      { maxWidth: 1000, q: 0.54 },
      { maxWidth: 840, q: 0.48 },
    ];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('المتصفح لا يدعم ضغط الصور.');
    for (const { maxWidth, q } of attempts) {
      const ratio = Math.min(1, maxWidth / w0);
      const w = Math.max(1, Math.round(w0 * ratio));
      const h = Math.max(1, Math.round(h0 * ratio));
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      if (dataUrl.length <= 220000) return dataUrl;
    }
    throw new Error('حجم صورة الاستبيان لا يزال كبيراً بعد الضغط. جرّب صورة أوضح أو أقل حجماً.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface WorkerFormModalProps {
  open: boolean;
  editingWorker?: Worker | null;
  workers?: Worker[];
  onClose: () => void;
  onSave: (
    input: WorkerFormInput,
    isEdit: boolean,
    originalCode?: string,
    originalDocId?: string,
  ) => Promise<SaveWorkerResult>;
}

const EMPTY_FORM: WorkerFormInput = {
  code: '',
  name: '',
  nameEn: '',
  nationalId: '',
  idType: 'egyptian',
  nationality: 'مصري',
  job: 'عامل',
  company: 'RMED Contracting',
  hireDate: getTodayIso(),
  health: 'سليم',
  phone: '',
  emergency: '',
  kin: 'أخ',
  status: 'Active',
  notes: '',
  isRehab: false,
  photoUrl: '',
  idCardFrontImage: '',
  idCardBackImage: '',
  medicalQuestionnaireImages: [],
};

export function WorkerFormModal({
  open,
  editingWorker,
  workers = [],
  onClose,
  onSave,
}: WorkerFormModalProps) {
  const [form, setForm] = useState<WorkerFormInput>(EMPTY_FORM);
  const [seqInfo, setSeqInfo] = useState<NextWorkerCodeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [idCardProcessing, setIdCardProcessing] = useState(false);
  const [idCardError, setIdCardError] = useState<string | null>(null);
  const [idCardBackProcessing, setIdCardBackProcessing] = useState(false);
  const [idCardBackError, setIdCardBackError] = useState<string | null>(null);
  const [medProcessing, setMedProcessing] = useState(false);
  const [medError, setMedError] = useState<string | null>(null);
  const [registeredTeamCompanies, setRegisteredTeamCompanies] = useState<string[]>([]);
  const idCardCamInputRef = useRef<HTMLInputElement | null>(null);
  const idCardFileInputRef = useRef<HTMLInputElement | null>(null);
  const idCardBackCamInputRef = useRef<HTMLInputElement | null>(null);
  const idCardBackFileInputRef = useRef<HTMLInputElement | null>(null);
  const medFileInputRef = useRef<HTMLInputElement | null>(null);

  const isEdit = Boolean(editingWorker);
  const originalCode = editingWorker?.code;
  const originalDocId = editingWorker
    ? String(editingWorker.docId || editingWorker.workerId || editingWorker.code || '').trim() || undefined
    : undefined;

  useEffect(() => {
    if (!open) return;
    setError(null);
    setIdCardError(null);
    setIdCardBackError(null);
    setMedError(null);

    // Load registered companies from cached HSE Teams (0 reads when cached)
    const cachedTeams = getCachedHseTeams();
    if (cachedTeams?.companies?.length) {
      setRegisteredTeamCompanies(
        cachedTeams.companies.map((c) => (c.name || '').trim()).filter(Boolean),
      );
    } else {
      void loadHseTeams(false)
        .then((res) => {
          setRegisteredTeamCompanies(
            (res.snapshot.companies || []).map((c) => (c.name || '').trim()).filter(Boolean),
          );
        })
        .catch(() => {
          // Non-blocking: fall back to unique companies from workers list
        });
    }

    if (editingWorker) {
      setSeqInfo(null);
      const localIdCard = readLocalWorkerIdCardFront(editingWorker.code);
      const rawNid = (editingWorker.nationalId || '').replace(/\s+/g, '').trim();
      const inferredIdType: 'egyptian' | 'foreign' =
        editingWorker.idType === 'foreign' ||
        (rawNid.length > 0 && !/^\d{14}$/.test(rawNid))
          ? 'foreign'
          : 'egyptian';
      setForm({
        code: editingWorker.code,
        name: editingWorker.name || '',
        nameEn: editingWorker.nameEn || '',
        nationalId: editingWorker.nationalId || '',
        idType: inferredIdType,
        nationality: editingWorker.nationality || (inferredIdType === 'egyptian' ? 'مصري' : ''),
        job: editingWorker.job || '',
        company: editingWorker.company || '',
        hireDate: editingWorker.hireDate || '',
        health: editingWorker.health || 'سليم',
        phone: editingWorker.phone || '',
        emergency: editingWorker.emergency || '',
        kin: editingWorker.kin || '',
        status: editingWorker.status || 'Active',
        notes: editingWorker.notes || '',
        isRehab: Boolean(editingWorker.isRehab),
        photoUrl: editingWorker.photoUrl || '',
        idCardFrontImage: editingWorker.idCardFrontImage || localIdCard || '',
        idCardBackImage: editingWorker.idCardBackImage || '',
        medicalQuestionnaireImages: Array.isArray(editingWorker.medicalQuestionnaireImages)
          ? editingWorker.medicalQuestionnaireImages.slice(0, 2)
          : [],
      });
    } else {
      const nextSeq = computeNextSequentialWorkerCode(workers);
      setSeqInfo(nextSeq);
      setForm({
        ...EMPTY_FORM,
        code: nextSeq.nextCode,
        hireDate: getTodayIso(),
        idCardFrontImage: '',
        idCardBackImage: '',
        medicalQuestionnaireImages: [],
      });
    }
    // Intentionally compute sequence on modal open/switch only so typing doesn't reset the field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingWorker]);

  const isForeign = form.idType === 'foreign';

  const nidAnalysis = useMemo(() => {
    if (isForeign) return null;
    const cleaned = form.nationalId.replace(/[\s-]/g, '');
    if (!cleaned) return null;
    return parseEgyptianNationalId(cleaned);
  }, [form.nationalId, isForeign]);

  const foreignIdAnalysis = useMemo(() => {
    if (!isForeign) return null;
    const trimmed = form.nationalId.trim();
    if (!trimmed) return null;
    return validateForeignIdNumber(trimmed);
  }, [form.nationalId, isForeign]);

  const duplicateIdentityMatch = useMemo(() => {
    const normalized = normalizeForeignIdNumber(form.nationalId);
    if (!normalized) return null;
    if (!isForeign && normalized.length < 14) return null;
    if (isForeign && normalized.replace(/-/g, '').length < 5) return null;
    const selfCode = isEdit ? normalizeWorkerCode(originalCode || '') : '';
    return (
      workers.find(
        (w) =>
          normalizeForeignIdNumber(w.nationalId || '') === normalized &&
          (!isEdit ||
            (normalizeWorkerCode(w.code) !== selfCode &&
              (!originalDocId || w.docId !== originalDocId))),
      ) || null
    );
  }, [form.nationalId, isForeign, workers, isEdit, originalCode, originalDocId]);

  const availableCompanies = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const pushUnique = (raw: string | undefined | null) => {
      const clean = String(raw || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(clean);
    };
    for (const name of registeredTeamCompanies) pushUnique(name);
    for (const w of workers) pushUnique(w.company);
    return out.sort((a, b) => a.localeCompare(b, 'ar'));
  }, [registeredTeamCompanies, workers]);

  const normalizedCodeValue = normalizeWorkerCode(form.code);

  const duplicateCodeMatch = useMemo(() => {
    if (!normalizedCodeValue) return null;
    return findDuplicateWorkerCodeLocal(
      normalizedCodeValue,
      workers,
      isEdit ? originalCode : undefined,
    );
  }, [normalizedCodeValue, workers, isEdit, originalCode]);

  const liveQrPreviewUrl = useMemo(() => {
    if (!normalizedCodeValue || typeof window === 'undefined') return '';
    return buildQrUrl(window.location.origin, normalizedCodeValue);
  }, [normalizedCodeValue]);

  const isCodeChanged =
    isEdit &&
    Boolean(originalCode) &&
    normalizedCodeValue !== normalizeWorkerCode(originalCode || '');

  if (!open) return null;

  const updateField = <K extends keyof WorkerFormInput>(key: K, value: WorkerFormInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleIdCardFileSelected = async (
    e: ChangeEvent<HTMLInputElement>,
    side: 'front' | 'back' = 'front',
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (side === 'back') {
      setIdCardBackProcessing(true);
      setIdCardBackError(null);
    } else {
      setIdCardProcessing(true);
      setIdCardError(null);
    }
    try {
      const compressed = await compressIdCardImage(file);
      updateField(side === 'back' ? 'idCardBackImage' : 'idCardFrontImage', compressed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذّر معالجة صورة البطاقة / الجواز.';
      if (side === 'back') setIdCardBackError(msg);
      else setIdCardError(msg);
    } finally {
      if (side === 'back') setIdCardBackProcessing(false);
      else setIdCardProcessing(false);
    }
  };

  const handleMedicalFilesSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0) return;

    const currentImages = Array.isArray(form.medicalQuestionnaireImages)
      ? form.medicalQuestionnaireImages
      : [];
    const remainingSlots = 2 - currentImages.length;
    if (remainingSlots <= 0) {
      setMedError('يمكن رفع صورتين كحد أقصى للاستبيان الطبي. احذف صورة أولاً لاستبدالها.');
      return;
    }

    const toProcess = fileList.slice(0, remainingSlots);
    setMedProcessing(true);
    setMedError(
      fileList.length > remainingSlots
        ? `تم اختيار أول ${remainingSlots} صورة فقط (الحد الأقصى صورتان).`
        : null,
    );
    try {
      const compressedList: string[] = [];
      for (const f of toProcess) {
        const compressed = await compressMedicalQuestionnaireImage(f);
        compressedList.push(compressed);
      }
      updateField('medicalQuestionnaireImages', [...currentImages, ...compressedList].slice(0, 2));
    } catch (err) {
      setMedError(err instanceof Error ? err.message : 'تعذّر معالجة صور الاستبيان الطبي.');
    } finally {
      setMedProcessing(false);
    }
  };

  const handleRemoveMedicalImage = (index: number) => {
    setMedError(null);
    const currentImages = Array.isArray(form.medicalQuestionnaireImages)
      ? form.medicalQuestionnaireImages
      : [];
    updateField(
      'medicalQuestionnaireImages',
      currentImages.filter((_, i) => i !== index),
    );
  };

  const handleRegenerateCode = () => {
    const nextSeq = computeNextSequentialWorkerCode(workers);
    setSeqInfo(nextSeq);
    updateField('code', nextSeq.nextCode);
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const validationErr = validateWorkerInput(form);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    const normalizedCode = normalizeWorkerCode(form.code);
    const dup = findDuplicateWorkerCodeLocal(
      normalizedCode,
      workers,
      isEdit ? originalCode : undefined,
    );
    if (dup) {
      setError('هذا الكود مستخدم لعامل آخر بالفعل — يرجى اختيار رقم مختلف');
      return;
    }
    const normalizedIdentity = isForeign
      ? normalizeForeignIdNumber(form.nationalId)
      : form.nationalId.replace(/[\s-]/g, '');

    setSaving(true);
    try {
      await onSave(
        {
          ...form,
          code: normalizedCode,
          nationalId: normalizedIdentity,
          idType: isForeign ? 'foreign' : 'egyptian',
          nationality: (form.nationality || (isForeign ? '' : 'مصري')).trim(),
          idCardFrontImage: form.idCardFrontImage || '',
          idCardBackImage: form.idCardBackImage || '',
          medicalQuestionnaireImages: Array.isArray(form.medicalQuestionnaireImages)
            ? form.medicalQuestionnaireImages.slice(0, 2)
            : [],
        },
        isEdit,
        originalCode,
        originalDocId,
      );
      // Only persist local ID card image AFTER save succeeds
      writeLocalWorkerIdCardFront(normalizedCode, form.idCardFrontImage || '', originalCode);
      onClose();
    } catch (err) {
      console.error('[SAVE ERROR]', err);
      setError(
        formatFirestoreSaveError(err, `workers/${isEdit ? originalDocId || normalizedCode : normalizedCode}`),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 no-print"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-bold text-[#0f2a4d]">
              {isEdit ? `تعديل بيانات العامل (${originalCode})` : 'تسجيل عامل جديد وربطه بـ QR'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              يدعم الرقم القومي المصري (14 رقم · 18–60 سنة) وجوازات السفر/الإقامة للعمالة الأجنبية مع فحص التكرار التلقائي.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div
              role="alert"
              className="px-4 py-3 text-sm font-bold text-red-900 bg-red-100 border-2 border-red-400 rounded-lg flex items-start gap-2 shadow-sm"
            >
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div>لم يتم حفظ العامل في قاعدة البيانات!</div>
                <div className="text-xs font-semibold text-red-800">{error}</div>
              </div>
            </div>
          )}

          {/* Photo from phone gallery or live camera */}
          <WorkerPhotoPicker
            value={form.photoUrl}
            workerName={form.name}
            onChange={(val) => updateField('photoUrl', val)}
          />

          {/* National ID Card / Passport Front & Back Images (Admin-only · protected from Public QR) */}
          <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 space-y-4 text-white shadow-lg">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#f97316]/20 border border-[#f97316]/40 flex items-center justify-center shrink-0">
                  <CreditCard className="w-5 h-5 text-[#f97316]" />
                </div>
                <div>
                  <div className="text-xs font-extrabold text-white">
                    صور البطاقة الشخصية / جواز السفر (الوجه الأمامي والخلفي)
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    تُضغط الصور تلقائياً (حتى 1200px) وتُحفظ في ملف العامل فقط
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-bold">
                <ShieldCheck className="w-3 h-3" />
                محمية في QR العام — للمشرفين فقط
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Front Side */}
              <div className="space-y-2.5 rounded-xl bg-slate-950/35 border border-white/15 p-3">
                <div className="text-[11px] font-bold text-slate-200">الوجه الأمامي</div>
                {form.idCardFrontImage ? (
                  <div className="relative w-full aspect-[1.58/1] rounded-xl overflow-hidden border border-white/25 bg-slate-950 shadow-md">
                    <img
                      src={form.idCardFrontImage}
                      alt="صورة البطاقة الشخصية (الوجه الأمامي)"
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => updateField('idCardFrontImage', '')}
                      className="absolute top-1.5 left-1.5 p-1 rounded-full bg-red-600/90 hover:bg-red-700 text-white shadow cursor-pointer"
                      title="حذف الوجه الأمامي"
                      aria-label="حذف الوجه الأمامي"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="w-full aspect-[1.58/1] rounded-xl border border-dashed border-white/25 bg-slate-950/45 flex flex-col items-center justify-center gap-1 text-slate-300">
                    <CreditCard className="w-6 h-6 text-slate-400" />
                    <span className="text-[10px] font-semibold">لا توجد صورة أمامية</span>
                  </div>
                )}

                <input
                  ref={idCardCamInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => void handleIdCardFileSelected(e, 'front')}
                />
                <input
                  ref={idCardFileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleIdCardFileSelected(e, 'front')}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={idCardProcessing}
                    onClick={() => idCardCamInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-white disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {idCardProcessing ? 'جاري الضغط...' : 'كاميرا'}
                  </button>
                  <button
                    type="button"
                    disabled={idCardProcessing}
                    onClick={() => idCardFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    رفع
                  </button>
                  {form.idCardFrontImage && (
                    <button
                      type="button"
                      onClick={() => updateField('idCardFrontImage', '')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-red-200 cursor-pointer transition-colors"
                    >
                      <X className="w-3 h-3" />
                      إزالة
                    </button>
                  )}
                </div>

                {idCardError && (
                  <div className="text-[11px] font-bold text-red-200 bg-red-500/20 border border-red-400/40 rounded-lg px-2.5 py-1.5">
                    {idCardError}
                  </div>
                )}
              </div>

              {/* Back Side */}
              <div className="space-y-2.5 rounded-xl bg-slate-950/35 border border-white/15 p-3">
                <div className="text-[11px] font-bold text-slate-200">الوجه الخلفي (اختياري)</div>
                {form.idCardBackImage ? (
                  <div className="relative w-full aspect-[1.58/1] rounded-xl overflow-hidden border border-white/25 bg-slate-950 shadow-md">
                    <img
                      src={form.idCardBackImage}
                      alt="صورة البطاقة الشخصية (الوجه الخلفي)"
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => updateField('idCardBackImage', '')}
                      className="absolute top-1.5 left-1.5 p-1 rounded-full bg-red-600/90 hover:bg-red-700 text-white shadow cursor-pointer"
                      title="حذف الوجه الخلفي"
                      aria-label="حذف الوجه الخلفي"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="w-full aspect-[1.58/1] rounded-xl border border-dashed border-white/25 bg-slate-950/45 flex flex-col items-center justify-center gap-1 text-slate-300">
                    <CreditCard className="w-6 h-6 text-slate-400" />
                    <span className="text-[10px] font-semibold">لا توجد صورة خلفية</span>
                  </div>
                )}

                <input
                  ref={idCardBackCamInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => void handleIdCardFileSelected(e, 'back')}
                />
                <input
                  ref={idCardBackFileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleIdCardFileSelected(e, 'back')}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={idCardBackProcessing}
                    onClick={() => idCardBackCamInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-white disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {idCardBackProcessing ? 'جاري الضغط...' : 'كاميرا'}
                  </button>
                  <button
                    type="button"
                    disabled={idCardBackProcessing}
                    onClick={() => idCardBackFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    رفع
                  </button>
                  {form.idCardBackImage && (
                    <button
                      type="button"
                      onClick={() => updateField('idCardBackImage', '')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-red-200 cursor-pointer transition-colors"
                    >
                      <X className="w-3 h-3" />
                      إزالة
                    </button>
                  )}
                </div>

                {idCardBackError && (
                  <div className="text-[11px] font-bold text-red-200 bg-red-500/20 border border-red-400/40 rounded-lg px-2.5 py-1.5">
                    {idCardBackError}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Medical Questionnaire Images (Optional, up to 2 compressed images — Admin-only) */}
          <div className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-4 space-y-3 text-white shadow-lg">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#f97316]/20 border border-[#f97316]/40 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5 text-[#f97316]" />
                </div>
                <div>
                  <div className="text-xs font-extrabold text-white">
                    صور الاستبيان الطبي (اختياري — حتى صورتين)
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    يتم ضغط الصور تلقائياً قبل الحفظ (حتى 1200px) وتظهر في ملف العامل فقط
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-bold">
                <ShieldCheck className="w-3 h-3" />
                محمية في QR العام — للمشرفين فقط
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {(form.medicalQuestionnaireImages || []).map((imgSrc, idx) => (
                <div
                  key={`medq-thumb-${idx}`}
                  className="relative w-32 h-24 rounded-xl overflow-hidden border border-white/25 bg-slate-950 shrink-0 shadow-md"
                >
                  <img
                    src={imgSrc}
                    alt={`صورة الاستبيان الطبي ${idx + 1}`}
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => handleRemoveMedicalImage(idx)}
                    className="absolute top-1.5 left-1.5 p-1 rounded-full bg-red-600/90 hover:bg-red-700 text-white shadow cursor-pointer"
                    title="حذف الصورة"
                    aria-label={`حذف صورة الاستبيان ${idx + 1}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                  <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-bold text-white">
                    صورة {idx + 1}
                  </span>
                </div>
              ))}

              {(form.medicalQuestionnaireImages?.length || 0) < 2 && (
                <div className="flex flex-col gap-2">
                  <input
                    ref={medFileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => void handleMedicalFilesSelected(e)}
                  />
                  <button
                    type="button"
                    disabled={medProcessing}
                    onClick={() => medFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-white/10 hover:bg-white/20 border border-dashed border-white/35 text-white disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    <Upload className="w-4 h-4 text-[#f97316]" />
                    {medProcessing
                      ? 'جاري ضغط الصور...'
                      : `رفع صور الاستبيان (${form.medicalQuestionnaireImages?.length || 0}/2)`}
                  </button>
                </div>
              )}
            </div>

            {medError && (
              <div className="text-[11px] font-bold text-red-200 bg-red-500/20 border border-red-400/40 rounded-lg px-2.5 py-1.5">
                {medError}
              </div>
            )}
          </div>

          {/* Core Identity & National ID */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                كود العامل (تسلسلي تلقائي — قابل للتعديل) *
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  value={form.code}
                  onChange={(e) => updateField('code', e.target.value.toUpperCase())}
                  placeholder={seqInfo?.nextCode || 'RM-1001'}
                  dir="ltr"
                  className={`flex-1 px-3.5 py-2.5 text-sm font-mono border rounded-lg focus:outline-none focus:ring-2 ${
                    duplicateCodeMatch
                      ? 'border-red-500 bg-red-50/40 text-red-900 focus:ring-red-600'
                      : 'border-slate-300 focus:ring-[#0f2a4d]'
                  }`}
                />
                {!isEdit && (
                  <button
                    type="button"
                    onClick={handleRegenerateCode}
                    title="إعادة التوليد التلقائي لآخر رقم + 1"
                    aria-label="إعادة توليد الكود تلقائياً"
                    className="inline-flex items-center justify-center w-10 h-10 shrink-0 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[#0f2a4d] cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
              </div>

              {duplicateCodeMatch && (
                <p className="mt-1.5 text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    هذا الكود مستخدم لعامل آخر بالفعل — يرجى اختيار رقم مختلف
                    {duplicateCodeMatch.name ? ` (${duplicateCodeMatch.name})` : ''}
                  </span>
                </p>
              )}

              {!duplicateCodeMatch && !isEdit && seqInfo?.lastCode && (
                <p className="mt-1 text-[11px] text-slate-500">
                  آخر كود مسجّل بالكاش:{' '}
                  <span className="font-mono font-bold text-slate-700" dir="ltr">
                    {seqInfo.lastCode}
                  </span>{' '}
                  ← المقترح:{' '}
                  <span className="font-mono font-bold text-emerald-700" dir="ltr">
                    {seqInfo.nextCode}
                  </span>
                </p>
              )}

              {!duplicateCodeMatch && liveQrPreviewUrl && (
                <p className="mt-1 text-[10px] text-slate-500 font-mono truncate" dir="ltr" title={liveQrPreviewUrl}>
                  QR: {liveQrPreviewUrl}
                </p>
              )}

              {isCodeChanged && !duplicateCodeMatch && (
                <p className="mt-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    سيتم نقل جميع سجلات العامل وتحديث كود الـ QR تلقائياً من{' '}
                    <span className="font-mono font-bold" dir="ltr">
                      {originalCode}
                    </span>{' '}
                    إلى{' '}
                    <span className="font-mono font-bold" dir="ltr">
                      {normalizedCodeValue}
                    </span>
                    .
                  </span>
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                الاسم الكامل (عربي) *
              </label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => updateField('name', e.target.value)}
                placeholder="أحمد محمود حسن"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
            </div>

            {/* Identity Type Toggle + Egyptian National ID OR Foreign Passport/Residency */}
            <div className="sm:col-span-2 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-700">
                  نوع الهوية / الجنسية *
                </label>
                <div className="inline-flex rounded-lg border border-slate-300 bg-slate-100 p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setForm((prev) => ({
                        ...prev,
                        idType: 'egyptian',
                        nationality: prev.nationality || 'مصري',
                        nationalId: prev.idType === 'foreign' ? '' : prev.nationalId,
                      }));
                    }}
                    className={`px-3 py-1 rounded-md transition-colors cursor-pointer ${
                      !isForeign
                        ? 'bg-[#0f2a4d] text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    مصري — رقم قومي 14 رقم
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setForm((prev) => ({
                        ...prev,
                        idType: 'foreign',
                        nationality: prev.nationality === 'مصري' ? '' : prev.nationality,
                        nationalId: prev.idType !== 'foreign' ? '' : prev.nationalId,
                      }));
                    }}
                    className={`px-3 py-1 rounded-md transition-colors cursor-pointer ${
                      isForeign
                        ? 'bg-[#0f2a4d] text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    أجنبي — جواز سفر / إقامة / هوية غير مصرية
                  </button>
                </div>
              </div>

              {!isForeign ? (
                <>
                  <label className="block text-xs font-semibold text-slate-700">
                    الرقم القومي (14 رقم — فحص تلقائي للعمر من 18 إلى 60 سنة) *
                  </label>
                  <input
                    type="text"
                    required
                    inputMode="numeric"
                    maxLength={14}
                    dir="ltr"
                    value={form.nationalId}
                    onChange={(e) =>
                      updateField('nationalId', e.target.value.replace(/[^\d]/g, '').slice(0, 14))
                    }
                    placeholder="29105141234567"
                    className={`w-full px-3.5 py-2.5 text-sm font-mono tracking-wider border rounded-lg focus:outline-none focus:ring-2 ${
                      duplicateIdentityMatch
                        ? 'border-amber-500 focus:ring-amber-500 bg-amber-50/40'
                        : nidAnalysis
                          ? nidAnalysis.valid && nidAnalysis.ageEligible
                            ? 'border-emerald-400 focus:ring-emerald-600 bg-emerald-50/30'
                            : form.nationalId.length === 14
                              ? 'border-red-400 focus:ring-red-600 bg-red-50/30'
                              : 'border-slate-300 focus:ring-[#0f2a4d]'
                          : 'border-slate-300 focus:ring-[#0f2a4d]'
                    }`}
                  />

                  {nidAnalysis && nidAnalysis.valid && nidAnalysis.ageEligible && !duplicateIdentityMatch && (
                    <div className="mt-2 px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
                      <div className="inline-flex items-center gap-1.5 font-bold">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>رقم قومي صحيح ومؤهل للعمل</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-medium">
                        <span>
                          الميلاد:{' '}
                          <strong className="font-mono" dir="ltr">
                            {nidAnalysis.birthDate}
                          </strong>
                        </span>
                        <span>
                          العمر: <strong className="font-mono">{nidAnalysis.age}</strong> سنة
                        </span>
                        <span>
                          المحافظة: <strong>{nidAnalysis.governorate}</strong>
                        </span>
                        <span>
                          النوع: <strong>{nidAnalysis.gender}</strong>
                        </span>
                      </div>
                    </div>
                  )}

                  {nidAnalysis && !nidAnalysis.valid && form.nationalId.length === 14 && (
                    <div className="mt-2 px-3.5 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2 font-semibold">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{nidAnalysis.error}</span>
                    </div>
                  )}

                  {nidAnalysis && nidAnalysis.valid && !nidAnalysis.ageEligible && (
                    <div className="mt-2 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
                      <div className="flex items-center gap-2 font-bold">
                        <AlertCircle className="w-4 h-4 shrink-0 text-red-700" />
                        <span>{nidAnalysis.ageError}</span>
                      </div>
                      <div className="text-[11px] text-red-700 flex flex-wrap gap-x-4 gap-y-0.5 pr-6">
                        <span>تاريخ الميلاد المستخرج: {nidAnalysis.birthDate}</span>
                        <span>العمر: {nidAnalysis.age} سنة</span>
                        <span>المحافظة: {nidAnalysis.governorate}</span>
                        <span>النوع: {nidAnalysis.gender}</span>
                      </div>
                    </div>
                  )}

                  {nidAnalysis && form.nationalId.length > 0 && form.nationalId.length < 14 && (
                    <p className="mt-1 text-[11px] text-slate-500 font-mono">
                      تم إدخال {form.nationalId.length} / 14 رقم
                    </p>
                  )}
                </>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      رقم جواز السفر / الإقامة / الهوية غير المصرية (5–20 خانة) *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={24}
                      dir="ltr"
                      value={form.nationalId}
                      onChange={(e) =>
                        updateField(
                          'nationalId',
                          e.target.value.replace(/[^A-Za-z0-9-]/g, '').toUpperCase().slice(0, 24),
                        )
                      }
                      placeholder="P12345678 / A9876543"
                      className={`w-full px-3.5 py-2.5 text-sm font-mono tracking-wider border rounded-lg focus:outline-none focus:ring-2 ${
                        duplicateIdentityMatch
                          ? 'border-amber-500 focus:ring-amber-500 bg-amber-50/40'
                          : foreignIdAnalysis
                            ? foreignIdAnalysis.valid
                              ? 'border-emerald-400 focus:ring-emerald-600 bg-emerald-50/30'
                              : 'border-red-400 focus:ring-red-600 bg-red-50/30'
                            : 'border-slate-300 focus:ring-[#0f2a4d]'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      الجنسية (اختياري)
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={form.nationality || ''}
                      onChange={(e) => updateField('nationality', e.target.value)}
                      placeholder="مثال: سوداني / هندي"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
                    />
                  </div>

                  {foreignIdAnalysis && foreignIdAnalysis.valid && !duplicateIdentityMatch && (
                    <div className="sm:col-span-3 px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs font-bold text-emerald-900">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>
                        صيغة صالحة (مطبّعة:{' '}
                        <span className="font-mono" dir="ltr">
                          {foreignIdAnalysis.idNumber}
                        </span>
                        ) — سيتم فحص التكرار في Supabase عند الحفظ
                      </span>
                    </div>
                  )}

                  {foreignIdAnalysis && !foreignIdAnalysis.valid && (
                    <div className="sm:col-span-3 px-3.5 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2 font-semibold">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{foreignIdAnalysis.error}</span>
                    </div>
                  )}
                </div>
              )}

              {duplicateIdentityMatch && (
                <div className="mt-2 px-3.5 py-2 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2 font-bold">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
                  <span>
                    تنبيه تكرار: هذا {isForeign ? 'رقم الجواز/الإقامة' : 'الرقم القومي'} مسجّل مسبقاً للعامل «
                    {duplicateIdentityMatch.name || duplicateIdentityMatch.code}» بكود (
                    <span className="font-mono" dir="ltr">
                      {duplicateIdentityMatch.code}
                    </span>
                    ). عند الحفظ سيتم منع التكرار وتسجيل إعادة توعية تلقائية.
                  </span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                الاسم بالإنجليزية (للكارنيه)
              </label>
              <input
                type="text"
                dir="ltr"
                value={form.nameEn}
                onChange={(e) => updateField('nameEn', e.target.value)}
                placeholder="Ahmed Mahmoud Hassan"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                المهنة / المسمى الوظيفي *
              </label>
              <input
                type="text"
                required
                list="rmed-jobs-list"
                value={form.job}
                onChange={(e) => updateField('job', e.target.value)}
                placeholder="كهربائي"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
              <datalist id="rmed-jobs-list">
                {COMMON_JOBS.map((j) => (
                  <option key={j} value={j} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                الشركة / المقاول{' '}
                {availableCompanies.length > 0 && (
                  <span className="text-[10px] font-normal text-slate-500">
                    ({availableCompanies.length} شركة مسجّلة)
                  </span>
                )}
              </label>
              <input
                type="text"
                list="rmed-companies-list"
                value={form.company}
                onChange={(e) => updateField('company', e.target.value)}
                placeholder="اختر من الشركات المسجّلة أو اكتب اسماً جديداً..."
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
              <datalist id="rmed-companies-list">
                {availableCompanies.map((comp) => (
                  <option key={comp} value={comp} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                تاريخ التوعية / التعيين / المباشرة
              </label>
              <input
                type="date"
                value={form.hireDate}
                onChange={(e) => updateField('hireDate', e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                حالة النشاط
              </label>
              <select
                value={form.status}
                onChange={(e) => updateField('status', e.target.value as WorkerStatus)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d] bg-white"
              >
                <option value="Active">نشط (Active)</option>
                <option value="Resigned">استقال (Resigned)</option>
                <option value="Excluded">استبعاد (Excluded)</option>
              </select>
            </div>

            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none text-sm font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={form.isRehab}
                  onChange={(e) => updateField('isRehab', e.target.checked)}
                  className="w-4 h-4 accent-[#0f2a4d]"
                />
                إعادة توعية / إعادة تأهيل (Rehab)
              </label>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-4">
            <h3 className="text-xs font-bold text-slate-700 mb-3">
              بيانات التواصل والطوارئ والحالة الطبية (تظهر للمشرفين المسجلين فقط — محمية في QR العام)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  الحالة الطبية / الصحية
                </label>
                <input
                  type="text"
                  list="rmed-health-list"
                  value={form.health}
                  onChange={(e) => updateField('health', e.target.value)}
                  placeholder="سليم"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
                />
                <datalist id="rmed-health-list">
                  {COMMON_HEALTH.map((h) => (
                    <option key={h} value={h} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  رقم التليفون
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.phone}
                  onChange={(e) => updateField('phone', e.target.value)}
                  placeholder="01012345678"
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  رقم الطوارئ
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.emergency}
                  onChange={(e) => updateField('emergency', e.target.value)}
                  placeholder="01098765432"
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  صلة القرابة
                </label>
                <input
                  type="text"
                  list="rmed-kin-list"
                  value={form.kin}
                  onChange={(e) => updateField('kin', e.target.value)}
                  placeholder="أخ"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
                />
                <datalist id="rmed-kin-list">
                  {COMMON_KIN.map((k) => (
                    <option key={k} value={k} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                ملاحظات داخلية
              </label>
              <textarea
                rows={3}
                value={form.notes}
                onChange={(e) => updateField('notes', e.target.value)}
                placeholder="مؤهلات، تصاريح، أو ملاحظات طبية..."
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving || Boolean(duplicateCodeMatch)}
              className="px-5 py-2 text-sm font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {saving
                ? 'جاري الحفظ...'
                : isEdit
                  ? isCodeChanged
                    ? 'حفظ ونقل السجلات للكود الجديد'
                    : 'حفظ التعديلات ومزامنة QR'
                  : 'تسجيل العامل وتوليد QR'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
