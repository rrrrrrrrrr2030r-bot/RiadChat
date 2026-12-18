// Slice 37: selector store for the app context.
//
// The legacy AppContext value changes identity whenever any field
// changes (a state broadcast every 1-3s), so every useApp() consumer
// re-renders even if it only reads showToast or activeTab. This tiny
// external store mirrors the committed context value and lets narrow
// consumers subscribe to a selected slice only: their listener fires
// solely when the selection changes (Object.is by default, or a
// caller-supplied equality such as shallowEqual for small objects).
//
// The store is framework-free so the subscription semantics are unit
// tested directly (scripts/slice37-test.ts); AppContext wires it to
// React via useSyncExternalStore and updates it in a layout effect, so
// selector consumers observe the new slice before paint and never see
// a discarded render's value.

export type Selector<T, S> = (value: T) => S;
export type Equality<S> = (a: S, b: S) => boolean;

export interface SelectorStore<T> {
  /** Latest committed value. */
  get: () => T;
  /**
   * Replace the value and notify selector subscribers whose selection
   * changed. Returns false (and notifies nobody) when the value is
   * identical to the current one.
   */
  set: (next: T) => boolean;
  /**
   * Subscribe to a selected slice. The listener takes no arguments
   * (React re-reads via getSnapshot) and fires only when the selection
   * changes under `isEqual`. Returns an unsubscribe function.
   */
  subscribeSelector: <S>(
    selector: Selector<T, S>,
    listener: () => void,
    isEqual?: Equality<S>
  ) => () => void;
  /** Number of live selector subscriptions (diagnostics/tests). */
  subscriberCount: () => number;
}

interface Subscription<T> {
  selector: Selector<T, unknown>;
  listener: () => void;
  isEqual: Equality<unknown>;
  selection: unknown;
}

export function createSelectorStore<T>(initial: T): SelectorStore<T> {
  let current = initial;
  const subscriptions = new Set<Subscription<T>>();

  return {
    get: () => current,
    set: (next: T) => {
      if (Object.is(current, next)) return false;
      current = next;
      // Copy: a listener may unsubscribe (or subscribe) while notified.
      for (const sub of [...subscriptions]) {
        const selection = sub.selector(current);
        if (!sub.isEqual(sub.selection, selection)) {
          sub.selection = selection;
          sub.listener();
        }
      }
      return true;
    },
    subscribeSelector: <S>(
      selector: Selector<T, S>,
      listener: () => void,
      isEqual: Equality<S> = Object.is
    ) => {
      const sub: Subscription<T> = {
        selector: selector as Selector<T, unknown>,
        listener,
        isEqual: isEqual as Equality<unknown>,
        selection: selector(current),
      };
      subscriptions.add(sub);
      return () => {
        subscriptions.delete(sub);
      };
    },
    subscriberCount: () => subscriptions.size,
  };
}

/**
 * Shallow equality for small selector result objects: same keys, each
 * Object.is-equal. Non-objects fall back to Object.is.
 */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== 'object' || a === null ||
    typeof b !== 'object' || b === null
  ) {
    return false;
  }
  const aKeys = Object.keys(a as Record<string, unknown>);
  const bKeys = Object.keys(b as Record<string, unknown>);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !Object.is(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key]
      )
    ) {
      return false;
    }
  }
  return true;
}

/**
 * List equality for narrow selector projections (slice 41): same
 * length and each pair shallow-equal. Covers both record lists kept
 * referentially stable by structural sharing (slice 36) and small
 * projected rows ({id, name, ...}) rebuilt on every broadcast, so a
 * consumer wakes only when a row it actually renders changes.
 */
export function shallowListEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!shallowEqual(a[i], b[i])) return false;
  }
  return true;
}
