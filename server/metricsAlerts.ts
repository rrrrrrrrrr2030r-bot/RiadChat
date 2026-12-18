/**
 * Owner operational alerts (slices 28-29) — threshold evaluation over
 * the slice-27 aggregate metrics window (last 5 minutes). Aggregates
 * only: alert text carries counts/averages, never user data, paths
 * or IPs. Slice 29 also dispatches fired alerts to the owner account
 * alone via Web Push (see createOpsAlertPushDispatcher below).
 *
 * Anti-spam: each alert kind fires at most once per cooldown window
 * (default 30 minutes), even if the condition clears and re-crosses
 * inside the cooldown. While a condition stays breached, the owner
 * gets one reminder per cooldown, not one per request.
 *
 * Thresholds are owner-tunable via environment variables, clamped to
 * sane ranges; defaults apply when unset or invalid:
 *   OPS_ALERT_SERVER_ERRORS_5M   (default 5,    1..10000)
 *   OPS_ALERT_AVG_LATENCY_MS_5M  (default 1000, 50..60000)
 *   OPS_ALERT_WS_DISCONNECTS_5M  (default 20,   1..100000)
 * The latency rule also needs a minimum request sample in the window
 * so one slow request cannot page the owner.
 */

export type OpsAlertKind = 'server-errors' | 'latency' | 'ws-disconnections';

export interface OpsAlertThresholds {
  serverErrors5m: number;
  avgLatencyMs5m: number;
  latencyMinRequests5m: number;
  wsDisconnections5m: number;
}

export const DEFAULT_OPS_ALERT_THRESHOLDS: OpsAlertThresholds = {
  serverErrors5m: 5,
  avgLatencyMs5m: 1000,
  latencyMinRequests5m: 20,
  wsDisconnections5m: 20,
};

export const OPS_ALERT_COOLDOWN_MS = 30 * 60 * 1000;

function clampEnvInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Math.floor(Number(raw));
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function opsAlertThresholdsFromEnv(
  env: Record<string, string | undefined> = process.env
): OpsAlertThresholds {
  return {
    serverErrors5m: clampEnvInt(
      env.OPS_ALERT_SERVER_ERRORS_5M,
      DEFAULT_OPS_ALERT_THRESHOLDS.serverErrors5m,
      1,
      10_000
    ),
    avgLatencyMs5m: clampEnvInt(
      env.OPS_ALERT_AVG_LATENCY_MS_5M,
      DEFAULT_OPS_ALERT_THRESHOLDS.avgLatencyMs5m,
      50,
      60_000
    ),
    latencyMinRequests5m: DEFAULT_OPS_ALERT_THRESHOLDS.latencyMinRequests5m,
    wsDisconnections5m: clampEnvInt(
      env.OPS_ALERT_WS_DISCONNECTS_5M,
      DEFAULT_OPS_ALERT_THRESHOLDS.wsDisconnections5m,
      1,
      100_000
    ),
  };
}

export interface OpsAlertWindow {
  requests5m: number;
  serverErrors5m: number;
  avgLatencyMs5m: number;
  wsDisconnections5m: number;
}

export interface FiredOpsAlert {
  kind: OpsAlertKind;
  title: string;
  message: string;
}

const ALERT_KINDS: OpsAlertKind[] = ['server-errors', 'latency', 'ws-disconnections'];

