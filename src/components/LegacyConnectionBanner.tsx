import { useCallback, useState } from 'react';
import {
  Activity,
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
  READ_ONLY_RECONNECTION_MODE,
  type CollectionLoadResult,
  type CollectionLoadStatus,
} from '../lib/legacyFirebase';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL } from '../lib/firebase';
import {
  getReadMetrics,
  resetQuotaCircuitManually,
} from '../lib/readOptimizer';
import {
  buildPairedAuditRows,
  runV3CollectionAudit,
  type CollectionAuditRow,
  type V3AuditReport,
} from '../lib/v3MigratedAdapter';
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

function renderAuditCellBadge(
  exists: boolean,
  count: number | null,
  status: CollectionAuditRow['status'] | 'N/A',
) {
  if (!exists || status === 'N/A') {
    return <span className="text-slate-500 font-mono text-[10px]">—</span>;
  }
  if (status === 'OK') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 font-mono font-bold text-[11px]">
        {count ?? 0}
      </span>
    );
  }
  if (status === 'EMPTY') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white/5 border border-white/15 text-slate-300 font-mono text-[11px]">
        0
      </span>
    );
  }
  if (status === 'PERMISSION_DENIED') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-400/40 text-rose-200 font-mono font-bold text-[10px]">
        permission-denied
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-orange-500/20 border border-orange-400/40 text-orange-200 font-mono font-bold text-[10px]">
      ERROR
    </span>
  );
}

