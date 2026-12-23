import { useState } from "react";
import { useShortcut } from "@/lib/use-shortcut";
import { LIVE_PIN_COPY } from "./live-pin-copy";

/**
 * Hide pins on the live site (U36, D44, W57): H or the StageBar's toggle,
 * while the live site is on the stage, in either mode. The site underneath
 * can then be clicked and read without pins in the way. H pressed inside the
 * frame arrives through `useLiveFocus`, which calls `toggle`. `status` is the
 * polite line a toggle leaves: empty until the first one.
 */
export function useHidePins(showing: boolean) {
  const [hidden, setHidden] = useState(false);
  const [status, setStatus] = useState("");
  const toggle = () => {
    const next = !hidden;
    setHidden(next);
    setStatus(next ? LIVE_PIN_COPY.hidden : LIVE_PIN_COPY.shown);
  };
  useShortcut("h", toggle, showing);
  return { hidden: showing && hidden, status, toggle };
}

export type HidePins = ReturnType<typeof useHidePins>;
