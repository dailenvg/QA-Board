"use client";

import { motion, useIsPresent } from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { usePopVariants } from "@/lib/motion";
import { absoluteTime, relativeTime } from "@/lib/relative-time";
import type { Comment, CommentPriority, Reply } from "@/lib/store/types";
import { HighlightedText } from "../search/HighlightedText";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { AssigneeChip, assigneeLine } from "./AssigneeChip";
import { ClientMark } from "./ClientMark";
import { CommentAuthorAvatar } from "./CommentAuthorAvatar";
import { CommentBadge } from "./CommentBadge";
import { CommentEdited } from "./CommentEdited";
import { CommentMoreMenu } from "./CommentMoreMenu";
import { CommentTeamNote } from "./CommentTeamNote";
import { CommentThread } from "./CommentThread";
import { CopyLinkButton } from "./CopyLinkButton";
import { useCommentMatch } from "./comment-matches";
import { canMove, commentRights } from "./comment-rights";
import { replyVisibility, showsReplyBox, useCommentThreads } from "./comment-threads";
import { PlacementChip } from "./PlacementChip";
import { clipsOf, popoverSide, visibleBounds, type PopoverSide } from "./popover-side";
import { PriorityChip } from "./PriorityChip";
import { ReactionBar } from "./ReactionBar";
import { replyClosedNote } from "./reply-rights";
import { ReplyComposer } from "./ReplyComposer";
import { MentionText } from "./MentionText";
import { ReplySlot } from "./ReplySlot";
import { TeamOnlyMark } from "./TeamOnlyMark";
import { assignItemsOf, useAssignee } from "./use-assignee";
import { useOverflowing } from "./use-overflowing";
import { usePanelDock } from "./use-panel-dock";
import { missingNote } from "./live-pin-copy";
import { PLACE_AGAIN_COPY } from "./place-again-copy";
import type { Placement } from "./surface";
import type { PinPoint } from "./types";

interface PinPopoverProps {
  /** DOM id, referenced by the pin's `aria-controls`. */
  id: string;
  comment: Comment;
  /** Its pin number as shown: "4", or "T1" for a team-only comment (D13). */
  number: string;
  placement: Placement | null;
  /**
   * Where its pin is, in %: for a live pin, the spot the overlay last reported, in % of the
   * frame and kept on the stage (M4), which the popover follows. The comment's own spot by default.
   */
  at?: PinPoint;
  now: number;
  /** The owner only: shows Resolve or Reopen, and marks client comments. */
  canModerate: boolean;
  onResolve: (id: string) => void;
  onReopen: (id: string) => void;
  /** The team's "Get info" (the Details dialog) in the More menu; guests get none. */
  onGetInfo?: () => void;
  /** The team's Priority choices in the More menu (D10); guests get none. */
  onSetPriority?: (priority: CommentPriority | null) => void;
  /**
   * The team's "Make team only" or "Show to client" in the More menu (057), shown to the
   * comment's author or the owner (`commentRights`, D9); guests get none.
   */
  onSetTeamOnly?: (teamOnly: boolean) => void;
  /** The team's "Move pin" in the More menu (U13), where the member may (`canMove`); guests get none. */
  onMove?: () => void;
  /**
   * "Place again" under a missing live pin's note (W47b), where the member may
   * (`canPlaceAgain`); none otherwise.
   */
  onPlaceAgain?: () => void;
  /** The team's "Assign to me" in the More menu (U18); guests get none. */
  onAssignToMe?: (comment: Comment, you: string) => void;
  /** The team's "Assign…" / "Reassign…" in the More menu, opening AssignDialog; guests get none. */
  onAssign?: (comment: Comment) => void;
  /** Copies the comment's link (the header's button, everyone's); true once the clipboard has it. */
  onCopyLink: () => Promise<boolean>;
  /** `returnFocus`: closed from the keyboard or the close button, so focus goes back to the pin. */
  onClose: (returnFocus: boolean) => void;
}

