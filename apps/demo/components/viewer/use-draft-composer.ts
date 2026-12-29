import type { RefObject } from "react";
import { captureClientInfo } from "@/lib/client-info/capture";
import { toPagePx } from "@/lib/crop/geometry";
import { planCommentCrop } from "@/lib/crop/plan-comment-crop";
import { onSurface } from "@/lib/crop/prepare-crop";
import { renderCrop } from "@/lib/crop/render-crop";
import type { CommentLive } from "@/lib/live/comment-live";
import type { Breakpoint } from "@/lib/store/breakpoints";
import { newId } from "@/lib/store/id";
import type { CommentPriority, SquintData } from "@/lib/store/types";
import type { ViewerBackend, PendingCrop } from "@/lib/viewer-backend/backend";
import type { ToastInput } from "../ui/ToastProvider";
import { matchComment } from "./comment-search";
import type { DraftComposerProps } from "./DraftComposer";
import { LIVE_COMMENT_COPY } from "./live-comment-copy";
import { liveCropTries } from "./live-crop-tries";
import { isLiveKey, liveKey } from "./live-pins";
import { mentionsToSend, type MentionPick } from "./mention-picks";
import type { PeopleFilter } from "./people-view";
import { showsPriority, type CommentView } from "./priority-view";
import type { ReactionFilter } from "./reaction-view";
import { sendDraft } from "./send-draft";
import type { CommentTab, Draft, PinPoint } from "./types";
import type { useCommentSearch } from "./use-comment-search";
import { useLiveComment } from "./use-live-comment";
import type { LiveTracking } from "./use-live-tracking";
import type { useViewerSurface } from "./use-viewer-surface";

/**
 * The live site, for drafts placed on it: its pins' tracking (and its session), the breakpoint,
 * whether Comment mode is on, and, while a pin is being placed again, where the new placement
 * goes (`usePlaceAgain`); null otherwise.
 */
export interface LiveDrafting {
  tracking: Pick<LiveTracking, "frame" | "pointOf" | "frameViewport">;
  breakpoint: Breakpoint;
  commenting: boolean;
  placingAgain: ((live: CommentLive) => void) | null;
}

/** A comment that posted without its screenshot, once every try to add it failed. */
const POSTED_WITHOUT_SCREENSHOT = "Comment posted without its screenshot.";

interface DraftComposerOptions {
  data: SquintData;
  projectId: string;
  backend: ViewerBackend;
  toast: (toast: ToastInput) => void;
  /** The team's composer has the "Team only" switch; a guest's doesn't. */
  owner: boolean;
  locked: boolean;
  draft: Draft | null;
  setDraft: (draft: Draft | null | ((current: Draft | null) => Draft | null)) => void;
  surface: ReturnType<typeof useViewerSurface>["surface"];
  stageKey: string;
  /** The surface on stage now, for a send's retries to check (`onSurface`). */
  stageKeyRef: RefObject<string>;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  imageRef: RefObject<HTMLImageElement | null>;
  canvasAreaRef: RefObject<HTMLElement | null>;
  setSelectedId: (id: string | null) => void;
  setOpenId: (id: string | null) => void;
  setTab: (tab: CommentTab) => void;
  setFilter: (filter: CommentView["filter"]) => void;
  priorityFilter: CommentView["filter"];
  /** "Mentions me" hides the viewer's own new comment (it never mentions its author). */
  peopleFilter: PeopleFilter;
  setPeople: (people: PeopleFilter) => void;
  /** Needs thought hides a new comment (it has no reactions yet). */
  reactionFilter: ReactionFilter;
  setReaction: (reaction: ReactionFilter) => void;
  search: ReturnType<typeof useCommentSearch>;
  returnFocusToCanvas: () => void;
  /** With live websites on; null otherwise. */
  live: LiveDrafting | null;
}

/**
 * The draft pin's life on the stage: placing it, the composer's edits, cancelling it, and
 * posting it with its screenshot. `layer` is the canvas layer's draft props, passed on as they
 * are. It holds no state of its own: the draft belongs to `useViewerDraft`. On the live site,
 * the overlay places the pin (`useLiveComment`), and the screenshot is its capture of the
 * viewport when the comment is sent. A live send refused because live websites are off, a
 * member's or a guest's, keeps the draft with its text to copy and the W54 note for the viewer's
 * role (D43, F5, U22). `stageDraft` is the draft when it's on the stage
 * now: on the surface on stage, or, kept that way, wherever the viewer is (W54); `kept` is that
 * kept draft's composer, drawn off the stage. A pin placed then starts a draft there, with its
 * words.
 */
