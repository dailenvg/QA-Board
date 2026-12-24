"use client";

import type { RefObject } from "react";
import type { PinNumber } from "@/lib/store/pin-numbers";
import type { Comment } from "@/lib/store/types";
import { CanvasLayer } from "./CanvasLayer";
import { CommentContexts } from "./CommentContexts";
import { LiveCommentOverlay } from "./LiveCommentOverlay";
import { LiveDraft } from "./LiveDraft";
import { LivePins } from "./LivePins";
import { canMove, canPlaceAgain, type CommentViewer } from "./comment-rights";
import type { CommentMatches } from "./comment-search";
import { PinPopover } from "./PinPopover";
import type { ReactionActionsValue } from "./reaction-context";
import type { Placement } from "./surface";
import type { Draft, PinPoint, ViewerMode } from "./types";
import type { useCommentActions } from "./use-comment-actions";
import type { useCommentHandlers } from "./use-comment-handlers";
import type { useDraftComposer } from "./use-draft-composer";
import type { useGetInfo } from "./use-get-info";
import type { LiveTracking } from "./use-live-tracking";
import type { usePinMove } from "./use-pin-move";
import type { PlaceAgain } from "./use-place-again";
import type { useTeamOnlyChange } from "./use-team-only-change";
import type { useViewerSelection } from "./use-viewer-selection";
import type { useViewerThreads } from "./use-viewer-threads";

type Handlers = ReturnType<typeof useCommentHandlers>;

interface ViewerOverlayProps {
  /** The pins to draw: this surface's comments shown on the current tab. */
  pins: readonly Comment[];
  numbers: ReadonlyMap<string, PinNumber>;
  /** A comment's number as shown now ("4", "T2"). */
  numberOf: (id: string) => string;
  placements: ReadonlyMap<string, Placement | null>;
  mode: ViewerMode;
  selectedId: string | null;
  /** The comment whose popover is open, and that popover's element id. */
  openComment: Comment | null;
  popoverId: string;
  /**
   * The draft, when it's on the surface on stage. One kept to copy (W54), after a refused live
   * send or a restore with no live site or no readable place to go back to, has its composer off
   * the stage (`useDraftComposer`'s `kept`), and no pin on a snapshot.
   */
  stageDraft: Draft | null;
  authorName: string | null;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  overlayRef: RefObject<HTMLDivElement | null>;
  now: number;
  /** The team's viewer: the popover's More actions, and pins that can move. */
  owner: boolean;
  viewer: CommentViewer;
  replyThreads: Pick<ReturnType<typeof useViewerThreads>, "value">;
  /** Null without a search. */
  matches: CommentMatches | null;
  reactions: ReactionActionsValue;
  /** Placing, editing and posting the draft (`useDraftComposer`). */
  layer: ReturnType<typeof useDraftComposer>["layer"];
  pinMove: ReturnType<typeof usePinMove>;
  select: ReturnType<typeof useViewerSelection>["select"];
  openPin: ReturnType<typeof useViewerSelection>["openPin"];
  closePopover: ReturnType<typeof useViewerSelection>["closePopover"];
  chooseMode: (mode: ViewerMode) => void;
  resolveFromPopover: Handlers["resolveFromPopover"];
  commentActions: Pick<ReturnType<typeof useCommentActions>, "reopen">;
  getInfo: ReturnType<typeof useGetInfo>["getInfo"];
  setPriority: Handlers["setPriority"];
  teamOnlyChange: Pick<ReturnType<typeof useTeamOnlyChange>, "setComment">;
  startMove: Handlers["startMove"];
  assigning: Pick<Handlers["assigning"], "assignToMe" | "open">;
  copyLink: Handlers["copyLink"];
  /**
   * The live site on the stage: the overlay draws its pins' markers in the page, and the popover
   * goes where it reports them (`LivePins`); in Comment mode, the keyboard's crosshair over it
   * (`LiveCommentOverlay`) and the draft's pin and composer (`LiveDraft`). Null on every other
   * surface.
   */
  live: { tracking: LiveTracking; hidden: boolean; route: string; focusBar: () => void } | null;
  /**
   * A missing live pin's Place again (W47b): while placing, the crosshair is over the site in
   * either mode, and the popover steps aside so the whole page can be clicked.
   */
  placeAgain: Pick<PlaceAgain, "placing" | "keepsLayer" | "start" | "cancel">;
}

