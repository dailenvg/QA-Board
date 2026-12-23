import { useEffect, useRef, useState } from "react";
import { COMMENT_PARAM, parseCommentParam, withoutCommentParam } from "@/lib/comment-link";
import type { Comment } from "@/lib/store/types";
import { DISMISS_MS, type ToastInput } from "../ui/ToastProvider";
import {
  LIVE_LINK_WAIT_MS,
  liveLinkStart,
  liveLinkStep,
  planCommentLink,
  redirectedFrom,
  type CommentLinkWidening,
  type LinkedLive,
  type LinkedView,
} from "./comment-link-plan";
import { waitForPull, type PullSource } from "./comment-link-wait";

/** Said when a link's comment isn't there: deleted, or (a guest's) not on this review. */
export const LINK_MISSING = {
  team: "That comment is no longer here. It may have been deleted.",
  guest: "That comment isn't on this review any more.",
} as const;

/** W58: said politely while a link's live comment is on its way. */
export const linkOpening = (number: string) => `Opening comment ${number}…`;

interface CommentLinkOptions {
  /** The comments this viewer can see: a guest's are only the review link's. */
  comments: readonly Comment[];
  view: LinkedView;
  selectedId: string | null;
  /** `LINK_MISSING`'s line for this viewer. */
  missing: string;
  toast: (toast: ToastInput) => void;
  /** Shows the tab, every priority or every page's (breakpoint's) comments, as the plan says. */
  widen: (widening: CommentLinkWidening) => void;
  /** Selects the comment's card; unless `keepStage`, its pin's surface comes onto the stage. */
  select: (id: string, keepStage: boolean) => void;
  /** Opens the pin's popover, once the pin is drawn. */
  open: (id: string) => void;
  /** The live site, with live websites on (`LinkedLive`); null with them off. */
  live: LinkedLive | null;
  /** A comment's number as shown now ("4", "T2"), for W58. */
  numberOf: (id: string) => string;
  /**
   * On a shared project's team viewer, its sync: a comment not here yet may
   * be a guest's the first pull brings. Null where there's nothing to wait for.
   */
  pullSource: PullSource | null;
}

/**
 * The pin waiting to be drawn, and whether its card has been seen selected since. For a live
 * comment's pin (S12), `since` the wait began and its page's `route`; null for any other surface's.
 */
interface Awaiting {
  id: string;
  selected: boolean;
  since: number | null;
  route: string | null;
}

/**
 * The address's `?comment=`, or undefined when there's none; null when it
 * names nothing an id could be. Dropped from the address either way (D15),
 * the rest of the query (such as `?page=`) kept.
 */
function takeCommentParam(): string | null | undefined {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(COMMENT_PARAM)) return undefined;
  window.history.replaceState(window.history.state, "", withoutCommentParam(url));
  return parseCommentParam(url.searchParams.get(COMMENT_PARAM));
}

/** A link waiting on the first pull: what was selected when it began, and how to stop. */
interface Waiting {
  id: string;
  selectedId: string | null;
  stop: () => void;
}

function pinDrawn(id: string): boolean {
  return document.querySelector(`[data-pin-id="${CSS.escape(id)}"]`) !== null;
}

/**
 * Follows a comment link once, as the viewer opens with its data: widens
 * what hides the comment (D16), selects its card (which brings its page,
 * snapshot or breakpoint onto the stage), and opens its pin's popover once
 * the pin is drawn. An id this viewer can't see says so in a toast. The
 * parameter leaves the address either way, so a reload or a copied address
 * doesn't follow it again. Selecting anything else meanwhile cancels the popover.
 * A comment on the live site (S12) waits for its pin while the site goes to its page, saying
 * so (W58, the line this returns, empty otherwise), for `LIVE_LINK_WAIT_MS` at most. If the pin
 * doesn't come by then, its selected card and its chip are all there is; the same happens at
 * once if the site redirects away from that page or the live site is unavailable.
 */
