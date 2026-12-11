"use client";

import { useEffect, useState } from "react";
import {
  latestSquiggyEvent,
  onSquiggy,
  type SquiggyEvent,
  type SquiggyEventRecord,
} from "./events";
import { activeReaction } from "./mood-engine";
import { reactionSpeech } from "./speech";

type ReactionsArrived = Extract<SquiggyEvent, { type: "reactions-arrived" }>;

/**
 * The `reactions-arrived` event Squiggy is still reacting to at `now`, for an Overview mounted
 * within its moment; null otherwise, so nothing carries over from an earlier visit.
 */
export function arrivalUnderWay(
  latest: SquiggyEventRecord | null,
  now: number,
): ReactionsArrived | null {
  const event = activeReaction(latest, now)?.event;
  return event?.type === "reactions-arrived" ? event : null;
}

/**
 * The arrival to keep holding after `event`: a new arrival replaces it, and any other event with
 * a line of its own takes its place; one without (the viewer's own reaction) leaves it.
 */
export function heldAfter(
  held: ReactionsArrived | null,
  event: SquiggyEvent,
): ReactionsArrived | null {
  if (event.type === "reactions-arrived") return event;
  return reactionSpeech(event) === null ? held : null;
}

/**
 * Others' new reactions, held for the rest of this Overview visit (U19, WCAG 2.2.1): their line
 * is a link, so it stays put for keyboard, screen reader and pointer users after Squiggy's
 * `REACTION_MS` beat. Leaving the Overview unmounts its hero, which lets it go.
 */
export function useHeldArrival(): ReactionsArrived | null {
  const [held, setHeld] = useState(() => arrivalUnderWay(latestSquiggyEvent(), Date.now()));
  useEffect(() => onSquiggy(({ event }) => setHeld((current) => heldAfter(current, event))), []);
  return held;
}
