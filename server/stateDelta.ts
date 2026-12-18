// Slice 32: server side of sectioned state delta broadcasts.
//
// For each delta-capable socket the server remembers the section
// hashes of the last state frame it actually sent (the baseline) and
// a per-socket version counter. A broadcast then carries only the
// sections whose hash changed (state:delta with baseVersion), so a
// room message no longer re-sends every user/room to every client.
// Safety rules, all falling back to the existing full state:sync:
// - legacy clients (no opt-in) always get full frames, unchanged;
// - no baseline, a viewer change, an explicit forceFull request, or
//   a delta that is not meaningfully smaller than the full frame
//   all send the full frame and reset the baseline;
// - a frame dropped for a slow client (bufferedAmount guard) does
//   NOT advance the baseline, so the next delta is computed against
//   what the client really has and stays cumulative;
// - the client checks baseVersion against its own version and asks
//   for a full sync on any gap.
import crypto from 'crypto';
import {
  splitStateSections,
  wholeSectionKey,
  orderSectionKey,
  itemSectionKey,
  isPlainRecord,
  isDangerousKey,
  parseStateSectionKey,
  type RecordPatch,
  type RecordPatches,
  type StateSections,
} from '../src/utils/stateDelta.ts';

export type { RecordPatch, RecordPatches };

export type SectionHashes = Record<string, string>;

/** 96-bit section fingerprints: collision-safe for state sections. */
export function hashSectionValue(value: unknown): string {
  return crypto
    .createHash('sha1')
    .update(JSON.stringify(value) ?? 'undefined')
    .digest('hex')
    .slice(0, 24);
}

function hashJsonFragment(json: string): string {
  return crypto.createHash('sha1').update(json).digest('hex').slice(0, 24);
}

export function hashStateSections(sections: StateSections): SectionHashes {
  const hashes: SectionHashes = {};
  for (const [key, value] of Object.entries(sections)) {
    hashes[key] = hashSectionValue(value);
  }
  return hashes;
}

// ── Slice 33: broadcast-scoped shared fragment cache ──────────────────
//
// One cache instance lives for exactly ONE broadcast pass and is then
// discarded. Section values that are the very same object reference
// for several viewers (shared rest-state records, and the shared
// sanitized variants server.ts builds per pass: public users, public
// rooms, family shells…) are stringified and hashed once per pass
// instead of once per socket. Identity keying is the privacy guard:
// a fragment is only reused for a viewer whose sanitized state
// literally contains that same object, so nothing can cross from one
// viewer's view into another's. Because the cache dies with the pass,
// in-place mutations between broadcasts are always re-read; a
// mutation landing mid-pass can make a later socket's shared section
// at most one pass stale (the same class as the 1–3 s coalescing),
// and its baseline hash always matches the bytes actually sent, so
// the next pass's delta repairs it.
export interface BroadcastSectionCache {
  fragments: WeakMap<
    object,
    {
      json: string;
      hash?: string;
      fieldHashes?: Record<string, string> | null;
      arrayBaselines?: SectionArrayBaselines[string] | null;
    }
  >;
  /** Slice 34: per-record field hashes by identity (patch diffing). */
  recordFieldHashes: WeakMap<object, Record<string, string> | null>;
  /** Slice 35: per-record message-array baselines by identity. */
  recordArrayBaselines: WeakMap<object, SectionArrayBaselines[string] | null>;
  /**
   * Slice 34: built patch per (record identity, baseline-fields
   * identity); null means "send whole". Baseline field entries start
   * shared across same-view sockets (fragment-derived) and derived
   * entries stay shared via derivedFieldHashes, so a record changed
   * for 40 viewers is patch-built once per pass, not 40 times. A
   * mid-pass mutation can make a reused patch one step stale; the
   * stored baseline is derived from the patch actually sent, so the
   * next pass repairs it (same class as slice-33 fragments).
   */
  patchBuilds: WeakMap<
    object,
    WeakMap<object, WeakMap<object, RecordPatch | null>>
  >;
  derivedFieldHashes: WeakMap<object, WeakMap<object, Record<string, string> | null>>;
  /** Split entries per shared top-level array (keyed also by field name). */
  arraySections: WeakMap<object, Map<string, Array<[string, unknown]>>>;
  /** Counters for tests/metrics: fragment computations vs reuses. */
  computed: number;
  reused: number;
}

