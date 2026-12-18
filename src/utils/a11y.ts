/**
 * Slice 22: pure keyboard/focus logic shared by the dialog focus trap
 * (src/hooks/useFocusTrap.ts) and the main tab lists (rooms feed,
 * wallet). Kept DOM-light and injectable so scripts/slice22-test.ts can
 * exercise it with fake elements — no new dependencies.
 *
 * RTL tab order: the app is Arabic RTL, so the visually-next tab is to
 * the LEFT. ArrowLeft therefore moves to the next tab and ArrowRight
 * to the previous one (WAI-ARIA tabs pattern, RTL variant). Home/End
 * jump to first/last. Movement wraps around both ends.
 */

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface FocusableLike {
  disabled?: boolean;
  tabIndex?: number;
  hidden?: boolean | 'until-found';
  getAttribute?: (name: string) => string | null;
}

/** Drop candidates that cannot actually receive keyboard focus. */
export function filterFocusable<T extends FocusableLike>(elements: Iterable<T>): T[] {
  return Array.from(elements).filter((el) => {
    if (!el || el.disabled || el.hidden) return false;
    if (typeof el.tabIndex === 'number' && el.tabIndex < 0) return false;
    if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return false;
    return true;
  });
}

export interface FocusableContainer<T extends FocusableLike> {
  querySelectorAll: (selector: string) => Iterable<T>;
}

export function getFocusableElements<T extends FocusableLike>(
  container: FocusableContainer<T>
): T[] {
  return filterFocusable(container.querySelectorAll(FOCUSABLE_SELECTOR));
}

/**
 * Where Tab / Shift+Tab should land inside a trapped dialog.
 * Returns the index to focus, or null when there is nothing focusable.
 * currentIndex = -1 means focus is currently outside the dialog (or on
 * the dialog container itself): pull it to the first (Tab) or last
 * (Shift+Tab) element. Otherwise wrap around both ends.
 */
export function trapTargetIndex(
  currentIndex: number,
  count: number,
  shiftKey: boolean
): number | null {
  if (count <= 0) return null;
  if (currentIndex < 0) return shiftKey ? count - 1 : 0;
  if (shiftKey) return currentIndex === 0 ? count - 1 : currentIndex - 1;
  return currentIndex === count - 1 ? 0 : currentIndex + 1;
}

/**
 * Target tab index for a tablist key press, or null when the key is
 * not a tab-navigation key. rtl=true (this app): ArrowLeft = next,
 * ArrowRight = previous. Home = first, End = last. Wraps.
 */
export function tabListTargetIndex(
  key: string,
  currentIndex: number,
  count: number,
  rtl = true
): number | null {
  if (count <= 0) return null;
  const next = rtl ? 'ArrowLeft' : 'ArrowRight';
  const prev = rtl ? 'ArrowRight' : 'ArrowLeft';
  if (key === next) return (currentIndex + 1) % count;
  if (key === prev) return (currentIndex - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export interface TabListKeyEvent {
  key: string;
  preventDefault: () => void;
}

/**
 * Shared tablist onKeyDown: arrow/Home/End select the target tab and
 * move focus to it (automatic activation, matching the existing
 * click-to-switch behaviour). Returns true when the key was handled.
 * Mouse/touch are untouched — this only runs on keydown.
 */
export function handleTabListKeyDown(
  event: TabListKeyEvent,
  currentIndex: number,
  count: number,
  select: (index: number) => void,
  focus: (index: number) => void,
  rtl = true
): boolean {
  const target = tabListTargetIndex(event.key, currentIndex, count, rtl);
  if (target === null) return false;
  event.preventDefault();
  select(target);
  focus(target);
  return true;
}
