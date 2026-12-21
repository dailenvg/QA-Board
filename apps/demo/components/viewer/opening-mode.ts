import type { FrameCheckState } from "@/lib/frame-check/use-frame-check";
import type { ViewerMode } from "./types";

export interface OpeningFacts {
  website: boolean;
  /** A restored draft: it's on a comment surface, so the viewer opens there. */
  draft: boolean;
  /** Commenting is off (a shared link's closed review window). */
  locked: boolean;
  /**
   * The mode last picked for this project in this browser (`rememberedMode`); undefined until
   * it can be read, after hydration, so the server's render and the first client one agree.
   */
  remembered: ViewerMode | null | undefined;
  frame: FrameCheckState;
  /**
   * Live websites are on for this website (D39): there's no frame check to wait on, since the
   * live site or its snapshot always shows, so it opens on the remembered mode at once.
   */
  live?: boolean;
}

/**
 * The mode the viewer opens in, or null while it can't tell yet (a website's
 * frame check is still running, or the remembered mode isn't read yet), so it
 * never shows Browse only to leave it.
 * A draft opens where it was written; otherwise the remembered mode, else
 * Browse. A website that refuses framing opens on its snapshot in Comment mode
 * whatever was remembered, since Browse can't show it. With live websites on,
 * Browse always has something to show (the live site or the snapshot).
 */
export function openingMode({
  website,
  draft,
  locked,
  remembered,
  frame,
  live = false,
}: OpeningFacts): ViewerMode | null {
  if (draft) return "comment";
  if (locked) return "browse";
  if (remembered === undefined) return null;
  if (!website || live || remembered === "comment") return remembered ?? "browse";
  if (frame.status === "checking") return null;
  return frame.result.verdict === "blocked" ? "comment" : (remembered ?? "browse");
}
