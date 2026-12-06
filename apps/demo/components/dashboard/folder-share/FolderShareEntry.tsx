"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { forwardRef } from "react";
import { fadeOnly, usePopVariants } from "@/lib/motion";
import type { FolderLinkEntry } from "@/lib/workspace/types";
import { entryChip, type EntryState } from "../../share/folder-copy";
import { FolderEntryChip } from "../../share/FolderEntryChip";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import type { EntryRowState } from "./folder-share-entries";

/** What a project's guests see of it, as their tile's chip reads it (U29). */
function guestState(entry: FolderLinkEntry): EntryState {
  if (entry.hasPassword) return { locked: true };
  const { closure, reviewEndsAt, signOff } = entry;
  return { locked: false, closure, reviewEndsAt, signOff };
}

/** The row's one action, in Remove's place: what it says, is named, and does (U40). */
function action(state: EntryRowState, name: string) {
  if (state.kind === "on") {
    return state.failed
      ? { text: COPY.retry, label: COPY.retryRemoveLabel(name), does: "remove" as const }
      : { text: COPY.remove, label: COPY.removeLabel(name), does: "remove" as const };
  }
  if (state.kind === "removed" && state.failed) {
    return { text: COPY.retry, label: COPY.retryUndoLabel(name), does: "undo" as const };
  }
  return { text: COPY.undo, label: COPY.undoLabel(name), does: "undo" as const };
}

interface FolderShareEntryProps {
  entry: FolderLinkEntry;
  name: string;
  state: EntryRowState;
  now: number;
  /** Remove and Undo: only for a member who may manage client review links (U43). */
  canManage: boolean;
  onRemove: () => void;
  onUndo: (shareId: string) => void;
}

/**
 * A project on the folder link, with the chip its guests see, and Remove (U40). Removed, it stays
 * in place, dimmed, saying so, with Undo where Remove was: one button whose words change, so
 * focus never moves. A failure says so on the row, and the button reads Retry.
 */
export const FolderShareEntry = forwardRef<HTMLLIElement, FolderShareEntryProps>(
  function FolderShareEntry({ entry, name, state, now, canManage, onRemove, onUndo }, ref) {
    const pop = usePopVariants();
    // Reduced motion: rows below one that leaves jump into place, they don't slide (U44).
    const reduce = useReducedMotion();
    const off = state.kind !== "on";
    const chip = now ? entryChip(guestState(entry), now) : null;
    const busy = state.kind === "removing" || (state.kind === "removed" && state.undoing);
    const failure =
      state.kind === "on" && state.failed
        ? COPY.removeFailed
        : state.kind === "removed" && state.failed
          ? COPY.undoFailed
          : null;
    const act = action(state, name);
    return (
      <motion.li
        ref={ref}
        layout={reduce ? false : "position"}
        variants={pop}
        initial="hidden"
        animate="visible"
        exit="exit"
        className="flex min-h-11 items-center justify-between gap-3 rounded-row bg-tile px-3 py-2"
        data-testid="folder-share-entry"
        data-state={state.kind}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span
            title={name}
            className={`min-w-0 truncate text-body font-medium transition-colors ${off ? "text-muted" : "text-ink"}`}
          >
            {name}
          </span>
          <AnimatePresence mode="popLayout" initial={false}>
            {off ? (
              <motion.span
                key="removed"
                variants={fadeOnly}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="text-meta text-muted"
              >
                {COPY.removed}
              </motion.span>
            ) : chip ? (
              <motion.span
                key="chip"
                variants={fadeOnly}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="flex min-w-0"
              >
                <FolderEntryChip chip={chip} />
              </motion.span>
            ) : null}
          </AnimatePresence>
          {failure ? (
            <span className="flex items-center gap-1 text-meta text-danger">
              <Icon name="alert" className="size-4 shrink-0" />
              {failure}
            </span>
          ) : null}
        </div>
        {canManage ? (
          <Button
            variant="ghost"
            size="sm"
            // relative: the word leaving is placed against the button as the next one comes in.
            className="relative shrink-0"
            aria-label={act.label}
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
            onClick={() => {
              if (busy) return;
              if (act.does === "remove") onRemove();
              else if (state.kind === "removed") onUndo(state.shareId);
            }}
            data-entry-action={entry.projectId}
            data-testid="folder-share-entry-action"
          >
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={act.text}
                variants={fadeOnly}
                initial="hidden"
                animate="visible"
                exit="exit"
              >
                {act.text}
              </motion.span>
            </AnimatePresence>
          </Button>
        ) : null}
      </motion.li>
    );
  },
);