export function LegacyConnectionBanner({ isOwner }: { isOwner?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [v3Expanded, setV3Expanded] = useState(false);
  const [v3Loading, setV3Loading] = useState(false);
  const [v3Report, setV3Report] = useState<V3AuditReport | null>(null);
  const [v3RunError, setV3RunError] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<CollectionLoadResult<Record<string, unknown>> | null>(null);
  const [, setTick] = useState(0);
  const currentProjectId = firebaseConfig.projectId;
  const currentDatabaseId = firebaseConfig.firestoreDatabaseId;
  const isMismatch = currentProjectId !== LEGACY_PROJECT_ID;
  const metrics = getReadMetrics();
  const resolvedIsOwner =
    isOwner ??
    Boolean(
      auth.currentUser?.email &&
        auth.currentUser.emailVerified &&
        auth.currentUser.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase(),
    );

  // Strictly manual trigger ONLY — never auto-runs getCountFromServer on login/mount.
  const runV3Audit = useCallback(async (forceRefresh = true) => {
    setV3Expanded(true);
    setV3Loading(true);
    setV3RunError(null);
    try {
      const report = await runV3CollectionAudit({
        logToConsole: true,
        forceRefresh,
        includeRoot: false, // Empty root paths disabled to protect daily read quota
      });
      setV3Report(report);
    } catch (err) {
      setV3RunError(err instanceof Error ? err.message : String(err));
    } finally {
      setV3Loading(false);
      setTick((t) => t + 1);
    }
  }, []);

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
  const pairedRows = v3Report ? buildPairedAuditRows(v3Report).filter((r) => r.hasMigrated) : [];
  const errorCount = pairedRows.filter(
    (r) =>
      r.migratedStatus === 'PERMISSION_DENIED' ||
      r.migratedStatus === 'ERROR',
  ).length;
  const upgradeUrl = `https://console.firebase.google.com/project/${currentProjectId}/firestore/databases/${currentDatabaseId}/data?openUpgradeDialog=true`;

  if (!resolvedIsOwner && !metrics.quotaTripped) {
    return null;
  }

  return (
    <div className="no-print bg-amber-500/20 backdrop-blur-md border border-amber-400/40 rounded-2xl overflow-hidden shadow-lg text-amber-100">
      <div className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-amber-100">
          <Lock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <div className="text-xs leading-relaxed">
            <span className="font-bold text-amber-200">
              {READ_ONLY_RECONNECTION_MODE
                ? 'وضع القراءة فقط + حماية الحصة (30m Cache):'
                : 'لوحة تشخيص المالك + حماية الحصة (30m Cache):'}
            </span>{' '}
            {READ_ONLY_RECONNECTION_MODE
              ? 'تم تعطيل الفحص التلقائي والمسار الجذري الفارغ لتوفير قراءات Firestore.'
              : 'تُقرأ البيانات من migratedLegacy/{col}/docs مباشرة (حد أقصى 15–25 سجل، بدون onSnapshot تلقائي).'}
            {metrics.quotaTripped && (
              <span className="block mt-1 font-semibold text-rose-200">
                <AlertTriangle className="w-3.5 h-3.5 inline-block ml-1 -mt-0.5 text-rose-300" />
                تم تجاوز الحصة المجانية اليومية (تُجدَّد منتصف الليل بتوقيت المحيط الهادئ / Pacific).{' '}
                <a
                  href={upgradeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-amber-200 hover:text-white"
                >
                  فتح ترقية Firestore
                </a>
              </span>
            )}
            {isMismatch && !metrics.quotaTripped && (
              <span className="block mt-1 font-semibold text-rose-200">
                <AlertTriangle className="w-3.5 h-3.5 inline-block ml-1 -mt-0.5 text-rose-300" />
                المشروع النشط:{' '}
                <code dir="ltr" className="px-1.5 py-0.5 bg-slate-950/50 border border-white/15 rounded font-mono text-[11px] text-amber-200">
                  {currentProjectId}
                </code>{' '}
                (الأصلي للقراءة فقط:{' '}
                <code dir="ltr" className="px-1.5 py-0.5 bg-slate-950/50 border border-white/15 rounded font-mono text-[11px] text-amber-200">
                  {LEGACY_PROJECT_ID} {LEGACY_DATABASE_ID}
                </code>
                ).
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
            onClick={() => void runV3Audit(true)}
            disabled={v3Loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-sky-500/25 border border-sky-400/45 text-sky-100 rounded-lg hover:bg-sky-500/35 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${v3Loading ? 'animate-spin' : ''}`} />
            إعادة فحص
          </button>
          <button
            type="button"
            onClick={() => setV3Expanded((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-emerald-500/25 border border-emerald-400/45 text-emerald-100 rounded-lg hover:bg-emerald-500/35 cursor-pointer"
          >
            <Activity className={`w-3.5 h-3.5 ${v3Loading ? 'animate-pulse' : ''}`} />
            <span>
              تشخيص V3 اليدوي
              {v3Report ? ` (${v3Report.totalMigratedDocs})` : ''}
            </span>
            {errorCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-rose-500/35 border border-rose-400/45 text-rose-100 text-[10px]">
                {errorCount} خطأ
              </span>
            )}
            {v3Expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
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

      {v3Expanded && (
        <div className="px-4 py-3 bg-slate-900/60 backdrop-blur-md border-t border-white/15 space-y-2.5 text-white">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Database className="w-4 h-4 text-sky-300 shrink-0" />
              <span className="font-bold text-white">فحص أعداد المستندات اليدوي (migratedLegacy فقط):</span>
              <code dir="ltr" className="px-1.5 py-0.5 rounded bg-slate-950/60 border border-white/15 font-mono text-[10px] text-sky-200">
                {currentProjectId}
              </code>
              {v3Report && (
                <span className="text-[10px] text-slate-300">
                  آخر فحص: {new Date(v3Report.checkedAt).toLocaleTimeString('ar-EG')}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void runV3Audit(true)}
              disabled={v3Loading}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-sky-500/20 border border-sky-400/40 text-sky-100 rounded-lg hover:bg-sky-500/30 disabled:opacity-60 cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${v3Loading ? 'animate-spin' : ''}`} />
              إعادة فحص
            </button>
          </div>

          {v3RunError && (
            <div className="px-3 py-2 rounded-lg bg-rose-500/20 border border-rose-400/40 text-xs text-rose-100">
              خطأ أثناء الفحص: <span dir="ltr" className="font-mono">{v3RunError}</span>
            </div>
          )}

          {!v3Loading && !v3Report && (
            <div className="px-3 py-3 rounded-lg bg-slate-950/40 border border-white/10 text-xs text-slate-200 text-center">
              تم تعطيل التشغيل التلقائي لـ <code dir="ltr" className="font-mono text-sky-200">getCountFromServer</code> وفحص المسارات الجذرية الفارغة لحماية الحصة. اضغط <strong>«إعادة فحص»</strong> للتشغيل اليدوي.
            </div>
          )}

          {v3Loading && !v3Report && (
            <div className="px-3 py-4 rounded-lg bg-slate-950/40 border border-white/10 text-xs text-slate-200 text-center">
              جاري تنفيذ <code dir="ltr" className="font-mono text-sky-200">getCountFromServer</code> على <code dir="ltr" className="font-mono text-sky-200">migratedLegacy/{'{collection}'}/docs</code> فقط...
            </div>
          )}

          {v3Report && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="bg-slate-950/45 border border-white/15 rounded-xl px-3 py-2">
                  <div className="text-slate-300">المسار الجذري (Root)</div>
                  <div className="font-bold text-xs text-slate-400 mt-1">معطّل لحماية الحصة</div>
                </div>
                <div className="bg-slate-950/45 border border-emerald-400/25 rounded-xl px-3 py-2">
                  <div className="text-emerald-200/80">إجمالي المُرحَّل (migratedLegacy)</div>
                  <div className="font-black text-base text-emerald-300">{v3Report.totalMigratedDocs}</div>
                </div>
                <div className="bg-slate-950/45 border border-white/15 rounded-xl px-3 py-2">
                  <div className="text-slate-300">مجموعات مُفحوصة</div>
                  <div className="font-black text-base text-sky-200">{pairedRows.length}</div>
                </div>
                <div className={`bg-slate-950/45 border rounded-xl px-3 py-2 ${errorCount > 0 ? 'border-rose-400/40' : 'border-white/15'}`}>
                  <div className={errorCount > 0 ? 'text-rose-200' : 'text-slate-300'}>أخطاء / رفض صلاحية</div>
                  <div className={`font-black text-base ${errorCount > 0 ? 'text-rose-300' : 'text-emerald-300'}`}>{errorCount}</div>
                </div>
              </div>

              <div className="max-h-72 overflow-auto rounded-xl border border-white/15 bg-slate-950/45">
                <table className="w-full text-right text-[11px] border-collapse">
                  <thead className="sticky top-0 bg-slate-900/95 backdrop-blur-md z-10">
                    <tr className="text-slate-200 border-b border-white/15">
                      <th className="py-2 px-3 font-bold">اسم المجموعة</th>
                      <th className="py-2 px-3 font-bold text-center"><code dir="ltr" className="font-mono text-[10px]">migratedLegacy/{'{col}'}/docs</code></th>
                      <th className="py-2 px-3 font-bold">رسالة الخطأ / الملاحظة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pairedRows.map((row) => {
                      const hasErr = Boolean(row.migratedError);
                      const hasData = (row.migratedCount ?? 0) > 0;
                      return (
                        <tr
                          key={row.name}
                          className={`border-b border-white/10 transition-colors ${
                            hasErr
                              ? 'bg-rose-500/10 hover:bg-rose-500/15'
                              : hasData
                                ? 'hover:bg-white/5'
                                : 'opacity-70 hover:bg-white/5'
                          }`}
                        >
                          <td className="py-1.5 px-3 font-mono font-bold text-amber-200" dir="ltr">
                            {row.name}
                          </td>
                          <td className="py-1.5 px-3 text-center">
                            {renderAuditCellBadge(row.hasMigrated, row.migratedCount, row.migratedStatus)}
                          </td>
                          <td className="py-1.5 px-3 text-[10px] font-mono text-rose-200 max-w-md break-words" dir="ltr">
                            {hasErr ? row.migratedError : <span className="text-slate-500">—</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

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
