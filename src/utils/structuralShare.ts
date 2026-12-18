/**
 * Structural sharing for server state applied on the client (slice 36).
 *
 * Every state:sync / state:delta rebuilds the whole AppState through
 * normalizeStatePayload, so every record got a fresh reference on every
 * broadcast (every 1-3s) and every useMemo keyed on state slices
 * recomputed even when nothing it read had changed.
 *
 * shareUnchanged(prev, next) returns a tree equal to `next` where every
 * subtree deep-equal to the corresponding `prev` subtree reuses the
 * `prev` reference. If nothing changed at all it returns `prev` itself,
 * so React bails out of the re-render entirely.
 *
 * Arrays of records (objects with a unique string/number `id`) are
 * matched by id, so a reordered room/user list still shares the
 * unchanged records. Other arrays match by index. Only plain JSON-like
 * data is shared; class instances, functions and other exotic values
 * are taken from `next` as-is. Inputs are never mutated.
 */

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function recordId(v: unknown): string | number | null {
  if (!isPlainObject(v)) return null;
  const id = v.id;
  return typeof id === 'string' || typeof id === 'number' ? id : null;
}

function shareArray(prev: unknown[], next: unknown[]): unknown[] {
  // Match record arrays by id when every element carries a unique id.
  let byId: Map<string | number, unknown> | null = null;
  if (prev.length > 0 && next.length > 0) {
    byId = new Map();
    for (const item of prev) {
      const id = recordId(item);
      if (id === null || byId.has(id)) { byId = null; break; }
      byId.set(id, item);
    }
    if (byId) {
      const seen = new Set<string | number>();
      for (const item of next) {
        const id = recordId(item);
        if (id === null || seen.has(id)) { byId = null; break; }
        seen.add(id);
      }
    }
  }

  let identical = prev.length === next.length;
  const out = new Array<unknown>(next.length);
  for (let i = 0; i < next.length; i++) {
    const prevItem = byId ? byId.get(recordId(next[i]) as string | number) : prev[i];
    const shared = prevItem === undefined ? next[i] : shareUnchanged(prevItem, next[i]);
    out[i] = shared;
    if (shared !== prev[i]) identical = false;
  }
  return identical ? prev : out;
}

export function shareUnchanged<T>(prev: T, next: T): T {
  if (Object.is(prev, next)) return prev;

  if (Array.isArray(prev) && Array.isArray(next)) {
    return shareArray(prev, next) as T;
  }

  if (isPlainObject(prev) && isPlainObject(next)) {
    const prevKeys = Object.keys(prev);
    const nextKeys = Object.keys(next);
    let identical = prevKeys.length === nextKeys.length;
    const out: Record<string, unknown> = {};
    for (const key of nextKeys) {
      if (!Object.prototype.hasOwnProperty.call(prev, key)) {
        out[key] = next[key];
        identical = false;
        continue;
      }
      const shared = shareUnchanged(prev[key], next[key]);
      out[key] = shared;
      if (shared !== prev[key]) identical = false;
    }
    return (identical ? prev : out) as T;
  }

  return next;
}