export function createBroadcastSectionCache(): BroadcastSectionCache {
  return {
    fragments: new WeakMap(),
    arraySections: new WeakMap(),
    recordFieldHashes: new WeakMap(),
    recordArrayBaselines: new WeakMap(),
    patchBuilds: new WeakMap(),
    derivedFieldHashes: new WeakMap(),
    computed: 0,
    reused: 0,
  };
}

function sectionFragment(
  value: unknown,
  cache: BroadcastSectionCache | undefined,
  wantHash: boolean
): { json: string; hash?: string } {
  if (cache && value !== null && typeof value === 'object') {
    const hit = cache.fragments.get(value as object);
    if (hit) {
      cache.reused++;
      if (wantHash && hit.hash === undefined) hit.hash = hashJsonFragment(hit.json);
      return hit;
    }
    const json = JSON.stringify(value) ?? 'undefined';
    const entry: { json: string; hash?: string } = { json };
    if (wantHash) entry.hash = hashJsonFragment(json);
    cache.fragments.set(value as object, entry);
    cache.computed++;
    return entry;
  }
  const json = JSON.stringify(value) ?? 'undefined';
  return wantHash ? { json, hash: hashJsonFragment(json) } : { json };
}

export interface SerializedState {
  /** Byte-identical to JSON.stringify(state). */
  json: string;
  sections: StateSections;
  /** Section hashes; empty when wantHashes was false. */
  hashes: SectionHashes;
  /** Slice 34: fragment length (chars) per section, for patch sizing. */
  sectionLengths: Record<string, number>;
}

/**
 * Serialize a sanitized state by assembling cached section fragments.
 * The result is byte-identical to JSON.stringify(state): same key
 * order, undefined top-level values omitted, split arrays rebuilt
 * from their record fragments in order. With a broadcast cache,
 * shared records are stringified/hashed once per pass.
 */
export function serializeStateSections(
  state: Record<string, unknown>,
  cache?: BroadcastSectionCache,
  wantHashes = true
): SerializedState {
  // Split, reusing the split of shared top-level arrays (same array
  // reference under the same field name) within this pass.
  const sections: StateSections = {};
  for (const [key, value] of Object.entries(state)) {
    if (cache && Array.isArray(value) && value.length > 0) {
      let byKey = cache.arraySections.get(value);
      const hit = byKey?.get(key);
      if (hit) {
        for (const [sectionKey, sectionValue] of hit) sections[sectionKey] = sectionValue;
        continue;
      }
      const entries = Object.entries(splitStateSections({ [key]: value }));
      if (!byKey) {
        byKey = new Map();
        cache.arraySections.set(value, byKey);
      }
      byKey.set(key, entries);
      for (const [sectionKey, sectionValue] of entries) sections[sectionKey] = sectionValue;
      continue;
    }
    Object.assign(sections, splitStateSections({ [key]: value }));
  }
  const hashes: SectionHashes = {};
  const sectionLengths: Record<string, number> = {};
  const fragmentByKey = new Map<string, string>();
  for (const [key, value] of Object.entries(sections)) {
    const fragment = sectionFragment(value, cache, wantHashes);
    fragmentByKey.set(key, fragment.json);
    sectionLengths[key] = fragment.json.length;
    if (wantHashes) hashes[key] = fragment.hash as string;
  }
  const parts: string[] = [];
  for (const [key, value] of Object.entries(state)) {
    if (value === undefined) continue; // JSON.stringify omits these
    const whole = fragmentByKey.get(wholeSectionKey(key));
    if (whole !== undefined) {
      parts.push(`${JSON.stringify(key)}:${whole}`);
      continue;
    }
    // Split array: rebuild from record fragments in @order sequence.
    const order = sections[orderSectionKey(key)] as Array<string | number>;
    const items = order.map((id) => fragmentByKey.get(itemSectionKey(key, id)) as string);
    parts.push(`${JSON.stringify(key)}:[${items.join(',')}]`);
  }
  return { json: `{${parts.join(',')}}`, sections, hashes, sectionLengths };
}

