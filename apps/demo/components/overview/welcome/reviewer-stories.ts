import { RESOLVED_GREEN, paletteEntry } from "@/lib/brand-palette";
import { REVIEW_WINDOW_LABELS, windowChoice } from "@/lib/share/review-window";
import { openUntil } from "../../viewer/review-window-summary";
import { OpenLinkStory } from "./OpenLinkStory";
import { PinStory } from "./PinStory";
import { ResolveStory } from "./ResolveStory";
import { reviewResolveScene } from "./ReviewResolveStory";
import type { StoryDefinition } from "./story-scene";
import { OPEN_LINK_BEATS, PIN_BEATS, RESOLVE_BEATS, STORY_COMMENTER } from "./story-script";

/**
 * Where a link's review stands, beyond its window: where an Extend moved its
 * end (`extendedUntil`, epoch ms), and whether the team has paused comments.
 */
export interface ReviewerReviewState {
  extendedUntil: number | null;
  paused: boolean;
}

const TAKING: ReviewerReviewState = { extendedUntil: null, paused: false };

const PAUSED_BODY = "Comments are paused right now. You can still browse and read every comment.";

/**
 * The last story's words: the link's own window (or the end an Extend set),
 * or none at all; while comments are paused, it says so instead of how the
 * countdown runs.
 */
function sendCopy(
  windowHours: number | null,
  { extendedUntil, paused }: ReviewerReviewState,
): Pick<StoryDefinition, "title" | "body"> {
  if (windowHours === null) {
    return {
      title: "Send feedback when you're ready",
      body: paused
        ? PAUSED_BODY
        : "This link has no deadline. The owner fixes and resolves what you send.",
    };
  }
  if (extendedUntil !== null) {
    return {
      title: `Send feedback until ${openUntil(extendedUntil)}`,
      body: paused ? PAUSED_BODY : "The owner fixes and resolves what you send in time.",
    };
  }
  return {
    title: `Send feedback within ${REVIEW_WINDOW_LABELS[windowChoice(windowHours)]}`,
    body: paused
      ? PAUSED_BODY
      : "The countdown starts when the link is shared. The owner fixes and resolves what you send in time.",
  };
}

/**
 * How a shared link works, for the client reviewing it: open the link, pin a
 * comment, and send feedback before the review window closes (`windowHours`
 * from the link's creation, or until where an Extend moved it; null for a
 * link without one), or that comments are paused. The same rhythm, tints and
 * scenes as the owner's welcome, from the reviewer's side.
 */
export const reviewerStories = (
  windowHours: number | null,
  review: ReviewerReviewState = TAKING,
): readonly StoryDefinition[] => [
  {
    title: "Look around",
    body: "Explore the project in your browser before you comment.",
    tint: paletteEntry("probiotic").hex,
    beats: OPEN_LINK_BEATS,
    Scene: OpenLinkStory,
  },
  {
    title: "Pin a comment",
    body: "Switch to Comment, then click or tap any spot to leave feedback there.",
    tint: STORY_COMMENTER.hex,
    beats: PIN_BEATS,
    Scene: PinStory,
  },
  {
    ...sendCopy(windowHours, review),
    tint: RESOLVED_GREEN.hex,
    pale: true,
    beats: RESOLVE_BEATS,
    // A link without a deadline shows no countdown chip, as the guest's top bar doesn't; any
    // other shows one within its own window.
    Scene: windowHours === null ? ResolveStory : reviewResolveScene(windowHours),
  },
];
