import type { MatchRange } from "@/lib/store/search";
import { HighlightedText } from "../search/HighlightedText";
import { clipRanges, mentionRuns } from "./mention-spans";
import { useMentionPeople } from "./use-mention-people";

interface MentionTextProps {
  text: string;
  /** Who the words mention (person keys); missing for nobody. */
  mentions?: readonly string[];
  /** Where a search matched (`matchAll`): marked in lime, inside a mention token too. */
  ranges?: readonly MatchRange[];
}

const TOKEN = "font-semibold text-brand-text";
/**
 * The viewer's own mention: the same, on the brand tint, so it stands out when scanning. A name
 * that wraps keeps the tint's padding and corners on each line (`box-decoration-clone`).
 */
const YOURS = `${TOKEN} rounded-kbd bg-brand-soft px-1 box-decoration-clone`;

/**
 * A comment's or a reply's words with its mentions drawn as tokens (U16, D26): every
 * "@{current name}" of a mentioned member in cobalt, the viewer's own on a tint. Display only:
 * there's no profile to go to, and the "@" and the name read as written (no sr text, W8). A
 * search's lime marks nest inside a token and win for the letters they cover (U7). A guest, and
 * anyone outside the team's viewer, sees the words as written (D23).
 */
export function MentionText({ text, mentions, ranges = [] }: MentionTextProps) {
  const runs = mentionRuns(text, mentions, useMentionPeople());
  if (runs.length === 0) return <HighlightedText text={text} ranges={ranges} />;
  const parts = [];
  let at = 0;
  for (const run of runs) {
    if (run.start > at) {
      parts.push(
        <HighlightedText
          key={`text-${at}`}
          text={text.slice(at, run.start)}
          ranges={clipRanges(ranges, at, run.start)}
        />,
      );
    }
    parts.push(
      <span
        key={`mention-${run.start}`}
        data-testid={run.you ? "mention-you" : "mention"}
        className={run.you ? YOURS : TOKEN}
      >
        <HighlightedText
          text={text.slice(run.start, run.end)}
          ranges={clipRanges(ranges, run.start, run.end)}
        />
      </span>,
    );
    at = run.end;
  }
  if (at < text.length) {
    parts.push(
      <HighlightedText
        key={`text-${at}`}
        text={text.slice(at)}
        ranges={clipRanges(ranges, at, text.length)}
      />,
    );
  }
  return parts;
}