/** Diff precomputed sections/hashes against a baseline hash map. */
export function diffFromSectionHashes(
  baselineHashes: SectionHashes,
  sections: StateSections,
  hashes: SectionHashes
): StateDeltaDiff {
  const changed: StateSections = {};
  for (const [key, value] of Object.entries(sections)) {
    if (baselineHashes[key] !== hashes[key]) changed[key] = value;
  }
  const removed = Object.keys(baselineHashes).filter((key) => !(key in hashes));
  return { changed, removed, hashes };
}

export interface StateDeltaDiff {
  changed: StateSections;
  removed: string[];
  hashes: SectionHashes;
}

/** Diff current sections against a baseline hash map. */
export function diffStateSections(
  baselineHashes: SectionHashes,
  state: Record<string, unknown>
): StateDeltaDiff {
  const sections = splitStateSections(state);
  const hashes = hashStateSections(sections);
  const changed: StateSections = {};
  for (const [key, value] of Object.entries(sections)) {
    if (baselineHashes[key] !== hashes[key]) changed[key] = value;
  }
  const removed = Object.keys(baselineHashes).filter((key) => !(key in hashes));
  return { changed, removed, hashes };
}

/**
 * Validate client-supplied section hashes from a reconnect request.
 * Bounded so a hostile/buggy client cannot make the server diff
 * against an unbounded map; anything invalid means "send full".
 */
export function sanitizeKnownSectionHashes(raw: unknown): SectionHashes | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 4000) return null;
  const hashes: SectionHashes = {};
  for (const [key, value] of entries) {
    if (key.length > 512) return null;
    if (typeof value !== 'string' || !/^[0-9a-f]{24}$/.test(value)) return null;
    hashes[key] = value;
  }
  return hashes;
}

// ── Slice 34: record field patches ────────────────────────────────────
//
// For patch-capable sockets (delta=2 / deltaLevel:2 only) the baseline
// also keeps per-field hashes of large record sections — hashes only,
// never old values. A changed record can then travel as a patch of
// its changed top-level fields instead of the whole record. Every
// doubt (no field baseline, small record, type change, dangerous
// key, patch not clearly smaller, empty patch despite a section-hash
// change) keeps the whole record section, exactly as slice 32/33.
//
// Baseline accuracy invariant: stored field hashes must describe the
// record the client actually holds, or a later patch could omit a
// field the client never received. So the source depends on the frame:
// - full/unchanged frames are assembled from fragments, so field
//   hashes are derived from the fragment JSON (what was sent);
// - whole records inside a delta are stringified fresh from the
//   object, so field hashes come from the object;
// - patched records derive from the previous baseline plus the patch
//   itself (client record = baseline record + set/del by construction);
// - unchanged sections reuse the previous baseline entry.
// A reconnect answered from client section hashes has no field
// baseline, so changed records go whole that once; the new baseline
// then carries field hashes for later broadcasts.

export type SectionFieldHashes = Record<string, Record<string, string>>;

// ── Slice 35: array-append patches for message lists ──────────────────
//
// Room/family `messages` is the field that dominates large records:
// slice 34 still sent it whole on every new message. For delta=2
// sockets the baseline additionally keeps per-item hashes of the
// `messages` array (hashes only, never old items), so a changed
// record can travel as append:{messages:{drop,items,hash}} — drop
// covers the sliding-window caps (room slice(-30)+1, family 200).
// Detection is exact reconstruction, not semantics: an append is
// only built when the current array's prefix item-hashes equal the
// baseline suffix item-hashes, so drop+append on the client yields
// precisely the current array (96-bit hashes, as everywhere here).
// Every doubt (no array baseline, overlap < 1, >64 new items,
// non-array, unserializable item, patch not clearly smaller) keeps
// the slice-34 behaviour: whole field in set, or whole record.
export interface ArrayFieldBaseline {
  itemHashes: string[];
}
export type SectionArrayBaselines = Record<
  string,
  Record<string, ArrayFieldBaseline>
>;

/** Only message lists get append patches (scope + CPU bound). */
export const APPEND_PATCH_FIELDS = new Set(['messages']);
export const MAX_APPEND_ITEMS = 64;
export const MAX_ARRAY_BASELINE_ITEMS = 256;

