"use client";

import { AnimatePresence, motion } from "motion/react";
import type { KeyboardEvent, ReactNode, Ref, SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { DESKTOP_LAYOUT_QUERY } from "@/lib/app-layout";
import { duration, usePopVariants, useSheetVariants } from "@/lib/motion";
import { useIsClient } from "@/lib/use-is-client";
import { useMediaQuery } from "@/lib/use-media-query";
import { useScrollLock } from "@/lib/use-scroll-lock";
import { useSheetSwipe } from "./use-sheet-swipe";

interface ModalLayerProps {
  onClose: () => void;
  /** False: neither the scrim nor a swipe closes it. */
  dismissible?: boolean;
  /**
   * A popup over the page or a dialog (a menu's sheet) rather than a dialog of its own: the dialog
   * under it leaves Escape and Tab to it (`data-popup-open`), and its events stay in it, though
   * React would pass them on to what it was opened from.
   */
  popup?: boolean;
  /** Its keys, while it's a `popup`. */
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  /** The layer over the page, which the panel lies at the bottom or in the middle of. */
  containerRef?: Ref<HTMLDivElement>;
  panelRef?: Ref<HTMLDivElement>;
  labelledBy: string;
  describedBy?: string;
  testId?: string;
  /** The panel's cap on wide screens; a phone's sheet spans it. */
  widthClass: string;
  panelClass: string;
  children: ReactNode;
}

interface ModalFrameProps extends ModalLayerProps {
  open: boolean;
}

/**
 * What dialogs and menu sheets share: a portal, a scrim that closes it, and a panel. In the app
 * layout the panel is a bottom sheet, flat against the screen's edge, which can be swiped closed
 * by its `SHEET_HANDLE`s; on desktop, a box in the middle. Its owner manages focus.
 */
export function ModalFrame({ open, ...layer }: ModalFrameProps) {
  const isClient = useIsClient();
  useScrollLock(open);
  if (!isClient) return null;
  return createPortal(
    <AnimatePresence>{open ? <ModalLayer {...layer} /> : null}</AnimatePresence>,
    document.body,
  );
}

const stop = (event: SyntheticEvent) => event.stopPropagation();

function ModalLayer({
  onClose,
  dismissible = true,
  popup = false,
  onKeyDown,
  containerRef,
  panelRef,
  labelledBy,
  describedBy,
  testId,
  widthClass,
  panelClass,
  children,
}: ModalLayerProps) {
  const pop = usePopVariants();
  const slide = useSheetVariants();
  const asSheet = !useMediaQuery(DESKTOP_LAYOUT_QUERY);
  const { present, dim, swipe } = useSheetSwipe(asSheet && dismissible, onClose);
  // Leaving, a popup is already gone for assistive tech and for a quick tap on what's under it.
  const leaving = popup && !present;
  return (
    <div
      ref={containerRef}
      // One cell of the screen's own size: what's inside never stretches it past the edges.
      className="fixed inset-0 z-50 grid grid-cols-1 grid-rows-1 justify-items-center app:items-end app:pt-safe-3 app:pr-(--safe-right) app:pl-(--safe-left) desktop:items-center desktop:p-6"
      {...(popup
        ? {
            "data-popup-open": "",
            inert: leaving,
            "aria-hidden": leaving || undefined,
            onClick: stop,
            onPointerDown: stop,
            onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
              event.stopPropagation();
              onKeyDown?.(event);
            },
          }
        : {})}
    >
      <motion.div className="absolute inset-0" style={{ opacity: dim }}>
        <motion.div
          data-testid="modal-scrim"
          className="absolute inset-0 bg-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: duration.micro }}
          onClick={dismissible ? onClose : undefined}
        />
      </motion.div>
      <motion.div {...swipe} className={`relative w-full ${widthClass}`}>
        <motion.div
          ref={panelRef}
          role="dialog"
          aria-modal={leaving ? undefined : true}
          aria-labelledby={labelledBy}
          aria-describedby={describedBy}
          data-testid={testId}
          // Focusable, so a tap on a popup's own words doesn't drop focus (and its keys) to the page.
          tabIndex={popup ? -1 : undefined}
          variants={asSheet ? slide : pop}
          initial="hidden"
          animate="visible"
          exit="exit"
          className={`relative flex max-h-(--sheet-max) w-full flex-col rounded-panel bg-panel p-5 shadow-pop focus:outline-none sm:p-6 app:rounded-b-none ${panelClass}`}
        >
          {children}
        </motion.div>
      </motion.div>
    </div>
  );
}
