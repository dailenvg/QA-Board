import type { RefObject } from "react";
import { captureClientInfo } from "@/lib/client-info/capture";
import { toPagePx } from "@/lib/crop/geometry";
import { planCommentCrop } from "@/lib/crop/plan-comment-crop";
import { onSurface } from "@/lib/crop/prepare-crop";
import { renderCrop } from "@/lib/crop/render-crop";
import { newId } from "@/lib/store/id";
import type { CommentPriority, SquintData } from "@/lib/store/types";
import type { ViewerBackend, PendingCrop } from "@/lib/viewer-backend/backend";
import type { ToastInput } from "../ui/ToastProvider";
import { matchComment } from "./comment-search";
import { mentionsToSend, type MentionPick } from "./mention-picks";
import type { PeopleFilter } from "./people-view";
import { showsPriority, type CommentView } from "./priority-view";
import type { ReactionFilter } from "./reaction-view";
import { sendDraft } from "./send-draft";
import type { CommentTab, Draft, PinPoint } from "./types";
import type { useCommentSearch } from "./use-comment-search";
import type { useViewerSurface } from "./use-viewer-surface";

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
  /** The draft when its pin is on the stage now, else null. */
  stageDraft: Draft | null;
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
}

/**
 * The draft pin's life on the stage: placing it, the composer's edits, cancelling it, and
 * posting it with its screenshot. `layer` is the canvas layer's draft props, passed on as they
 * are. It holds no state of its own: the draft belongs to `useViewerDraft`.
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
}: DraftComposerOptions) {
  const place = (point: PinPoint) => {
    if (locked) return;
    if (stageDraft?.body.trim()) {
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
      surfaceKey: stageKey,
      snapshotId: surface.kind === "snapshot" ? (surface.snapshot?.id ?? null) : null,
      pageId: surface.kind === "page" ? surface.page.id : null,
      commentId: newId(),
      sending: false,
      error: null,
      crop: null,
    });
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
    if (!draft || draft.sending) return;
    if (author.trim() !== data.authorName) backend.setAuthorName(author);
    const { commentId, x, y, snapshotId, pageId, priority, surfaceKey: draftSurface } = draft;
    // Only the team's composer has the switch, so only its drafts can be team only.
    const teamOnly = owner && draft.teamOnly === true;
    // And the picker: the people picked whose "@Name" is still in the words (D22).
    const mentions = owner ? mentionsToSend(body, draft.mentionPicks ?? []) : undefined;
    const update = (change: Partial<Draft>) =>
      setDraft((current) =>
        current?.commentId === commentId ? { ...current, ...change } : current,
      );
    setDraft({ ...draft, body, sending: "posting", error: null });
    const takeCrop =
      surface.kind === "frame"
        ? null
        : onSurface(
            () => cropFor({ x, y }),
            () => stageKeyRef.current === draftSurface,
          );
    // The browser as it is when Post is pressed; read while the screenshot is prepared.
    const browser = captureClientInfo();
    const { result, crop } = await sendDraft({
      crop: draft.crop,
      takeCrop,
      onCropRetry: () => update({ sending: "screenshot" }),
      post: async (ready) => {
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
            ...(priority ? { priority } : {}),
            ...(clientInfo ? { clientInfo } : {}),
            ...(teamOnly ? { teamOnly } : {}),
            ...(mentions ? { mentions } : {}),
          },
          ready,
        );
      },
    });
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

  return layer;
}