function itemHashOf(item: unknown): string | null {
  if (item === undefined || typeof item === 'function' || typeof item === 'symbol') {
    return null;
  }
  try {
    const json = JSON.stringify(item);
    if (json === undefined) return null;
    return hashJsonFragment(json);
  } catch {
    return null;
  }
}

/**
 * Message-array baseline of one record (per appendable field), or
 * null when the record has no appendable array field. An empty
 * array gets no baseline: first fill travels as a whole field.
 */
export function arrayBaselinesOfRecord(
  record: Record<string, unknown>
): SectionArrayBaselines[string] | null {
  let result: SectionArrayBaselines[string] | null = null;
  for (const field of APPEND_PATCH_FIELDS) {
    const value = record[field];
    if (!Array.isArray(value) || value.length === 0) continue;
    if (value.length > MAX_ARRAY_BASELINE_ITEMS) continue;
    const itemHashes: string[] = [];
    let ok = true;
    for (const item of value) {
      const hash = itemHashOf(item);
      if (hash === null) { ok = false; break; }
      itemHashes.push(hash);
    }
    if (!ok) continue;
    (result ??= {})[field] = { itemHashes };
  }
  return result;
}

/** Current array baselines, identity-cached per broadcast pass. */
export function currentRecordArrayBaselines(
  value: unknown,
  cache?: BroadcastSectionCache
): SectionArrayBaselines[string] | null {
  if (!isPlainRecord(value)) return null;
  if (cache) {
    const hit = cache.recordArrayBaselines.get(value);
    if (hit !== undefined) return hit;
    const baselines = arrayBaselinesOfRecord(value);
    cache.recordArrayBaselines.set(value, baselines);
    return baselines;
  }
  return arrayBaselinesOfRecord(value);
}

/** Array baselines describing fragment bytes (full-frame source). */
export function fragmentRecordArrayBaselines(
  value: unknown,
  cache?: BroadcastSectionCache
): SectionArrayBaselines[string] | null {
  if (!isPlainRecord(value)) return null;
  if (cache) {
    const entry = cache.fragments.get(value);
    if (entry) {
      if (entry.arrayBaselines === undefined) {
        try {
          const parsed = JSON.parse(entry.json) as unknown;
          entry.arrayBaselines = isPlainRecord(parsed)
            ? arrayBaselinesOfRecord(parsed)
            : null;
        } catch {
          entry.arrayBaselines = null;
        }
      }
      return entry.arrayBaselines;
    }
  }
  return arrayBaselinesOfRecord(value);
}

/** Records smaller than this are never patched (overhead not worth it). */
export const MIN_PATCH_RECORD_CHARS = 320;
/** A patch must be clearly smaller than the whole record. */
export const PATCH_MAX_RATIO = 0.6;
const MAX_PATCH_FIELDS = 128;

/**
 * Field hashes of one record, or null when the record must never be
 * patched (dangerous key, unserializable value). Undefined/function/
 * symbol fields are omitted, matching JSON: they read as deletions.
 */
export function fieldHashesOfRecord(
  record: Record<string, unknown>
): Record<string, string> | null {
  const fields: Record<string, string> = {};
  try {
    for (const [field, value] of Object.entries(record)) {
      if (isDangerousKey(field)) return null;
      if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
        continue;
      }
      const json = JSON.stringify(value);
      if (json === undefined) continue;
      fields[field] = hashJsonFragment(json);
    }
  } catch {
    return null;
  }
  return fields;
}

/**
 * Current field hashes for patch diffing, identity-cached per
 * broadcast pass so a shared record is field-hashed once, not once
 * per socket. A mid-pass mutation can make the cached hashes one
 * step stale; that is safe because the stored baseline is derived
 * from the patch actually sent (see invariant above), so the next
 * pass's section-hash mismatch re-diffs against what the client
 * really holds and repairs any omitted field.
 */
export function currentRecordFieldHashes(
  value: unknown,
  cache?: BroadcastSectionCache
): Record<string, string> | null {
  if (!isPlainRecord(value)) return null;
  if (cache) {
    const hit = cache.recordFieldHashes.get(value);
    if (hit !== undefined) return hit;
    const fields = fieldHashesOfRecord(value);
    cache.recordFieldHashes.set(value, fields);
    return fields;
  }
  return fieldHashesOfRecord(value);
}

