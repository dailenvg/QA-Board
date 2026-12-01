import type { MatchRange } from "@/lib/store/search";
import { HighlightedText } from "./HighlightedText";

interface HighlightedNameProps {
  name: string;
  match: MatchRange;
}

/** A name with the part that matched the search marked. */
export function HighlightedName({ name, match }: HighlightedNameProps) {
  return <HighlightedText text={name} ranges={[match]} />;
}
