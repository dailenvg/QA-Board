import type { Person } from "@/lib/workspace/types";
import { mentionSpans } from "./mention-spans";

/** A member picked from the mention picker, and the name it inserted ("@{name} "). */
export interface MentionPick {
  key: string;
  name: string;
}

/**
 * The keys of the picks whose "@Name" is still in the words, each once, in pick order (D22): a
 * pick whose text was deleted or changed no longer mentions anyone.
 */
export function pickedMentions(body: string, picks: readonly MentionPick[]): string[] {
  const keys = picks.filter((pick) => mentionSpans(body, pick.name).length > 0).map((p) => p.key);
  return [...new Set(keys)];
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((key) => set.has(key));
}

/**
 * What a write sends as `mentions` (§4.2): the picks still in the words, when they differ from
 * the set it `loaded` (an edit; a new comment or reply loaded none); undefined when they don't,
 * so the server keeps its set and takes no members lock.
 */
export function mentionsToSend(
  body: string,
  picks: readonly MentionPick[],
  loaded: readonly string[] = [],
): string[] | undefined {
  const keys = pickedMentions(body, picks);
  return sameSet(keys, loaded) ? undefined : keys;
}

/**
 * The picks an editor starts from: who the words mention now (`mentions`), by their current
 * name, so they stay mentioned while their "@Name" stays. Someone renamed or removed since isn't
 * among them.
 */
export function picksFor(
  mentions: readonly string[] | undefined,
  people: readonly Person[] | null,
): MentionPick[] {
  if (!mentions?.length || !people) return [];
  return people.flatMap((person) =>
    person.name && mentions.includes(person.key) ? [{ key: person.key, name: person.name }] : [],
  );
}