/**
 * Field hashes describing the fragment bytes for this record (full
 * frame source), cached inside the fragment entry for the pass.
 * Without a cache/fragment the object and its serialization are
 * synchronous-consistent, so hashing the object is equivalent.
 */
export function fragmentRecordFieldHashes(
  value: unknown,
  cache?: BroadcastSectionCache
): Record<string, string> | null {
  if (!isPlainRecord(value)) return null;
  if (cache) {
    const entry = cache.fragments.get(value);
    if (entry) {
      if (entry.fieldHashes === undefined) {
        try {
          const parsed = JSON.parse(entry.json) as unknown;
          entry.fieldHashes = isPlainRecord(parsed) ? fieldHashesOfRecord(parsed) : null;
        } catch {
          entry.fieldHashes = null;
        }
      }
      return entry.fieldHashes;
    }
  }
  return fieldHashesOfRecord(value);
}

// Section keys are server-generated; memoize parses (bounded) so the
// per-socket baseline/patch loops do not JSON.parse every key.
const sectionKeyParseMemo = new Map<string, [string, string?] | null>();
function parseSectionKeyMemo(sectionKey: string): [string, string?] | null {
  let parsed = sectionKeyParseMemo.get(sectionKey);
  if (parsed === undefined) {
    if (sectionKeyParseMemo.size > 10000) sectionKeyParseMemo.clear();
    parsed = parseStateSectionKey(sectionKey);
    sectionKeyParseMemo.set(sectionKey, parsed);
  }
  return parsed;
}

function isPatchableSection(
  sectionKey: string,
  value: unknown,
  sectionLengths: Record<string, number>
): value is Record<string, unknown> {
  const parsed = parseSectionKeyMemo(sectionKey);
  if (!parsed || parsed[1] === undefined || parsed[1] === '@order') return false;
  if (!isPlainRecord(value)) return false;
  if ((sectionLengths[sectionKey] ?? 0) < MIN_PATCH_RECORD_CHARS) return false;
  return true;
}

export interface RecordPatchBuild {
  patches: RecordPatches;
  /** Changed sections that still travel whole. */
  sections: StateSections;
}

/**
 * Split changed sections into field patches vs whole records.
 * Only record sections with a field baseline are candidates; new,
 * removed, whole, order, small, or type-changed sections stay whole.
 */
const NO_ARRAY_BASELINE = {};

