"use client";

import { useEffect, useMemo } from "react";
import type { SquintData } from "../store/types";
import { useWorkspaceStorage } from "../workspace-client/use-workspace-storage";
import { useWorkspaceIdentity } from "../workspace-client/workspace-identity";
import { emitSquiggy, latestSquiggyEvent } from "./events";
import { activeReaction, storageFull, storageStrain } from "./mood-engine";
import { newestAt, othersReactions, reactionSighting } from "./seen-reactions";

/** Whether Squiggy is greeting a client's sign-off right now: it outranks reactions (U19). */
function greetingSignOff(): boolean {
  return activeReaction(latestSquiggyEvent(), Date.now())?.event.type === "review-signed-off";
}

/**
 * Squiggy's line for others' new comment reactions on the Overview (D28, P3), the first time
 * this browser sees them: one line, for the comment or reply with the most. `data` is the
 * workspace while the Overview shows, else null. Call it after `useSignOffSighting`, so a
 * sign-off seen in the same render goes first and these wait for the next visit. While storage
 * is full they wait too (its warning outranks them, D1), until it isn't.
 */
export function useReactionSighting(data: SquintData | null): void {
  const workspaceId = useWorkspaceIdentity()?.id ?? null;
  const reactions = useMemo(() => (data ? othersReactions(data) : []), [data]);
  const newest = newestAt(reactions);
  const showing = data !== null;
  const full = storageFull(storageStrain(useWorkspaceStorage()));
  useEffect(() => {
    if (!workspaceId || !showing) return;
    const sighted = reactionSighting(workspaceId, reactions, full || greetingSignOff());
    if (sighted) emitSquiggy(sighted);
    // Only a newer reaction, coming back to the Overview, or storage freed up matters: not every
    // change to the data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, showing, newest, full]);
}
