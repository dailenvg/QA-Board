import type { RefObject } from "react";
import { flushSync } from "react-dom";
import { useShortcut } from "@/lib/use-shortcut";
import type { ViewerMode } from "./types";

interface ViewerShortcutsOptions {
  mode: ViewerMode;
  chooseMode: (mode: ViewerMode) => void;
  /** Commenting is off (a shared link's closed review window). */
  locked: boolean;
  /** A pin is lifted: the viewer's own shortcuts wait until it's down. */
  lifting: boolean;
  /** Something on the stage takes Escape first: the draft's composer or the open popover. */
  escapeTaken: boolean;
  /** There's a comment to find, so the search field shows. */
  searchable: boolean;
  /** Phones and tablets, where the comments sheet holds the search field. */
  docked: boolean;
  setSheetOpen: (open: boolean) => void;
  searchRef: RefObject<HTMLInputElement | null>;
}

/**
 * The viewer's own keys: C switches Browse and Comment, Escape leaves Comment
 * mode, and `/` goes to the search field.
 */
export function useViewerShortcuts({
  mode,
  chooseMode,
  locked,
  lifting,
  escapeTaken,
  searchable,
  docked,
  setSheetOpen,
  searchRef,
}: ViewerShortcutsOptions) {
  useShortcut(
    "c",
    () => chooseMode(mode === "comment" ? "browse" : "comment"),
    !locked && !lifting,
  );
  // The open popover, and a lifted pin, take Escape first.
  useShortcut("escape", () => chooseMode("browse"), mode === "comment" && !escapeTaken && !lifting);

  /**
   * `/` focuses the search field and selects its text (U6). On a phone it opens the comments
   * sheet first, synchronously, so the field is there to take focus. Not while a menu is open:
   * menus close only on Escape, Tab, a choice or a click away, so Sort and filter's would stay
   * open over the field and hide what's typed (WCAG 2.4.11).
   */
  const focusSearch = () => {
    if (document.querySelector('[role="menu"]:not([inert] *)')) return;
    if (docked) flushSync(() => setSheetOpen(true));
    searchRef.current?.focus();
    searchRef.current?.select();
  };
  useShortcut("/", focusSearch, searchable && !lifting);
}
