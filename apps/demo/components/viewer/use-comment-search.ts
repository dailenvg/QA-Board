import { useState } from "react";
import { foldQuery } from "@/lib/store/search";
import { useDebouncedValue } from "@/lib/use-debounced-value";

/** Typing narrows the list once it pauses this long, not on every keystroke. */
export const COMMENT_SEARCH_DEBOUNCE_MS = 150;

/**
 * The comments panel's search, for this visit only (D40), like the sort and filter. `applied` is
 * what the list shows: the query once typing pauses, or nothing at once when it's cleared, so
 * Escape, Clear and a comment link bring every comment back without a wait.
 */
export function useCommentSearch() {
  const [query, setQuery] = useState("");
  const settled = useDebouncedValue(query, COMMENT_SEARCH_DEBOUNCE_MS);
  const applied = query.trim() === "" ? "" : settled.trim();
  return { query, setQuery, applied, needle: foldQuery(applied) };
}
