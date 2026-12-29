"use client";

import { useReducedMotion } from "motion/react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { RESOLVED_HOP } from "../brand/mascot/moods";
import { BREAKPOINT_LABEL } from "@/lib/store/breakpoints";
import { projectComments } from "@/lib/store/actions";
import { pinNumbers, pinOrder } from "@/lib/store/pin-numbers";
import { commentsFor } from "@/lib/store/selectors";
import type { Comment, Project, SquintData } from "@/lib/store/types";
import { useDialogState } from "@/lib/use-dialog-state";
import { useElementBottom } from "@/lib/use-element-bottom";
import { useMediaQuery } from "@/lib/use-media-query";
import { useNow } from "@/lib/use-now";
import { useTimedFlag } from "@/lib/use-timed-flag";
import { useToast } from "../ui/ToastProvider";
import { useViewerBackend } from "@/lib/viewer-backend/backend";
import { can } from "@/lib/auth/permissions";
import { useWorkspaceAccess } from "@/lib/workspace-client/use-workspace-access";
import type { BreakpointScope } from "./BreakpointFilter";
import { CommentsBody } from "./CommentsBody";
import { CommentContexts } from "./CommentContexts";
import { CommentsPanel } from "./CommentsPanel";
import { CommentsPanelContent } from "./CommentsPanelContent";
import { bySearch } from "./comment-search";
import { CommentViewMenu } from "./CommentViewMenu";
import type { ForGoodComment } from "./DeleteOthersCommentDialog";
import type { PageScope } from "./PageFilter";
import { commentSurfaceKey, surfaceKey } from "./surface";
import { useCommentHandlers } from "./use-comment-handlers";
import { useReactionActions } from "./use-reaction-actions";
import { useCanvasFocus } from "./use-canvas-focus";
import { useCommentScope } from "./use-comment-scope";
import { useCommentSearch } from "./use-comment-search";
import { useCommentView } from "./use-comment-view";
import { useDraftComposer } from "./use-draft-composer";
import { useGetInfo } from "./use-get-info";
import { useListNarrowing } from "./use-list-narrowing";
import { useMentionPeople } from "./use-mention-people";
import { usePinMove } from "./use-pin-move";
import { usePlaceAgain } from "./use-place-again";
import { useTeamOnlyChange } from "./use-team-only-change";
import { pullSourceOf } from "./comment-link-wait";
import { LINK_MISSING, useCommentLink } from "./use-comment-link";
import { useRestoredLiveDraft } from "./use-restored-live-draft";
import { useViewerDraft } from "./use-viewer-draft";
import { useViewerPage } from "./use-viewer-page";
import { useViewerModes } from "./use-viewer-modes";
import { useViewerSelection } from "./use-viewer-selection";
import { useViewerShortcuts } from "./use-viewer-shortcuts";
import { useViewerStage } from "./use-viewer-stage";
import { useViewerThreads } from "./use-viewer-threads";
import { ViewerDialogs } from "./ViewerDialogs";
import { ViewerHeader } from "./ViewerHeader";
import { ViewerOverlay } from "./ViewerOverlay";
import { ViewerStageArea } from "./ViewerStageArea";
import { useLiveFocus } from "./use-live-focus";
import type { DraftStorage } from "@/lib/share-client/draft-storage";
import type { CommentTab } from "./types";

/** One celebration: the mascot's hop plus its rest beat. */
const CELEBRATION_MS = RESOLVED_HOP * 2 * 1000;

