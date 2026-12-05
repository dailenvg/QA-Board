"use client";

import { motion, useReducedMotion } from "motion/react";
import { duration, ease } from "@/lib/motion";
import type { RowState } from "@/lib/share-client/folder-link-runner";
import { Button } from "../../ui/Button";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import { FolderShareRowState } from "./FolderShareRowState";

interface FolderShareProgressProps {
  folderName: string;
  /** Each ticked project's state, in the order they run. */
  run: ReadonlyMap<string, RowState>;
  /** The projects that need a link: only they count toward "{i} of {k}" and the bar. */
  linkIds: readonly string[];
  nameOf: (projectId: string) => string;
  onStop: () => void;
  /** Stop was pressed: the project on its way finishes, then it stops. */
  stopping: boolean;
}

const isFinished = (state: RowState | undefined) =>
  state?.kind === "added" || state?.kind === "failed";

/**
 * View 2 (U28, PdfPicker's progress): "Linking project {i} of {k}…" and a bar, with Stop
 * linking beside them, then each ticked project's state. The bar isn't a live region: the
 * dialog's status speaks once per finished project.
 */
export function FolderShareProgress({
  folderName,
  run,
  linkIds,
  nameOf,
  onStop,
  stopping,
}: FolderShareProgressProps) {
  const reduce = useReducedMotion();
  const total = linkIds.length;
  const done = linkIds.filter((projectId) => isFinished(run.get(projectId))).length;
  const current = Math.min(done + 1, total);
  return (
    <div className="flex flex-col gap-4" data-testid="folder-share-progress">
      <div className="flex flex-wrap items-center gap-3 rounded-tile bg-card p-3 ring-1 ring-line ring-inset">
        <div className="min-w-0 flex-1">
          <p className="text-body font-semibold">{COPY.progress(current, total)}</p>
          <div
            role="progressbar"
            aria-label={COPY.progressLabel}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            aria-valuetext={COPY.progressValue(done, total)}
            // Forced colors drop both fills: a CanvasText outline keeps the track (an outline, so
            // the bar stays 8px) and the fill turns CanvasText.
            className="mt-2 h-2 overflow-hidden rounded-pill bg-seg forced-colors:outline-1 forced-colors:outline-[CanvasText] forced-colors:outline-solid"
          >
            {/* brand-text: cobalt is 2.2:1 on the dark track (WCAG 1.4.11), its dark variant 8:1. */}
            <motion.div
              className="h-full origin-left rounded-pill bg-brand-text forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none"
              initial={false}
              animate={{ scaleX: total ? done / total : 0 }}
              transition={{ duration: reduce ? 0 : duration.component, ease: ease.out }}
            />
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={stopping ? undefined : onStop}
          aria-disabled={stopping || undefined}
          data-view-focus
          data-testid="folder-share-stop"
        >
          {COPY.stop}
        </Button>
      </div>
      <ul className="flex flex-col gap-2">
        {[...run].map(([projectId, state]) => (
          <FolderShareRowState
            key={projectId}
            name={nameOf(projectId)}
            state={state}
            folderName={folderName}
          />
        ))}
      </ul>
    </div>
  );
}
