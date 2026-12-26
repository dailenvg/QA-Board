"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { DESKTOP_LAYOUT_QUERY } from "@/lib/app-layout";
import { duration, usePopVariants, useSheetVariants } from "@/lib/motion";
import { useMediaQuery } from "@/lib/use-media-query";
import { useLiftAboveKeyboard } from "@/lib/use-fit-above-keyboard";
import { useIsClient } from "@/lib/use-is-client";
import { Icon } from "./Icon";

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
   * half done): no close button, and Escape and the backdrop do nothing.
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
   * A bottom sheet, flat at the bottom, with a grabber: `true` on phones, `"app"` in the whole
   * app layout, tablets included (centered there, at the dialog's own width).
   */
  sheet?: boolean | "app";
  /**
   * A sheet that fills the screen's height, so swapping what's in it (tabs)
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
      if (event.key === "Escape") {
        // An open list or popup inside the dialog closes first; the next Escape closes the dialog.
        if (event.target instanceof Element && event.target.closest("[data-popup-open]")) return;
        event.stopPropagation();
        if (dismissibleRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !node) return;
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
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.body.style.overflow = overflow;
      const target = returnFocusRef.current?.() ?? (previous?.isConnected ? previous : null);
      target?.focus();
      // Gone, or hidden: the window changed layout meanwhile, and the other one's control shows.
      // A frame later, so a page that replaces the removed one can render its heading first.
      if (!target || (target === previous && document.activeElement !== target))
        requestAnimationFrame(fallbackFocus);
    };
  }, [open, panel]);
}

const WIDTHS = {
  sm: "max-w-sm",
  md: "max-w-lg",
  /** One roomy column, between md and lg. */
  wide: "max-w-2xl",
  lg: "max-w-4xl",
} as const;

/** Below the `sm` breakpoint: where a `sheet` dialog becomes a bottom sheet. */
const PHONE = "(max-width: 39.999rem)";

/** The classes that make a dialog a sheet, by where it is one. */
const SHEET = {
  phone: {
    backdrop: "place-items-end max-sm:pt-3 sm:place-items-center sm:p-6",
    panel: "max-sm:rounded-b-none",
    tall: "max-sm:h-[calc(100dvh-1.5rem)]",
    inset: "max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]",
    grabber: "sm:hidden",
    body: "max-sm:flex-1",
    footer: "max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]",
  },
  app: {
    backdrop: "justify-items-center app:items-end app:pt-3 desktop:items-center desktop:p-6",
    panel: "app:rounded-b-none",
    tall: "app:h-[calc(100dvh-1.5rem)]",
    inset: "app:pb-[max(1.5rem,env(safe-area-inset-bottom))]",
    grabber: "desktop:hidden",
    body: "app:flex-1",
    footer: "app:pb-[max(0.75rem,env(safe-area-inset-bottom))]",
  },
} as const;
const POPUP =
  "place-items-end p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:place-items-center sm:p-6";

/** Modal dialog: focus-trapped, Escape and backdrop close it, focus returns to the opener. */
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
  sheet = false,
  tall = false,
  returnFocus,
}: DialogProps) {
  const { container: backdrop, panel } = useLiftAboveKeyboard<HTMLDivElement, HTMLDivElement>(
    open && fitKeyboard,
  );
  const titleId = useId();
  const descriptionId = useId();
  const pop = usePopVariants();
  const slide = useSheetVariants();
  const phone = useMediaQuery(PHONE);
  const desktop = useMediaQuery(DESKTOP_LAYOUT_QUERY);
  const asSheet = sheet === "app" ? !desktop : sheet && phone;
  const sheetClass = sheet ? SHEET[sheet === "app" ? "app" : "phone"] : null;
  const variants = asSheet ? slide : pop;
  const isClient = useIsClient();
  useFocusTrap(open, panel, onClose, dismissible, returnFocus);

  if (!isClient) return null;
  return createPortal(
    <AnimatePresence>
      {open ? (
        <div ref={backdrop} className={`fixed inset-0 z-50 grid ${sheetClass?.backdrop ?? POPUP}`}>
          <motion.div
            className="absolute inset-0 bg-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: duration.micro }}
            onClick={dismissible ? onClose : undefined}
          />
          <motion.div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descriptionId : undefined}
            data-testid={testId}
            variants={variants}
            initial="hidden"
            animate="visible"
            exit="exit"
            // A sheet keeps clear of the home indicator: its own bottom padding does, or with a
            // footer the footer's, so nothing scrolls by in a strip under the footer. With a
            // footer, a control Tab scrolls to stops above it, not under it (scroll-pb, WCAG 2.4.11).
            className={`relative flex max-h-[calc(100dvh-1.5rem)] w-full flex-col overflow-y-auto rounded-panel bg-panel p-5 shadow-pop sm:p-6 ${footer ? "scroll-pb-24" : ""} ${WIDTHS[size]} ${
              sheetClass
                ? `${sheetClass.panel} ${tall ? sheetClass.tall : ""} ${footer ? "" : sheetClass.inset}`
                : ""
            }`}
          >
            {sheetClass ? (
              <span
                aria-hidden="true"
                className={`mx-auto -mt-2 mb-3 block h-1.5 w-10 shrink-0 rounded-pill bg-line-strong ${sheetClass.grabber}`}
              />
            ) : null}
            <div className="flex items-start justify-between gap-4">
              {art ? <div className="shrink-0 max-sm:hidden">{art}</div> : null}
              <div className="min-w-0 flex-1">
                <h2 id={titleId} className="text-title font-bold wrap-break-word">
                  {title}
                </h2>
                {description ? (
                  <div id={descriptionId} className="mt-1 text-body text-muted wrap-break-word">
                    {description}
                  </div>
                ) : null}
              </div>
              {dismissible ? (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="-mt-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-pill text-muted transition-colors hover:bg-hover hover:text-ink active:bg-seg"
                >
                  <Icon name="close" />
                </button>
              ) : null}
            </div>
            {/* Grows in a tall sheet, so the footer stays at the bottom under short content. */}
            <div className={`mt-5 ${sheetClass && tall ? sheetClass.body : ""}`}>{children}</div>
            {footer ? (
              // Sticky against the panel's own edge: its padding is the sticky inset, hence -bottom.
              <div
                className={`sticky -bottom-5 z-10 -mx-5 mt-5 -mb-5 border-t border-line bg-panel px-5 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 ${
                  sheetClass?.footer ?? ""
                }`}
              >
                {footer}
              </div>
            ) : null}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
