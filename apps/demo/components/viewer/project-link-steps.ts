import { ownerApi } from "@/lib/share-client/api";
import { toShareState } from "@/lib/share-client/share-state";
import { reviewDeadline } from "@/lib/share/review-window";
import { shareProject } from "@/lib/store/actions";
import type { Project } from "@/lib/store/types";
import type { MakeLinkSteps } from "./make-share-link";

/**
 * How `project` becomes a new review link that clients can comment on for `hours` (null: no
 * limit), as `makeShareLink` takes the steps: the project Share dialog's, and a folder link's
 * linking for each project that needs one (4b-4 §5.3).
 */
export function projectLinkSteps(
  project: Project,
  hours: number | null,
): Omit<MakeLinkSteps, "unshare"> {
  return {
    // Just the project: the sync that follows sends everything else in batches.
    create: () =>
      ownerApi.create({
        project: toShareState(project, [], [], []).project,
        snapshots: [],
        comments: [],
        replies: [],
      }),
    // The server's creation time: the review window counts from it, whatever this clock says.
    attach: ({ shareId, token, ownerKey, createdAt }) =>
      shareProject(project.id, {
        id: shareId,
        token,
        ownerKey,
        createdAt,
        cursor: 0,
        reviewWindowHours: hours,
        reviewEndsAt: reviewDeadline(createdAt, hours),
      }),
    discard: ({ shareId, ownerKey }) => ownerApi.revoke({ id: shareId, ownerKey }),
  };
}
