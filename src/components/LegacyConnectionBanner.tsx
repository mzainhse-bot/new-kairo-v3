import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Lock,
  RefreshCw,
} from 'lucide-react';
import {
  LEGACY_COLLECTION_MAPPINGS,
  LEGACY_DATABASE_ID,
  LEGACY_PROJECT_ID,
  probeLegacyCollection,
  type CollectionLoadResult,
  type CollectionLoadStatus,
} from '../lib/legacyFirebase';
import {
  getReadMetrics,
  resetQuotaCircuitManually,
} from '../lib/readOptimizer';
import firebaseConfig from '../../firebase-applet-config.json';

const STATUS_BADGE_MAP: Record<
  CollectionLoadStatus,
  { label: string; cls: string }
> = {
  LOADED: { label: 'LOADED', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
  EMPTY_COLLECTION: { label: 'EMPTY COLLECTION', cls: 'bg-slate-100 text-slate-700 border-slate-300' },
  NO_MATCHING_RECORDS: { label: 'NO MATCHING RECORDS', cls: 'bg-blue-100 text-blue-900 border-blue-300' },
  PERMISSION_DENIED: { label: 'PERMISSION DENIED', cls: 'bg-red-100 text-red-900 border-red-300' },
  QUOTA_EXCEEDED: { label: 'QUOTA EXCEEDED (429)', cls: 'bg-amber-100 text-amber-950 border-amber-300' },
  QUERY_ERROR: { label: 'QUERY ERROR', cls: 'bg-orange-100 text-orange-950 border-orange-300' },
  CONNECTION_ERROR: { label: 'CONNECTION ERROR', cls: 'bg-rose-100 text-rose-950 border-rose-300' },
};

export function LegacyConnectionBanner() {
  const [expanded, setExpanded] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<CollectionLoadResult<Record<string, unknown>> | null>(null);
  const [, setTick] = useState(0);
  const currentProjectId = firebaseConfig.projectId;
  const isMismatch = currentProjectId !== LEGACY_PROJECT_ID;
  const metrics = getReadMetrics();

  const runSingleSafeProbe = async () => {
    setProbing(true);
    try {
      // Strictly read-only 1-collection probe (pageSize=3) to protect rmed-c2cbd daily quota
      const res = await probeLegacyCollection('workers', 3);
      setProbeResult(res);
      setExpanded(true);
    } finally {
      setProbing(false);
      setTick((t) => t + 1);
    }
  };

  const badge = probeResult ? STATUS_BADGE_MAP[probeResult.status] : null;

  return (
    <div className="no-print bg-amber-500/20 backdrop-blur-md border border-amber-400/40 rounded-2xl overflow-hidden shadow-lg text-amber-100">
      <div className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-amber-100">
          <Lock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <div className="text-xs leading-relaxed">
            <span className="font-bold text-amber-200">وضع القراءة فقط مفعّل (Read-Only Safety):</span>{' '}
            تم إيقاف جميع عمليات الإضافة والتعديل والحذف والاستيراد أثناء إعادة ربط البيانات التاريخية.
            {isMismatch && (
              <span className="block mt-1 font-semibold text-rose-200">
                <AlertTriangle className="w-3.5 h-3.5 inline-block ml-1 -mt-0.5 text-rose-300" />
                عدم تطابق في المشروع: التطبيق الحالي متصل بـ{' '}
                <code dir="ltr" className="px-1.5 py-0.5 bg-slate-950/50 border border-white/15 rounded font-mono text-[11px] text-amber-200">
                  {currentProjectId}
                </code>{' '}
                بينما بيانات V2 الأصلية على{' '}
                <code dir="ltr" className="px-1.5 py-0.5 bg-slate-950/50 border border-white/15 rounded font-mono text-[11px] text-amber-200">
                  {LEGACY_PROJECT_ID} {LEGACY_DATABASE_ID}
                </code>
                .
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {metrics.quotaTripped && (
            <button
              type="button"
              onClick={() => {
                resetQuotaCircuitManually();
                setTick((t) => t + 1);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-rose-600/80 text-white border border-rose-400/40 rounded-lg hover:bg-rose-600 cursor-pointer"
            >
              إعادة فتح قاطع الحصة يدوياً
            </button>
          )}
          <button
            type="button"
            onClick={() => void runSingleSafeProbe()}
            disabled={probing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-slate-900/75 border border-white/20 text-white rounded-lg hover:bg-slate-900/95 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
            فحص قراءة آمن (workers)
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-amber-400/20 border border-amber-300/40 text-amber-100 rounded-lg hover:bg-amber-400/30 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            خريطة {LEGACY_COLLECTION_MAPPINGS.length} مجموعة
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {probeResult && badge && (
        <div className="px-4 py-2.5 bg-slate-900/55 backdrop-blur-md border-t border-amber-400/25 space-y-2 text-xs text-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            {probeResult.status === 'LOADED' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
            )}
            <span className="font-bold text-white" dir="ltr">
              {LEGACY_PROJECT_ID} / {probeResult.collection}:
            </span>
            <span className={`px-2 py-0.5 text-[10px] font-bold border rounded ${badge.cls}`} dir="ltr">
              {badge.label}
            </span>
            {probeResult.status === 'LOADED' && (
              <span className="text-slate-200">
                تمت قراءة {probeResult.count} سجل{probeResult.hasMore ? ' (يوجد المزيد)' : ''} — معرّفات عينة:{' '}
                <span dir="ltr" className="font-mono text-[11px] text-amber-200">
                  {probeResult.sampleDocIds.join(', ')}
                </span>
              </span>
            )}
            {probeResult.errorMessage && (
              <span className="text-amber-100">{probeResult.errorMessage}</span>
            )}
          </div>

          {probeResult.status === 'LOADED' && probeResult.items.length > 0 && (
            <div className="overflow-x-auto bg-slate-950/50 border border-emerald-400/30 rounded-lg p-2">
              <div className="text-[11px] font-bold text-emerald-200 mb-1.5">
                عينة حقيقية مسترجعة من {LEGACY_PROJECT_ID}/{probeResult.collection} (قراءة فقط — المعرّفات الأصلية محفوظة):
              </div>
              <table className="w-full text-right text-[11px] border-collapse">
                <thead>
                  <tr className="bg-emerald-500/20 text-emerald-100 border-b border-white/15">
                    <th className="py-1.5 px-2 font-bold">Original Doc ID</th>
                    <th className="py-1.5 px-2 font-bold">Code</th>
                    <th className="py-1.5 px-2 font-bold">Name</th>
                    <th className="py-1.5 px-2 font-bold">Company</th>
                    <th className="py-1.5 px-2 font-bold">Discovered Fields</th>
                  </tr>
                </thead>
                <tbody>
                  {probeResult.items.map((item, idx) => (
                    <tr key={String(item.id || idx)} className="border-b border-white/10 hover:bg-white/10">
                      <td className="py-1 px-2 font-mono text-amber-200" dir="ltr">{String(item.id || '—')}</td>
                      <td className="py-1 px-2 font-mono text-slate-200" dir="ltr">{String(item.code || item.employeeCode || item.empCode || '—')}</td>
                      <td className="py-1 px-2 text-white font-semibold">{String(item.name || item.fullName || item.workerName || '—')}</td>
                      <td className="py-1 px-2 text-slate-200">{String(item.company || item.contractor || '—')}</td>
                      <td className="py-1 px-2 font-mono text-[10px] text-slate-300" dir="ltr">{Object.keys(item).sort().join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {expanded && (
        <div className="bg-slate-900/60 backdrop-blur-md border-t border-amber-400/25 p-4 space-y-4 overflow-x-auto text-white">
          <div className="px-3 py-2 bg-emerald-500/20 border border-emerald-400/35 rounded-lg text-[11px] text-emerald-100">
            <strong>عزل الملفات القديمة مكتمل:</strong> تم نقل جميع الملفات التنفيذية القديمة (44 ملف HTML/JS) خارج <code dir="ltr">public/</code> إلى <code dir="ltr">legacy_archive/</code> لمنع تشغيل مستمعات <code dir="ltr">onSnapshot</code> المفتوحة عبر التطبيق الجديد.
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="bg-slate-950/45 border border-white/15 rounded-lg px-3 py-2">
              <div className="text-slate-300">مستندات مقروءة (الجلسة)</div>
              <div className="font-bold text-white text-sm">{metrics.documentsRead}</div>
            </div>
            <div className="bg-slate-950/45 border border-white/15 rounded-lg px-3 py-2">
              <div className="text-slate-300">استعلامات من الكاش</div>
              <div className="font-bold text-emerald-300 text-sm">{metrics.cacheHits}</div>
            </div>
            <div className="bg-slate-950/45 border border-white/15 rounded-lg px-3 py-2">
              <div className="text-slate-300">مستمعات نشطة / ذروة</div>
              <div className="font-bold text-white text-sm">{metrics.activeListeners} / {metrics.peakListeners}</div>
            </div>
            <div className="bg-slate-950/45 border border-white/15 rounded-lg px-3 py-2">
              <div className="text-slate-300">مستمعات مكررة مُنعت</div>
              <div className="font-bold text-sky-300 text-sm">{metrics.duplicateListenersPrevented}</div>
            </div>
          </div>

          <div>
            <div className="text-xs font-bold text-amber-200 mb-2">
              خريطة قواعد البيانات القديمة (New Kairo V2 — rmed-c2cbd) إلى وحدات RMED
            </div>
            <table className="w-full text-right text-[11px] border-collapse">
              <thead>
                <tr className="bg-white/10 text-slate-200 border-b border-white/15">
                  <th className="py-2 px-2 font-bold">المجموعة الأصلية</th>
                  <th className="py-2 px-2 font-bold">الأسماء البديلة المكتشفة</th>
                  <th className="py-2 px-2 font-bold">الوحدة في RMED</th>
                  <th className="py-2 px-2 font-bold">مفتاح الربط</th>
                </tr>
              </thead>
              <tbody>
                {LEGACY_COLLECTION_MAPPINGS.map((m) => (
                  <tr key={m.legacyCollection} className="border-b border-white/10 hover:bg-white/5">
                    <td className="py-1.5 px-2 font-mono font-bold text-amber-200" dir="ltr">
                      {m.legacyCollection}
                    </td>
                    <td className="py-1.5 px-2 font-mono text-slate-300" dir="ltr">
                      {m.fallbackCollections.length ? m.fallbackCollections.join(', ') : '—'}
                    </td>
                    <td className="py-1.5 px-2 font-semibold text-white" dir="ltr">
                      {m.targetModule}
                    </td>
                    <td className="py-1.5 px-2 text-slate-300" dir="ltr">
                      {m.relationshipKey}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
