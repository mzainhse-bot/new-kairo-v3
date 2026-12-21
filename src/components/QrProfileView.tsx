import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  GraduationCap,
  HardHat,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  STATUS_LABELS,
  STATUS_LABELS_EN,
  type HseRecord,
  type PublicCard,
  type RecordKind,
  type Worker,
} from '../types';
import {
  addRecordAtomic,
  loadPublicQrProfile,
  loadWorkerPrivateDetails,
  subscribePublicCard,
} from '../lib/hseService';
import { buildQrUrl, formatTimestamp, type RecordFormInput } from '../lib/validation';
import { WorkerPhoto } from './WorkerPhoto';
import { RecordFormModal } from './RecordFormModal';
import { BadgeCard } from './BadgeCard';
import { RmedLogo } from './RmedLogo';
import { NewKairoBackdrop } from './NewKairoBackdrop';

interface QrProfileViewProps {
  code: string;
  isAdmin: boolean;
  qrBaseUrl: string;
  companyLabel?: string;
  onSearchCode: (newCode: string) => void;
  onBackHome: () => void;
}

export function QrProfileView({
  code,
  isAdmin,
  qrBaseUrl,
  companyLabel = 'RMED HSE MANAGEMENT',
  onSearchCode,
  onBackHome,
}: QrProfileViewProps) {
  const [loading, setLoading] = useState(true);
  const [card, setCard] = useState<PublicCard | null>(null);
  const [privateWorker, setPrivateWorker] = useState<Worker | null>(null);
  const [records, setRecords] = useState<HseRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(code);
  const [recordModalKind, setRecordModalKind] = useState<RecordKind | null>(null);
  const [showBadgePreview, setShowBadgePreview] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setPrivateWorker(null);
    try {
      const result = await loadPublicQrProfile(code);
      setCard(result.card);
      setRecords(result.records);
      if (result.card && isAdmin) {
        const priv = await loadWorkerPrivateDetails(result.card.code);
        setPrivateWorker(priv);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء تحميل ملف العامل.');
    } finally {
      setLoading(false);
    }
  }, [code, isAdmin]);

  useEffect(() => {
    setSearchInput(code);
    void loadData();
  }, [code, loadData]);

  // Live single-document sync (costs 1 read + real-time pushes ONLY when THIS worker changes)
  useEffect(() => {
    if (!card?.code) return;
    const unsubscribe = subscribePublicCard(
      card.code,
      (updated) => setCard(updated),
      () => {},
    );
    return unsubscribe;
  }, [card?.code]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = searchInput.trim();
    if (!trimmed) return;
    onSearchCode(trimmed);
  };

  const handleAddRecord = async (input: RecordFormInput, workerName: string) => {
    await addRecordAtomic(input, workerName);
    await loadData();
  };

  const trainings = records.filter((r) => r.kind === 'training');
  const incidents = records.filter((r) => r.kind === 'incident');
  const ppes = records.filter((r) => r.kind === 'ppe');

  const qrUrl = card ? buildQrUrl(qrBaseUrl, card.code) : '';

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

          {card && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadData()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                تحديث
              </button>
              <button
                type="button"
                onClick={() => setShowBadgePreview((p) => !p)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0f2a4d] bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                {showBadgePreview ? 'إخفاء الكارنيه' : 'عرض الكارنيه'}
              </button>
            </div>
          )}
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
            ملف العامل الإلكتروني المرتبط بكود الـ QR — تحديث مباشر من قاعدة البيانات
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
          <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-center text-sm text-red-800">
            {error}
          </div>
        )}

        {!loading && !error && !card && (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
            <h1 className="text-xl font-bold text-red-800">العامل غير موجود</h1>
            <p className="text-sm text-slate-600">
              لم يتم العثور على بطاقة بهذا الكود (<span className="font-mono font-semibold" dir="ltr">{code}</span>).
              تأكد من كتابة الكود بشكل صحيح أو أعد مسح الكارنيه.
            </p>
            <form onSubmit={handleSearchSubmit} className="max-w-md mx-auto flex gap-2">
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="مثال: RM-9751"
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
          </div>
        )}

        {!loading && card && (
          <>
            {showBadgePreview && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col items-center gap-3">
                <div className="print-grid-single flex justify-center w-full overflow-x-auto print:overflow-visible">
                  <BadgeCard
                    worker={privateWorker || card}
                    qrBaseUrl={qrBaseUrl}
                    companyLabel={companyLabel}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="no-print inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#0f2a4d] rounded-lg hover:bg-[#0a1f3a] cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  طباعة هذا الكارنيه
                </button>
              </div>
            )}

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

              <div className="text-[11px] text-slate-500 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <span>آخر تحديث: {formatTimestamp(card.updatedAt, true)}</span>
                <span>{isAdmin ? 'وضع المشرف — صلاحيات الإضافة مفعلة' : 'صفحة عرض عامة محمية (بدون بيانات شخصية حساسة)'}</span>
              </div>
            </div>

            {/* Trainings Section */}
            <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h2 className="text-base font-bold text-[#0f2a4d] flex items-center gap-2">
                  <GraduationCap className="w-5 h-5" />
                  التدريبات
                  <span className="text-xs font-mono text-slate-500 tabular-nums">({trainings.length})</span>
                </h2>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setRecordModalKind('training')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-[#0f2a4d] bg-[#f5ecd0] rounded-lg hover:bg-[#ecdca9] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    إضافة تدريب
                  </button>
                )}
              </div>

              {trainings.length === 0 ? (
                <p className="text-sm text-slate-500 py-4 text-center">لا يوجد تدريبات مسجلة</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {trainings.map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="text-sm font-bold text-slate-900">{item.title}</div>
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

            {/* Incidents / Violations Section */}
            <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h2 className="text-base font-bold text-[#0f2a4d] flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5" />
                  الحوادث / الإصابات / المخالفات
                  <span className="text-xs font-mono text-slate-500 tabular-nums">({incidents.length})</span>
                </h2>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setRecordModalKind('incident')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-[#0f2a4d] bg-[#f5ecd0] rounded-lg hover:bg-[#ecdca9] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    إضافة سجل
                  </button>
                )}
              </div>

              {incidents.length === 0 ? (
                <p className="text-sm text-emerald-700 font-medium py-4 text-center">
                  لا يوجد حوادث أو مخالفات — سجل نظيف
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {incidents.map((item) => (
                    <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="text-sm font-bold text-slate-900">{item.title}</div>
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

            {/* PPE Section */}
            <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h2 className="text-base font-bold text-[#0f2a4d] flex items-center gap-2">
                  <HardHat className="w-5 h-5" />
                  مهمات الوقاية PPE من المخزن
                  <span className="text-xs font-mono text-slate-500 tabular-nums">({ppes.length})</span>
                </h2>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setRecordModalKind('ppe')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-[#0f2a4d] bg-[#f5ecd0] rounded-lg hover:bg-[#ecdca9] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    صرف PPE
                  </button>
                )}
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
          </>
        )}

        <p className="no-print text-center text-xs text-slate-500 pt-2">
          RMED • HSE Management System
        </p>
      </div>

      {isAdmin && card && recordModalKind && (
        <RecordFormModal
          open={Boolean(recordModalKind)}
          workers={[{
            code: card.code,
            name: card.name,
            job: card.job,
            status: card.status,
            isRehab: card.isRehab,
            trainingCount: card.trainingCount,
            incidentCount: card.incidentCount,
            ppeCount: card.ppeCount,
            createdBy: '',
          }]}
          initialKind={recordModalKind}
          initialWorkerCode={card.code}
          onClose={() => setRecordModalKind(null)}
          onSave={handleAddRecord}
        />
      )}
    </div>
  );
}