export function buildRecordPatches(
  baselineFieldHashes: SectionFieldHashes | undefined,
  changed: StateSections,
  sectionLengths: Record<string, number>,
  cache?: BroadcastSectionCache,
  baselineArrayBaselines?: SectionArrayBaselines
): RecordPatchBuild {
  const patches: RecordPatches = {};
  const sections: StateSections = {};
  for (const [sectionKey, value] of Object.entries(changed)) {
    const baselineFields = baselineFieldHashes?.[sectionKey];
    if (!baselineFields || !isPatchableSection(sectionKey, value, sectionLengths)) {
      sections[sectionKey] = value;
      continue;
    }
    const baselineArrays = baselineArrayBaselines?.[sectionKey];
    const arrayKey: object = baselineArrays ?? NO_ARRAY_BASELINE;
    if (cache) {
      const hit = cache.patchBuilds.get(value)?.get(baselineFields)?.get(arrayKey);
      if (hit !== undefined) {
        if (hit) patches[sectionKey] = hit;
        else sections[sectionKey] = value;
        continue;
      }
    }
    const remember = (patch: RecordPatch | null) => {
      if (!cache) return;
      let byBaseline = cache.patchBuilds.get(value);
      if (!byBaseline) {
        byBaseline = new WeakMap();
        cache.patchBuilds.set(value, byBaseline);
      }
      let byArray = byBaseline.get(baselineFields);
      if (!byArray) {
        byArray = new WeakMap();
        byBaseline.set(baselineFields, byArray);
      }
      byArray.set(arrayKey, patch);
    };
    const currentFields = currentRecordFieldHashes(value, cache);
    if (
      !currentFields ||
      Object.keys(currentFields).length > MAX_PATCH_FIELDS ||
      Object.keys(baselineFields).length > MAX_PATCH_FIELDS
    ) {
      remember(null);
      sections[sectionKey] = value;
      continue;
    }
    const set: Record<string, unknown> = {};
    const append: NonNullable<RecordPatch['append']> = {};
    for (const [field, hash] of Object.entries(currentFields)) {
      if (baselineFields[field] === hash) continue;
      // Slice 35: a message list that only grew (possibly sliding
      // its window) travels as drop+append instead of whole. Exact
      // reconstruction is proven by item-hash overlap; any doubt
      // keeps the whole field in set, exactly as slice 34.
      const baseArray = baselineArrays?.[field];
      const currentValue = value[field];
      let appended = false;
      if (
        APPEND_PATCH_FIELDS.has(field) &&
        baseArray &&
        Array.isArray(currentValue) &&
        currentValue.length > 0 &&
        currentValue.length <= MAX_ARRAY_BASELINE_ITEMS
      ) {
        const currentArray = currentRecordArrayBaselines(value, cache)?.[field];
        if (currentArray) {
          const baseHashes = baseArray.itemHashes;
          const curHashes = currentArray.itemHashes;
          const minDrop = Math.max(0, baseHashes.length - curHashes.length + 1);
          for (let drop = minDrop; drop < baseHashes.length; drop++) {
            const overlap = baseHashes.length - drop;
            const newCount = curHashes.length - overlap;
            if (newCount > MAX_APPEND_ITEMS) break;
            let matches = true;
            for (let i = 0; i < overlap; i++) {
              if (curHashes[i] !== baseHashes[drop + i]) { matches = false; break; }
            }
            if (matches) {
              append[field] = {
                drop,
                items: currentValue.slice(overlap),
                hash,
              };
              appended = true;
              break;
            }
          }
        }
      }
      if (!appended) set[field] = currentValue;
    }
    const del = Object.keys(baselineFields).filter((field) => !(field in currentFields));
    if (
      del.includes('id') ||
      (Object.keys(set).length === 0 && del.length === 0 && Object.keys(append).length === 0)
    ) {
      // Identity loss, or section hash changed but fields agree
      // (stale cache / collision): whole record repairs it.
      remember(null);
      sections[sectionKey] = value;
      continue;
    }
    const patch: RecordPatch = {
      set,
      ...(del.length > 0 ? { del } : {}),
      ...(Object.keys(append).length > 0 ? { append } : {}),
    };
    const patchChars = JSON.stringify(patch).length + sectionKey.length + 8;
    if (patchChars >= sectionLengths[sectionKey] * PATCH_MAX_RATIO) {
      remember(null);
      sections[sectionKey] = value;
      continue;
    }
    remember(patch);
    patches[sectionKey] = patch;
  }
  return { patches, sections };
}

/** Baseline fields after a patch: previous fields updated by set/del. */
export function derivePatchedFieldHashes(
  baselineFields: Record<string, string>,
  patch: RecordPatch
): Record<string, string> | null {
  const next: Record<string, string> = { ...baselineFields };
  try {
    for (const [field, value] of Object.entries(patch.set)) {
      const json = JSON.stringify(value);
      if (json === undefined) return null;
      next[field] = hashJsonFragment(json);
    }
  } catch {
    return null;
  }
  for (const field of patch.del ?? []) delete next[field];
  // Slice 35: the append op carries the resulting array's field
  // hash exactly as built, so the baseline describes the frame.
  for (const [field, op] of Object.entries(patch.append ?? {})) {
    next[field] = op.hash;
  }
  return next;
}

export interface BaselineFieldHashInput {
  sections: StateSections;
  hashes: SectionHashes;
  sectionLengths: Record<string, number>;
  cache?: BroadcastSectionCache;
  /** Where whole-record field hashes come from for this frame type. */
  source: 'fragment' | 'object';
  prevHashes?: SectionHashes;
  prevFieldHashes?: SectionFieldHashes;
  /** Patches sent in this frame (derive those entries). */
  patches?: RecordPatches;
}

