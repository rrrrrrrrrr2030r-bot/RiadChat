import { useCallback, useEffect, useRef } from 'react';
import { getFocusableElements, trapTargetIndex } from '../utils/a11y';

/**
 * Slice 22: modal focus trap for the main dialogs (the ones slice 21
 * gave role=dialog/alertdialog + aria-modal).
 *
 * Behaviour:
 * - On open, focus moves inside the dialog: the first focusable
 *   element, unless something inside already has focus (e.g. an
 *   autoFocus password input keeps it). With no focusable element the
 *   dialog container itself is focused (tabIndex=-1).
 * - Tab / Shift+Tab cycle inside the dialog and wrap; focus found
 *   outside is pulled back in.
 * - Escape closes ONLY when an onClose is passed — callers pass it
 *   only where closing is already allowed (a close button / backdrop
 *   click exists). Dialogs that must be answered (community
 *   guidelines) pass no onClose, so Escape does nothing there.
 * - On close, focus returns to the element that opened the dialog
 *   (when it is still in the document).
 * - Nested dialogs (room settings + its editor): only the most
 *   recently opened trap handles keys.
 *
 * Usage: const trapRef = useFocusTrap(open, onClose);
 *        <div ref={trapRef} role="dialog" aria-modal="true" ...>
 * The returned callback ref also re-focuses when the dialog node is
 * swapped while staying open (room-settings sheets).
 */

// Stack of currently open traps; only the top one handles keys.
const trapStack: symbol[] = [];

function focusInitial(container: HTMLElement): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && container.contains(active)) return;
  const focusables = visibleFocusables(container);
  const target = focusables[0] || container;
  if (target === container && container.tabIndex < 0 && !container.hasAttribute('tabindex')) {
    container.setAttribute('tabindex', '-1');
  }
  target.focus({ preventScroll: true });
}

function visibleFocusables(container: HTMLElement): HTMLElement[] {
  return getFocusableElements<HTMLElement>(container).filter(
    (el) => el.getClientRects().length > 0 || el === document.activeElement
  );
}

export function useFocusTrap(
  open: boolean,
  onClose?: () => void
): (node: HTMLElement | null) => void {
  const nodeRef = useRef<HTMLElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const openRef = useRef(open);
  openRef.current = open;
  const idRef = useRef<symbol | null>(null);
  if (idRef.current === null) idRef.current = Symbol('focus-trap');

  const trapRef = useCallback((node: HTMLElement | null) => {
    nodeRef.current = node;
    // Dialog node swapped while open (settings sheets): move focus
    // into the new node unless it is already inside it.
    if (node && openRef.current && trapStack[trapStack.length - 1] === idRef.current) {
      focusInitial(node);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const id = idRef.current as symbol;
    const active = document.activeElement;
    openerRef.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
    trapStack.push(id);
    if (nodeRef.current) focusInitial(nodeRef.current);

    const onKeyDown = (event: KeyboardEvent) => {
      if (trapStack[trapStack.length - 1] !== id) return;
      const container = nodeRef.current;
      if (!container) return;
      if (event.key === 'Escape') {
        if (onCloseRef.current) {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current();
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = visibleFocusables(container);
      if (focusables.length === 0) {
        event.preventDefault();
        focusInitial(container);
        return;
      }
      const current = focusables.indexOf(document.activeElement as HTMLElement);
      const atEdge =
        current === -1 ||
        (event.shiftKey && current === 0) ||
        (!event.shiftKey && current === focusables.length - 1);
      if (!atEdge) return; // natural Tab order inside the dialog
      const target = trapTargetIndex(current, focusables.length, event.shiftKey);
      if (target !== null) {
        event.preventDefault();
        focusables[target].focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const idx = trapStack.indexOf(id);
      if (idx >= 0) trapStack.splice(idx, 1);
      const opener = openerRef.current;
      openerRef.current = null;
      if (opener && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open]);

  return trapRef;
}