export function useCommentLink(options: CommentLinkOptions): string {
  const followed = useRef(false);
  const awaiting = useRef<Awaiting | null>(null);
  const waiting = useRef<Waiting | null>(null);
  const interrupted = useRef<string | null>(null);
  const settled = useRef(false);
  /** Wakes the live wait when its time is up, should nothing else render meanwhile. */
  const liveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [, render] = useState(0);
  const [opening, setOpening] = useState("");

  // The wait ends with the viewer; a development remount (Strict Mode) picks it up again below.
  useEffect(
    () => () => {
      clearTimeout(liveTimer.current);
      liveTimer.current = undefined;
      if (!waiting.current) return;
      interrupted.current = waiting.current.id;
      settled.current = false;
      waiting.current.stop();
      waiting.current = null;
    },
    [],
  );

  // After every render: the pin may arrive with any of them (a page switched, a snapshot loaded).
  useEffect(() => {
    /** Starts following `id`, saying so while a live comment's pin is awaited (W58). */
    const begin = (id: string | null) => {
      const next = follow(id, options);
      awaiting.current = next;
      if (next?.since != null) setOpening(linkOpening(options.numberOf(next.id)));
    };
    /** The awaited pin is done with: opened, given up, or another comment selected. */
    const finish = () => {
      awaiting.current = null;
      clearTimeout(liveTimer.current);
      liveTimer.current = undefined;
      setOpening("");
    };
    const wait = (id: string, pullSource: PullSource) => {
      const entry: Waiting = { id, selectedId: options.selectedId, stop: () => {} };
      waiting.current = entry;
      // Decided on the render this asks for, so the comments are those the pull just merged.
      entry.stop = waitForPull(pullSource, () => {
        settled.current = true;
        render((count) => count + 1);
      });
    };
    if (interrupted.current !== null && options.pullSource) {
      const id = interrupted.current;
      interrupted.current = null;
      wait(id, options.pullSource);
      return;
    }
    if (!followed.current) {
      followed.current = true;
      const id = takeCommentParam();
      if (id === undefined) return;
      const found = id !== null && planCommentLink(id, options.comments, options.view).found;
      if (id && !found && options.pullSource) wait(id, options.pullSource);
      else begin(id);
      return;
    }
    if (waiting.current && options.selectedId !== waiting.current.selectedId) {
      waiting.current.stop();
      waiting.current = null;
    }
    if (waiting.current && settled.current) {
      const { id } = waiting.current;
      settled.current = false;
      waiting.current = null;
      begin(id);
      return;
    }
    const pending = awaiting.current;
    if (!pending) return;
    if (options.selectedId === pending.id) pending.selected = true;
    else if (pending.selected) {
      finish();
      return;
    }
    if (pending.since !== null) {
      const elapsed = Date.now() - pending.since;
      const { live } = options;
      const step = liveLinkStep({
        shown: live?.pinShown(pending.id) === true,
        elapsed,
        available: live?.available === true,
        redirected: pending.route !== null && redirectedFrom(pending.route, live?.landing ?? null),
      });
      if (step === "wait") {
        liveTimer.current ??= setTimeout(() => {
          liveTimer.current = undefined;
          render((count) => count + 1);
        }, LIVE_LINK_WAIT_MS - elapsed);
        return;
      }
      if (step === "open" && !pending.selected) return;
      finish();
      if (step === "open") options.open(pending.id);
      return;
    }
    if (!pending.selected || !pinDrawn(pending.id)) return;
    awaiting.current = null;
    options.open(pending.id);
  });

  return opening;
}

/**
 * Acts on a link's id (null: it named nothing); the comment whose pin's popover should open, if
 * one. A live comment's is awaited only while the live site can show it (`liveLinkStart`).
 */
function follow(
  id: string | null,
  { comments, view, missing, toast, widen, select, live }: CommentLinkOptions,
): Awaiting | null {
  const plan = id ? planCommentLink(id, comments, view) : ({ found: false } as const);
  if (!plan.found) {
    // Polite, but up as long as an error: it explains why the link opened on nothing.
    toast({ message: missing, duration: DISMISS_MS.error });
    return null;
  }
  widen(plan);
  select(plan.id, plan.keepStage);
  if (plan.keepStage) return null;
  const comment = comments.find((entry) => entry.id === plan.id);
  const start = comment ? liveLinkStart(comment, live) : null;
  if (start === "card") return null;
  const route = start === "wait" ? (comment?.live?.route ?? null) : null;
  return { id: plan.id, selected: false, since: route === null ? null : Date.now(), route };
}
