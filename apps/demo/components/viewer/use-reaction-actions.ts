import { useEffect, useMemo, useRef, useState } from "react";
import { canReactOn } from "@/lib/reactions/can-react";
import { REACTION_RETRY, reactionToast } from "@/lib/reactions/reaction-errors";
import { reactionKey } from "@/lib/reactions/reaction-key";
import type { ReactionId, ReactionSummary } from "@/lib/reactions/reaction-set";
import type { ReactionTarget } from "@/lib/store/actions";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import type { ToastInput } from "../ui/ToastProvider";
import type { ReactionActionsValue } from "./reaction-context";
import { reactionNote, type ReactionSubject } from "./reaction-copy";
import type { CommentFrom } from "./types";

interface ReactionActionsOptions {
  backend: Pick<ViewerBackend, "setReaction" | "canReact" | "role">;
  toast: (toast: ToastInput) => void;
  /** Says a pick, or a chip's removal, in the viewer's live region (W9). */
  announce: (note: string) => void;
}

/**
 * Called as a toggle starts, before the store changes, with where it came from: so a filter the
 * toggle is about to make hide the comment can move focus on (`leaveList`, D22).
 */
export type OnToggle = (
  target: ReactionTarget,
  reaction: ReactionId,
  on: boolean,
  from: CommentFrom,
) => void;

/** An open failure toast: how to take it away, and whether it offers Retry. */
interface OpenToast {
  dismissal: AbortController;
  retry: boolean;
}

/** Per (target, reaction): how many toggles so far, and the open failure toast. */
interface ReactionMemory {
  generations: Map<string, number>;
  toasts: Map<string, OpenToast>;
}

export const newReactionMemory = (): ReactionMemory => ({
  generations: new Map(),
  toasts: new Map(),
});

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
 * that didn't stick is rolled back with one error toast (none for a guest's link asking for its
 * password again, W20), worded by the refusal; only a network failure offers Retry,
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
    const key = reactionKey(target, reaction);
    const generation = (memory.generations.get(key) ?? 0) + 1;
    memory.generations.set(key, generation);
    memory.toasts.get(key)?.dismissal.abort();
    memory.toasts.delete(key);
    if (saysToggle(via)) announce(reactionNote(reaction, on, subject));
    void backend.setReaction(target, reaction, on).then((result) => {
      if (result.ok || memory.generations.get(key) !== generation) return;
      const said = reactionToast(result.error, on);
      if (!said) return;
      const open: OpenToast = { dismissal: new AbortController(), retry: said.retry };
      memory.toasts.set(key, open);
      // Once it's gone (timed out, replaced, taken away, or its Retry used), unless a newer one
      // for the same reaction already took its place.
      const forget = () => {
        if (memory.toasts.get(key) === open) memory.toasts.delete(key);
      };
      toast({
        tone: "error",
        message: said.message,
        signal: open.dismissal.signal,
        onDismiss: forget,
        ...(said.retry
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
 * Takes away every toast that offers Retry, once the viewer can't react here any more (the link
 * closed): a Retry then has nothing to send. The others, the closure's own words among them, stay.
 */
export function dismissRetries(memory: ReactionMemory): void {
  for (const [key, open] of memory.toasts) {
    if (!open.retry) continue;
    open.dismissal.abort();
    memory.toasts.delete(key);
  }
}

/**
 * What the viewer's reaction bars read (`ReactionContext`): who's looking, `canReactOn`, and
 * `reactionActions`, its memory kept for the viewer's lifetime, and `openNames`. The same value
 * until the backend, toast or announce changes, so the bars don't all render again with every viewer render.
 */
export function useReactionActions({
  backend,
  toast,
  announce,
  onToggle,
  openNames,
}: ReactionActionsOptions &
  Pick<ReactionActionsValue, "openNames"> & { onToggle?: OnToggle }): ReactionActionsValue {
  const [memory] = useState(newReactionMemory);
  // The latest callbacks, so ones new every render don't make every bar render again.
  const onToggleRef = useRef(onToggle);
  const openNamesRef = useRef(openNames);
  useEffect(() => {
    onToggleRef.current = onToggle;
    openNamesRef.current = openNames;
  });
  useEffect(() => {
    if (!backend.canReact) dismissRetries(memory);
  }, [backend.canReact, memory]);
  const namesOpenable = openNames !== undefined;
  const actions = useMemo(
    () => reactionActions({ backend, toast, announce }, memory),
    [backend, toast, announce, memory],
  );
  return useMemo(
    () => ({
      audience: backend.role === "owner" ? "team" : "client",
      canReactOn: (comment) => canReactOn(backend, comment),
      openNames: namesOpenable ? (commentId) => openNamesRef.current?.(commentId) : undefined,
      set: (target, reaction, on, subject, via, from = "card") => {
        onToggleRef.current?.(target, reaction, on, from);
        actions.set(target, reaction, on, subject, via);
      },
    }),
    [backend, actions, namesOpenable],
  );
}
