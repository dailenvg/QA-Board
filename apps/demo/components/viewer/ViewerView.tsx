"use client";

import { AnimatePresence, useReducedMotion } from "motion/react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { RESOLVED_HOP } from "../brand/mascot/moods";
import { BREAKPOINT_LABEL, BREAKPOINT_WIDTH } from "@/lib/store/breakpoints";
import { projectComments } from "@/lib/store/actions";
import { pagesOf } from "@/lib/store/pages";
import { pinNumbers, pinOrder } from "@/lib/store/pin-numbers";
import { commentsFor } from "@/lib/store/selectors";
import { deriveStatus } from "@/lib/store/status";
import type { Comment, Project, SquintData } from "@/lib/store/types";
import { useDialogState } from "@/lib/use-dialog-state";
import { useElementBottom } from "@/lib/use-element-bottom";
import { useIsClient } from "@/lib/use-is-client";
import { useMediaQuery } from "@/lib/use-media-query";
import { useNow } from "@/lib/use-now";
import { useShortcut } from "@/lib/use-shortcut";
import { useTimedFlag } from "@/lib/use-timed-flag";
import { DeletionNotice } from "../ui/DeletionNotice";
import { DELETION_EXPLANATION, deletionWhen } from "../ui/deletion-when";
import type { MenuHandle } from "../ui/Menu";
import { useToast } from "../ui/ToastProvider";
import { useViewerBackend } from "@/lib/viewer-backend/backend";
import { useFrameCheck } from "@/lib/frame-check/use-frame-check";
import { can } from "@/lib/auth/permissions";
import { useWorkspaceAccess } from "@/lib/workspace-client/use-workspace-access";
import type { BreakpointScope } from "./BreakpointFilter";
import { BreakpointSwitch } from "./BreakpointSwitch";
import { CanvasLayer } from "./CanvasLayer";
import { CommentsBody } from "./CommentsBody";
import { CommentContexts } from "./CommentContexts";
import { CommentsPanel } from "./CommentsPanel";
import { CommentsPanelContent } from "./CommentsPanelContent";
import { canMove } from "./comment-rights";
import { bySearch } from "./comment-search";
import { CommentViewMenu } from "./CommentViewMenu";
import type { ForGoodComment } from "./DeleteOthersCommentDialog";
import { ExportMenu } from "./ExportMenu";
import { rememberedMode } from "./mode-memory";
import { openingMode } from "./opening-mode";
import type { PageScope } from "./PageFilter";
import { PageStrip } from "./PageStrip";
import type { PeopleFilter } from "./people-view";
import { PinMoveBar } from "./PinMoveBar";
import { PinPopover } from "./PinPopover";
import { DEFAULT_VIEW, type CommentView } from "./priority-view";
import type { ReactionFilter } from "./reaction-view";
import { StageZoom } from "./StageZoom";
import { commentSurfaceKey, surfaceKey } from "./surface";
import { useCommentHandlers } from "./use-comment-handlers";
import { useReactionActions } from "./use-reaction-actions";
import { useCanvasFocus } from "./use-canvas-focus";
import { useCommentScope } from "./use-comment-scope";
import { useCommentSearch } from "./use-comment-search";
import { useDraftComposer } from "./use-draft-composer";
import { useGetInfo } from "./use-get-info";
import { useListNarrowing } from "./use-list-narrowing";
import { useMentionPeople } from "./use-mention-people";
import { usePinMove } from "./use-pin-move";
import { useTeamOnlyChange } from "./use-team-only-change";
import { pullSourceOf } from "./comment-link-wait";
import { LINK_MISSING, useCommentLink } from "./use-comment-link";
import { useViewerDraft } from "./use-viewer-draft";
import { useViewerPage } from "./use-viewer-page";
import { useViewerModes } from "./use-viewer-modes";
import { useViewerSelection } from "./use-viewer-selection";
import { useViewerSurface } from "./use-viewer-surface";
import { useViewerThreads } from "./use-viewer-threads";
import { ViewerDialogs } from "./ViewerDialogs";
import { ViewerStage } from "./ViewerStage";
import { ViewerTopBar } from "./ViewerTopBar";
import { SnapshotBar, SnapshotNotes } from "./SnapshotBar";
import { StageBar } from "./StageBar";
import { useLiveFocus } from "./use-live-focus";
import {
  LIVE_IN_COMMENT_MODE,
  liveNoticeLine,
  useLivePages,
  useViewerLive,
} from "./use-viewer-live";
import type { DraftStorage } from "@/lib/share-client/draft-storage";
import type { CommentTab, ScreenshotHandler } from "./types";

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
  // Live websites (M5): the live site through Squint's proxy, in place of the plain frame.
  const live = useViewerLive({
    projectId: project.id,
    on: website && access?.liveProxy === true,
    scope: modeScope,
    guest: !owner,
    backend,
    toast,
  });
  const liveApplies = live.state !== null;
  // With live websites on there's no plain frame, so nothing to check.
  const frame = useFrameCheck(website && !liveApplies ? source.url : null);
  // Storage is read after hydration, so the server's render and the first client one agree.
  const hydrated = useIsClient();
  const [stored] = useState(() => rememberedMode(modeScope));
  const remembered = hydrated ? stored : undefined;
  const view = useViewerSurface(
    project,
    data,
    pages,
    {
      mode: openingMode({
        website,
        draft: Boolean(draft),
        locked,
        remembered,
        frame: frame.state,
        live: liveApplies,
      }),
      snapshotId: draft?.snapshotId ?? null,
    },
    live.state,
  );
  const [tab, setTab] = useState<CommentTab>("active");
  /** "Sort and filter": for this visit only; pin numbers never change with it. */
  const [commentView, setCommentView] = useState<CommentView>(DEFAULT_VIEW);
  const priorityFilter = commentView.filter;
  /** The panel's search, for this visit only, like the sort and filter (D40). */
  const search = useCommentSearch();
  const popoverId = useId();
  const [sheetOpen, setSheetOpen] = useState(false);
  /** Bumped whenever an image surface finishes loading, so pins drawn on it can be found. */
  const [stageVersion, setStageVersion] = useState(0);
  const [celebrating, celebrate] = useTimedFlag(CELEBRATION_MS);
  const deleting = useDialogState<Comment>();
  const moderating = useDialogState<ForGoodComment>();
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const exportMenuRef = useRef<MenuHandle>(null);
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
  });
  const livePages = useLivePages(comments);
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
  useLiveFocus({
    live: live.frame,
    showing: surface.kind === "live",
    barRef: stageBarRef,
    onToggleMode: () => {
      if (!locked) chooseMode(mode === "comment" ? "browse" : "comment");
    },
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
  /** A pin is lifted: the viewer's own shortcuts wait until it's down. */
  const lifting = pinMove.lift !== null;
  /** The comment in move mode, for its bar. */
  const moving = pinMove.lift?.kind === "move" ? pinMove.lift : null;
  const originalUrl = source.kind === "url" ? source.url : (source.referenceUrl ?? null);
  const stageDraft = draft?.surfaceKey === stageKey ? draft : null;
  const deletion = expiresAt === undefined ? null : deletionWhen(expiresAt, now);
  // The owner's notice offers Export (the top bar's menu, so formats and progress stay in one place).
  const canExport = owner && comments.length > 0;

  const changeTab = (next: CommentTab) => {
    if (next !== tab) setOpenId(null);
    setTab(next);
  };

  const setFilter = (filter: CommentView["filter"]) =>
    setCommentView((current) => ({ ...current, filter }));
  const setPeople = (people: PeopleFilter) => setCommentView((current) => ({ ...current, people }));
  const setReaction = (reaction: ReactionFilter) =>
    setCommentView((current) => ({ ...current, reaction }));
  /** Every priority, everyone's comments and every reaction again; the sort stays. */
  const clearFilters = () =>
    setCommentView((current) => ({
      ...current,
      filter: "all",
      people: "everyone",
      reaction: "any",
    }));

  const layer = useDraftComposer({
    data,
    projectId: project.id,
    backend,
    toast,
    owner,
    locked,
    draft,
    setDraft,
    stageDraft,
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
  });

  // Locking ends Comment mode, unless a draft is open: its text stays on screen to copy.
  const [wasLocked, setWasLocked] = useState(locked);
  if (wasLocked !== locked) {
    setWasLocked(locked);
    if (locked && !draft) setMode("browse");
  }

  useShortcut(
    "c",
    () => chooseMode(mode === "comment" ? "browse" : "comment"),
    !locked && !lifting,
  );
  // The open popover, and a lifted pin, take Escape first.
  useShortcut(
    "escape",
    () => chooseMode("browse"),
    mode === "comment" && !stageDraft && !openComment && !lifting,
  );

  /**
   * `/` focuses the search field and selects its text (U6). On a phone it opens the comments
   * sheet first, synchronously, so the field is there to take focus. Not while a menu is open:
   * menus close only on Escape, Tab, a choice or a click away, so Sort and filter's would stay
   * open over the field and hide what's typed (WCAG 2.4.11).
   */
  const focusSearch = () => {
    if (document.querySelector('[role="menu"]')) return;
    if (docked) flushSync(() => setSheetOpen(true));
    searchRef.current?.focus();
    searchRef.current?.select();
  };
  useShortcut("/", focusSearch, searchable && !lifting);

  /** "Sort and filter": on a phone, a collapsed sheet opens to show the result, as a tab does. */
  const changeView = (next: CommentView) => {
    setCommentView(next);
    if (docked) setSheetOpen(true);
  };

  // A `?comment=` link, followed once now that the data is here (D15, D16).
  useCommentLink({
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

  const reactions = useReactionActions({
    backend,
    toast,
    announce,
    onToggle: reactionToggled,
    openNames: showNames,
  });

  const saveScreenshot: ScreenshotHandler = async (image) => {
    const referenceUrl = source.kind === "url" ? source.url : source.referenceUrl;
    const pageId = surface.kind === "page" ? surface.page.id : null;
    const result = await backend.replaceWithImage(project.id, image, { referenceUrl, pageId });
    if (result.ok) view.showLatest();
    return result.ok ? null : result.error;
  };

  // The threads reach the popover and the cards through context (U1); a review link's guest reads them.
  const popover = openComment ? (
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
        onAssignToMe={
          owner ? (comment, you) => assigning.assignToMe(comment, you, "popover") : undefined
        }
        onAssign={owner ? (comment) => assigning.open(comment, "popover") : undefined}
        onCopyLink={() => copyLink(openComment)}
        onClose={closePopover}
      />
    </CommentContexts>
  ) : null;

  const overlay = (
    <CanvasLayer
      comments={pins}
      numbers={numbers}
      mode={mode}
      selectedId={selectedId}
      openId={openComment?.id ?? null}
      popoverId={popoverId}
      popover={popover}
      draft={stageDraft}
      authorName={data.authorName}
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

  // Room for the docked comments sheet's header, plus the home-indicator inset. Repeated at
  // `sm:` because `sm:p-4` would otherwise reset the bottom padding on tablets.
  const sheetNote = docked ? panelNote : undefined;
  const sheetSpace = !docked
    ? ""
    : sheetNote
      ? "pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-[calc(7rem+env(safe-area-inset-bottom))]"
      : "pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-[calc(5.5rem+env(safe-area-inset-bottom))]";
  // The snapshot bar is sticky at the top of the canvas; keep focused and scrolled-to pins
  // below it rather than under it (WCAG 2.4.11). A failure or partial-page notice under the
  // bar sticks with it, up to three lines on a phone, so the inset grows while one shows.
  const lastCapture = view.capture.state;
  const barNotice =
    lastCapture.status === "failed" || (lastCapture.status === "idle" && lastCapture.partial);
  const scrollInset =
    surface.kind !== "snapshot" || liveApplies ? "" : barNotice ? "scroll-pt-40" : "scroll-pt-28";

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
    pages,
    severalPages,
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
    <div className={`flex h-dvh flex-col gap-3 p-3 sm:gap-4 sm:p-4 ${sheetSpace}`}>
      {/* Measured, so the docked comments sheet stops below it. */}
      <div ref={topBarRef}>
        <ViewerTopBar
          project={project}
          leading={leading}
          status={deriveStatus(counts)}
          stage={stage}
          mode={view.modeDecided ? mode : null}
          onMode={chooseMode}
          commentLocked={commentLocked}
          accentRule={accentRule}
          titleFirst={!owner}
          originalUrl={originalUrl}
          breakpoints={
            website ? (
              <BreakpointSwitch
                value={breakpoint}
                onChange={setBreakpoint}
                counts={breakpointCounts}
              />
            ) : null
          }
          actions={
            <>
              <ExportMenu
                data={data}
                project={project}
                commentCount={comments.length}
                team={owner}
                handle={exportMenuRef}
              />
              {actions}
            </>
          }
        />
      </div>
      {/* Empty until then, so the sentence is announced when it arrives (and only once). */}
      <p role="status" className="sr-only">
        {openedOnSnapshot
          ? "This site can't be shown here, so it opened on a snapshot in Comment mode."
          : ""}
      </p>
      {/*
       * Always present and empty until a priority is changed from More, a reaction is picked or
       * a chip taken away, so each change is heard.
       */}
      <p role="status" className="sr-only" data-testid="change-status">
        {changeNote}
      </p>
      {/* Says a cancelled move only: a save is the toast's to say (W6). */}
      <p role="status" className="sr-only" data-testid="pin-move-status">
        {pinMove.note}
      </p>
      <AnimatePresence>
        {notice}
        {deletion ? (
          <DeletionNotice
            key="deletion-notice"
            when={deletion}
            explanation={
              !owner
                ? DELETION_EXPLANATION.client
                : canExport
                  ? DELETION_EXPLANATION.owner
                  : DELETION_EXPLANATION.ownerEmpty
            }
            onExport={canExport ? (opener) => exportMenuRef.current?.open(opener) : undefined}
          />
        ) : null}
      </AnimatePresence>
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {severalPages ? (
            <PageStrip
              pages={pagesOf(project)}
              number={pages.number}
              counts={perPage}
              onSelect={pages.selectPage}
              onStep={pages.step}
            />
          ) : null}
          {liveApplies ? (
            <StageBar
              barRef={stageBarRef}
              shown={surface.kind === "live" ? "live" : "snapshot"}
              onPick={live.choose}
              liveUnavailable={mode === "comment" ? LIVE_IN_COMMENT_MODE : null}
              live={
                surface.kind === "live"
                  ? {
                      route: live.frame.route,
                      back: live.frame.back,
                      forward: live.frame.forward,
                      pages: livePages,
                      onNavigate: live.frame.navigate,
                      onReload: live.frame.reload,
                      reloading: live.frame.reloading,
                    }
                  : null
              }
              snapshot={
                surface.kind === "snapshot" && surface.snapshot ? (
                  <SnapshotBar
                    embedded
                    snapshot={surface.snapshot}
                    isLatest={surface.snapshot.id === view.latest?.id}
                    onRefresh={view.capture.capture}
                    capture={view.capture.state}
                    onShowLatest={view.showLatest}
                    showLatestLabel="Back to latest"
                    showLatestPhoneLabel="Latest"
                  />
                ) : null
              }
              snapshotNotes={
                surface.kind === "snapshot" && surface.snapshot ? (
                  <SnapshotNotes
                    embedded
                    capture={view.capture.state}
                    isLatest={surface.snapshot.id === view.latest?.id}
                  />
                ) : null
              }
              notice={liveNoticeLine(live, mode)}
              retrying={live.frame.retrying}
              onRetry={live.frame.retry}
              onUseSnapshot={live.useSnapshot}
              onReloadAfterEnd={live.frame.reload}
              reloadingAfterEnd={live.frame.reloading}
            />
          ) : null}
          <StageZoom
            scroller={canvasAreaRef}
            zoomable={
              surface.kind === "page" || (surface.kind === "snapshot" && !!surface.snapshot)
            }
          >
            {/*
             * Not a CSS container (see `StageZoom`), so the docked composer and pin popover stay
             * fixed to the screen. Scroll padding at the bottom keeps scrolled-to pins clear of
             * the zoom control (its inset plus its height).
             */}
            <main
              id="main"
              ref={canvasAreaRef}
              data-testid="canvas-area"
              data-pin-bounds
              data-mode={mode}
              data-surface={surface.kind}
              // The live site scrolls inside its own frame, so the stage doesn't.
              className={`relative min-h-0 min-w-0 flex-1 scroll-pb-16 rounded-panel bg-tile sm:scroll-pb-18 ${
                surface.kind === "live" ? "overflow-hidden" : "overflow-auto"
              } ${scrollInset}`}
            >
              <ViewerStage
                project={project}
                surface={surface}
                latest={view.latest}
                frame={frame}
                overlay={overlay}
                imageRef={imageRef}
                onReady={() => setStageVersion((value) => value + 1)}
                capture={view.capture.state}
                onCapture={view.capture.capture}
                frameWidth={
                  website && breakpoint !== "desktop" ? BREAKPOINT_WIDTH[breakpoint] : null
                }
                onShowLatest={view.showLatest}
                onBrowse={() => chooseMode("browse")}
                onScreenshot={owner ? saveScreenshot : null}
                live={liveApplies ? live.frame : null}
                liveWidth={BREAKPOINT_WIDTH[breakpoint]}
              />
            </main>
            <AnimatePresence>
              {moving ? (
                <PinMoveBar
                  key="pin-move-bar"
                  number={moving.number}
                  moved={moving.at.x !== moving.from.x || moving.at.y !== moving.from.y}
                  onSave={pinMove.save}
                  onCancel={pinMove.cancel}
                />
              ) : null}
            </AnimatePresence>
          </StageZoom>
        </div>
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
            severalPages={severalPages}
            pageScope={pageScope}
            onPageScope={setPageScope}
            pageNumber={pages.number}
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
