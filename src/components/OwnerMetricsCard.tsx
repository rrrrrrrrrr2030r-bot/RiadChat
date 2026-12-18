import React, { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { formatCompactNumber } from '../utils/format';

// Slice 27: owner-only operational metrics card. The server keeps
// aggregates since process start only (requests/errors/latency by
// coarse route class, WebSocket clients, active rooms) with no user
// data; a restart resets the counters, and the card says so.

interface Metrics {
  startedAt: string;
  uptimeSeconds: number;
  http: {
    requests: number;
    errors: number;
    serverErrors: number;
    errorRatePercent: number;
    avgLatencyMs: number;
    maxLatencyMs: number;
    p95UpperBoundMs: number | null;
    last60Minutes: { requests: number; errors: number; errorRatePercent: number; avgLatencyMs: number };
    byRouteClass: Array<{ routeClass: string; requests: number; errors: number; avgLatencyMs: number }>;
  };
  websocket: {
    clients: number;
    peakClients: number;
    connectionsTotal: number;
    framesIn: number;
    framesOut: number;
  };
  rooms: { total: number; active: number; live: number; seated: number; watched: number };
}

interface OpsAlerts {
  thresholds: {
    serverErrors5m: number;
    avgLatencyMs5m: number;
    latencyMinRequests5m: number;
    wsDisconnections5m: number;
  };
  cooldownMinutes: number;
  activeKinds: string[];
  lastFiredAt: Record<string, string>;
  push?: {
    configured: boolean;
    ownerOnly: boolean;
    lastAttempt: {
      at: string;
      attempted: number;
      delivered: number;
      removed: number;
      failed: number;
      errors: number;
    } | null;
  };
}

const ALERT_LABELS: Record<string, string> = {
  'server-errors': 'أخطاء خادم 5xx',
  latency: 'بطء الاستجابة',
  'ws-disconnections': 'انقطاعات الاتصال اللحظي',
};

const ROUTE_LABELS: Record<string, string> = {
  health: 'الصحة',
  auth: 'الدخول',
  admin: 'الإدارة',
  ops: 'التشغيل',
  system: 'النظام',
  rooms: 'الغرف',
  games: 'الألعاب',
  wallet: 'المحفظة',
  svip: 'SVIP',
  families: 'العائلات',
  agency: 'الوكالات',
  push: 'الإشعارات',
  'api-other': 'API أخرى',
  static: 'الواجهة',
};

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days} يوم و${hours} ساعة`;
  if (hours > 0) return `${hours} ساعة و${minutes} دقيقة`;
  return `${minutes} دقيقة`;
}

export const OwnerMetricsCard: React.FC = () => {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [alerts, setAlerts] = useState<OpsAlerts | null>(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/ops/metrics', {
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        metrics?: Metrics;
        alerts?: OpsAlerts;
      };
      if (json.ok && json.metrics) {
        setMetrics(json.metrics);
        setAlerts(json.alerts || null);
        setError('');
      } else {
        setError(json.error || 'تعذر تحميل مقاييس التشغيل');
      }
    } catch {
      setError('تعذر تحميل مقاييس التشغيل');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const cards: Array<[string, string]> = metrics
    ? [
        ['مدة التشغيل', formatUptime(metrics.uptimeSeconds)],
        ['الطلبات (منذ الإقلاع)', formatCompactNumber(metrics.http.requests)],
        ['طلبات آخر ساعة', formatCompactNumber(metrics.http.last60Minutes.requests)],
        ['الأخطاء', `${formatCompactNumber(metrics.http.errors)} (${metrics.http.errorRatePercent}%)`],
        ['أخطاء الخادم 5xx', formatCompactNumber(metrics.http.serverErrors)],
        ['متوسط زمن الاستجابة', `${metrics.http.avgLatencyMs}ms`],
        [
          'p95 (حد أعلى)',
          metrics.http.p95UpperBoundMs === null ? 'أكثر من 2500ms' : `≤ ${metrics.http.p95UpperBoundMs}ms`,
        ],
        ['اتصالات لحظية الآن', `${metrics.websocket.clients} (ذروة ${metrics.websocket.peakClients})`],
        ['غرف نشطة', `${metrics.rooms.active} من ${metrics.rooms.total}`],
        ['على الميكروفون', String(metrics.rooms.seated)],
        ['إطارات واردة/صادرة', `${formatCompactNumber(metrics.websocket.framesIn)} / ${formatCompactNumber(metrics.websocket.framesOut)}`],
      ]
    : [];

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm" aria-label="مقاييس التشغيل">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="flex items-center gap-2 font-black text-slate-900">
          <Activity className="text-violet-600" size={18} /> مقاييس التشغيل
        </h3>
        <button
          type="button"
          onClick={() => void refresh()}
          className="flex min-h-[44px] items-center gap-1 rounded-full bg-slate-900 px-3 text-xs font-bold text-white"
        >
          <RefreshCw size={14} /> تحديث
        </button>
      </div>
      {error && (
        <p role="status" className="py-2 text-sm font-bold text-rose-600">
          {error}
        </p>
      )}
      {!metrics && !error && <p className="py-2 text-sm text-slate-500">جارٍ تحميل المقاييس…</p>}
      {metrics && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {cards.map(([label, value]) => (
              <div key={label} className="rounded-xl bg-slate-50 p-2">
                <div className="text-[11px] font-bold text-slate-500">{label}</div>
                <div className="text-base font-black text-slate-900">{value}</div>
              </div>
            ))}
          </div>
          {metrics.http.byRouteClass.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold text-slate-600">
              {metrics.http.byRouteClass.map((route) => (
                <span key={route.routeClass} className="rounded-full bg-violet-50 px-2 py-1">
                  {ROUTE_LABELS[route.routeClass] || route.routeClass}: {formatCompactNumber(route.requests)}
                  {route.errors > 0 ? ` · أخطاء ${route.errors}` : ''} · {route.avgLatencyMs}ms
                </span>
              ))}
            </div>
          )}
          {alerts && (
            <p
              role="status"
              className={`mt-2 rounded-xl px-2 py-1.5 text-[11px] font-bold ${
                alerts.activeKinds.length > 0
                  ? 'bg-rose-50 text-rose-700'
                  : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {alerts.activeKinds.length > 0
                ? `تنبيهات نشطة الآن: ${alerts.activeKinds.map((k) => ALERT_LABELS[k] || k).join('، ')}`
                : 'لا تنبيهات تشغيل نشطة'}
              {` · عتبات آخر 5 دقائق: 5xx ≥ ${alerts.thresholds.serverErrors5m}، متوسط استجابة ≥ ${alerts.thresholds.avgLatencyMs5m}ms، انقطاعات ≥ ${alerts.thresholds.wsDisconnections5m} · تهدئة ${alerts.cooldownMinutes} دقيقة بين التنبيهات`}
              {alerts.push
                ? alerts.push.configured
                  ? ` · تنبيهات Web Push لحسابك مهيأة${
                      alerts.push.lastAttempt
                        ? alerts.push.lastAttempt.attempted > 0
                          ? ` (آخر محاولة: أكّدت خدمة الدفع ${alerts.push.lastAttempt.delivered} من ${alerts.push.lastAttempt.attempted})`
                          : ' (آخر تنبيه لم يُرسل دفعاً: لا اشتراك مؤهل أو إشعاراتك موقوفة)'
                        : ''
                    }`
                  : ' · Web Push غير مهيأ — التنبيه داخل التطبيق فقط'
                : ''}
            </p>
          )}
          <p className="mt-2 text-[11px] text-slate-500">
            أرقام مجمعة منذ إقلاع الخادم فقط وتتصفر عند إعادة التشغيل، بلا أي بيانات مستخدمين.
          </p>
        </>
      )}
    </section>
  );
};
