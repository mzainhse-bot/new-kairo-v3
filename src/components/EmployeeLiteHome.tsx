import { useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  FileCheck2,
  FileText,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  Zap,
} from 'lucide-react';
import type { NavViewId, PortalEntry, Worker } from '../types';
import { PORTAL_MODULES } from '../types';
import {
  compactSnapshotWorkerToWorker,
  searchWorkersInSnapshot,
  type CompactPublicSnapshot,
} from '../lib/v3MigratedAdapter';
import { extractQrLookupToken } from '../lib/validation';
import { QrScannerModal } from './QrScannerModal';

interface EmployeeLiteHomeProps {
  snapshot: CompactPublicSnapshot | null;
  myReports: PortalEntry[];
  loadingReports: boolean;
  onRefreshMyReports: () => Promise<void>;
  onNavigateModule: (view: NavViewId) => void;
  onOpenProfile: (code: string, worker?: Worker) => void;
}

const QUICK_REPORT_ACTIONS: Array<{
  id: NavViewId;
  label: string;
  subtitle: string;
  icon: typeof Activity;
  accent: string;
}> = [
  {
    id: 'observation',
    label: 'ملاحظة سلامة',
    subtitle: 'تسجيل ملاحظة موقعية جديدة',
    icon: Activity,
    accent: 'from-emerald-500/25 to-emerald-600/10 border-emerald-400/35 text-emerald-200',
  },
  {
    id: 'employee_violation',
    label: 'مخالفة عامل',
    subtitle: 'رصد مخالفة سلامة (NCW)',
    icon: ShieldAlert,
    accent: 'from-amber-500/25 to-amber-600/10 border-amber-400/35 text-amber-200',
  },
  {
    id: 'accident',
    label: 'بلاغ حادث',
    subtitle: 'إبلاغ فوري عن حادث أو إصابة',
    icon: AlertTriangle,
    accent: 'from-rose-500/25 to-rose-600/10 border-rose-400/35 text-rose-200',
  },
  {
    id: 'permits',
    label: 'تصريح عمل',
    subtitle: 'تسجيل أو متابعة تصريح PTW',
    icon: FileCheck2,
    accent: 'from-sky-500/25 to-sky-600/10 border-sky-400/35 text-sky-200',
  },
];

