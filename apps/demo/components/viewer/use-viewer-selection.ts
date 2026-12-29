import { useEffect, useRef, useState, type RefObject } from "react";
import type { Comment } from "@/lib/store/types";
import { commentSurfaceKey } from "./surface";
import type { CommentTab } from "./types";
import type { useViewerPage } from "./use-viewer-page";
import type { useViewerSurface } from "./use-viewer-surface";

/**
 * The other half of a selection to bring into view. `alsoCard` (a comment link's): the card
 * too, at once, before the pin's smooth scroll, which an instant one can't cancel.
 */
type ScrollRequest = {
  id: string;
  target: "pin" | "card";
  nonce: number;
  alsoCard?: true;
  /** A phone's card that collapsed the sheet: its pin takes focus, as the card has gone. */
  focusPin?: true;
} | null;

interface ViewerSelectionOptions {
  comments: readonly Comment[];
  pages: ReturnType<typeof useViewerPage>;
  view: ReturnType<typeof useViewerSurface>;
  /** The surface on stage now (`surfaceKey`). */
  stageKey: string;
  /** Phones and tablets, where the comments sheet covers the stage. */
  docked: boolean;
  setSheetOpen: (open: boolean) => void;
  setTab: (tab: CommentTab) => void;
  reduce: boolean | null;
  listRef: RefObject<HTMLUListElement | null>;
  /** Bumped whenever an image surface finishes loading, so pins drawn on it can be found. */
  stageVersion: number;
  pendCanvasFocus: (on: boolean) => void;
  returnFocusToCanvas: () => void;
  /** Scrolls the live site to a live comment's pin, rather than the stage (U7). */
  revealLive: (id: string) => void;
  /**
   * Hands focus back to a live comment's marker, in the live site; false when it isn't one
   * there (D14).
   */
  focusLivePin: (id: string) => boolean;
  /** Whether a live comment's pin is drawn in the site, but scrolled out of view now. */
  livePinOutOfView: (id: string) => boolean;
}

/**
 * Which comment is selected and which pin's popover is open, and bringing the other half of a
 * selection into view. Another page swaps the stage, so it closes an open popover, as mode and
 * breakpoint do; that reset lives here with the state it resets. The scroll effect is declared
 * here, after the viewer's page scroll-to-top, so a card that switches pages still scrolls to
 * its pin. `setScrollRequest` is for a move from More, which scrolls the pin the same way.
 */
