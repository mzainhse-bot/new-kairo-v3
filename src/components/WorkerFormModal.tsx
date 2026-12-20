import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { COMMON_HEALTH, COMMON_JOBS, COMMON_KIN, type Worker, type WorkerStatus } from '../types';
import { parseEgyptianNationalId } from '../lib/egyptianId';
import type { SaveWorkerResult } from '../lib/hseService';
import { getTodayIso, normalizeWorkerCode, validateWorkerInput, type WorkerFormInput } from '../lib/validation';
import { WorkerPhotoPicker } from './WorkerPhotoPicker';

interface WorkerFormModalProps {
  open: boolean;
  editingWorker?: Worker | null;
  onClose: () => void;
  onSave: (
    input: WorkerFormInput,
    isEdit: boolean,
    originalCode?: string,
  ) => Promise<SaveWorkerResult>;
}

const EMPTY_FORM: WorkerFormInput = {
  code: '',
  name: '',
  nameEn: '',
  nationalId: '',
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
};

export function WorkerFormModal({ open, editingWorker, onClose, onSave }: WorkerFormModalProps) {
  const [form, setForm] = useState<WorkerFormInput>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isEdit = Boolean(editingWorker);
  const originalCode = editingWorker?.code;

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingWorker) {
      setForm({
        code: editingWorker.code,
        name: editingWorker.name || '',
        nameEn: editingWorker.nameEn || '',
        nationalId: editingWorker.nationalId || '',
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
      });
    } else {
      setForm({ ...EMPTY_FORM, hireDate: getTodayIso() });
    }
  }, [open, editingWorker]);

  const nidAnalysis = useMemo(() => {
    const cleaned = form.nationalId.replace(/[\s-]/g, '');
    if (!cleaned) return null;
    return parseEgyptianNationalId(cleaned);
  }, [form.nationalId]);

  const isCodeChanged =
    isEdit &&
    Boolean(originalCode) &&
    normalizeWorkerCode(form.code) !== normalizeWorkerCode(originalCode || '');

  if (!open) return null;

  const updateField = <K extends keyof WorkerFormInput>(key: K, value: WorkerFormInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const validationErr = validateWorkerInput(form);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setSaving(true);
    try {
      await onSave(
        {
          ...form,
          code: normalizeWorkerCode(form.code),
          nationalId: form.nationalId.replace(/[\s-]/g, ''),
        },
        isEdit,
        originalCode,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ بيانات العامل.');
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
              يتم التحقق من الرقم القومي المصري تلقائياً (السن 18–60 سنة)، ومنع التكرار مع تسجيل إعادة توعية تلقائية.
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
            <div className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Photo from phone gallery or live camera */}
          <WorkerPhotoPicker
            value={form.photoUrl}
            workerName={form.name}
            onChange={(val) => updateField('photoUrl', val)}
          />

          {/* Core Identity & National ID */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                كود العامل (غير مكرر — قابل للتعديل) *
              </label>
              <input
                type="text"
                required
                value={form.code}
                onChange={(e) => updateField('code', e.target.value.toUpperCase())}
                placeholder="RM-9754"
                dir="ltr"
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
              {isCodeChanged && (
                <p className="mt-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    سيتم نقل جميع سجلات العامل وتحديث كود الـ QR تلقائياً من{' '}
                    <span className="font-mono font-bold" dir="ltr">
                      {originalCode}
                    </span>{' '}
                    إلى{' '}
                    <span className="font-mono font-bold" dir="ltr">
                      {normalizeWorkerCode(form.code)}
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

            {/* National ID spans full width for instant extraction readout */}
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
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
                  nidAnalysis
                    ? nidAnalysis.valid && nidAnalysis.ageEligible
                      ? 'border-emerald-400 focus:ring-emerald-600 bg-emerald-50/30'
                      : form.nationalId.length === 14
                        ? 'border-red-400 focus:ring-red-600 bg-red-50/30'
                        : 'border-slate-300 focus:ring-[#0f2a4d]'
                    : 'border-slate-300 focus:ring-[#0f2a4d]'
                }`}
              />

              {nidAnalysis && nidAnalysis.valid && nidAnalysis.ageEligible && (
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
                الشركة / المقاول
              </label>
              <input
                type="text"
                value={form.company}
                onChange={(e) => updateField('company', e.target.value)}
                placeholder="RMED Contracting"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                تاريخ التعيين / المباشرة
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
              disabled={saving}
              className="px-5 py-2 text-sm font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-60 cursor-pointer"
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
