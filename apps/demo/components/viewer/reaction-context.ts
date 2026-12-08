import { createContext, use } from "react";
import type { ReactionAudience } from "@/lib/reactions/aggregate";
import type { ReactionId } from "@/lib/reactions/reaction-set";
import type { ReactionTarget } from "@/lib/store/actions";
import type { Comment } from "@/lib/store/types";
import type { ReactionSubject } from "./reaction-copy";
import type { ReactionVia } from "./use-reaction-actions";

/** What every reaction bar in the viewer reads: who's looking, what they may change, and how. */
export interface ReactionActionsValue {
  /** Whose names get the marker (U22): the team's viewer marks clients, a guest's the team. */
  audience: ReactionAudience;
  /** `canReactOn` for this viewer: a reply's bar asks for its comment. */
  canReactOn: (comment: Pick<Comment, "status">) => boolean;
  /** Toggles a reaction (`useReactionActions`). */
  set: (
    target: ReactionTarget,
    reaction: ReactionId,
    on: boolean,
    subject: ReactionSubject,
    via: ReactionVia,
  ) => void;
}

/** The viewer's reaction toggles; null outside one, where no bar shows. */
export const ReactionContext = createContext<ReactionActionsValue | null>(null);

export function useReactionContext(): ReactionActionsValue | null {
  return use(ReactionContext);
}
