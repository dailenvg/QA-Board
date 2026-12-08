import type { Comment } from "../store/types";
import type { ViewerBackend } from "../viewer-backend/backend";

/**
 * Whether the viewer may change reactions on `comment`, and on its replies (§4.4): the team on
 * any comment, resolved ones included (D14); a guest only while the link takes reactions and the
 * comment is active (D15). Every reaction bar asks this, never `canReact` alone.
 */
export function canReactOn(
  backend: Pick<ViewerBackend, "canReact" | "role">,
  comment: Pick<Comment, "status">,
): boolean {
  return backend.canReact && (backend.role === "owner" || comment.status === "active");
}
