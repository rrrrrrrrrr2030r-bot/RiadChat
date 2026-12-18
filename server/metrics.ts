/**
 * Operational metrics (slice 27) — owner-only observability with no
 * user data. Only aggregates are kept: HTTP counts by status class,
 * method and coarse route class (never the raw path, query, IP or
 * user id), latency histogram, a 60-minute per-minute ring, and
 * WebSocket connection/frame counters. Everything is in-memory since
 * process start; a restart resets it, which the owner card states.
 */

export const LATENCY_BOUNDS_MS = [10, 25, 50, 100, 250, 500, 1000, 2500] as const;

const ROUTE_CLASSES = [
  'health',
  'auth',
  'admin',
  'ops',
  'system',
  'rooms',
  'games',
  'wallet',
  'svip',
  'families',
  'agency',
  'push',
  'api-other',
  'static',
] as const;
export type RouteClass = (typeof ROUTE_CLASSES)[number];

/** Coarse route class only — ids and query strings never survive. */
export function classifyRoute(pathname: string): RouteClass {
  const path = String(pathname || '/').split('?')[0];
  if (path === '/api/health') return 'health';
  if (!path.startsWith('/api/')) return 'static';
  const segment = path.split('/')[2] || '';
  switch (segment) {
    case 'auth':
    case 'admin':
    case 'ops':
    case 'system':
    case 'rooms':
    case 'games':
    case 'wallet':
    case 'svip':
    case 'families':
    case 'agency':
    case 'push':
      return segment;
    default:
      return 'api-other';
  }
}

interface RouteAgg {
  requests: number;
  errors: number;
  latencySumMs: number;
}

interface MinuteBucket {
  minute: number;
  requests: number;
  errors: number;
  serverErrors: number;
  latencySumMs: number;
  wsDisconnections: number;
}

export interface RoomMetricsInput {
  isLive?: boolean;
  seats?: Array<{ userId?: string | null }>;
}

/**
 * Active = live flag or someone seated. The legacy `listeners` field
 * is deliberately not reported: it is a stored base number, not a
 * real headcount, and metrics must not present it as one.
 */
export function summarizeRooms(rooms: RoomMetricsInput[], watchedRoomIds: Iterable<string> = []) {
  let active = 0;
  let live = 0;
  let seated = 0;
  for (const room of rooms || []) {
    const roomSeated = (room.seats || []).filter((seat) => Boolean(seat?.userId)).length;
    seated += roomSeated;
    if (room.isLive) live += 1;
    if (room.isLive || roomSeated > 0) active += 1;
  }
  return {
    total: (rooms || []).length,
    active,
    live,
    seated,
    watched: new Set(watchedRoomIds).size,
  };
}

