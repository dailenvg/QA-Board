import type { MatchRange } from "@/lib/store/search";
import type { Person } from "@/lib/workspace/types";

/** A letter, digit or underscore: what may not touch a mention on either side. */
const WORD = /[\p{L}\p{N}_]/u;

/**
 * Every place the words say `@{name}` as a mention: the "@" at the start or after a non-word
 * character, and no word character right after the name, so "@Ben" isn't found in "@Bena" or
 * "x@Ben". Exact text, as the picker inserts it (`@{Name} `); never overlapping.
 */
export function mentionSpans(body: string, name: string): MatchRange[] {
  const token = `@${name}`;
  const spans: MatchRange[] = [];
  for (let at = body.indexOf(token); at >= 0; at = body.indexOf(token, at + token.length)) {
    const before = body[at - 1];
    const after = body[at + token.length];
    if (
      (before === undefined || !WORD.test(before)) &&
      (after === undefined || !WORD.test(after))
    ) {
      spans.push({ start: at, end: at + token.length });
    }
  }
  return spans;
}

/** One mention token in the words, and whether it names the viewer. */
export interface MentionRun extends MatchRange {
  you: boolean;
}

/**
 * Where the words show a mention (U16, D26): each `@{current name}` of a member in `mentions`,
 * in order. A renamed member's old "@Name" stays plain (R7), as does a removed member's (not in
 * `people`), and anyone without a name. Where two names overlap ("@Ana" and "@Ana Lee"), the
 * longer wins.
 */
export function mentionRuns(
  body: string,
  mentions: readonly string[] | undefined,
  people: readonly Person[] | null,
): MentionRun[] {
  if (!mentions?.length || !people) return [];
  const found = [...new Set(mentions)].flatMap((key) => {
    const person = people.find((entry) => entry.key === key);
    if (!person?.name) return [];
    return mentionSpans(body, person.name).map((span) => ({ ...span, you: person.you }));
  });
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const runs: MentionRun[] = [];
  for (const run of found) {
    const last = runs.at(-1);
    if (!last || run.start >= last.end) runs.push(run);
  }
  return runs;
}

/** `ranges` cut to `[start, end)` and counted from `start`, for marking a slice of the text. */
export function clipRanges(
  ranges: readonly MatchRange[],
  start: number,
  end: number,
): MatchRange[] {
  return ranges.flatMap((range) =>
    range.end <= start || range.start >= end
      ? []
      : [{ start: Math.max(range.start, start) - start, end: Math.min(range.end, end) - start }],
  );
}