export function useViewerSelection({
  comments,
  pages,
  view,
  stageKey,
  docked,
  setSheetOpen,
  setTab,
  reduce,
  listRef,
  stageVersion,
  pendCanvasFocus,
  returnFocusToCanvas,
  revealLive,
  focusLivePin,
  livePinOutOfView,
}: ViewerSelectionOptions) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** The pin whose comment popover is open. */
  const [openId, setOpenId] = useState<string | null>(null);
  // Another page swaps the stage, so it closes an open popover, as mode and breakpoint do.
  const [shownPageId, setShownPageId] = useState(pages.page?.id);
  if (shownPageId !== pages.page?.id) {
    setShownPageId(pages.page?.id);
    setOpenId(null);
  }
  const [scrollRequest, setScrollRequest] = useState<ScrollRequest>(null);
  const handledScroll = useRef(0);
  /** The request (`nonce`) whose `alsoCard` scroll is done. */
  const handledCardScroll = useRef(0);

  // Bring the other half of a selection into view once React has rendered it (and, for a
  // pin on another snapshot, once that snapshot has loaded).
  useEffect(() => {
    if (!scrollRequest || handledScroll.current === scrollRequest.nonce) return;
    if (scrollRequest.alsoCard && handledCardScroll.current !== scrollRequest.nonce) {
      const card = listRef.current?.querySelector(
        `[data-comment-id="${CSS.escape(scrollRequest.id)}"]`,
      );
      if (card) {
        handledCardScroll.current = scrollRequest.nonce;
        card.scrollIntoView({ block: "nearest", behavior: "auto" });
      }
    }
    // A live pin is in the site, which scrolls itself; the stage never does (U7).
    const live = comments.some((entry) => entry.id === scrollRequest.id && entry.live);
    if (scrollRequest.target === "pin" && live) {
      handledScroll.current = scrollRequest.nonce;
      revealLive(scrollRequest.id);
      return;
    }
    const behavior: ScrollBehavior = reduce ? "auto" : "smooth";
    const selector =
      scrollRequest.target === "pin"
        ? `[data-pin-id="${CSS.escape(scrollRequest.id)}"]`
        : `[data-comment-id="${CSS.escape(scrollRequest.id)}"]`;
    const root = scrollRequest.target === "card" ? listRef.current : document;
    const element = root?.querySelector(selector);
    if (!element) return;
    handledScroll.current = scrollRequest.nonce;
    element.scrollIntoView({ block: "nearest", inline: "nearest", behavior });
    if (scrollRequest.focusPin && element instanceof HTMLElement) {
      element.focus({ preventScroll: true });
    }
  }, [scrollRequest, reduce, stageVersion, listRef, comments, revealLive]);

  /** `alsoCard`: a comment link's, so the list shows the card too (`ScrollRequest`). */
  const select = (id: string, from: "pin" | "card", alsoCard = false) => {
    const comment = comments.find((entry) => entry.id === id);
    if (!comment) return;
    // A second click on a card deselects it, unless its pin is on another surface: then it shows
    // it; or its popover is open: then the thread moves from the popover to the card, which closes it;
    // or its pin on the live site is scrolled out of view: then the site scrolls to it.
    const shown = commentSurfaceKey(comment) === stageKey;
    const away = comment.live !== undefined && livePinOutOfView(id);
    const deselects = selectedId === id && from === "card" && shown && openId !== id && !away;
    const next = deselects ? null : id;
    setSelectedId(next);
    // A pin toggles its popover. On phones and tablets it's the pin's detail view, so the
    // comments sheet stays as it is rather than opening over it.
    setOpenId(from === "pin" && openId !== id ? id : null);
    if (!next) return;
    // On a phone the open sheet covers the stage. A card whose pin is on another snapshot, page
    // or breakpoint collapses it, so the pin and the bar saying which snapshot this is show; the
    // pin takes focus from the card, which goes with the sheet. A link's select keeps the sheet.
    const collapse = from === "card" && !alsoCard && docked && !shown;
    if (from === "pin") {
      if (comment.status === "resolved") setTab("resolved");
    } else {
      view.showSurfaceOf(comment);
    }
    if (collapse) setSheetOpen(false);
    setScrollRequest({
      id,
      target: from === "pin" ? "card" : "pin",
      nonce: Date.now(),
      ...(alsoCard ? { alsoCard: true } : {}),
      ...(collapse ? { focusPin: true } : {}),
    });
  };

  /**
   * Selects a card without touching the stage, as a comment link does while a restored draft
   * holds it: the list scrolls to the card, which takes focus, rather than the draft's canvas.
   */
  const selectInList = (id: string) => {
    setSelectedId(id);
    setOpenId(null);
    setScrollRequest({ id, target: "card", nonce: Date.now() });
    pendCanvasFocus(false);
    // Two frames: once the widened list has the card.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(id)}"] [data-card-select]`)
          ?.focus({ preventScroll: true }),
      ),
    );
  };

  const forget = (id: string) => setSelectedId((current) => (current === id ? null : current));

  /** Escape and the close button hand focus back to the pin; a click elsewhere keeps it there. */
  const closePopover = (returnFocus: boolean) => {
    const id = openId;
    setOpenId(null);
    if (!returnFocus || !id) return;
    const pin = document.querySelector<HTMLElement>(`[data-pin-id="${CSS.escape(id)}"]`);
    if (pin) pin.focus({ preventScroll: true });
    else if (!focusLivePin(id)) returnFocusToCanvas();
  };

  /**
   * A live pin's marker, picked in the site (D14): its popover opens, whatever the last render
   * thought was open, since leaving the viewer for the frame has already closed it.
   */
  const openPin = (id: string) => {
    const comment = comments.find((entry) => entry.id === id);
    if (!comment) return;
    setSelectedId(id);
    setOpenId(id);
    if (comment.status === "resolved") setTab("resolved");
    setScrollRequest({ id, target: "card", nonce: Date.now() });
  };

  /**
   * Tapping a read-only reaction chip on a card or reply (R13): the comment's pin popover opens,
   * where Who reacted lists the names, with a phone's sheet collapsed so it shows. A comment
   * whose pin is on another surface is selected like any card first, which brings that surface:
   * its next tap opens the popover.
   */
  const showNames = (id: string) => {
    const comment = comments.find((entry) => entry.id === id);
    if (!comment) return;
    if (commentSurfaceKey(comment) !== stageKey) {
      select(id, "card");
      return;
    }
    setSelectedId(id);
    setOpenId(id);
    if (docked) setSheetOpen(false);
    setScrollRequest({ id, target: "pin", nonce: Date.now() });
  };

  return {
    selectedId,
    setSelectedId,
    openId,
    setOpenId,
    setScrollRequest,
    select,
    selectInList,
    forget,
    closePopover,
    openPin,
    showNames,
  };
}