const NO_REPLIES: readonly Reply[] = [];

/** The cap of the popover docked to the bottom (`max-h-[50dvh]`), which the keyboard can only lower. */
const DOCKED_MAX = "50dvh";

/**
 * The least the docked popover's scroller keeps, in px (its content's height when that's less):
 * a reply box with its name field and an error can't squeeze the comment and thread out of
 * sight. The popover itself scrolls should both not fit.
 */
const DOCKED_SCROLL_MIN = 96;

/** The thread's hairline (`CommentThread`'s), over the reply box while there's no thread yet. */
const BOX_RULE = "mt-1 border-t border-line pt-3";

const TRANSLATE = {
  right: "2.75rem",
  left: "calc(-100% - 0.5rem)",
  down: "-2.25rem",
  up: "calc(-100% + 0.5rem)",
} as const;

/** A first guess from the pin's position, refined once the popover can be measured. */
function guess({ x, y }: PinPoint): PopoverSide {
  return {
    horizontal: x > 60 ? "left" : "right",
    vertical: y > 55 ? "up" : "down",
    shift: 0,
    room: null,
  };
}

function sameSide(a: PopoverSide, b: PopoverSide): boolean {
  return (
    a.horizontal === b.horizontal &&
    a.vertical === b.vertical &&
    a.shift === b.shift &&
    a.room === b.room
  );
}

/**
 * Where the popover goes beside its pin (`popoverSide`), inside what the stage shows. Its height
 * as drawn, capped or not: once capped to the larger room, the other side can't hold it either.
 */
