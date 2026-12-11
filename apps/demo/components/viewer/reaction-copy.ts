import { displayActors, markedActor, type ReactionAudience } from "@/lib/reactions/aggregate";
import {
  REACTION_IDS,
  REACTION_LABEL,
  type ReactionId,
  type Reactions,
  type ReactionSummary,
} from "@/lib/reactions/reaction-set";

/**
 * The words of comment reactions in the viewer (§7.7): the bar, its chips, Add, the picker and
 * the live-region note. The toasts are `REACTION_ERROR` (lib/reactions/reaction-errors.ts).
 */

/** W2: the bar's accessible name, interactive or read-only. */
export const REACTIONS_LABEL = "Reactions";

/** W6: the Add button's name and title. */
export const ADD_REACTION = "Add reaction";

/** W21: the disclosure button's name, and its list's. The same collapsed and expanded. */
export const WHO_REACTED = "Who reacted";

/** How many names a chip's name and title list before "and N others" / "+N" (U14). */
const NAMED = 5;

/** What the reactions are on, as W7 and W9 name it. */
export type ReactionSubject =
  { kind: "comment"; number: string } | { kind: "reply"; author: string };

/** How names are marked, per audience (W33): the team's company, null without one. */
export interface ReactionMarker {
  audience: ReactionAudience;
  teamCompany: string | null;
}

/** W5: a chip's count, capped at 99+. */
export function countText(count: number): string {
  return count > 99 ? "99+" : String(count);
}

/** W33: the words after a marked name: "Client", "{Company} team" or "Team". */
export function markerWords({ audience, teamCompany }: ReactionMarker): string {
  if (audience === "team") return "Client";
  return teamCompany ? `${teamCompany} team` : "Team";
}

/** W33: the marker chip's word in Who reacted: "Client", the company, or "Team". */
export function markerChipWord({ audience, teamCompany }: ReactionMarker): string {
  if (audience === "team") return "Client";
  return teamCompany ?? "Team";
}

/** Up to five names, the viewer first as "you" (or "You"), each marked actor with its suffix. */
function shownNames(summary: ReactionSummary, marker: ReactionMarker, you: string): string[] {
  return displayActors(summary)
    .slice(0, NAMED)
    .map((actor) => {
      if (actor.you) return you;
      return markedActor(actor, marker.audience)
        ? `${actor.name} (${markerWords(marker)})`
        : actor.name;
    });
}

/** "a", "a and b", "a, b and c": no Oxford comma (email-copy's `listJoin`). */
function listJoin(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * W3: a chip's accessible name, and a read-only chip's sr-only text: "Love it, 3, from you, Ana
 * and Guest 2 (Client)"; past five names, "… and 2 others".
 */
export function chipName(id: ReactionId, summary: ReactionSummary, marker: ReactionMarker): string {
  const names = shownNames(summary, marker, "you");
  const rest = summary.actors.length - names.length;
  const list = rest > 0 ? [...names, `${rest} ${rest === 1 ? "other" : "others"}`] : names;
  return `${REACTION_LABEL[id]}, ${countText(summary.count)}, from ${listJoin(list)}`;
}

/** W4: a chip's title: "Love it: You, Ana, Guest 2 (Client)"; past five names, " +2". */
export function chipTitle(
  id: ReactionId,
  summary: ReactionSummary,
  marker: ReactionMarker,
): string {
  const names = shownNames(summary, marker, "You");
  const rest = summary.actors.length - names.length;
  return `${REACTION_LABEL[id]}: ${names.join(", ")}${rest > 0 ? ` +${rest}` : ""}`;
}

/** W7: the picker menu's name: "React to comment 3", "React to the reply by Ben". */
export function pickerName(subject: ReactionSubject): string {
  return subject.kind === "comment"
    ? `React to comment ${subject.number}`
    : `React to the reply by ${subject.author}`;
}

/** W9: the live region's line after a toggle: "Love it added to comment 3." */
export function reactionNote(id: ReactionId, on: boolean, subject: ReactionSubject): string {
  const where =
    subject.kind === "comment" ? `comment ${subject.number}` : `the reply by ${subject.author}`;
  return `${REACTION_LABEL[id]} ${on ? "added to" : "removed from"} ${where}.`;
}

/**
 * W27: what a pin's accessible name gains while its comment has reactions, in set order with
 * exact counts and no "×" (screen readers say "times"): ", reactions: Love it 3, Hmm 1".
 * Empty for none.
 */
export function pinReactionsNote(reactions: Reactions | undefined): string {
  const said = REACTION_IDS.flatMap((id) => {
    const count = reactions?.[id]?.count ?? 0;
    return count > 0 ? [`${REACTION_LABEL[id]} ${count}`] : [];
  });
  return said.length ? `, reactions: ${said.join(", ")}` : "";
}
