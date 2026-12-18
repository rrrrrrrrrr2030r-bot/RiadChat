// ─── Slice 25: security headers + user-image validation (pure) ───────
// Extracted/hardened from server.ts. No state, no I/O: the CSP builder
// reflects the assets the app actually loads, and the image validators
// are the single gate for user-supplied image URLs / data-URL uploads.
// Docker runtime copies the whole server/ directory, so no Dockerfile
// change is needed for this module.

/**
 * Extra frame-ancestors origins from CSP_FRAME_ANCESTORS (comma
 * separated). Only bare https origins (optionally one leading "*."
 * wildcard host) survive; anything else is dropped so a misconfigured
 * env var can never widen framing to arbitrary schemes/paths.
 */
export function parseFrameAncestorsExtra(raw: string | undefined): string[] {
  if (!raw) return [];
  const originRe = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/i;
  return raw
    .split(',')
    .map((item) => item.trim().toLowerCase().replace(/\/+$/, ''))
    .filter((item) => originRe.test(item))
    .slice(0, 5);
}

export interface CspOptions {
  /** Production build: strict script-src. Dev keeps Vite HMR working. */
  production: boolean;
  /** Request arrived over HTTPS (enables upgrade-insecure-requests). */
  https: boolean;
  frameAncestorsExtra?: string[];
}

/**
 * Content-Security-Policy matching the real asset graph:
 * - scripts: same-origin bundles only in production (no inline/eval);
 *   dev adds unsafe-inline/eval for the Vite HMR/React-refresh preamble.
 * - styles: same-origin + Google Fonts CSS + inline style attributes
 *   (React `style={{…}}` and motion transforms need unsafe-inline).
 * - fonts: same-origin + fonts.gstatic.com.
 * - images: same-origin, data: (uploaded room background), blob:
 *   (cover cache / picked files), and http(s): user avatars/covers are
 *   external URLs by design (getSafeImageUrl gates the scheme).
 * - media: blob:/data: picked audio + https: room audio.
 * - connect: same-origin API, ws/wss realtime + voice relay, https:
 *   cover-image cache fetches and the Supabase auth client
 *   (*.supabase.co, host chosen by env at build time).
 * - worker/manifest: same-origin PWA service worker (blob: workers
 *   are created by workbox-window in some browsers).
 * - framing: same-origin only (clickjacking), plus any explicitly
 *   configured https embed origins; object/base/form locked down.
 */
export function buildContentSecurityPolicy(options: CspOptions): string {
  const frameAncestors = ["'self'", ...(options.frameAncestorsExtra || [])].join(' ');
  const directives = [
    "default-src 'self'",
    options.production
      ? "script-src 'self'"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https: http:",
    "media-src 'self' data: blob: https:",
    "connect-src 'self' https: ws: wss:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'self'",
    `frame-ancestors ${frameAncestors}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  if (options.production && options.https) {
    directives.push('upgrade-insecure-requests');
  }
  return directives.join('; ');
}

/**
 * Gate for user-supplied image URLs (avatars, room covers, post
 * images). Allows same-origin paths, bare relative asset filenames,
 * and http(s) URLs with a real host. Rejects everything else —
 * javascript:/data:/blob: schemes, protocol-relative //host and
 * backslash smuggling (/\\host, which browsers resolve cross-origin),
 * embedded credentials, whitespace/control characters, and `..`
 * path segments. (Slice 25 hardening: the previous inline version
 * accepted any string starting with '/', including '//evil.example'.)
 */
export function getSafeImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  // No whitespace/control/backslash anywhere inside the value.
  if (/[\s\\\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (trimmed.startsWith('/')) {
    // Same-origin path only: '//host' and '/\host' are cross-origin.
    if (trimmed.startsWith('//')) return null;
    if (trimmed.split('/').includes('..')) return null;
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname) return null;
    if (parsed.username || parsed.password) return null;
    return trimmed;
  } catch {
    // Allow relative asset filenames without schemes (e.g. avatar_riad_1794519702310.jpg)
    if (/^[a-zA-Z0-9._/-]+$/.test(trimmed) && !trimmed.split('/').includes('..')) {
      return trimmed;
    }
    return null;
  }
}

const DATA_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

/**
 * Validate an uploaded room-background data URL: declared type must be
 * PNG/JPEG/WebP, base64 must be canonical (length % 4 === 0), decoded
 * size must fit the promised 1.2MB, and the magic bytes must match the
 * declared type — a mislabelled HTML/SVG payload is rejected instead
 * of being stored and broadcast to every room viewer.
 */
export function isValidDataImageUrl(raw: string, maxDecodedBytes = 1_200_000): boolean {
  if (typeof raw !== 'string' || raw.length > 1_600_000) return false;
  const match = DATA_IMAGE_RE.exec(raw);
  if (!match) return false;
  const [, kind, base64] = match;
  if (base64.length % 4 !== 0) return false;
  let head: Buffer;
  try {
    // Decode only the head for the magic check; size is arithmetic.
    head = Buffer.from(base64.slice(0, 64), 'base64');
  } catch {
    return false;
  }
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const decodedBytes = (base64.length / 4) * 3 - padding;
  if (decodedBytes <= 0 || decodedBytes > maxDecodedBytes) return false;
  if (kind === 'png') {
    return (
      head.length >= 8 &&
      head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47 &&
      head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a
    );
  }
  if (kind === 'jpeg') {
    return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }
  // webp: RIFF....WEBP
  return (
    head.length >= 12 &&
    head.toString('ascii', 0, 4) === 'RIFF' &&
    head.toString('ascii', 8, 12) === 'WEBP'
  );
}
