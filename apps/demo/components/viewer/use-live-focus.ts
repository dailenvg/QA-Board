import { useCallback, useEffect, useRef, type RefObject } from "react";
import { isTyping } from "@/lib/use-shortcut";
import type { LiveFrame, LiveRelay } from "./use-live-frame";

/** A click or Tab this recent explains the frame taking focus (U31). */
export const FOCUS_GUARD_MS = 500;
/**
 * How long to wait for the overlay's relayed pointerdown, which lands after the blur. The
 * live site is same-site, so it can share the app's process: a busy page delays the relay.
 */
export const FOCUS_GUARD_WAIT_MS = 250;

export interface FocusTheft {
  /** The parent's text field had focus just before the frame took it. */
  fromField: boolean;
  /** Since the overlay relayed a pointerdown, or Tab was pressed in the viewer (ms). */
  sincePointer: number;
  sinceTab: number;
}

/**
 * Whether focus goes back to the field: the frame took it while the person
 * was typing, with no click in the frame and no Tab to explain it (a page's
 * own `focus()` call, an autofocus on load). Without this, the next keys
 * would go to the client's page.
 */
export function returnsFocus({ fromField, sincePointer, sinceTab }: FocusTheft): boolean {
  return fromField && sincePointer > FOCUS_GUARD_MS && sinceTab > FOCUS_GUARD_MS;
}

/**
 * Whether a relayed pointerdown undoes the guard: it arrived this soon after the guard took
 * focus back (`sinceReturn`, ms), so the frame was clicked after all and gets focus again.
 */
export function undoesReturn(sinceReturn: number): boolean {
  return sinceReturn >= 0 && sinceReturn <= FOCUS_GUARD_MS;
}

/** Closes open menus (they close on a pointerdown outside them) and the pin popover. */
function closeOverlays(closePopover: () => void) {
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  closePopover();
}

interface LiveFocusOptions {
  live: LiveFrame;
  /** The live site is on the stage. */
  showing: boolean;
  /** The StageBar, where Escape from inside the frame lands (U27). */
  barRef: RefObject<HTMLElement | null>;
  /** The relayed C: Browse and Comment, as the C shortcut switches them. */
  onToggleMode: () => void;
  /** The relayed H: Hide pins, as the H shortcut toggles it (U36). */
  onToggleHide: () => void;
  closePopover: () => void;
}

/**
 * Focus around the live frame (S3, S4, U17, U27, U31). A click into the
 * frame doesn't reach the viewer's document, so menus and the pin popover
 * would stay open over it: the window's blur while the frame takes focus
 * closes them, with the overlay's relayed pointerdown as a backup. The focus
 * guard gives a text field its focus back when the page takes it unasked.
 * Escape inside the frame lands on the StageBar; C switches mode and H hides
 * pins as they do outside. `focusBar` puts focus on the StageBar's first stop, for focus
 * with nowhere else to go, as when the overlay finds no marker to focus (`focus-missed`).
 */
export function useLiveFocus({
  live,
  showing,
  barRef,
  onToggleMode,
  onToggleHide,
  closePopover,
}: LiveFocusOptions) {
  const handlers = useRef({ onToggleMode, onToggleHide, closePopover });
  useEffect(() => {
    handlers.current = { onToggleMode, onToggleHide, closePopover };
  });
  const lastPointer = useRef(-Infinity);
  const lastTab = useRef(-Infinity);
  /** When the guard last took focus back from the frame, so a late click can undo it. */
  const returnedAt = useRef(-Infinity);
  /** The viewer's last focused element, for the guard to return to. */
  const lastFocused = useRef<HTMLElement | null>(null);
  const { listen, frameOf } = live;
  const focusBar = useCallback(() => {
    barRef.current?.querySelector<HTMLElement>('[tabindex="0"], button:not([tabindex])')?.focus();
  }, [barRef]);

  useEffect(() => {
    if (!showing) return;
    return listen((relay: LiveRelay) => {
      if (relay.type === "focus-missed") {
        // Still on the frame, with no marker taking it: the StageBar rather than the frame.
        if (document.activeElement === frameOf()) focusBar();
        return;
      }
      if (relay.type === "pointerdown") {
        lastPointer.current = performance.now();
        closeOverlays(handlers.current.closePopover);
        // The click was real, only late: the frame gets the focus the guard took back.
        if (undoesReturn(lastPointer.current - returnedAt.current)) {
          returnedAt.current = -Infinity;
          frameOf()?.focus();
        }
        return;
      }
      if (relay.key === "Escape") {
        focusBar();
      } else if (relay.key === "C") {
        handlers.current.onToggleMode();
      } else {
        handlers.current.onToggleHide();
      }
    });
  }, [showing, listen, focusBar, frameOf]);

  useEffect(() => {
    if (!showing) return;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const onFocusIn = (event: FocusEvent) => {
      // The frame itself is never what focus goes back to.
      if (event.target instanceof HTMLElement && event.target !== frameOf()) {
        lastFocused.current = event.target;
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") lastTab.current = performance.now();
    };
    const onBlur = () => {
      const frame = frameOf();
      if (!frame || document.activeElement !== frame) return;
      closeOverlays(handlers.current.closePopover);
      const field = lastFocused.current;
      if (!field || field === frame || !isTyping(field)) return;
      const blurredAt = performance.now();
      clearTimeout(waiting);
      waiting = setTimeout(() => {
        const theft = {
          fromField: field.isConnected,
          sincePointer: blurredAt - lastPointer.current,
          sinceTab: blurredAt - lastTab.current,
        };
        if (document.activeElement !== frame || !returnsFocus(theft)) return;
        returnedAt.current = performance.now();
        field.focus();
      }, FOCUS_GUARD_WAIT_MS);
    };
    document.addEventListener("focusin", onFocusIn);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(waiting);
      document.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [showing, frameOf]);

  return { focusBar };
}
