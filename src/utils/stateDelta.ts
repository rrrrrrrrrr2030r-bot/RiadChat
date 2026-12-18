// Slice 32: sectioned state delta shared by server and client.
//
// The sanitized app state is split into addressable sections so a
// broadcast only carries what changed for that viewer:
// - a top-level value is one section:            ["globalAnnouncement"]
// - an array of id-bearing records is split into one section per record
//   plus an order section:                       ["rooms","room-1"]
//                                                ["rooms","@order"]
// Keys are JSON tuples, so record ids can contain any characters
// without colliding with another section. The client merge below is
// the exact inverse of the split; anything it cannot reconcile is
// handled by the caller requesting a full state:sync (gap fallback).

export type StateSections = Record<string, unknown>;

const ORDER_ID = '@order';

export function wholeSectionKey(key: string): string {
  return JSON.stringify([key]);
}

export function itemSectionKey(key: string, id: string | number): string {
  return JSON.stringify([key, String(id)]);
}

export function orderSectionKey(key: string): string {
  return JSON.stringify([key, ORDER_ID]);
}

function parseSectionKey(sectionKey: string): [string, string?] | null {
  try {
    const parsed = JSON.parse(sectionKey) as unknown;
    if (!Array.isArray(parsed) || typeof parsed[0] !== 'string') return null;
    if (parsed.length === 1) return [parsed[0]];
    if (parsed.length === 2 && typeof parsed[1] === 'string') return [parsed[0], parsed[1]];
    return null;
  } catch {
    return null;
  }
}

function recordId(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const id = (value as { id?: unknown }).id;
  if (typeof id === 'string' && id) return id;
  if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  return null;
}

/** Split a sanitized state object into delta sections. */
export function splitStateSections(state: Record<string, unknown>): StateSections {
  const sections: StateSections = {};
  for (const [key, value] of Object.entries(state)) {
    if (Array.isArray(value) && value.length > 0) {
      const ids = value.map(recordId);
      const unique = new Set(ids);
      if (ids.every((id) => id !== null) && unique.size === ids.length) {
        sections[orderSectionKey(key)] = value.map(
          (item) => (item as { id: string | number }).id
        );
        value.forEach((item, index) => {
          sections[itemSectionKey(key, ids[index] as string)] = item;
        });
        continue;
      }
    }
    sections[wholeSectionKey(key)] = value;
  }
  return sections;
}

/**
 * Apply changed/removed sections onto a base state, returning a new
 * top-level object. Untouched sections keep their base references.
 * Handles a key switching between whole-value and split-array form in
 * either direction (the removed side is dropped, never merged).
 */
export function applyStateDelta<T extends Record<string, unknown>>(
  base: T,
  changed: StateSections,
  removed: string[]
): T {
  const result: Record<string, unknown> = { ...base };
  const removedSet = new Set(removed);

  // Group split-array updates per top-level key.
  const arrayKeys = new Set<string>();
  for (const sectionKey of [...Object.keys(changed), ...removed]) {
    const parsed = parseSectionKey(sectionKey);
    if (parsed && parsed[1] !== undefined) arrayKeys.add(parsed[0]);
  }

  for (const key of arrayKeys) {
    const wholeKey = wholeSectionKey(key);
    if (wholeKey in changed) continue; // whole value wins below
    const baseWasWhole = removedSet.has(wholeKey);
    const baseItems = !baseWasWhole && Array.isArray(base[key]) ? (base[key] as unknown[]) : [];
    const byId = new Map<string, unknown>();
    for (const item of baseItems) {
      const id = recordId(item);
      if (id !== null) byId.set(id, item);
    }
    const baseOrder = baseItems
      .map(recordId)
      .filter((id): id is string => id !== null);

    for (const sectionKey of removed) {
      const parsed = parseSectionKey(sectionKey);
      if (parsed && parsed[0] === key && parsed[1] !== undefined && parsed[1] !== ORDER_ID) {
        byId.delete(parsed[1]);
      }
    }
    const appended: string[] = [];
    for (const [sectionKey, value] of Object.entries(changed)) {
      const parsed = parseSectionKey(sectionKey);
      if (!parsed || parsed[0] !== key || parsed[1] === undefined || parsed[1] === ORDER_ID) {
        continue;
      }
      if (!byId.has(parsed[1]) && !baseOrder.includes(parsed[1])) appended.push(parsed[1]);
      byId.set(parsed[1], value);
    }

    const orderValue = changed[orderSectionKey(key)];
    const order = Array.isArray(orderValue)
      ? orderValue.map((id) => String(id))
      : [...baseOrder.filter((id) => byId.has(id)), ...appended];
    result[key] = order
      .filter((id) => byId.has(id))
      .map((id) => byId.get(id));
  }

  for (const sectionKey of removed) {
    const parsed = parseSectionKey(sectionKey);
    if (parsed && parsed[1] === undefined && !(sectionKey in changed)) {
      // A whole key removed while split sections arrive is the
      // whole->split switch, already rebuilt above; only delete when
      // no split replacement was produced for that key.
      if (!arrayKeys.has(parsed[0])) delete result[parsed[0]];
    }
  }
  for (const [sectionKey, value] of Object.entries(changed)) {
    const parsed = parseSectionKey(sectionKey);
    if (parsed && parsed[1] === undefined) result[parsed[0]] = value;
  }
  return result as T;
}