export function createOpsAlertEvaluator(options: {
  thresholds?: OpsAlertThresholds;
  cooldownMs?: number;
  now?: () => number;
} = {}) {
  const thresholds = options.thresholds || { ...DEFAULT_OPS_ALERT_THRESHOLDS };
  const cooldownMs = Math.max(0, Math.floor(options.cooldownMs ?? OPS_ALERT_COOLDOWN_MS));
  const now = options.now || Date.now;
  const lastFiredAt = new Map<OpsAlertKind, number>();
  const active = new Set<OpsAlertKind>();

  function breachedKinds(window: OpsAlertWindow): Map<OpsAlertKind, FiredOpsAlert> {
    const breached = new Map<OpsAlertKind, FiredOpsAlert>();
    const serverErrors = Math.max(0, Math.floor(Number(window.serverErrors5m) || 0));
    const requests = Math.max(0, Math.floor(Number(window.requests5m) || 0));
    const avgLatencyMs = Math.max(0, Number(window.avgLatencyMs5m) || 0);
    const wsDisconnections = Math.max(0, Math.floor(Number(window.wsDisconnections5m) || 0));

    if (serverErrors >= thresholds.serverErrors5m) {
      breached.set('server-errors', {
        kind: 'server-errors',
        title: 'تنبيه تشغيل: أخطاء خادم مرتفعة',
        message: `سجّل الخادم ${serverErrors} خطأ 5xx في آخر 5 دقائق (العتبة ${thresholds.serverErrors5m}). راجع مقاييس التشغيل في لوحة المالك.`,
      });
    }
    if (requests >= thresholds.latencyMinRequests5m && avgLatencyMs >= thresholds.avgLatencyMs5m) {
      breached.set('latency', {
        kind: 'latency',
        title: 'تنبيه تشغيل: بطء الاستجابة',
        message: `متوسط زمن الاستجابة ${Math.round(avgLatencyMs)}ms في آخر 5 دقائق عبر ${requests} طلباً (العتبة ${thresholds.avgLatencyMs5m}ms). راجع مقاييس التشغيل في لوحة المالك.`,
      });
    }
    if (wsDisconnections >= thresholds.wsDisconnections5m) {
      breached.set('ws-disconnections', {
        kind: 'ws-disconnections',
        title: 'تنبيه تشغيل: انقطاعات اتصال كثيرة',
        message: `انقطع ${wsDisconnections} اتصال لحظي في آخر 5 دقائق (العتبة ${thresholds.wsDisconnections5m}). راجع مقاييس التشغيل في لوحة المالك.`,
      });
    }
    return breached;
  }

  return {
    thresholds,
    cooldownMs,
    /**
     * Evaluate one aggregate window. Returns the alerts to dispatch
     * now (breached and outside their cooldown); breached kinds inside
     * cooldown stay active silently.
     */
    evaluate(window: OpsAlertWindow): FiredOpsAlert[] {
      const at = now();
      const breached = breachedKinds(window);
      const fired: FiredOpsAlert[] = [];
      for (const kind of ALERT_KINDS) {
        const alert = breached.get(kind);
        if (!alert) {
          active.delete(kind);
          continue;
        }
        active.add(kind);
        const last = lastFiredAt.get(kind);
        if (last === undefined || at - last >= cooldownMs) {
          lastFiredAt.set(kind, at);
          fired.push(alert);
        }
      }
      return fired;
    },
    snapshot() {
      return {
        thresholds: { ...thresholds },
        cooldownMinutes: Math.round(cooldownMs / 60_000),
        activeKinds: ALERT_KINDS.filter((kind) => active.has(kind)),
        lastFiredAt: Object.fromEntries(
          ALERT_KINDS.filter((kind) => lastFiredAt.has(kind)).map((kind) => [
            kind,
            new Date(lastFiredAt.get(kind)!).toISOString(),
          ])
        ),
      };
    },
  };
}

export type OpsAlertEvaluator = ReturnType<typeof createOpsAlertEvaluator>;

// ─── Slice 29: owner Web Push dispatch for fired alerts ───────────────
// The evaluator above is the single cooldown gate: it returns an alert
// only when its kind fires (at most once per cooldown), so dispatching
// exactly the returned alerts gives push the same 30-minute per-kind
// cooldown as the in-app notification — a suppressed repeat returns an
// empty list and sends nothing extra.
//
// Sending itself is delegated to the slice-18 Web Push sender
// (server/webPush.ts), which already: sends nothing until VAPID
// configuration is complete and valid, respects the recipient's
// notifications opt-out (settings.notificationsEnabled), signs
// (ES256) and encrypts (RFC 8291) every payload, counts a delivery
// only on a 2xx answer from the push service, and removes
// subscriptions the service reports gone (404/410). This dispatcher
// only ever addresses the one owner account id it was built with, so
// no other user's subscriptions are touched. Push failure is recorded
// in the snapshot and logged with counts only (never an endpoint or
// user data); dispatch never throws, so it cannot break the request
// or the evaluation that fired the alert.