export function createOperationalMetrics(options: { now?: () => number } = {}) {
  const now = options.now || Date.now;
  const startedAt = now();

  let httpRequests = 0;
  let httpErrors = 0; // status >= 400
  let httpServerErrors = 0; // status >= 500
  const statusClasses: Record<string, number> = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 };
  const methods: Record<string, number> = {};
  const routes = new Map<RouteClass, RouteAgg>();
  let latencySumMs = 0;
  let latencyMaxMs = 0;
  const latencyHistogram = new Array(LATENCY_BOUNDS_MS.length + 1).fill(0) as number[];
  const minutes: MinuteBucket[] = Array.from({ length: 60 }, () => ({
    minute: -1,
    requests: 0,
    errors: 0,
    serverErrors: 0,
    latencySumMs: 0,
    wsDisconnections: 0,
  }));

  let wsConnections = 0;
  let wsDisconnections = 0;
  let wsPeakClients = 0;
  let wsFramesIn = 0;
  let wsBytesIn = 0;
  let wsFramesOut = 0;
  let wsBytesOut = 0;

  function recordHttp(input: { method: string; pathname: string; status: number; durationMs: number }) {
    const status = Math.floor(Number(input.status) || 0);
    const durationMs = Math.max(0, Number(input.durationMs) || 0);
    const isError = status >= 400;
    const isServerError = status >= 500;
    httpRequests += 1;
    if (isError) httpErrors += 1;
    if (isServerError) httpServerErrors += 1;
    const cls = status >= 200 && status < 600 ? `${Math.floor(status / 100)}xx` : 'other';
    statusClasses[cls] = (statusClasses[cls] || 0) + 1;
    const method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(
      String(input.method || '').toUpperCase()
    )
      ? String(input.method).toUpperCase()
      : 'OTHER';
    methods[method] = (methods[method] || 0) + 1;

    const routeClass = classifyRoute(input.pathname);
    const agg = routes.get(routeClass) || { requests: 0, errors: 0, latencySumMs: 0 };
    agg.requests += 1;
    if (isError) agg.errors += 1;
    agg.latencySumMs += durationMs;
    routes.set(routeClass, agg);

    latencySumMs += durationMs;
    if (durationMs > latencyMaxMs) latencyMaxMs = durationMs;
    const boundIndex = LATENCY_BOUNDS_MS.findIndex((bound) => durationMs <= bound);
    latencyHistogram[boundIndex === -1 ? LATENCY_BOUNDS_MS.length : boundIndex] += 1;

    const bucket = currentBucket();
    bucket.requests += 1;
    if (isError) bucket.errors += 1;
    if (isServerError) bucket.serverErrors += 1;
    bucket.latencySumMs += durationMs;
  }

  function currentBucket(): MinuteBucket {
    const minute = Math.floor(now() / 60_000);
    const bucket = minutes[minute % 60];
    if (bucket.minute !== minute) {
      bucket.minute = minute;
      bucket.requests = 0;
      bucket.errors = 0;
      bucket.serverErrors = 0;
      bucket.latencySumMs = 0;
      bucket.wsDisconnections = 0;
    }
    return bucket;
  }

  function windowStats(windowMinutes: number) {
    const currentMinute = Math.floor(now() / 60_000);
    let requests = 0;
    let errors = 0;
    let serverErrors = 0;
    let latency = 0;
    let wsDisconnections = 0;
    for (const bucket of minutes) {
      if (bucket.minute > currentMinute - windowMinutes && bucket.minute <= currentMinute) {
        requests += bucket.requests;
        errors += bucket.errors;
        serverErrors += bucket.serverErrors;
        latency += bucket.latencySumMs;
        wsDisconnections += bucket.wsDisconnections;
      }
    }
    return {
      requests,
      errors,
      serverErrors,
      wsDisconnections,
      errorRatePercent: requests ? Math.round((errors / requests) * 1000) / 10 : 0,
      avgLatencyMs: requests ? Math.round((latency / requests) * 10) / 10 : 0,
    };
  }

  function p95UpperBoundMs(): number | null {
    if (!httpRequests) return null;
    const target = Math.ceil(httpRequests * 0.95);
    let cumulative = 0;
    for (let i = 0; i < latencyHistogram.length; i += 1) {
      cumulative += latencyHistogram[i];
      if (cumulative >= target) {
        return i < LATENCY_BOUNDS_MS.length ? LATENCY_BOUNDS_MS[i] : null;
      }
    }
    return null;
  }

  return {
    recordHttp,
    recordWsConnect(currentClients: number) {
      wsConnections += 1;
      if (currentClients > wsPeakClients) wsPeakClients = currentClients;
    },
    recordWsDisconnect() {
      wsDisconnections += 1;
      currentBucket().wsDisconnections += 1;
    },
    /** Slice 28: aggregate last-5-minutes window for owner alerts. */
    alertWindow() {
      const window = windowStats(5);
      return {
        requests5m: window.requests,
        serverErrors5m: window.serverErrors,
        avgLatencyMs5m: window.avgLatencyMs,
        wsDisconnections5m: window.wsDisconnections,
      };
    },
    recordWsFrameIn(bytes: number) {
      wsFramesIn += 1;
      wsBytesIn += Math.max(0, Math.floor(Number(bytes) || 0));
    },
    recordWsFrameOut(bytes: number) {
      wsFramesOut += 1;
      wsBytesOut += Math.max(0, Math.floor(Number(bytes) || 0));
    },
    snapshot(extra: {
      wsClients: number;
      rooms: ReturnType<typeof summarizeRooms>;
    }) {
      const at = now();
      return {
        startedAt: new Date(startedAt).toISOString(),
        uptimeSeconds: Math.max(0, Math.floor((at - startedAt) / 1000)),
        http: {
          requests: httpRequests,
          errors: httpErrors,
          serverErrors: httpServerErrors,
          errorRatePercent: httpRequests
            ? Math.round((httpErrors / httpRequests) * 1000) / 10
            : 0,
          statusClasses: { ...statusClasses },
          methods: { ...methods },
          avgLatencyMs: httpRequests ? Math.round((latencySumMs / httpRequests) * 10) / 10 : 0,
          maxLatencyMs: Math.round(latencyMaxMs * 10) / 10,
          p95UpperBoundMs: p95UpperBoundMs(),
          // upToMs -1 is the overflow bucket (> last bound).
          latencyHistogram: [
            ...LATENCY_BOUNDS_MS.map((bound, i) => ({
              upToMs: bound as number,
              count: latencyHistogram[i],
            })),
            { upToMs: -1, count: latencyHistogram[LATENCY_BOUNDS_MS.length] },
          ],
          byRouteClass: [...routes.entries()]
            .map(([routeClass, agg]) => ({
              routeClass,
              requests: agg.requests,
              errors: agg.errors,
              avgLatencyMs: agg.requests
                ? Math.round((agg.latencySumMs / agg.requests) * 10) / 10
                : 0,
            }))
            .sort((a, b) => b.requests - a.requests),
          last5Minutes: windowStats(5),
          last60Minutes: windowStats(60),
        },
        websocket: {
          clients: Math.max(0, Math.floor(Number(extra.wsClients) || 0)),
          peakClients: wsPeakClients,
          connectionsTotal: wsConnections,
          disconnectionsTotal: wsDisconnections,
          framesIn: wsFramesIn,
          bytesIn: wsBytesIn,
          framesOut: wsFramesOut,
          bytesOut: wsBytesOut,
        },
        rooms: extra.rooms,
      };
    },
  };
}

export type OperationalMetrics = ReturnType<typeof createOperationalMetrics>;