/**
 * What's drawn over the stage: the pins, the draft's composer, a pin lifted to move, and the
 * open pin's popover. On the live site, the markers' looks and their popover (`LivePins`), the
 * crosshair in Comment mode or while a pin is placed again, and the draft.
 */
export function ViewerOverlay({
  pins,
  numbers,
  numberOf,
  placements,
  mode,
  selectedId,
  openComment,
  popoverId,
  stageDraft,
  authorName,
  composerRef,
  overlayRef,
  now,
  owner,
  viewer,
  replyThreads,
  matches,
  reactions,
  layer,
  pinMove,
  select,
  openPin,
  closePopover,
  chooseMode,
  resolveFromPopover,
  commentActions,
  getInfo,
  setPriority,
  teamOnlyChange,
  startMove,
  assigning,
  copyLink,
  live,
  placeAgain,
}: ViewerOverlayProps) {
  const closeQuietly = () => closePopover(false);
  // The threads reach the popover and the cards through context (U1); a review link's guest reads them.
  const popoverAt = (at: PinPoint) =>
    openComment ? (
      <CommentContexts
        key={openComment.id}
        threads={replyThreads.value}
        matches={matches}
        reactions={reactions}
      >
        <PinPopover
          id={popoverId}
          comment={openComment}
          number={numberOf(openComment.id)}
          placement={placements.get(openComment.id) ?? null}
          at={at}
          now={now}
          canModerate={owner}
          onResolve={resolveFromPopover}
          onReopen={commentActions.reopen}
          onGetInfo={owner ? () => getInfo(openComment) : undefined}
          onSetPriority={
            owner ? (priority) => setPriority(openComment, priority, "popover") : undefined
          }
          onSetTeamOnly={
            owner ? (teamOnly) => teamOnlyChange.setComment(openComment, teamOnly) : undefined
          }
          onMove={owner ? () => startMove(openComment, "popover") : undefined}
          onPlaceAgain={
            live && canPlaceAgain(openComment, viewer)
              ? () => placeAgain.start(openComment)
              : undefined
          }
          onAssignToMe={
            owner ? (comment, you) => assigning.assignToMe(comment, you, "popover") : undefined
          }
          onAssign={owner ? (comment) => assigning.open(comment, "popover") : undefined}
          onCopyLink={() => copyLink(openComment)}
          onClose={closePopover}
        />
      </CommentContexts>
    ) : null;

  if (live) {
    const { onPlace: _onPlace, ...composer } = layer;
    const placing = placeAgain.placing !== null;
    return (
      <>
        <LivePins
          pins={pins}
          numbers={numbers}
          tracking={live.tracking}
          draft={stageDraft}
          hidden={live.hidden}
          route={live.route}
          focusBar={live.focusBar}
          popoverId={popoverId}
          selectedId={selectedId}
          openId={openComment?.id ?? null}
          onPick={openPin}
          onLeave={closeQuietly}
          popover={(at) => (placing ? null : popoverAt(at))}
        />
        {mode === "comment" || placeAgain.keepsLayer ? (
          <LiveCommentOverlay
            ref={overlayRef}
            frame={live.tracking.frame}
            pinless={live.tracking.frame.pinless}
            placingAgain={placeAgain.keepsLayer}
            onExit={placeAgain.keepsLayer ? placeAgain.cancel : () => chooseMode("browse")}
            focusAfter={live.focusBar}
          />
        ) : null}
        <LiveDraft
          {...composer}
          route={live.route}
          reports={live.tracking.reports}
          reveal={live.tracking.reveal}
          draft={stageDraft}
          authorName={authorName}
          composerRef={composerRef}
        />
      </>
    );
  }

  return (
    <CanvasLayer
      comments={pins}
      numbers={numbers}
      mode={mode}
      selectedId={selectedId}
      openId={openComment?.id ?? null}
      popoverId={popoverId}
      popover={openComment ? popoverAt(openComment) : null}
      draft={stageDraft?.liveOff ? null : stageDraft}
      authorName={authorName}
      composerRef={composerRef}
      overlayRef={overlayRef}
      onSelect={(id) => select(id, "pin")}
      onExitComment={() => chooseMode("browse")}
      {...layer}
      lift={pinMove.lift}
      dragOf={(comment) =>
        owner && canMove(comment, viewer) ? pinMove.dragOf(comment) : undefined
      }
      onMoveStep={pinMove.step}
      onMoveSave={pinMove.save}
      onMoveCancel={pinMove.cancel}
    />
  );
}