export function EmployeeLiteHome({
  snapshot,
  myReports,
  loadingReports,
  onRefreshMyReports,
  onNavigateModule,
  onOpenProfile,
}: EmployeeLiteHomeProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return [];
    return searchWorkersInSnapshot(q, 8);
    // Re-evaluate when snapshot changes (e.g. after initial 1-read load)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, snapshot?.updatedAt, snapshot?.totalWorkers]);

  const handleSubmitLookup = (e: FormEvent) => {
    e.preventDefault();
    const token = extractQrLookupToken(searchQuery);
    if (!token) return;
    const hit = searchResults[0];
    onOpenProfile(hit ? hit.id || hit.code : token, hit ? compactSnapshotWorkerToWorker(hit) : undefined);
  };

  const stats = snapshot?.stats;

  return (
    <div dir="rtl" className="space-y-5 text-white">
      {/* Compact Welcome & Snapshot Summary Banner */}
      <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
            <Zap className="w-3.5 h-3.5" />
            الوضع الخفيف السريع (Ultra Low-Read Mode)
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">
            بوابة التقارير السريعة وبحث الـ QR
          </h1>
          <p className="text-xs text-slate-300">
            بحث العمال ومسح الكارنيه يعملان فورياً من النسخة السريعة المحلية (6 ساعات) بدون استهلاك قراءات إضافية.
          </p>
        </div>

        {stats && (
          <div className="grid grid-cols-3 gap-2.5 shrink-0 text-center">
            <div className="bg-white/5 border border-white/15 rounded-xl px-3 py-2">
              <div className="text-[10px] text-slate-300">العمال</div>
              <div className="text-base font-extrabold font-mono text-white tabular-nums">
                {stats.workersCount.toLocaleString('en-US')}
              </div>
            </div>
            <div className="bg-white/5 border border-white/15 rounded-xl px-3 py-2">
              <div className="text-[10px] text-slate-300">التصاريح</div>
              <div className="text-base font-extrabold font-mono text-sky-300 tabular-nums">
                {stats.permitsCount.toLocaleString('en-US')}
              </div>
            </div>
            <div className="bg-white/5 border border-white/15 rounded-xl px-3 py-2">
              <div className="text-[10px] text-slate-300">ساعات آمنة</div>
              <div className="text-base font-extrabold font-mono text-emerald-300 tabular-nums">
                {stats.safeManHours.toLocaleString('en-US')}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 1) Quick Report Buttons */}
      <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 space-y-3.5 shadow-xl">
        <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
          <FileText className="w-4 h-4 text-amber-300" />
          رفع تقرير جديد
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {QUICK_REPORT_ACTIONS.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.id}
                type="button"
                onClick={() => onNavigateModule(action.id)}
                className={`text-right bg-gradient-to-br ${action.accent} border rounded-2xl p-4 hover:scale-[1.01] active:scale-[0.99] transition-transform cursor-pointer flex items-start gap-3`}
              >
                <div className="w-10 h-10 rounded-xl bg-slate-950/40 border border-white/15 flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-white">{action.label}</div>
                  <div className="text-[11px] text-slate-200/85 mt-0.5">{action.subtitle}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2) Instant Snapshot Worker Lookup & QR Scanner (0 Reads) */}
      <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 space-y-3.5 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
            <QrCode className="w-4 h-4 text-[#f5d878]" />
            البحث عن عامل بالكود أو مسح الـ QR (0 قراءات)
          </h2>
          <span className="text-[11px] text-slate-300">
            {snapshot
              ? `النسخة المحلية جاهزة (${snapshot.totalWorkers} عامل)`
              : 'لم تُحدّث النسخة السريعة بعد'}
          </span>
        </div>

        <form onSubmit={handleSubmitLookup} className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-300 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث بالكود (RM-9751) أو الاسم أو الرقم القومي..."
              className="w-full pr-10 pl-3.5 py-2.5 text-sm text-white placeholder:text-slate-400 bg-slate-950/60 border border-white/20 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs sm:text-sm font-bold text-white bg-[#f97316] hover:bg-[#ea580c] rounded-xl whitespace-nowrap cursor-pointer"
          >
            <Search className="w-4 h-4" />
            فتح الملف
          </button>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-bold text-[#0f223d] bg-[#f5d878] hover:bg-[#e8c65c] rounded-xl whitespace-nowrap cursor-pointer"
          >
            <Camera className="w-4 h-4" />
            مسح QR
          </button>
        </form>

        {searchResults.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            {searchResults.map((w) => (
              <button
                key={w.id || w.code}
                type="button"
                onClick={() => onOpenProfile(w.id || w.code, compactSnapshotWorkerToWorker(w))}
                className="text-right bg-white/5 hover:bg-white/10 border border-white/15 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-white truncate">{w.name}</div>
                  <div className="text-[11px] text-slate-300 truncate">
                    {w.trade || 'غير محدد'}
                    {w.company ? ` · ${w.company}` : ''}
                  </div>
                </div>
                <span className="text-[11px] font-mono font-bold text-amber-300 shrink-0" dir="ltr">
                  {w.code}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 3) My Reports Section (where createdBy == uid, limit 20, cached 60 min) */}
      <section className="bg-slate-900/55 backdrop-blur-md border border-white/20 rounded-2xl p-5 space-y-3.5 shadow-xl">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-emerald-300" />
            تقاريري الخاصة
            <span className="text-xs font-mono text-slate-300 tabular-nums">
              ({myReports.length})
            </span>
          </h2>
          <button
            type="button"
            disabled={loadingReports}
            onClick={() => void onRefreshMyReports()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold text-slate-100 bg-white/10 hover:bg-white/20 border border-white/20 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingReports ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>

        {loadingReports && myReports.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-300">جاري تحميل تقاريرك...</div>
        ) : myReports.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-300 bg-white/5 border border-white/10 rounded-xl">
            لا توجد تقارير مسجّلة باسمك حتى الآن — ابدأ برفع ملاحظة أو مخالفة أو حادث من الأزرار أعلاه.
          </div>
        ) : (
          <ul className="divide-y divide-white/10">
            {myReports.map((report) => {
              const modLabel = PORTAL_MODULES[report.module]?.titleAr || report.module;
              return (
                <li
                  key={report.id}
                  className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-bold text-white truncate">
                      {report.title}
                    </div>
                    <div className="text-[11px] text-slate-300 flex flex-wrap items-center gap-2 mt-0.5">
                      <span>{modLabel}</span>
                      {report.location && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{report.location}</span>
                        </>
                      )}
                      {report.workerCode && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-amber-200" dir="ltr">
                            {report.workerCode}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-300 shrink-0" dir="ltr">
                    {report.date || '—'}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={(token) => onOpenProfile(token)}
      />
    </div>
  );
}
