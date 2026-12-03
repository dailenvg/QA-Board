import { foldQuery, matchName, type MatchRange } from "@/lib/store/search";
import type { Person } from "@/lib/workspace/types";

/** The "@word" being typed: where its "@" is, and what follows it up to the caret. */
export interface MentionQuery {
  start: number;
  query: string;
}

/** How far back from the caret an "@" still opens the picker: a long name, and a little more. */
const MAX_QUERY = 40;
/** What may come right before an "@" that starts a mention: a space or an opening mark. */
const OPENS = /[\s([{"'“‘]/u;

/**
 * The "@word" the caret is in (U20): an "@" at the start of the text or after a space or an
 * opening mark, then up to `MAX_QUERY` characters on the same line, not starting with a space.
 * Names have spaces, so the query may too ("@Dana Sm"). Null anywhere else, an email's "@" included.
 */
export function mentionQueryAt(value: string, caret: number): MentionQuery | null {
  const before = value.slice(Math.max(0, caret - MAX_QUERY - 1), caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  const start = caret - before.length + at;
  const query = value.slice(start + 1, caret);
  if (query.includes("\n") || /^\s/u.test(query)) return null;
  const previous = value[start - 1];
  return previous === undefined || OPENS.test(previous) ? { start, query } : null;
}

/**
 * Whether the "@word" is a whole name already, and a space after it: a mention that's done, by a
 * pick or typed out, which the picker leaves alone (else it would offer the same name again).
 */
export function finishedMention(people: readonly Person[], { query }: MentionQuery): boolean {
  if (!/\s$/u.test(query)) return false;
  const name = query.trimEnd();
  return mentionable(people).some((person) => person.name === name);
}

/**
 * An "@word" the picker was closed on (Escape) or filled in (a pick): where its "@" is, and the
 * text after it then (what was typed, or the inserted name).
 */
export interface MentionDismissal {
  start: number;
  word: string;
}

/**
 * Whether a dismissal still holds over `value`: its "@" is still there, and what follows still
 * starts with its word (typing on after Escape keeps the picker shut for that "@word"). Once the
 * "@" is deleted, or the word is cut or changed (a pick undone, the name edited), it's over, so
 * an "@" typed again opens the picker.
 */
export function dismissalHolds(value: string, { start, word }: MentionDismissal): boolean {
  return value[start] === "@" && value.slice(start + 1).startsWith(word);
}

/** The most people the picker lists at once. */
export const PICKER_LIMIT = 6;

/** A member the picker offers, and where the typed part matched their name. */
export interface MentionOption {
  person: Person & { name: string };
  match: MatchRange | null;
}

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** The people who can be mentioned: everyone else with a name (D21). */
export function mentionable(people: readonly Person[]): Array<Person & { name: string }> {
  return people.filter((person): person is Person & { name: string } =>
    Boolean(person.name && !person.you),
  );
}

/**
 * Who the picker lists for `query`: everyone mentionable whose name has the typed part in it,
 * case- and accent-insensitively, names that start with it first, then by name, at most
 * `PICKER_LIMIT`. With nothing typed yet, everyone by name.
 */
export function mentionOptions(people: readonly Person[], query: string): MentionOption[] {
  const needle = foldQuery(query);
  const options = mentionable(people).flatMap((person): MentionOption[] => {
    if (!needle) return [{ person, match: null }];
    const match = matchName(person.name, needle);
    return match ? [{ person, match }] : [];
  });
  options.sort(
    (a, b) =>
      Number((a.match?.start ?? 0) > 0) - Number((b.match?.start ?? 0) > 0) ||
      collator.compare(a.person.name, b.person.name),
  );
  return options.slice(0, PICKER_LIMIT);
}

/** The text with the "@word" at `query` replaced by "@{name} ", and where the caret goes. */
export function insertMention(
  value: string,
  caret: number,
  { start }: MentionQuery,
  name: string,
): { value: string; caret: number } {
  const inserted = `@${name} `;
  return {
    value: `${value.slice(0, start)}${inserted}${value.slice(caret)}`,
    caret: start + inserted.length,
  };
}

/** What the picker reads from a keydown in the field. */
export interface PickerKeyEvent {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
}

/**
 * What a key does while the picker is open (U20): Up and Down move with wrap-around; Enter, or
 * Tab, inserts the active person; Escape closes the picker only. With nobody listed, Enter does
 * nothing (it never posts or saves while the picker is open) and Tab moves on as usual, closing
 * it. Every other key, and any key while an input method composes, is the field's: Home, End,
 * Left and Right move the caret, and the picker closes once it leaves the "@word".
 */
export type PickerKeyAction =
  | { kind: "move"; index: number }
  | { kind: "insert"; index: number }
  | { kind: "close" }
  | { kind: "swallow" }
  | null;

export function pickerKey(
  event: PickerKeyEvent,
  { count, active }: { count: number; active: number },
): PickerKeyAction {
  if (event.isComposing) return null;
  switch (event.key) {
    case "ArrowDown":
      return count ? { kind: "move", index: (active + 1) % count } : { kind: "swallow" };
    case "ArrowUp":
      return count ? { kind: "move", index: (active - 1 + count) % count } : { kind: "swallow" };
    case "Enter":
      return count ? { kind: "insert", index: active } : { kind: "swallow" };
    case "Tab":
      return count && !event.shiftKey ? { kind: "insert", index: active } : null;
    case "Escape":
      return { kind: "close" };
    default:
      return null;
  }
}
