"use client";

import type { PinReport } from "@pinpoint/live-overlay/protocol";
import { AnimatePresence } from "motion/react";
import { useCallback, useEffect, useRef } from "react";
import { SIDEWAYS_PHONE_QUERY } from "@/lib/app-layout";
import { useMediaQuery } from "@/lib/use-media-query";
import { DraftComposer, type DraftComposerProps } from "./DraftComposer";
import { useLiveFit } from "./live-fit";
import { clampToStage, draftPoint, liveKey } from "./live-pins";
import { Pin } from "./Pin";

interface LiveDraftProps extends DraftComposerProps {
  /** The live site's page now: a draft is drawn on the page it was placed on. */
  route: string;
  /** The overlay's last reports, which the draft's pin follows (`useLiveTracking`). */
  reports: ReadonlyMap<string, PinReport>;
  /** Scrolls the site to a tracked pin, kept above a covered bottom (`useLiveTracking`). */
  reveal: (id: string, bottomInset?: number) => void;
}

/**
 * A draft on the live site (U32). The frame tracks the draft's element by the anchor the page
 * itself reported when it was placed, under an id of its own (new for each placement, never the
 * comment's), and draws no marker for it: its pin is drawn here, over the frame, where the
 * overlay last reported it, and its composer beside it, kept on the stage. A draft kept to copy
 * (W54), after a refused live send or a restore with no live site or no readable place to go back
 * to, keeps its pin here while the site is up and reports it, but its composer is drawn off the
 * stage (`useDraftComposer`'s `kept`). On a phone, the composer docks over the
 * bottom of the frame: the site scrolls the draft's element into the part above it. Held
 * sideways, the composer docks beside it, and the site scrolls it into the shorter frame.
 */
export function LiveDraft({ route, reports, reveal, draft, ...composer }: LiveDraftProps) {
  const { viewport, scale } = useLiveFit();
  const layerRef = useRef<HTMLDivElement>(null);
  const here = draft !== null && draft.surfaceKey === liveKey(route);
  const at = here ? draftPoint(draft, reports.get(draft.commentId), viewport) : null;
  const shown = at !== null && at.y >= 0 && at.y <= 100;
  const draftId = here ? draft.commentId : null;
  const keepAbove = useCallback(
    (dock: DOMRect) => {
      const layer = layerRef.current?.getBoundingClientRect();
      if (!draftId || !layer || scale <= 0) return;
      const covered = layer.bottom - dock.top;
      if (covered > 0) reveal(draftId, covered / scale);
    },
    [draftId, reveal, scale],
  );
  const sideways = useMediaQuery(SIDEWAYS_PHONE_QUERY);
  const frameHeight = viewport.height;
  // Turning the phone leaves a frame a fraction as tall, which the pin may be below.
  useEffect(() => {
    if (sideways && draftId && frameHeight > 0) reveal(draftId);
  }, [sideways, draftId, frameHeight, reveal]);
  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0">
      <AnimatePresence>
        {draft && shown ? (
          <Pin
            key="draft"
            number={null}
            x={at.x}
            y={at.y}
            tone={draft.error ? "unsent" : "draft"}
            teamOnly={draft.teamOnly === true}
            label={draft.error ? "Unsent comment position" : "New comment position"}
          />
        ) : null}
      </AnimatePresence>
      <DraftComposer
        {...composer}
        draft={here && !draft.liveOff ? draft : null}
        at={clampToStage(at ?? draft ?? { x: 0, y: 0 })}
        onDock={keepAbove}
      />
    </div>
  );
}
