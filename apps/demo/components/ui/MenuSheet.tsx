"use client";

import { useId, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { ModalClose } from "./ModalClose";
import { ModalFrame } from "./ModalFrame";
import { SheetGrabber } from "./SheetGrabber";
import { SHEET_HANDLE, SHEET_HANDLE_CLASS } from "./use-sheet-swipe";

interface MenuSheetProps {
  /** The `role="menu"` element, which holds the items and nothing else. */
  ref: Ref<HTMLDivElement>;
  id: string;
  /** The sheet's visible title, which also names the menu (`MenuProps.sheetTitle`). */
  title: string;
  open: boolean;
  onClose: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  /** A line after the items that isn't one of them (`MenuProps.note`). */
  note?: string;
  noteId?: string;
  children: ReactNode;
}

/**
 * An open menu in the app layout: a bottom sheet with its name, a Close button and full-width
 * items. The items scroll under the name and button once they outgrow the screen.
 */
export function MenuSheet({
  ref,
  id,
  title,
  open,
  onClose,
  onKeyDown,
  note,
  noteId,
  children,
}: MenuSheetProps) {
  const titleId = useId();
  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      popup
      onKeyDown={onKeyDown}
      labelledBy={titleId}
      testId="menu-sheet"
      widthClass="sm:max-w-md"
      panelClass="overflow-hidden pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <SheetGrabber />
      <div className="flex shrink-0 items-start justify-between gap-4">
        {/* Three lines at most, so a long name leaves the items room on a short screen. */}
        <h2
          id={titleId}
          {...SHEET_HANDLE}
          className={`line-clamp-3 min-w-0 flex-1 pt-4 text-heading font-bold wrap-break-word ${SHEET_HANDLE_CLASS}`}
        >
          {title}
        </h2>
        <ModalClose onClose={onClose} />
      </div>
      {/* Reaches past the panel's padding, so the items' words line up with the title. */}
      <div className="-mx-5 min-h-0 scroll-py-2 overflow-y-auto overscroll-contain px-2 py-1 sm:-mx-6 sm:px-3">
        <div
          ref={ref}
          id={id}
          role="menu"
          aria-labelledby={titleId}
          aria-describedby={noteId}
          className="flex flex-col"
        >
          {children}
        </div>
        {note ? (
          <p id={noteId} className="px-3 py-2 text-meta text-muted">
            {note}
          </p>
        ) : null}
      </div>
    </ModalFrame>
  );
}
