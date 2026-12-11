"use client";

import { motion } from "motion/react";
import { Fragment } from "react";
import { displayActors, markedActor } from "@/lib/reactions/aggregate";
import {
  REACTION_IDS,
  REACTION_LABEL,
  type ReactionActor,
  type Reactions,
} from "@/lib/reactions/reaction-set";
import { useExpandVariants } from "@/lib/motion";
import { SquiggySticker } from "../brand/mascot/SquiggySticker";
import { WHO_REACTED, type ReactionMarker } from "./reaction-copy";
import { ReactorMarkChip } from "./ReactorMarkChip";

interface WhoReactedListProps {
  id: string;
  reactions: Reactions;
  marker: ReactionMarker;
}

/** What goes between names: ", " and " and " before the last, as W3 says them. */
function separator(index: number, count: number): string {
  if (index === 0) return "";
  return index === count - 1 ? " and " : ", ";
}

function Names({ actors, marker }: { actors: readonly ReactionActor[]; marker: ReactionMarker }) {
  return actors.map((actor, index) => (
    <Fragment key={actor.key ?? `${actor.name}-${index}`}>
      {separator(index, actors.length)}
      {actor.you ? "You" : actor.name}
      {markedActor(actor, marker.audience) ? <ReactorMarkChip marker={marker} /> : null}
    </Fragment>
  ));
}

/**
 * The names behind each reaction (W21, U14): a row per reaction in set order, with its 20px
 * sticker, its label and every name, the viewer first as "You" and the rest oldest first, wrapping.
 * Opens and shuts in height and opacity (a fade under reduced motion).
 */
export function WhoReactedList({ id, reactions, marker }: WhoReactedListProps) {
  const variants = useExpandVariants();
  return (
    <motion.ul
      id={id}
      aria-label={WHO_REACTED}
      data-testid="who-reacted-list"
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="flex flex-col gap-2 pt-3"
    >
      {REACTION_IDS.map((reaction) => {
        const summary = reactions[reaction];
        if (!summary) return null;
        return (
          <li
            key={reaction}
            data-testid="who-reacted-row"
            data-reaction={reaction}
            className="flex items-start gap-2 text-label"
          >
            <span aria-hidden="true" className="mt-0.5 flex shrink-0">
              <SquiggySticker reaction={reaction} size={20} />
            </span>
            <p className="min-w-0 wrap-break-word text-ink-2">
              <span className="font-semibold text-ink">{REACTION_LABEL[reaction]}</span>
              <span className="sr-only">:</span>{" "}
              <Names actors={displayActors(summary)} marker={marker} />
            </p>
          </li>
        );
      })}
    </motion.ul>
  );
}
