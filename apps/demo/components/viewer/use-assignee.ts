import type { Comment } from "@/lib/store/types";
import type { Person } from "@/lib/workspace/types";
import type { AssignItems } from "./CommentMoreMenu";
import { useMentionPeople } from "./use-mention-people";

/** A comment's assignee as the team's viewer shows it, and the viewer's own key. */
export interface AssigneeView {
  /** Who it's assigned to, among the workspace's people; null for nobody, or someone not listed. */
  person: Person | null;
  /** The viewer's person key, for "Assign to me"; null outside the team's viewer (no assigning). */
  you: string | null;
}

/**
 * Who a comment's `assignee` key is, in the team's viewer: the workspace's people name them. On a
 * review link or outside a workspace there are no people, so nothing is assigned or assignable.
 */
export function useAssignee(assignee: string | undefined): AssigneeView {
  const people = useMentionPeople();
  return {
    person: (assignee && people?.find((entry) => entry.key === assignee)) || null,
    you: people?.find((entry) => entry.you)?.key ?? null,
  };
}

/**
 * The card's or popover's assign items (U18), for a member in a workspace (`you`); none for a
 * guest or outside a workspace.
 */
export function assignItemsOf(
  comment: Comment,
  you: string | null,
  onAssignToMe: ((comment: Comment, you: string) => void) | undefined,
  onAssign: ((comment: Comment) => void) | undefined,
): AssignItems | undefined {
  if (!you || !onAssignToMe || !onAssign) return undefined;
  return {
    assigned: comment.assignee !== undefined,
    toYou: comment.assignee === you,
    onAssignToMe: () => onAssignToMe(comment, you),
    onAssign: () => onAssign(comment),
  };
}