export interface OpsAlertPushPayload {
  title: string;
  body: string;
  kind: 'owner_ops_alert';
  url: string;
  tag: string;
}

/** Aggregate-only payload: title/body from the alert, nothing else. */
export function opsAlertPushPayload(alert: FiredOpsAlert): OpsAlertPushPayload {
  return {
    title: alert.title,
    body: alert.message,
    kind: 'owner_ops_alert',
    url: '/',
    tag: `owner_ops_alert-${alert.kind}`,
  };
}

/** Structural subset of the webPush sender summary (no import cycle). */
export interface OpsAlertPushSendSummary {
  configured: boolean;
  attempted: number;
  delivered: number;
  removed: number;
  failed: number;
}

export interface OpsAlertPushSender {
  sendToUser(
    userId: string,
    payload: Record<string, unknown>,
    opts?: { ttlSec?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; topic?: string }
  ): Promise<OpsAlertPushSendSummary>;
}

export interface OpsAlertPushDispatchSummary extends OpsAlertPushSendSummary {
  /** Alerts handed to the dispatcher in this call. */
  alerts: number;
  /** Sender calls that threw instead of returning a summary. */
  errors: number;
}

export function createOpsAlertPushDispatcher(deps: {
  /** The single owner account alerts may be pushed to. */
  ownerId: string;
  sender: OpsAlertPushSender;
  /** Live VAPID-configured check; the sender re-checks before sending. */
  isConfigured?: () => boolean;
  log?: (message: string) => void;
  now?: () => number;
}) {
  const now = deps.now || Date.now;
  let lastAttempt: (OpsAlertPushDispatchSummary & { at: string }) | null = null;

  const configuredNow = (): boolean => {
    if (deps.isConfigured) {
      try {
        return deps.isConfigured();
      } catch {
        return false;
      }
    }
    return lastAttempt?.configured ?? false;
  };

  return {
    /**
     * Push each fired alert to the owner account only. An empty list
     * (calm window or cooldown-suppressed repeat) calls the sender
     * zero times. Never throws.
     */
    async dispatch(alerts: FiredOpsAlert[]): Promise<OpsAlertPushDispatchSummary> {
      const summary: OpsAlertPushDispatchSummary = {
        configured: configuredNow(),
        alerts: alerts.length,
        attempted: 0,
        delivered: 0,
        removed: 0,
        failed: 0,
        errors: 0,
      };
      if (alerts.length === 0) return summary;
      if (deps.isConfigured && !summary.configured) {
        // No VAPID: send nothing, claim nothing; the in-app alert the
        // caller already dispatched remains the channel. Recorded so
        // the owner metrics card can say so honestly.
        lastAttempt = { ...summary, at: new Date(now()).toISOString() };
        return summary;
      }
      for (const alert of alerts) {
        try {
          const one = await deps.sender.sendToUser(
            deps.ownerId,
            { ...opsAlertPushPayload(alert) },
            // One hour TTL: an ops alert older than that is stale, and
            // the per-kind topic collapses repeats at the push service.
            { ttlSec: 3600, urgency: 'high', topic: `ops-${alert.kind}` }
          );
          summary.configured = one.configured;
          summary.attempted += one.attempted;
          summary.delivered += one.delivered;
          summary.removed += one.removed;
          summary.failed += one.failed;
          if (one.failed > 0 || one.removed > 0) {
            deps.log?.(
              `[ops-alert-push] kind=${alert.kind} attempted=${one.attempted} ` +
              `delivered=${one.delivered} removed=${one.removed} failed=${one.failed}`
            );
          }
        } catch (err) {
          summary.errors += 1;
          deps.log?.(
            `[ops-alert-push] kind=${alert.kind} send threw: ` +
            `${err instanceof Error ? err.message : 'unknown error'}`
          );
        }
      }
      lastAttempt = { ...summary, at: new Date(now()).toISOString() };
      return summary;
    },
    snapshot() {
      return {
        configured: configuredNow(),
        ownerOnly: true,
        lastAttempt: lastAttempt ? { ...lastAttempt } : null,
      };
    },
  };
}

export type OpsAlertPushDispatcher = ReturnType<typeof createOpsAlertPushDispatcher>;
