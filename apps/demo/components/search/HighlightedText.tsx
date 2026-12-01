import type { MatchRange } from "@/lib/store/search";

interface HighlightedTextProps {
  text: string;
  /** Where a search matched, in order and never overlapping (`matchAll`); none leaves it plain. */
  ranges?: readonly MatchRange[];
}

/** Text with every part that matched the search marked. */
export function HighlightedText({ text, ranges = [] }: HighlightedTextProps) {
  if (ranges.length === 0) return text;
  const parts = [];
  let at = 0;
  for (const [index, range] of ranges.entries()) {
    if (range.start > at) parts.push(text.slice(at, range.start));
    parts.push(
      <mark key={index} className="rounded-kbd bg-highlight text-on-highlight">
        {text.slice(range.start, range.end)}
      </mark>,
    );
    at = range.end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}