function measure(node: HTMLElement, { x, y }: PinPoint): PopoverSide | null {
  const layer = node.parentElement?.getBoundingClientRect();
  if (!layer || layer.width === 0) return null;
  const bounds = visibleBounds(clipsOf(node), {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  const anchor = {
    x: layer.left + (layer.width * x) / 100,
    y: layer.top + (layer.height * y) / 100,
  };
  return popoverSide(bounds, anchor, { width: node.offsetWidth, height: node.offsetHeight });
}

/**
 * A pin's comment, opened from the pin: who said it (their avatar, with the
 * company badge for the team) and when, the full text,
 * where it was placed, Copy link beside Close, and (for the team) Resolve or
 * Reopen, the More menu (Priority, Get info), the whole thread and
 * the reply box (U1). A non-modal
 * dialog beside the pin, flipped (and if need be slid, or capped to the room there) to stay
 * inside the stage, its header always in view; docked to the
 * bottom on phones, or to the side away from the pin on one held sideways, like the composer
 * (`usePanelDock`). Between its header and the reply box
 * it scrolls, so a long thread never pushes either away; docked to a side, it all scrolls under
 * its header. Escape, the close
 * button, a click outside or another pin close it.
 */
export function PinPopover({
  id,
  comment,
  number,
  placement,
  at = comment,
  now,
  canModerate,
  onResolve,
  onReopen,
  onGetInfo,
  onSetPriority,
  onSetTeamOnly,
  onMove,
  onPlaceAgain,
  onAssignToMe,
  onAssign,
  onCopyLink,
  onClose,
}: PinPopoverProps) {
  const variants = usePopVariants();
  const present = useIsPresent();
  const ref = useRef<HTMLDivElement>(null);
  const { dock, dockClass, dockOrigin } = usePanelDock(ref, at, DOCKED_MAX);
  const docked = dock !== null;
  /** Docked to a side: the popover scrolls as one, too short for a scroller of its own inside. */
  const sideDocked = docked && dock !== "bottom";
  const [side, setSide] = useState<PopoverSide>(() => guess(at));
  const titleId = useId();
  const bodyId = useId();
  const editedId = useId();
  const placementId = useId();
  const priorityId = useId();
  const assigneeId = useId();
  const assignee = useAssignee(comment.assignee);
  const resolved = comment.status === "resolved";
  const threads = useCommentThreads();
  const replies = threads?.repliesOf(comment.id) ?? NO_REPLIES;
  const match = useCommentMatch(comment.id);
  const { boxRef, contentRef, overflowing, contentHeight } = useOverflowing();
  const { x: atX, y: atY } = at;
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Before paint, so the popover never shows on the wrong side first; again (once a frame at
  // most) as the stage scrolls or the window resizes, since either moves the stage's edges.
  useLayoutEffect(() => {
    const node = ref.current;
    if (docked || !node) return;
    const update = () => {
      const measured = measure(node, { x: atX, y: atY });
      if (measured) setSide((current) => (sameSide(current, measured) ? current : measured));
    };
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    update();
    const stage = node.closest("main");
    stage?.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // A reply sent, an editor opened or an error shown makes it taller: it may need the other side.
    const growth = new ResizeObserver(schedule);
    growth.observe(node);
    // A pinch can zoom the surface with nothing to scroll, which moves the pin too.
    if (node.parentElement) growth.observe(node.parentElement);
    return () => {
      cancelAnimationFrame(frame);
      stage?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      growth.disconnect();
    };
  }, [docked, comment, atX, atY]);

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [comment.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A modal dialog on top (such as a screenshot) handles its own Escape.
      if (event.key !== "Escape" || document.querySelector('[aria-modal="true"]')) return;
      // A reply's editor in here took this Escape to cancel; the next one closes the popover.
      if (event.defaultPrevented) return;
      // An open menu in here (More) takes this Escape; the next one closes the popover. Its own
      // stopPropagation can't stop this listener, which sits on the same node as React's. In the
      // app layout the menu is a sheet outside the popover, whose Close and title count too.
      if (
        event.target instanceof Element &&
        event.target.closest('[role="menu"], [data-popup-open]')
      )
        return;
      // Closing re-enables the viewer's Escape shortcut before the event reaches the window.
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current(true);
    };
    const onPointerDown = (event: PointerEvent) => {
      // A modal dialog opened from here (Get info, a menu's sheet) takes its own clicks, the
      // backdrop's too.
      if (document.querySelector('[aria-modal="true"]')) return;
      const target = event.target as Element | null;
      // Pins handle their own clicks: the same pin toggles, another one switches.
      if (ref.current?.contains(target) || target?.closest("[data-pin-id]")) return;
      // So does this comment's card, where selecting it moves the thread there in one go (`select`):
      // its select surface only, so its Resolve, Edit, Delete or More still close the popover.
      const card = target?.closest(`[data-comment-id="${CSS.escape(comment.id)}"]`);
      if (card && target?.closest("[data-card-select]")) return;
      // A Space-drag on the stage (`useSpacePan`) moves around under the popover, as a scroll
      // does, and swallows its click: it stays open, its comment beside what's being looked at.
      if (target?.closest('[data-pan="armed"] main, [data-pan="dragging"] main')) return;
      onCloseRef.current(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [comment.id]);

  const origin = `${side.horizontal === "right" ? "left" : "right"} ${
    side.vertical === "down" ? "top" : "bottom"
  }`;

  return (
    <motion.div
      ref={ref}
      id={id}
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={[
        bodyId,
        comment.editedAt ? editedId : null,
        comment.priority ? priorityId : null,
        assigneeLine(assignee.person) ? assigneeId : null,
        placement?.kind === "not-found" ? placementId : null,
      ]
        .filter(Boolean)
        .join(" ")}
      tabIndex={-1}
      data-testid="pin-popover"
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      onClick={(event) => event.stopPropagation()}
      style={
        docked
          ? { transformOrigin: dockOrigin }
          : ({
              left: `${atX}%`,
              top: `${atY}%`,
              translate: `calc(${TRANSLATE[side.horizontal]} + ${side.shift}px) ${TRANSLATE[side.vertical]}`,
              transformOrigin: origin,
              "--popover-room": side.room === null ? undefined : `${side.room}px`,
            } as CSSProperties)
      }
      data-thread-scope
      data-menu-bounds={sideDocked ? "" : undefined}
      className={`${present ? "pointer-events-auto" : "pointer-events-none"} z-40 flex flex-col gap-2 rounded-card bg-panel p-4 pt-2 shadow-pop ring-1 ring-line focus:outline-none ${
        docked
          ? // scroll-pt: what takes focus scrolls clear of the header that stays on top.
            `${dockClass} ${sideDocked ? "scroll-pt-16" : "max-h-[50dvh]"}`
          : "absolute max-h-[min(36rem,calc(100dvh-6rem),var(--popover-room,100dvh))] w-76"
      }`}
    >
      <div
        className={`flex shrink-0 items-center gap-2 ${
          sideDocked
            ? // Over the panel's padding too, so what scrolls under it doesn't show around it.
              "sticky -top-2 z-10 -mx-4 -mt-2 bg-panel pt-2 pr-2 pl-4"
            : "-mr-2"
        }`}
      >
        <span aria-hidden="true" className="flex">
          <CommentBadge comment={comment} number={number} />
        </span>
        <CommentAuthorAvatar comment={comment} surface="panel" />
        {/*
         * The time sits under the name, not beside it: in the 304px popover, the avatar, the
         * close button and a time like "10 minutes ago" on one line left a client's name (with
         * its Client chip) under 20px.
         */}
        <div className="flex min-w-0 flex-1 flex-col">
          <h2
            id={titleId}
            className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-body font-semibold"
          >
            {/*
             * Two lines, not one: with the Client chip, a single line left room for about
             * seven characters of the name in the 304px popover, where the comment is read in full.
             * With Copy link and Close beside it, the chip wraps under a name it doesn't fit beside,
             * so the name keeps the column's full width rather than breaking mid-word.
             */}
            <span className="line-clamp-2 min-w-0 wrap-break-word">
              <span className="sr-only">Comment {number} by </span>
              <HighlightedText text={comment.author} ranges={match?.author} />
              <CommentTeamNote comment={comment} />
            </span>
            <ClientMark comment={comment} owner={canModerate} />
            <TeamOnlyMark teamOnly={canModerate && comment.teamOnly === true} kind="chip" />
            {resolved ? <span className="sr-only">, resolved</span> : null}
          </h2>
          <time
            dateTime={new Date(comment.createdAt).toISOString()}
            title={absoluteTime(comment.createdAt)}
            className="text-label text-muted"
          >
            {relativeTime(comment.createdAt, now)}
          </time>
        </div>
        {/* Side by side with no gap: each keeps its 44px target, and the name keeps the room. */}
        <div className="flex shrink-0">
          <CopyLinkButton number={number} onCopy={onCopyLink} testId="popover-copy-link" />
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close"
            className="text-muted hover:text-ink"
            onClick={() => onClose(true)}
          >
            <Icon name="close" className="size-4" />
          </Button>
        </div>
      </div>
      {/*
       * The comment, its actions and its thread, scrolling once they outgrow the popover (a long
       * thread, a phone's half screen) and clipping nothing until then, so a menu can spill out.
       * Its padding keeps focus rings off its edges; a menu in it opens where there's room.
       */}
      <div
        ref={boxRef}
        data-menu-bounds={sideDocked ? undefined : ""}
        style={
          docked && !sideDocked
            ? { minHeight: Math.min(contentHeight, DOCKED_SCROLL_MIN) }
            : undefined
        }
        className={`-mx-4 -my-1 ${sideDocked ? "shrink-0 grow" : "min-h-0"} ${
          overflowing
            ? // Docked, the popover itself may scroll too: this gives way to it, and it to nothing.
              `overflow-y-auto ${docked ? "" : "overscroll-contain"}`
            : "overflow-visible"
        }`}
      >
        <div ref={contentRef} className="flex flex-col gap-2 px-4 py-1">
          <p id={bodyId} className="text-body break-words whitespace-pre-wrap text-ink-2">
            <MentionText text={comment.body} mentions={comment.mentions} ranges={match?.body} />
          </p>
          <CommentEdited id={editedId} editedAt={comment.editedAt} now={now} />
          <PriorityChip id={priorityId} priority={comment.priority} className="self-start" />
          <AssigneeChip id={assigneeId} assignee={assignee.person} className="self-start" />
          {placement?.kind === "not-found" ? (
            // W47a: rather than the chip, which says less.
            <p id={placementId} data-testid="missing-note" className="text-meta text-muted">
              {missingNote(comment.live?.anchor.label, Boolean(comment.crop))}
            </p>
          ) : placement ? (
            <PlacementChip id={placementId} placement={placement} now={now} />
          ) : null}
          {placement?.kind === "not-found" && onPlaceAgain ? (
            <Button
              variant="secondary"
              size="sm"
              data-place-again={comment.id}
              className="self-start"
              onClick={onPlaceAgain}
            >
              <Icon name="pointer" className="size-4" />
              {PLACE_AGAIN_COPY.button}
            </Button>
          ) : null}
          <ReactionBar
            target={{ commentId: comment.id }}
            reactions={comment.reactions}
            comment={comment}
            subject={{ kind: "comment", number }}
            inPopover
          />
          {canModerate || onGetInfo ? (
            <div className="flex items-center justify-end gap-1 pt-1">
              {!canModerate ? null : resolved ? (
                <Button variant="secondary" size="sm" onClick={() => onReopen(comment.id)}>
                  <Icon name="undo" className="size-4" />
                  Reopen
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => onResolve(comment.id)}>
                  <Icon name="check" className="size-4" />
                  Resolve
                </Button>
              )}
              {onGetInfo && onSetPriority ? (
                <CommentMoreMenu
                  number={number}
                  priority={comment.priority ?? null}
                  onSetPriority={onSetPriority}
                  onGetInfo={onGetInfo}
                  onMove={
                    onMove && threads && canMove(comment, threads.viewer) ? onMove : undefined
                  }
                  assign={assignItemsOf(comment, assignee.you, onAssignToMe, onAssign)}
                  visibility={
                    onSetTeamOnly && threads && commentRights(comment, threads.viewer).share
                      ? { teamOnly: comment.teamOnly === true, onChange: onSetTeamOnly }
                      : undefined
                  }
                />
              ) : null}
            </div>
          ) : null}
          {threads ? (
            <CommentThread
              replies={replies}
              number={number}
              commentTeamOnly={comment.teamOnly === true}
              commentStatus={comment.status}
              threads={threads}
              surface="panel"
              now={now}
              className="mt-1 border-t border-line pt-3"
            />
          ) : null}
        </div>
      </div>
      {threads ? (
        // Before any reply, the thread's rule (12px either side) sits over the box, as on a card.
        <div className={`shrink-0 ${replies.length > 0 ? "pt-1" : BOX_RULE}`}>
          <ReplySlot
            box={
              showsReplyBox(threads, comment) ? (
                <ReplyComposer
                  authorName={threads.authorName}
                  onSend={(draft) => threads.send(comment, draft)}
                  initialBody={threads.draftOf(comment.id)}
                  onDraftChange={(body) => threads.keepDraft(comment.id, body)}
                  initialPicks={threads.picksOf(comment.id)}
                  onPicksChange={(picks) => threads.keepPicks(comment.id, picks)}
                  visibility={replyVisibility(threads, comment)}
                />
              ) : null
            }
            note={replyClosedNote(threads.viewer, comment)}
          />
        </div>
      ) : null}
    </motion.div>
  );
}