/** Field-hash baseline describing the state the client now holds. */
export function computeBaselineFieldHashes(
  input: BaselineFieldHashInput
): SectionFieldHashes {
  const result: SectionFieldHashes = {};
  for (const [sectionKey, value] of Object.entries(input.sections)) {
    if (!isPatchableSection(sectionKey, value, input.sectionLengths)) continue;
    const patch = input.patches?.[sectionKey];
    const prevFields = input.prevFieldHashes?.[sectionKey];
    let fields: Record<string, string> | null;
    if (patch && prevFields) {
      // Derived-entry sharing is only safe for primitive set values:
      // a nested set value is a live reference that could mutate
      // mid-pass, and the baseline must hash what this frame carried.
      const shareable =
        input.cache &&
        Object.values(patch.set).every((v) => v === null || typeof v !== 'object');
      const cached = shareable
        ? input.cache!.derivedFieldHashes.get(prevFields)?.get(patch)
        : undefined;
      if (cached !== undefined) {
        fields = cached;
      } else {
        fields = derivePatchedFieldHashes(prevFields, patch);
        if (shareable) {
          let byPatch = input.cache!.derivedFieldHashes.get(prevFields);
          if (!byPatch) {
            byPatch = new WeakMap();
            input.cache!.derivedFieldHashes.set(prevFields, byPatch);
          }
          byPatch.set(patch, fields);
        }
      }
    } else if (
      prevFields &&
      input.prevHashes &&
      input.prevHashes[sectionKey] === input.hashes[sectionKey]
    ) {
      fields = prevFields; // unchanged section: baseline still exact
    } else if (input.source === 'fragment') {
      fields = fragmentRecordFieldHashes(value, input.cache);
    } else {
      fields = fieldHashesOfRecord(value);
    }
    if (fields) result[sectionKey] = fields;
  }
  return result;
}

export interface BaselineArrayInput {
  sections: StateSections;
  hashes: SectionHashes;
  sectionLengths: Record<string, number>;
  cache?: BroadcastSectionCache;
  source: 'fragment' | 'object';
  prevHashes?: SectionHashes;
  prevArrayBaselines?: SectionArrayBaselines;
  patches?: RecordPatches;
}

/**
 * Message-array baseline describing the state the client now holds.
 * Same source discipline as field hashes: fragment bytes for full
 * frames, fresh object for whole records in a delta, derivation
 * from the previous baseline plus the append op actually sent, and
 * reuse for unchanged sections. A patched record whose messages
 * travelled whole in set re-baselines from that value; a patched
 * record with messages untouched keeps its previous entry. Any
 * doubt yields no entry, so the next change sends the field whole.
 */
export function computeBaselineArrayBaselines(
  input: BaselineArrayInput
): SectionArrayBaselines {
  const result: SectionArrayBaselines = {};
  for (const [sectionKey, value] of Object.entries(input.sections)) {
    if (!isPatchableSection(sectionKey, value, input.sectionLengths)) continue;
    const patch = input.patches?.[sectionKey];
    const prev = input.prevArrayBaselines?.[sectionKey];
    let entry: SectionArrayBaselines[string] | null = null;
    if (patch && prev) {
      entry = {};
      for (const field of APPEND_PATCH_FIELDS) {
        const op = patch.append?.[field];
        const prevField = prev[field];
        if (op && prevField) {
          const itemHashes = prevField.itemHashes.slice(op.drop);
          let ok = itemHashes.length === prevField.itemHashes.length - op.drop;
          if (ok) {
            for (const item of op.items) {
              const hash = itemHashOf(item);
              if (hash === null) { ok = false; break; }
              itemHashes.push(hash);
            }
          }
          if (ok && itemHashes.length > 0 && itemHashes.length <= MAX_ARRAY_BASELINE_ITEMS) {
            entry[field] = { itemHashes };
          }
        } else if (field in patch.set) {
          const fresh = arrayBaselinesOfRecord({ [field]: patch.set[field] });
          if (fresh?.[field]) entry[field] = fresh[field];
        } else if (patch.del?.includes(field)) {
          // Field deleted: no baseline entry.
        } else if (prevField) {
          entry[field] = prevField; // untouched by the patch
        }
      }
      if (Object.keys(entry).length === 0) entry = null;
    } else if (
      prev &&
      input.prevHashes &&
      input.prevHashes[sectionKey] === input.hashes[sectionKey]
    ) {
      entry = prev; // unchanged section: baseline still exact
    } else if (input.source === 'fragment') {
      entry = fragmentRecordArrayBaselines(value, input.cache);
    } else {
      entry = arrayBaselinesOfRecord(value);
    }
    if (entry) result[sectionKey] = entry;
  }
  return result;
}
