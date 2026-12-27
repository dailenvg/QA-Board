import { SHEET_HANDLE, SHEET_HANDLE_CLASS } from "./use-sheet-swipe";

interface SheetGrabberProps {
  /** False while the sheet can't be closed: no bar to pull, but its strip keeps its place. */
  swipes?: boolean;
}

/**
 * A bottom sheet's grabber: a strip across its top edge (over the panel's padding) that stays put
 * while the sheet scrolls, so it can be swiped closed from anywhere in it. The strip ends above
 * the Close button, so it doesn't cover the top of the button's target. Hidden on desktop.
 */
export function SheetGrabber({ swipes = true }: SheetGrabberProps) {
  return (
    <div
      aria-hidden="true"
      data-testid="sheet-grabber"
      {...(swipes ? SHEET_HANDLE : {})}
      className={`sticky -top-5 z-10 -mx-5 -mt-5 grid h-6 shrink-0 place-items-center bg-panel sm:-top-6 sm:-mx-6 sm:-mt-6 desktop:hidden ${
        swipes ? SHEET_HANDLE_CLASS : ""
      }`}
    >
      {/* 3:1 or more on the panel in both themes (WCAG 1.4.11). */}
      <span className={`h-1.5 w-10 rounded-pill bg-field-line ${swipes ? "" : "invisible"}`} />
    </div>
  );
}
