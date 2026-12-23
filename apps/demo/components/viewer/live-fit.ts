import { createContext, useContext } from "react";
import type { FrameViewport } from "./live-pins";

/** How the live frame is shown (D31): its scale, and its viewport in CSS px. */
export interface LiveFit {
  scale: number;
  viewport: FrameViewport;
}

/** The live frame's fit, from `LiveStage` to what it draws over the frame (`LivePins`). */
export const LiveFitContext = createContext<LiveFit>({
  scale: 1,
  viewport: { width: 0, height: 0 },
});

export function useLiveFit(): LiveFit {
  return useContext(LiveFitContext);
}
