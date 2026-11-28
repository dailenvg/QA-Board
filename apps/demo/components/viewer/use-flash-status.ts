import { useCallback, useEffect, useRef, useState } from "react";

/** How long a row's result stays said (as "Saved" beside the client's name). */
export const STATUS_MS = 3000;

/**
 * A short result said in a row's status region for `ms`, then cleared: each
 * new one restarts the clock, and `clear` empties it at once.
 */
export function useFlashStatus(ms = STATUS_MS): [string, (text: string) => void, () => void] {
  const [text, setText] = useState("");
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const flash = useCallback(
    (next: string) => {
      stop();
      setText(next);
      timer.current = window.setTimeout(() => setText(""), ms);
    },
    [ms],
  );
  const clear = useCallback(() => {
    stop();
    setText("");
  }, []);
  return [text, flash, clear];
}
