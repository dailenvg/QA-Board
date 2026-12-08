import { useMemo, useState } from "react";
import { canReactOn } from "@/lib/reactions/can-react";
import { REACTION_ERROR, REACTION_RETRY } from "@/lib/reactions/reaction-errors";
import type { ReactionId, ReactionSummary } from "@/lib/reactions/reaction-set";
import type { ReactionTarget } from "@/lib/store/actions";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import type { ToastInput } from "../ui/ToastProvider";
import type { ReactionActionsValue } from "./reaction-context";
import { reactionNote, type ReactionSubject } from "./reaction-copy";

interface ReactionActionsOptions {
  backend: Pick<ViewerBackend, "setReaction" | "canReact" | "role">;
  toast: (toast: ToastInput) => void;
  /** Says a pick, or a chip's removal, in the viewer's live region (W9). */
  announce: (note: string) => void;
}

/** Per (target, reaction): how many toggles so far, and the open failure toast's dismissal. */
interface ReactionMemory {
  generations: Map<string, number>;
  toasts: Map<string, AbortController>;
}

export const newReactionMemory = (): ReactionMemory => ({
  generations: new Map(),
  toasts: new Map(),
});

const memoryKey = (target: ReactionTarget, reaction: ReactionId) =>
  `${target.commentId}/${target.replyId ?? ""}/${reaction}`;

/**
 * How a toggle is asked for: a pick; a chip, whose `aria-pressed` says it; the chip that goes
 * with it (`last-chip`: yours was its only reaction), which takes that state away; or a Retry.
 */
export type ReactionVia = "chip" | "last-chip" | "pick" | "retry";

/** A chip's toggle: `last-chip` when it takes back yours and no one else's is left. */
export function chipVia({ mine, count }: Pick<ReactionSummary, "mine" | "count">): ReactionVia {
  return mine && count <= 1 ? "last-chip" : "chip";
}

/** Whether the live region says a toggle (W9, U12): a pick, or a chip toggle that removes the chip. */
const saysToggle = (via: ReactionVia) => via === "pick" || via === "last-chip";

/**
 * Toggling a reaction (U12, U13): at once, never waiting, then the server's answer. A toggle
 * that didn't stick is rolled back with one error toast; only a network failure offers Retry,
 * which sends what was intended (not a flip) and does nothing once that reaction was toggled
 * again. A newer toggle of the same reaction also takes its toast away, and a failure it
 * overtook says nothing: the newer one owns the outcome.
 */
export function reactionActions(
  { backend, toast, announce }: ReactionActionsOptions,
  memory: ReactionMemory,
) {
  function set(
    target: ReactionTarget,
    reaction: ReactionId,
    on: boolean,
    subject: ReactionSubject,
    via: ReactionVia,
  ): void {
    const key = memoryKey(target, reaction);
    const generation = (memory.generations.get(key) ?? 0) + 1;
    memory.generations.set(key, generation);
    memory.toasts.get(key)?.abort();
    memory.toasts.delete(key);
    if (saysToggle(via)) announce(reactionNote(reaction, on, subject));
    void backend.setReaction(target, reaction, on).then((result) => {
      if (result.ok || memory.generations.get(key) !== generation) return;
      const network = result.error === REACTION_ERROR.network(on);
      const dismissal = new AbortController();
      memory.toasts.set(key, dismissal);
      // Once it's gone (timed out, replaced, taken away, or its Retry used), unless a newer one
      // for the same reaction already took its place.
      const forget = () => {
        if (memory.toasts.get(key) === dismissal) memory.toasts.delete(key);
      };
      toast({
        tone: "error",
        message: network ? REACTION_ERROR.network(on) : REACTION_ERROR.unavailable,
        signal: dismissal.signal,
        onDismiss: forget,
        ...(network
          ? {
              action: {
                label: REACTION_RETRY,
                onAction: () => {
                  forget();
                  if (memory.generations.get(key) !== generation) return;
                  set(target, reaction, on, subject, "retry");
                },
              },
            }
          : {}),
      });
    });
  }
  return { set };
}

/**
 * What the viewer's reaction bars read (`ReactionContext`): who's looking, `canReactOn`, and
 * `reactionActions`, its memory kept for the viewer's lifetime. The same value until the backend,
 * toast or announce changes, so the bars don't all render again with every viewer render.
 */
export function useReactionActions({
  backend,
  toast,
  announce,
}: ReactionActionsOptions): ReactionActionsValue {
  const [memory] = useState(newReactionMemory);
  return useMemo(
    () => ({
      audience: backend.role === "owner" ? "team" : "client",
      canReactOn: (comment) => canReactOn(backend, comment),
      ...reactionActions({ backend, toast, announce }, memory),
    }),
    [backend, toast, announce, memory],
  );
}