interface ViewerViewProps {
  data: SquintData;
  project: Project;
  /** Start of the top bar: a way back for the owner, the logo on a shared link. */
  leading: ReactNode;
  /** Extra top-bar actions, such as the owner's Share button. */
  actions?: ReactNode;
  /** The team's stage menu in the top bar (`StageMenu`); guests have none. */
  stage?: ReactNode;
  /** Shown above the comment list on wide screens, such as what a client can do on a shared link. */
  panelNotice?: ReactNode;
  /** Its short form, shown in the comments sheet's header on phones (visible while collapsed). */
  panelNote?: string;
  /** Keeps an unsent draft across reloads (shared links), and warns before leaving it. */
  draftStorage?: DraftStorage;
  /** Where the mode last picked is remembered in this browser: the project, or a shared link. */
  modeScope: string;
  /** Why new comments are off, such as a shared link's closed review window. Reading still works. */
  commentLocked?: string;
  /**
   * While `commentLocked`, what a guest reads where a reply box would be, when the window's
   * closing isn't why (comments paused).
   */
  replyLocked?: string;
  /** When this project is deleted (epoch ms); a notice shows under the top bar for its last 5 days. */
  expiresAt?: number;
  /** Draws the top bar's rule in `guest-accent`: a shared link's company color. */
  accentRule?: boolean;
  /**
   * A bar under the top bar, such as the owner's archived notice. A keyed motion element with
   * an exit: it enters and leaves in the same AnimatePresence as the deletion notice.
   */
  notice?: ReactNode;
  /** A comment's link, as Copy link puts it on the clipboard: the project's, or the review link's. */
  commentHref: (commentId: string) => string;
  /**
   * A review link offers its guest the live site (`ClientView.live`, D41). The team's viewer
   * reads its workspace's setting instead.
   */
  guestLive?: boolean;
}

/**
 * Viewer layout and state: mode, breakpoint, surface, tab, selection, the open
 * pin popover, draft pin, and comment actions. Changes go through the viewer
 * backend (the owner's store or a shared link's server); on a shared link,
 * moderation controls are hidden. Website comments are pinned per breakpoint and
 * listed per breakpoint, or all together ("All breakpoints"); pin numbers stay
 * project-wide, so exports and shared links match.
 */