// ── Slice 34: record field patches ────────────────────────────────────
//
// A patch carries only the top-level fields of one record section that
// changed (set) plus the names of fields that disappeared (del).
// Nested values and arrays travel as whole field values. Patches are
// an opt-in level above section delta (delta=2 / deltaLevel:2): a
// slice-32/33 client never declares it and never receives one, and a
// server that does not know the level answers with section delta or a
// full frame, both of which this client already understands.
//
// The client validates a patch batch strictly BEFORE applying any of
// it; any doubt returns null and the caller requests forceFull without
// touching its base state (no partial application, ever).

export interface ArrayAppendPatch {
  /** Items to drop from the front (sliding-window cap) before appending. */
  drop: number;
  /** New items appended at the end, in order. */
  items: unknown[];
  /**
   * Server field-hash of the resulting array. The client only checks
   * its shape; the server uses it as the exact baseline field hash
   * for what this frame carried (slice 35).
   */
  hash: string;
}

export interface RecordPatch {
  set: Record<string, unknown>;
  del?: string[];
  /**
   * Slice 35: array-append ops for message-list fields. Still only
   * ever sent to delta=2 sockets (the unpublished 32–35 stack ships
   * together); delta=1/legacy/mobile never receive any patch, and an
   * older delta=2 client would reject the unknown key and request
   * forceFull rather than apply anything partial.
   */
  append?: Record<string, ArrayAppendPatch>;
}

export type RecordPatches = Record<string, RecordPatch>;

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isDangerousKey(key: string): boolean {
  return DANGEROUS_KEYS.has(key);
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Parse a section key; exported for patch validation/tests. */
export function parseStateSectionKey(sectionKey: string): [string, string?] | null {
  if (typeof sectionKey !== 'string' || sectionKey.length > 512) return null;
  return parseSectionKey(sectionKey);
}

function deepValueIsSafe(value: unknown, depth: number, budget: { nodes: number }): boolean {
  if (depth > 24) return false;
  if (--budget.nodes < 0) return false;
  if (value === null) return true;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return true;
  if (t === 'number') return Number.isFinite(value as number);
  if (Array.isArray(value)) {
    return value.every((item) => deepValueIsSafe(item, depth + 1, budget));
  }
  if (isPlainRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (DANGEROUS_KEYS.has(key)) return false;
      if (!deepValueIsSafe(item, depth + 1, budget)) return false;
    }
    return true;
  }
  return false; // undefined/function/symbol/bigint/class instance
}

/**
 * Strictly validate an untrusted patches payload. Returns a clean
 * copy (only set/del, del omitted when empty) or null on any doubt:
 * wrong shapes, dangerous keys at any depth, oversize batches,
 * duplicate/overlapping set+del names, empty patches, whole/order
 * section targets, or identity-field deletion.
 */
