import { PRIORITY_LABEL } from "@/lib/store/priority";
import type { Comment, CommentPriority } from "@/lib/store/types";
import { pinReactionsNote } from "./reaction-copy";

const spoken = (priority: CommentPriority) => PRIORITY_LABEL[priority].toLowerCase();

/**
 * A pin's accessible name: "Comment 3 by Ana", or "Comment T1 by Ana, team only", then
 * ", resolved", ", must fix" and the reactions (W27) as they apply.
 */
export function pinLabel(
  number: string,
  { author, status, priority, teamOnly, reactions }: Comment,
): string {
  const team = teamOnly ? ", team only" : "";
  const resolved = status === "resolved" ? ", resolved" : "";
  const rank = priority ? `, ${spoken(priority)}` : "";
  return `Comment ${number} by ${author}${team}${resolved}${rank}${pinReactionsNote(reactions)}`;
}