export function ViewerView({
  data,
  project,
  leading,
  actions,
  stage,
  panelNotice,
  panelNote,
  draftStorage,
  modeScope,
  commentLocked,
  replyLocked,
  expiresAt,
  accentRule,
  notice,
  commentHref,
  guestLive = false,
}: ViewerViewProps) {
  const toast = useToast();
  const backend = useViewerBackend();
  const owner = backend.role === "owner";
  const access = useWorkspaceAccess();
  // The workspace's owner, not just its viewer (`owner` above): deletes anyone's comment.
  const moderator = owner && access !== null && can(access, "comment.moderate");
  const now = useNow();
  const reduce = useReducedMotion();
  const docked = !useMediaQuery("(min-width: 1024px)");
  const [topBarRef, topBarBottom] = useElementBottom<HTMLDivElement>();
  const [draft, setDraft] = useViewerDraft(draftStorage);
  const canvasAreaRef = useRef<HTMLElement>(null);
  const pages = useViewerPage(project, draft?.pageId ?? null, () => canvasAreaRef.current);
  const [pageScope, setPageScope] = useState<PageScope>("all");
  const [breakpointScope, setBreakpointScope] = useState<BreakpointScope>("breakpoint");
  const { source } = project;
  const website = source.kind === "url";
  const locked = Boolean(commentLocked);
  const { live, liveApplies, frame, view, saveScreenshot, tracking, hidePins } = useViewerStage({
    project,
    data,
    pages,
    draft,
    modeScope,
    locked,
    liveProxy: owner ? access?.liveProxy === true : guestLive,
    guest: !owner,
    backend,
    toast,
  });
  useRestoredLiveDraft({
    draft,
    setDraft,
    liveApplies,
    live,
    setBreakpoint: view.setBreakpoint,
    owner,
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [tab, setTab] = useState<CommentTab>("active");
  const {
    commentView,
    priorityFilter,
    setFilter,
    setPeople,
    setReaction,
    clearFilters,
    changeView,
  } = useCommentView({ docked, setSheetOpen });
  /** The panel's search, for this visit only, like the sort and filter (D40). */
  const search = useCommentSearch();
  const popoverId = useId();
  /** Bumped whenever an image surface finishes loading, so pins drawn on it can be found. */
  const [stageVersion, setStageVersion] = useState(0);
  const [celebrating, celebrate] = useTimedFlag(CELEBRATION_MS);
  const deleting = useDialogState<Comment>();
  const moderating = useDialogState<ForGoodComment>();
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);

  const { mode, surface, breakpoint, snapshots, latestOf } = view;
  const stageKey = surfaceKey(surface);
  /** The surface on stage now, for a send's retries to check (`onSurface`). */
  const stageKeyRef = useRef(stageKey);
  useEffect(() => {
    stageKeyRef.current = stageKey;
  }, [stageKey]);
  const comments = useMemo(() => commentsFor(data, project.id), [data, project.id]);
  const numbers = useMemo(() => pinNumbers(comments), [comments]);
  const order = useMemo(() => pinOrder(comments), [comments]);
  const numberOf = (id: string) => numbers.get(id)?.label ?? "";
  // A guest replies only while the review takes comments (D3): `locked` is its closing or pause.
  const viewer = {
    team: owner,
    moderator,
    reviewOpen: !locked,
    ...(locked && replyLocked ? { closedNote: replyLocked } : {}),
  };
  const linked = project.share !== undefined;
  /** The workspace's people, in the team's viewer only: who comments mention and are assigned to. */
  const people = useMentionPeople();
  const commentOf = (id: string) =>
    projectComments(project.id).find((comment) => comment.id === id);
  const teamOnlyChange = useTeamOnlyChange({
    backend,
    toast,
    commentsNow: () => projectComments(project.id),
    // Read when a change is asked for, never while rendering.
    repliesOf: (commentId) =>
      data.replies.filter(
        (reply) => reply.commentId === commentId && reply.projectId === project.id,
      ),
    linked,
  });
  const { inspecting, getInfo, getReplyInfo } = useGetInfo({
    data,
    projectId: project.id,
    numbers,
    numberOf,
  });
  const replyThreads = useViewerThreads({
    data,
    projectId: project.id,
    backend,
    viewer,
    toast,
    onGetInfo: getReplyInfo,
    onSetTeamOnly: teamOnlyChange.setReply,
  });
  /** The search field shows once there's a comment to find; it takes its query when it goes. */
  const searchable = comments.length > 0;
  if (!searchable && search.query) search.setQuery("");
  const {
    severalPages,
    pageFilter,
    severalBreakpoints,
    scoped,
    matches,
    searched,
    peopleFilter,
    reactionFilter,
    peopleFiltering,
    shows,
    listed,
    ordered,
    listedBreakpoints,
    perPage,
    pageNumbers,
    pins,
    placements,
    cropPins,
    counts,
    scopedCounts,
    listedCounts,
    breakpointCounts,
  } = useCommentScope({
    data,
    project,
    comments,
    order,
    website,
    pages,
    snapshots,
    breakpoint,
    latestOf,
    breakpointScope,
    pageScope,
    commentView,
    tab,
    stageKey,
    repliesByComment: replyThreads.byComment,
    needle: search.needle,
    liveOn: liveApplies,
    liveRoute: surface.kind === "live" ? surface.route : null,
    anchors: tracking.anchors,
  });
  const { pendCanvasFocus, focusPanelHeading, returnFocusToCanvas } = useCanvasFocus({
    mode,
    modeDecided: view.modeDecided,
    hasDraft: Boolean(draft),
    overlayRef,
    stageVersion,
  });
  const pageId = pages.page?.id;
  // Another page starts at its top, not wherever the last one was scrolled to. Declared
  // before the effect below, so a card that switches pages still scrolls to its pin.
  useEffect(() => {
    canvasAreaRef.current?.scrollTo({ top: 0, left: 0 });
  }, [pageId]);

  const {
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
  } = useViewerSelection({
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
    revealLive: tracking.reveal,
    focusLivePin: tracking.focusPin,
    livePinOutOfView: tracking.isOutOfView,
  });
  const { openedOnSnapshot, setMode, chooseMode, setBreakpoint } = useViewerModes({
    view,
    frame,
    modeScope,
    setOpenId,
    pendCanvasFocus,
  });
  const openComment = pins.find((comment) => comment.id === openId) ?? null;
  const stageBarRef = useRef<HTMLDivElement>(null);
  const { focusBar } = useLiveFocus({
    live: live.frame,
    showing: surface.kind === "live",
    barRef: stageBarRef,
    onToggleMode: () => {
      if (!locked) chooseMode(mode === "comment" ? "browse" : "comment");
    },
    onToggleHide: hidePins.toggle,
    // Focus is in the frame: it stays there.
    closePopover: () => closePopover(false),
  });
  /**
   * Moving pins (U12-U14): a lift closes the popover; move mode from More also selects the
   * comment, shows its surface and scrolls its pin into view, with the docked sheet collapsed
   * so the stage shows.
   */
  const pinMove = usePinMove({
    backend,
    toast,
    numberOf,
    commentOf,
    surfacePinOf: (id) => cropPins.get(id) ?? null,
    onLift: (comment, kind) => {
      setOpenId(null);
      if (kind === "drag") return;
      setSelectedId(comment.id);
      if (docked) setSheetOpen(false);
      if (commentSurfaceKey(comment) !== stageKey) view.showSurfaceOf(comment);
      setScrollRequest({ id: comment.id, target: "pin", nonce: Date.now() });
    },
  });
  // A lifted pin that leaves the stage (deleted, filtered out, another surface) is let go.
  const liftedId = pinMove.lift?.id;
  if (liftedId && !pins.some((comment) => comment.id === liftedId)) pinMove.release();
  /** A missing live pin placed again (W47b, D18). */
  const placeAgain = usePlaceAgain({
    backend,
    toast,
    numberOf,
    frame: liveApplies ? live.frame : null,
    overlayRef,
  });
  // So is a pin being placed again, when it leaves the stage.
  const placingId = placeAgain.placing?.id;
  if (placingId && !pins.some((comment) => comment.id === placingId)) placeAgain.release();
  /** A pin is lifted, or placed again: the viewer's own shortcuts wait until it's down. */
  const lifting = pinMove.lift !== null || placeAgain.placing !== null;

  const changeTab = (next: CommentTab) => {
    if (next !== tab) setOpenId(null);
    setTab(next);
  };

  const { stageDraft, layer, kept } = useDraftComposer({
    data,
    projectId: project.id,
    backend,
    toast,
    owner,
    locked,
    draft,
    setDraft,
    surface,
    stageKey,
    stageKeyRef,
    composerRef,
    imageRef,
    canvasAreaRef,
    setSelectedId,
    setOpenId,
    setTab,
    setFilter,
    priorityFilter,
    peopleFilter,
    setPeople,
    reactionFilter,
    setReaction,
    search,
    returnFocusToCanvas,
    live: liveApplies
      ? {
          tracking,
          breakpoint,
          commenting: mode === "comment",
          placingAgain: placeAgain.placing ? placeAgain.place : null,
        }
      : null,
  });

  // Locking ends Comment mode, unless a draft is open: its text stays on screen to copy.
  const [wasLocked, setWasLocked] = useState(locked);
  if (wasLocked !== locked) {
    setWasLocked(locked);
    if (locked && !draft) setMode("browse");
  }

  useViewerShortcuts({
    mode,
    chooseMode,
    locked,
    lifting,
    escapeTaken: Boolean(stageDraft || openComment),
    searchable,
    docked,
    setSheetOpen,
    searchRef,
  });

  // A `?comment=` link, followed once now that the data is here (D15, D16), saying so while a
  // live comment's pin is on its way (S12, W58).
  const linkOpening = useCommentLink({
    comments,
    view: {
      tab,
      filter: priorityFilter,
      reaction: reactionFilter,
      draftSurfaceKey: draft?.surfaceKey ?? null,
      scoped,
      searched: matches ? bySearch(comments, matches) : null,
      peopleShown: shows ? comments.filter(shows) : null,
    },
    selectedId,
    missing: owner ? LINK_MISSING.team : LINK_MISSING.guest,
    toast,
    widen: ({
      tab: linkedTab,
      showAllPriorities,
      showAllReactions,
      clearSearch,
      showEveryone,
      showAllScope,
    }) => {
      if (linkedTab) setTab(linkedTab);
      if (showAllPriorities) setFilter("all");
      if (showAllReactions) setReaction("any");
      if (showEveryone) setPeople("everyone");
      if (clearSearch) search.setQuery("");
      if (!showAllScope) return;
      setPageScope("all");
      setBreakpointScope("all");
    },
    select: (id, keepStage) => (keepStage ? selectInList(id) : select(id, "card", true)),
    open: setOpenId,
    pullSource: owner && linked ? pullSourceOf(project.id) : null,
    live: liveApplies
      ? { available: live.frame.usable, pinShown: tracking.shows, landing: live.landing }
      : null,
    numberOf,
  });

  const {
    commentActions,
    changeNote,
    announce,
    copyLink,
    askToDelete,
    focusAfterRemoval,
    setPriority,
    reactionToggled,
    resolveFromPopover,
    startMove,
    assigning,
  } = useCommentHandlers({
    backend,
    toast,
    ordered,
    tab,
    priorityFilter,
    peopleFilter,
    reactionFilter,
    people,
    commentOf,
    viewer,
    replyThreads,
    deleting,
    moderating,
    pinMove,
    docked,
    numberOf,
    commentHref,
    forget,
    setOpenId,
    celebrate,
    focusPanelHeading,
    returnFocusToCanvas,
  });

  const reactions = useReactionActions({
    backend,
    toast,
    announce,
    onToggle: reactionToggled,
    openNames: showNames,
  });

  const overlay = (
    <ViewerOverlay
      pins={pins}
      numbers={numbers}
      numberOf={numberOf}
      placements={placements}
      mode={mode}
      selectedId={selectedId}
      openComment={openComment}
      popoverId={popoverId}
      stageDraft={stageDraft}
      authorName={data.authorName}
      composerRef={composerRef}
      overlayRef={overlayRef}
      now={now}
      owner={owner}
      viewer={viewer}
      replyThreads={replyThreads}
      matches={matches}
      reactions={reactions}
      layer={layer}
      pinMove={pinMove}
      select={select}
      openPin={openPin}
      closePopover={closePopover}
      chooseMode={chooseMode}
      resolveFromPopover={resolveFromPopover}
      commentActions={commentActions}
      getInfo={getInfo}
      setPriority={setPriority}
      teamOnlyChange={teamOnlyChange}
      startMove={startMove}
      assigning={assigning}
      copyLink={copyLink}
      live={
        surface.kind === "live"
          ? { tracking, hidden: hidePins.hidden, route: surface.route, focusBar }
          : null
      }
      placeAgain={placeAgain}
    />
  );

  // Room for the docked comments sheet's header, plus the home-indicator inset.
  const sheetNote = docked ? panelNote : undefined;
  const sheetSpace = !docked
    ? "pb-safe-3 sm:pb-safe-4"
    : sheetNote
      ? "pb-[calc(7rem+var(--safe-bottom))]"
      : "pb-[calc(5.5rem+var(--safe-bottom))]";

  const { showAll, onEmptyAction, spokenListed, narrowed, filteredOut } = useListNarrowing({
    tab,
    changeTab,
    search,
    clearFilters,
    priorityFilter,
    peopleFilter,
    reactionFilter,
    matches,
    scoped,
    searched,
    listed,
    listedCounts,
    pageFilter,
    severalBreakpoints,
    pageScope,
    breakpointScope,
    breakpoint,
    listRef,
    searchRef,
  });

  const commentsBody = (
    <CommentContexts threads={replyThreads.value} matches={matches} reactions={reactions}>
      <CommentsBody
        comments={ordered}
        numbers={numbers}
        placements={placements}
        tab={tab}
        selectedId={selectedId}
        openId={openComment?.id ?? null}
        now={now}
        listRef={listRef}
        // With comments at another breakpoint (or page) left out, an empty list names this one.
        // "All breakpoints" leaves none out, so it gets the unscoped copy.
        scope={
          comments.length > scoped.length
            ? website
              ? BREAKPOINT_LABEL[breakpoint]
              : `page ${pages.number}`
            : undefined
        }
        pageNumbers={pageNumbers}
        breakpoints={listedBreakpoints}
        cropPins={cropPins}
        canModerate={owner}
        moderator={moderator}
        reviewOpen={!locked}
        onSelect={(id) => select(id, "card")}
        onEdit={commentActions.edit}
        onResolve={commentActions.resolve}
        onReopen={commentActions.reopen}
        onDelete={askToDelete}
        onGetInfo={owner ? getInfo : undefined}
        onSetPriority={owner ? setPriority : undefined}
        onSetTeamOnly={owner ? teamOnlyChange.setComment : undefined}
        onMove={owner ? (comment) => startMove(comment, "card") : undefined}
        onAssignToMe={
          owner ? (comment, you) => assigning.assignToMe(comment, you, "card") : undefined
        }
        onAssign={owner ? (comment) => assigning.open(comment, "card") : undefined}
        onCopyLink={copyLink}
        filteredOut={filteredOut}
        onEmptyAction={onEmptyAction}
      />
    </CommentContexts>
  );

  return (
    // `data-viewer`: no pull to refresh while it's open (globals.css).
    <div
      data-viewer=""
      // Where a panel docked to the side of the screen starts (`usePanelDock`).
      style={{ "--top-bar-bottom": `${topBarBottom}px` } as CSSProperties}
      className={`flex h-dvh flex-col gap-3 px-safe-3 pt-safe-3 sm:gap-4 sm:px-safe-4 sm:pt-safe-4 ${sheetSpace}`}
    >
      <ViewerHeader
        topBarRef={topBarRef}
        data={data}
        project={project}
        comments={comments}
        counts={counts}
        view={view}
        chooseMode={chooseMode}
        setBreakpoint={setBreakpoint}
        breakpointCounts={breakpointCounts}
        owner={owner}
        now={now}
        openedOnSnapshot={openedOnSnapshot}
        changeNote={changeNote}
        linkOpening={linkOpening}
        pinMove={pinMove}
        leading={leading}
        actions={actions}
        stage={stage}
        commentLocked={commentLocked}
        accentRule={accentRule}
        notice={notice}
        expiresAt={expiresAt}
      />
      <div className="flex min-h-0 flex-1 gap-4">
        <ViewerStageArea
          project={project}
          comments={comments}
          pages={pages}
          severalPages={severalPages}
          perPage={perPage}
          view={view}
          frame={frame}
          live={liveApplies ? live : null}
          commentLocked={locked}
          barRef={stageBarRef}
          canvasAreaRef={canvasAreaRef}
          imageRef={imageRef}
          overlay={overlay}
          kept={kept}
          onReady={() => setStageVersion((value) => value + 1)}
          onBrowse={() => chooseMode("browse")}
          onScreenshot={owner ? saveScreenshot : null}
          pinMove={pinMove}
          placeAgain={placeAgain}
          hidePins={hidePins}
        />
        <CommentsPanel
          docked={docked}
          sheetOpen={sheetOpen}
          onSheetOpen={setSheetOpen}
          tab={tab}
          onTab={changeTab}
          active={listedCounts.active}
          resolved={listedCounts.resolved}
          celebrating={celebrating}
          note={sheetNote}
          topBarBottom={docked ? topBarBottom : 0}
          tools={
            <CommentViewMenu
              view={commentView}
              onChange={changeView}
              searching={matches !== null}
              people={peopleFiltering}
            />
          }
        >
          <CommentsPanelContent
            docked={docked}
            searchable={searchable}
            query={search.query}
            onQuery={search.setQuery}
            searchRef={searchRef}
            onLeaveSearch={focusPanelHeading}
            narrowed={narrowed}
            shown={listedCounts[tab]}
            total={scopedCounts[tab]}
            onShowAll={() => showAll("field")}
            panelNotice={panelNotice}
            pageFilter={pageFilter}
            pageScope={pageScope}
            onPageScope={setPageScope}
            severalBreakpoints={severalBreakpoints}
            breakpointScope={breakpointScope}
            onBreakpointScope={setBreakpointScope}
            breakpoint={breakpoint}
            spokenListed={spokenListed}
          >
            {commentsBody}
          </CommentsPanelContent>
        </CommentsPanel>
      </div>
      <ViewerDialogs
        deleting={deleting}
        moderating={moderating}
        inspecting={inspecting}
        commentActions={commentActions}
        replyThreads={replyThreads}
        teamOnlyChange={teamOnlyChange}
        assigning={assigning}
        people={people ?? []}
        numberOf={numberOf}
        linked={linked}
        ownerName={access?.ownerName ?? null}
        onDeletedOthers={focusAfterRemoval}
        toast={toast}
      />
    </div>
  );
}