export function useDraftComposer({
  data,
  projectId,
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
  live,
}: DraftComposerOptions) {
  const stageDraft = draft && (draft.surfaceKey === stageKey || draft.liveOff) ? draft : null;
  const place = (point: PinPoint, onLive?: CommentLive) => {
    if (locked) return;
    // A kept draft (W54) never blocks a pin: placed here, it's a draft here, its words kept.
    if (stageDraft?.body.trim() && !stageDraft.liveOff) {
      composerRef.current?.focus();
      return;
    }
    setSelectedId(null);
    setOpenId(null);
    setDraft({
      ...point,
      body: draft?.body ?? "",
      ...(draft?.priority ? { priority: draft.priority } : {}),
      // Moving the draft pin keeps its "Team only"; a new draft starts with it off (D15).
      ...(draft?.teamOnly ? { teamOnly: true } : {}),
      // And the people its words mention, with the words.
      ...(draft?.mentionPicks ? { mentionPicks: draft.mentionPicks } : {}),
      surfaceKey: onLive ? liveKey(onLive.route) : stageKey,
      snapshotId: surface.kind === "snapshot" ? (surface.snapshot?.id ?? null) : null,
      pageId: surface.kind === "page" ? surface.page.id : null,
      ...(onLive ? { live: onLive } : {}),
      commentId: newId(),
      sending: false,
      error: null,
      crop: null,
    });
  };

  // Only while the live site is on the stage: a pin placed there is where it's placed.
  const { capture } = useLiveComment({
    frame: live?.tracking.frame ?? null,
    commenting: live?.commenting === true && surface.kind === "live",
    breakpoint: live?.breakpoint ?? "desktop",
    route: surface.kind === "live" ? surface.route : null,
    placingAgain: surface.kind === "live" ? (live?.placingAgain ?? null) : null,
    onPlaced: (placed) => {
      if (surface.kind === "live") {
        place({ x: placed.anchor.viewportXPct, y: placed.anchor.viewportYPct }, placed);
      }
    },
  });

  /**
   * The live frame's viewport, with the draft's pin where it is now (it follows its element),
   * else where it was placed. Null with no frame to capture.
   */
  const readLiveFrame = (target: Draft) => {
    const viewport = live?.tracking.frameViewport();
    if (!live || !viewport || viewport.width <= 0 || viewport.height <= 0) return null;
    const pin = live.tracking.pointOf(target.commentId) ?? { x: target.x, y: target.y };
    return { viewport, pin };
  };

  /** Reads what's on screen now; null when the stage's image isn't there to read. */
  const cropFor = (point: PinPoint): PendingCrop | null => {
    const image = imageRef.current;
    const area = canvasAreaRef.current;
    if (!image || !area) return null;
    const plan = planCommentCrop(image, area, point);
    if (!plan) return null;
    // Crops are cut in image px; the stored rect is in page px (they differ on a scaled-down snapshot).
    const scale = surface.kind === "snapshot" ? (surface.snapshot?.scale ?? 1) : 1;
    return { blob: renderCrop(image, plan), rect: toPagePx(plan.rect, scale) };
  };

  /**
   * Posts the draft, its screenshot first (`sendDraft`). The composer stays
   * open with its text until the comment is saved; a failure shows inline with
   * Retry, and the pin is marked unsent.
   */
  const submitDraft = async (body: string, author: string) => {
    // A draft kept to copy (W54) can't be sent: only its text can be copied.
    if (!draft || draft.sending || draft.liveOff) return;
    // Nor can a live draft without its place on the site: it would post with no pin.
    if (isLiveKey(draft.surfaceKey) && !draft.live) return;
    if (author.trim() !== data.authorName) backend.setAuthorName(author);
    const { commentId, x, y, snapshotId, pageId, priority, surfaceKey: draftSurface } = draft;
    const onLive = draft.live;
    // Only the team's composer has the switch, so only its drafts can be team only.
    const teamOnly = owner && draft.teamOnly === true;
    // And the picker: the people picked whose "@Name" is still in the words (D22).
    const mentions = owner ? mentionsToSend(body, draft.mentionPicks ?? []) : undefined;
    const update = (change: Partial<Draft>) =>
      setDraft((current) =>
        current?.commentId === commentId ? { ...current, ...change } : current,
      );
    setDraft({ ...draft, body, sending: "posting", error: null });
    const liveTries = onLive ? liveCropTries({ capture, read: () => readLiveFrame(draft) }) : null;
    const takeCrop =
      surface.kind === "frame"
        ? null
        : onSurface(
            () => (liveTries ? liveTries.take() : cropFor({ x, y })),
            () => stageKeyRef.current === draftSurface,
          );
    // The browser as it is when Post is pressed; read while the screenshot is prepared.
    const browser = captureClientInfo();
    const { result, crop } = await sendDraft({
      crop: draft.crop,
      takeCrop,
      ...(liveTries ? { cropLimits: liveTries.limits } : {}),
      onCropRetry: () => update({ sending: "screenshot" }),
      post: async (ready) => {
        if (!ready) liveTries?.logFailure();
        update({ sending: "posting" });
        const clientInfo = await browser;
        return backend.addComment(
          {
            id: commentId,
            projectId,
            x,
            y,
            body,
            author,
            ...(snapshotId ? { snapshotId } : {}),
            ...(pageId ? { pageId } : {}),
            ...(onLive ? { live: onLive } : {}),
            ...(priority ? { priority } : {}),
            ...(clientInfo ? { clientInfo } : {}),
            ...(teamOnly ? { teamOnly } : {}),
            ...(mentions ? { mentions } : {}),
          },
          ready,
        );
      },
    });
    if (!result.ok && "liveOff" in result) {
      // Said once, as a toast (W20); the composer keeps the text with a note and Copy text (W54).
      toast({ tone: "error", message: result.error });
      const note = owner ? LIVE_COMMENT_COPY.keptNote : LIVE_COMMENT_COPY.keptNoteGuest;
      update({ sending: false, error: note, liveOff: true, crop });
      return;
    }
    if (!result.ok) {
      update({ sending: false, error: result.error, crop });
      return;
    }
    setDraft((current) => (current?.commentId === commentId ? null : current));
    setTab("active");
    // The new comment is selected, so a filter that would hide it shows every priority (and
    // everyone's comments, and every reaction) again, and a search that wouldn't find it is cleared.
    if (!showsPriority(priority, priorityFilter)) setFilter("all");
    if (peopleFilter !== "everyone") setPeople("everyone");
    if (reactionFilter !== "any") setReaction("any");
    if (search.needle && !matchComment({ body, author }, [], search.needle)) search.setQuery("");
    setSelectedId(result.value.id);
    returnFocusToCanvas();
    // Posted without its screenshot (every try failed): said here, since the card's mark may be
    // out of sight (a phone's closed comments sheet) and the composer that was busy is gone. On a
    // review link, its answer says so; for the owner, it's when one was wanted and none rendered.
    const withoutScreenshot = owner
      ? takeCrop !== null && crop === null
      : result.value.screenshotPending === true;
    if (withoutScreenshot) toast({ message: POSTED_WITHOUT_SCREENSHOT });
  };

  const layer = {
    onPlace: place,
    onDraftChange: (body: string) =>
      setDraft((current) => (current ? { ...current, body } : current)),
    onDraftAuthorChange: (author: string) =>
      setDraft((current) => (current ? { ...current, author } : current)),
    onDraftPriorityChange: (priority: CommentPriority | undefined) =>
      setDraft((current) => {
        if (!current) return current;
        const { priority: _previous, ...rest } = current;
        return priority ? { ...rest, priority } : rest;
      }),
    onDraftTeamOnlyChange: owner
      ? (teamOnly: boolean) =>
          setDraft((current) => {
            if (!current) return current;
            const { teamOnly: _previous, ...rest } = current;
            return teamOnly ? { ...rest, teamOnly } : rest;
          })
      : undefined,
    onDraftMentionPicksChange: owner
      ? (mentionPicks: MentionPick[]) =>
          setDraft((current) => (current ? { ...current, mentionPicks } : current))
      : undefined,
    onDraftSubmit: (body: string, author: string) => void submitDraft(body, author),
    onDraftCancel: () => {
      // A draft being posted can't be cancelled: it would still arrive.
      if (draft?.sending) return;
      setDraft(null);
      returnFocusToCanvas();
    },
  };

  const { onPlace: _onPlace, ...composer } = layer;
  /**
   * The composer of a draft kept to copy (W54), off the stage: it stays
   * mounted, focus and all, as the stage changes from the live site to the snapshot under it.
   */
  const kept: DraftComposerProps = {
    ...composer,
    draft: stageDraft?.liveOff ? stageDraft : null,
    floating: true,
    authorName: data.authorName,
    composerRef,
  };

  return { stageDraft, layer, kept };
}
