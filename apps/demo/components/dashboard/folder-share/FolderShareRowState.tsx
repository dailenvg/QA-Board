"use client";

import { AnimatePresence, motion } from "motion/react";
import { fadeOnly } from "@/lib/motion";
import type { RowState } from "@/lib/share-client/folder-link-runner";
import { Icon } from "../../ui/Icon";
import { Skeleton } from "../../ui/Skeleton";
import { failureReason, FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";

/** A row's state while linking (U28): an icon and a word, never colour alone. */
function StateWords({ state, folderName }: { state: RowState; folderName: string }) {
  switch (state.kind) {
    case "waiting":
      return <span className="text-meta text-muted">{COPY.waiting}</span>;
    case "linking":
      return (
        <span className="flex items-center gap-2 text-meta text-ink-2">
          {/* Link, push and upload are one state to the user: one pulse for all three. */}
          <Skeleton className="size-2.5 rounded-pill" />
          {COPY.linking}
        </span>
      );
    case "added":
      return (
        <span className="flex items-center gap-1 text-meta font-semibold text-resolved-text">
          <Icon name="check" className="size-4 shrink-0" />
          {COPY.added}
        </span>
      );
    case "failed":
      return (
        <span className="flex min-w-0 flex-col items-end text-right">
          <span className="flex items-center gap-1 text-meta font-semibold text-danger">
            <Icon name="alert" className="size-4 shrink-0" />
            {COPY.couldNotAdd}
          </span>
          <span className="text-meta wrap-break-word text-muted">
            {failureReason(state.reason, folderName)}
          </span>
        </span>
      );
  }
}

interface FolderShareRowStateProps {
  name: string;
  state: RowState;
  folderName: string;
}

/** One project of a linking run: its name, and its state on the right, swapped in place. */
export function FolderShareRowState({ name, state, folderName }: FolderShareRowStateProps) {
  return (
    <li
      className="flex min-h-11 items-center justify-between gap-3 rounded-row bg-tile px-3 py-2"
      data-testid="folder-share-run-row"
      data-state={state.kind}
    >
      <span title={name} className="min-w-0 truncate text-body font-medium">
        {name}
      </span>
      {/* Up to 60% of the row, its reason wrapping there: a long folder name in "Moved out of
          {Folder}" can't push the row past a phone's edge. */}
      <span className="relative max-w-[60%] shrink-0">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={state.kind}
            variants={fadeOnly}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="flex"
          >
            <StateWords state={state} folderName={folderName} />
          </motion.span>
        </AnimatePresence>
      </span>
    </li>
  );
}
