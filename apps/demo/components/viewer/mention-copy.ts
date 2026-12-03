/** The mention picker's words (§8.4). */
export const MENTION_COPY = {
  listbox: "People to mention",
  nobodyElse: "Nobody else is in this workspace yet.",
} as const;

/** The no-match row and its status: "Nobody matches “Bex”." */
export function nobodyMatches(typed: string): string {
  return `Nobody matches “${typed}”.`;
}

/** The polite status as the list opens and narrows: "1 person", "4 people". */
export function peopleCount(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}