export function validateRecordPatches(raw: unknown): RecordPatches | null {
  if (!isPlainRecord(raw)) return null;
  const entries = Object.entries(raw);
  if (entries.length === 0 || entries.length > 2000) return null;
  const patches: RecordPatches = {};
  for (const [sectionKey, rawPatch] of entries) {
    const parsed = parseStateSectionKey(sectionKey);
    // Only record sections: never a whole value, never @order.
    if (!parsed || parsed[1] === undefined || parsed[1] === ORDER_ID || !parsed[0]) return null;
    if (DANGEROUS_KEYS.has(parsed[0])) return null;
    if (!isPlainRecord(rawPatch)) return null;
    const patchKeys = Object.keys(rawPatch);
    if (patchKeys.some((k) => k !== 'set' && k !== 'del' && k !== 'append')) return null;
    if (!isPlainRecord(rawPatch.set)) return null;
    const setEntries = Object.entries(rawPatch.set);
    if (setEntries.length > 128) return null;
    const budget = { nodes: 20000 };
    const set: Record<string, unknown> = {};
    for (const [field, value] of setEntries) {
      if (!field || field.length > 128 || DANGEROUS_KEYS.has(field)) return null;
      if (!deepValueIsSafe(value, 0, budget)) return null;
      set[field] = value;
    }
    let del: string[] | undefined;
    if (rawPatch.del !== undefined) {
      if (!Array.isArray(rawPatch.del) || rawPatch.del.length > 128) return null;
      const seen = new Set<string>();
      for (const field of rawPatch.del) {
        if (typeof field !== 'string' || !field || field.length > 128) return null;
        if (DANGEROUS_KEYS.has(field) || field === 'id') return null;
        if (seen.has(field) || field in set) return null;
        seen.add(field);
      }
      if (seen.size > 0) del = [...seen];
    }
    let append: Record<string, ArrayAppendPatch> | undefined;
    if (rawPatch.append !== undefined) {
      if (!isPlainRecord(rawPatch.append)) return null;
      const appendEntries = Object.entries(rawPatch.append);
      if (appendEntries.length === 0 || appendEntries.length > 8) return null;
      append = {};
      for (const [field, rawOp] of appendEntries) {
        if (!field || field.length > 128 || DANGEROUS_KEYS.has(field) || field === 'id') return null;
        if (field in set || del?.includes(field)) return null;
        if (!isPlainRecord(rawOp)) return null;
        if (Object.keys(rawOp).some((k) => k !== 'drop' && k !== 'items' && k !== 'hash')) return null;
        const { drop, items, hash } = rawOp as { drop?: unknown; items?: unknown; hash?: unknown };
        if (typeof drop !== 'number' || !Number.isInteger(drop) || drop < 0 || drop > 10000) return null;
        if (!Array.isArray(items) || items.length === 0 || items.length > 64) return null;
        if (typeof hash !== 'string' || !/^[0-9a-f]{24}$/.test(hash)) return null;
        for (const item of items) {
          if (!deepValueIsSafe(item, 0, budget)) return null;
        }
        append[field] = { drop, items, hash };
      }
    }
    if (setEntries.length === 0 && !del && !append) return null; // empty patch
    patches[sectionKey] = {
      set,
      ...(del ? { del } : {}),
      ...(append ? { append } : {}),
    };
  }
  return patches;
}

/**
 * Apply a delta frame that may carry record patches, atomically.
 * Validates the whole frame (sections/removed shapes, patch batch,
 * overlaps, patch targets existing in the base with matching id)
 * before constructing anything; returns null on any doubt so the
 * caller can request forceFull with its base untouched. With no
 * patches this is exactly applyStateDelta.
 */
export function applyStateDeltaWithPatches<T extends Record<string, unknown>>(
  base: T,
  changed: unknown,
  removed: unknown,
  rawPatches: unknown
): T | null {
  if (!isPlainRecord(changed)) return null;
  if (!Array.isArray(removed) || removed.some((k) => typeof k !== 'string')) return null;
  const removedList = removed as string[];
  for (const key of [...Object.keys(changed), ...removedList]) {
    if (!parseStateSectionKey(key)) return null;
  }
  if (rawPatches === undefined) {
    return applyStateDelta(base, changed, removedList);
  }
  const patches = validateRecordPatches(rawPatches);
  if (!patches) return null;

  const changedKeys = new Set(Object.keys(changed));
  const removedSet = new Set(removedList);
  const patchedSections: StateSections = {};
  for (const [sectionKey, patch] of Object.entries(patches)) {
    if (changedKeys.has(sectionKey) || removedSet.has(sectionKey)) return null;
    const [topKey, id] = parseStateSectionKey(sectionKey) as [string, string];
    // A whole-value replacement/removal of the same key cannot be
    // reconciled with record patches in the same frame.
    const wholeKey = wholeSectionKey(topKey);
    if (changedKeys.has(wholeKey) || removedSet.has(wholeKey)) return null;
    const baseItems = base[topKey];
    if (!Array.isArray(baseItems)) return null;
    const target = baseItems.find((item) => recordId(item) === id);
    if (!isPlainRecord(target)) return null;
    if ('id' in patch.set && String(patch.set.id) !== id) return null;
    const next: Record<string, unknown> = { ...target, ...patch.set };
    for (const field of patch.del ?? []) delete next[field];
    for (const [field, op] of Object.entries(patch.append ?? {})) {
      const baseArray = target[field];
      if (!Array.isArray(baseArray)) return null;
      if (op.drop > baseArray.length) return null;
      const appended = [...baseArray.slice(op.drop), ...op.items];
      if (appended.length > 10000) return null;
      next[field] = appended;
    }
    if (recordId(next) !== id) return null;
    patchedSections[sectionKey] = next;
  }
  return applyStateDelta(base, { ...changed, ...patchedSections }, removedList);
}
