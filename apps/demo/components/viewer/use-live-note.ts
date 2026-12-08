import { useEffect, useState } from "react";

/**
 * How long the region stays empty before the new line, in ms: long enough that a screen reader
 * sees two changes, not one, even when they'd fall in the same frame. Without the gap, the same
 * line twice in a row (Love it picked, taken back on its chip, picked again) is no change at all.
 */
export const LIVE_NOTE_GAP_MS = 100;

interface Timers {
  set: (run: () => void, ms: number) => number;
  clear: (id: number) => void;
}

const windowTimers: Timers = {
  set: (run, ms) => window.setTimeout(run, ms),
  clear: (id) => window.clearTimeout(id),
};

export interface LiveNoteAnnouncer {
  /** Empties the region now and says `note` after the gap; a newer note replaces a waiting one. */
  announce: (note: string) => void;
  /** Drops a note still waiting (on unmount). */
  stop: () => void;
}

/** `setNote` is the region's text; `timers` stand in for the window's in tests. */
export function liveNoteAnnouncer(
  setNote: (note: string) => void,
  timers: Timers = windowTimers,
): LiveNoteAnnouncer {
  let waiting: number | null = null;
  const stop = () => {
    if (waiting !== null) timers.clear(waiting);
    waiting = null;
  };
  const announce = (note: string) => {
    stop();
    setNote("");
    waiting = timers.set(() => {
      waiting = null;
      setNote(note);
    }, LIVE_NOTE_GAP_MS);
  };
  return { announce, stop };
}

/**
 * A polite live region's line (the viewer's `change-status`), and `announce` for a new one, which
 * is heard every time, the same line again included.
 */
export function useLiveNote(): [note: string, announce: (note: string) => void] {
  const [note, setNote] = useState("");
  const [announcer] = useState(() => liveNoteAnnouncer(setNote));
  useEffect(() => announcer.stop, [announcer]);
  return [note, announcer.announce];
}
