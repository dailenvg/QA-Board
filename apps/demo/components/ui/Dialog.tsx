"use client";

import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { useLiftAboveKeyboard } from "@/lib/use-fit-above-keyboard";
import { ModalClose } from "./ModalClose";
import { ModalFrame } from "./ModalFrame";
import { SheetGrabber } from "./SheetGrabber";
import { SHEET_HANDLE, SHEET_HANDLE_CLASS } from "./use-sheet-swipe";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  size?: keyof typeof WIDTHS;
  testId?: string;
  /**
   * False while the dialog must stay up (work in progress that can't be left
   * half done): no close button, and Escape, the backdrop and a swipe do nothing.
   */
  dismissible?: boolean;
  /**
   * For a dialog with a field to type in: while a phone's keyboard is open, the
   * dialog sits above it, cut to the screen left, instead of behind it.
   */
  fitKeyboard?: boolean;
  /** A small illustration beside the title, from the `sm` breakpoint up; phones leave it out. */
  art?: ReactNode;
  /** Stays at the bottom while the body scrolls (the dialog's closing actions). */
  footer?: ReactNode;
  /**
   * On phones, fills the screen's height, so swapping what's in it (tabs)
   * never resizes it. The keyboard fit's cap still wins.
   */
  tall?: boolean;
  /**
   * Where focus goes as the dialog closes, instead of its opener: for an
   * opener that leaves with what the dialog did. Null returns it to the opener.
   */
  returnFocus?: () => HTMLElement | null;
}

/** Tab stops only: roving-tabindex items (such as unselected radios) are skipped. */
function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => element.tabIndex >= 0,
  );
}

/**
 * Where focus goes when a dialog closes and the element that opened it is
 * gone (such as the menu of a folder just deleted): the page's heading, else
 * its main region, made focusable for this.
 */
function fallbackFocus(): void {
  const target =
    document.querySelector<HTMLElement>("main h1") ?? document.querySelector<HTMLElement>("main");
  if (!target) return;
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}

/** Traps Tab inside the panel and closes on Escape; on close, focus goes back. */
function useFocusTrap(
  open: boolean,
  panel: RefObject<HTMLDivElement | null>,
  onClose: () => void,
  dismissible: boolean,
  returnFocus: (() => HTMLElement | null) | undefined,
) {
  const onCloseRef = useRef(onClose);
  const dismissibleRef = useRef(dismissible);
  const returnFocusRef = useRef(returnFocus);
  useEffect(() => {
    onCloseRef.current = onClose;
    dismissibleRef.current = dismissible;
    returnFocusRef.current = returnFocus;
  });

  useEffect(() => {
    if (!open) return;
    const node = panel.current;
    const active = document.activeElement;
    // The opener, if any: not the body (a dialog that opened itself), nor a control inside the
    // panel that focused itself before this ran. Without one, focus goes to the page's heading.
    const previous =
      active instanceof HTMLElement && active !== document.body && !node?.contains(active)
        ? active
        : null;
    const initial =
      node?.querySelector<HTMLElement>("[data-autofocus]") ?? (node ? focusables(node)[0] : null);
    initial?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      const popup = event.target instanceof Element && event.target.closest("[data-popup-open]");
      if (event.key === "Escape") {
        // An open list or popup inside the dialog closes first; the next Escape closes the dialog.
        if (popup) return;
        event.stopPropagation();
        if (dismissibleRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !node) return;
      // A popup over the dialog, outside its panel (a menu's sheet), has its own Tab.
      if (popup && !node.contains(popup)) return;
      const items = focusables(node);
      const first = items[0];
      const last = items[items.length - 1];
      // Nothing to tab to (a view that only shows progress): Tab stays put rather than
      // reaching the page behind the modal.
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      // Focus fell out of the panel (its element was removed or disabled): bring it back
      // instead of letting Tab reach the page behind the modal.
      if (!node.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      const target = returnFocusRef.current?.() ?? (previous?.isConnected ? previous : null);
      target?.focus();
      // Gone, or hidden: the window changed layout meanwhile, and the other one's control shows.
      // A frame later, so a page that replaces the removed one can render its heading first.
      if (!target || (target === previous && document.activeElement !== target))
        requestAnimationFrame(fallbackFocus);
    };
  }, [open, panel]);
}

/** From the `sm` breakpoint up; on phones a dialog is as wide as the screen. */
const WIDTHS = {
  /** As wide as a menu's sheet on tablets, since one often opens in the other's place. */
  sm: "sm:max-w-sm sm:app:max-w-md",
  md: "sm:max-w-lg",
  /** One roomy column, between md and lg. */
  wide: "sm:max-w-2xl",
  lg: "sm:max-w-4xl",
} as const;

/**
 * Modal dialog: focus-trapped, Escape and backdrop close it, focus returns to the opener. In the
 * app layout it's a bottom sheet, which can also be swiped closed by its grabber or title; on
 * desktop, a box in the middle of the screen.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  size = "md",
  testId,
  dismissible = true,
  fitKeyboard = false,
  art,
  footer,
  tall = false,
  returnFocus,
}: DialogProps) {
  const { container, panel } = useLiftAboveKeyboard<HTMLDivElement, HTMLDivElement>(
    open && fitKeyboard,
  );
  const titleId = useId();
  const descriptionId = useId();
  useFocusTrap(open, panel, onClose, dismissible, returnFocus);

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      dismissible={dismissible}
      containerRef={container}
      panelRef={panel}
      labelledBy={titleId}
      describedBy={description ? descriptionId : undefined}
      testId={testId}
      widthClass={WIDTHS[size]}
      // A sheet keeps clear of the home indicator: its own bottom padding does, or with a
      // footer the footer's, so nothing scrolls by in a strip under the footer. A control Tab
      // scrolls to stops clear of the footer and the grabber, not under them (WCAG 2.4.11).
      panelClass={`overflow-y-auto app:scroll-pt-10 ${tall ? "max-sm:h-[calc(100dvh-1.5rem)]" : ""} ${
        footer ? "scroll-pb-24" : "app:pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      }`}
    >
      <SheetGrabber swipes={dismissible} />
      {/* A sheet keeps the Close button's room while it's away, so nothing moves. */}
      <div
        className={`flex shrink-0 items-start justify-between gap-4 app:min-h-12 ${dismissible ? "" : "app:pr-13"}`}
      >
        {art ? <div className="shrink-0 max-sm:hidden">{art}</div> : null}
        <div className="min-w-0 flex-1">
          <h2
            id={titleId}
            {...(dismissible ? SHEET_HANDLE : {})}
            className={`text-title font-bold wrap-break-word app:pt-3 ${dismissible ? SHEET_HANDLE_CLASS : ""}`}
          >
            {title}
          </h2>
          {description ? (
            <div id={descriptionId} className="mt-1 text-body text-muted wrap-break-word">
              {description}
            </div>
          ) : null}
        </div>
        {dismissible ? <ModalClose onClose={onClose} /> : null}
      </div>
      {/* Grows in a tall sheet, so the footer stays at the bottom under short content. */}
      <div className={`mt-5 ${tall ? "max-sm:flex-1" : ""}`}>{children}</div>
      {footer ? (
        // Sticky against the panel's own edge: its padding is the sticky inset, hence -bottom.
        <div className="sticky -bottom-5 z-10 -mx-5 mt-5 -mb-5 border-t border-line bg-panel px-5 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 app:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {footer}
        </div>
      ) : null}
    </ModalFrame>
  );
}
