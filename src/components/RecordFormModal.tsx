import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { RECORD_KIND_LABELS, type RecordKind, type Worker } from '../types';
import { getTodayIso, validateRecordInput, type RecordFormInput } from '../lib/validation';

interface RecordFormModalProps {
  open: boolean;
  workers: Worker[];
  initialKind?: RecordKind;
  initialWorkerCode?: string;
  onClose: () => void;
  onSave: (input: RecordFormInput, workerName: string) => Promise<void>;
}

const TITLE_PLACEHOLDERS: Record<RecordKind, string> = {
  training: 'مثال: السلامة الكهربائية وعزل الطاقة (LOTO)',
  incident: 'مثال: ملاحظة سلامة — العمل بدون حزام أمان',
  ppe: 'مثال: خوذة أمان + قفازات عازلة',
};

export function RecordFormModal({
  open,
  workers,
  initialKind = 'training',
  initialWorkerCode = '',
  onClose,
  onSave,
}: RecordFormModalProps) {
  const [form, setForm] = useState<RecordFormInput>({
    workerCode: initialWorkerCode,
    kind: initialKind,
    title: '',
    subtitle: '',
    location: '',
    quantity: 1,
    date: getTodayIso(),
    notes: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm({
      workerCode: initialWorkerCode || workers[0]?.code || '',
      kind: initialKind,
      title: '',
      subtitle: '',
      location: '',
      quantity: 1,
      date: getTodayIso(),
      notes: '',
    });
  }, [open, initialKind, initialWorkerCode, workers]);

  if (!open) return null;

  const selectedWorker = workers.find((w) => w.code === form.workerCode);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const err = validateRecordInput(form);
    if (err) {
      setError(err);
      return;
    }
    setSaving(true);
    try {
      await onSave(
        {
          ...form,
          workerId: form.workerId || selectedWorker?.workerId || selectedWorker?.employeeId || selectedWorker?.docId,
          nationalId: form.nationalId || selectedWorker?.nationalId,
          legacyId: form.legacyId || selectedWorker?.legacyId || selectedWorker?.docId,
        },
        selectedWorker?.name || form.workerCode,
      );
      onClose();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : 'تعذّر حفظ السجل.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 no-print" onClick={onClose}>
      <div
        className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-bold text-[#0f2a4d]">
              إضافة {RECORD_KIND_LABELS[form.kind]}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              يتم الربط المباشر مع كود الـ QR الخاص بالعامل فور الحفظ.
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

        <form onSubmit={handleSubmit} className="overflow-y-auto px-6 py-5 space-y-4">
          {error && (
            <div className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              نوع السجل
            </label>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              {(['training', 'incident', 'ppe'] as RecordKind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, kind: k }))}
                  className={`py-2 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    form.kind === k
                      ? 'bg-white text-[#0f2a4d] border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {RECORD_KIND_LABELS[k]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              العامل المرتبط *
            </label>
            <select
              required
              value={form.workerCode}
              onChange={(e) => setForm((prev) => ({ ...prev, workerCode: e.target.value }))}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d] bg-white"
            >
              <option value="">اختر العامل...</option>
              {workers.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.name} — {w.code}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              العنوان / اسم المهمة *
            </label>
            <input
              type="text"
              required
              value={form.title}
              onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
              placeholder={TITLE_PLACEHOLDERS[form.kind]}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                تصنيف فرعي
              </label>
              <input
                type="text"
                value={form.subtitle}
                onChange={(e) => setForm((prev) => ({ ...prev, subtitle: e.target.value }))}
                placeholder={form.kind === 'ppe' ? 'صرف دوري' : 'تدريب إلزامي'}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                الموقع / المخزن
              </label>
              <input
                type="text"
                value={form.location}
                onChange={(e) => setForm((prev) => ({ ...prev, location: e.target.value }))}
                placeholder="الموقع الرئيسي"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                التاريخ *
              </label>
              <input
                type="date"
                required
                value={form.date}
                onChange={(e) => setForm((prev) => ({ ...prev, date: e.target.value }))}
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {form.kind === 'ppe' ? 'الكمية المصروفة' : 'العدد'}
              </label>
              <input
                type="number"
                min={0}
                max={10000}
                value={form.quantity}
                onChange={(e) => setForm((prev) => ({ ...prev, quantity: Number(e.target.value) }))}
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              تفاصيل وملاحظات
            </label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder="ملاحظات إضافية تظهر في ملف العامل..."
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0f2a4d]"
            />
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
              disabled={saving || workers.length === 0}
              className="px-5 py-2 text-sm font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'جاري الحفظ...' : 'حفظ وربط بالكارنيه'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
