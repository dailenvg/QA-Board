import { useCallback, useState } from "react";

/**
 * The live frame's pages as the viewer keeps them, for the StageBar's Back
 * and Forward (D45): every route the overlay reports, in order. The viewer
 * keeps its own list rather than stepping the frame's history, which joins
 * the browser's: a step past the frame's first page would take the whole tab
 * back, out of the viewer. Back and Forward ask the frame for the page by
 * its route instead (`navigate {route}`), so they stay inside it.
 */
export interface LiveHistory {
  entries: readonly string[];
  index: number;
}

/** Routes kept at most; the oldest go first. */
export const MAX_LIVE_HISTORY = 50;

export function startHistory(route: string): LiveHistory {
  return { entries: [route], index: 0 };
}

export function currentRoute(history: LiveHistory): string {
  return history.entries[history.index] ?? "/";
}

/**
 * The list after the frame reports `route`. The page next to the current one
 * is a step back or forward (the viewer's own Back, or the browser's); any
 * other page is new, and drops the pages ahead of this one, as a browser does.
 */
export function afterRoute(history: LiveHistory, route: string): LiveHistory {
  const { entries, index } = history;
  if (entries[index] === route) return history;
  if (index > 0 && entries[index - 1] === route) return { entries, index: index - 1 };
  if (entries[index + 1] === route) return { entries, index: index + 1 };
  const next = [...entries.slice(0, index + 1), route].slice(-MAX_LIVE_HISTORY);
  return { entries: next, index: next.length - 1 };
}

/** The route one step back (-1) or forward (1), or null at that end of the list. */
export function stepRoute(history: LiveHistory, direction: -1 | 1): string | null {
  return history.entries[history.index + direction] ?? null;
}

/** The live frame's route list, starting from the session's first page. */
export function useLiveHistory(first: string) {
  const [history, setHistory] = useState(() => startHistory(first));
  const report = useCallback((route: string) => setHistory((now) => afterRoute(now, route)), []);
  const restart = useCallback((route: string) => setHistory(startHistory(route)), []);
  return {
    route: currentRoute(history),
    back: stepRoute(history, -1),
    forward: stepRoute(history, 1),
    report,
    restart,
  };
}
