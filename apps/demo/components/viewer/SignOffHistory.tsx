"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useRef, useState } from "react";
import { useRevealVariants, useSwapVariants } from "@/lib/motion";
import { loadSignOffHistory } from "@/lib/store/actions";
import { useNow } from "@/lib/use-now";
import type { SignOffHistoryEntry } from "@/lib/workspace/types";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Skeleton } from "../ui/Skeleton";
import { EARLIER_LINK, historyLine, reopenedLine } from "./sign-off-copy";

type History =
  { phase: "idle" | "loading" | "failed" } | { phase: "ready"; entries: SignOffHistoryEntry[] };

interface SignOffHistoryProps {
  projectId: string;
  /** How many earlier sign-offs the project has (any link's), as the disclosure counts them. */
  count: number;
}

/**
 * "Earlier sign-offs ({n})" under the Client sign-off row: a disclosure that
 * reads the project's earlier sign-offs when it opens (D42: any link's,
 * revoked ones included), newest first. Three skeleton lines while they
 * load; a line and Retry when they can't. Each opening reads them again, so
 * a Reopen just made is there.
 */
export function SignOffHistory({ projectId, count }: SignOffHistoryProps) {
  const listId = useId();
  const reveal = useRevealVariants();
  const swap = useSwapVariants();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<History>({ phase: "idle" });
  const toggleButton = useRef<HTMLButtonElement>(null);

  const load = async () => {
    setHistory({ phase: "loading" });
    const result = await loadSignOffHistory(projectId);
    setHistory(result.ok ? { phase: "ready", entries: result.value } : { phase: "failed" });
  };

  const toggle = () => {
    if (!open) void load();
    setOpen(!open);
  };

  return (
    <div className="flex flex-col gap-2">
      <button
        ref={toggleButton}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={toggle}
        className="-ml-1 inline-flex min-h-11 items-center gap-1 self-start rounded-kbd px-1 text-meta font-semibold text-ink-2 hover:text-ink active:opacity-70"
        data-testid="sign-off-history-toggle"
      >
        <Icon name="history" className="size-4" />
        Earlier sign-offs ({count})
        <Icon name={open ? "chevronUp" : "chevronDown"} className="size-3.5" />
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            key="history"
            id={listId}
            variants={reveal}
            initial="hidden"
            animate="visible"
            exit="exit"
            data-testid="sign-off-history"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={history.phase}
                variants={swap}
                initial="hidden"
                animate="visible"
                exit="exit"
              >
                {history.phase === "ready" ? (
                  <ul className="flex flex-col gap-2">
                    {history.entries.map((entry) => (
                      <li
                        key={entry.id}
                        className="text-meta wrap-break-word"
                        data-testid="sign-off-history-row"
                      >
                        <p className="text-ink">{historyLine(entry, now)}</p>
                        {entry.reopenedAt !== null ? (
                          <p className="text-muted">
                            {reopenedLine(entry.reopenedAt, entry.reopenedBy, now)}
                          </p>
                        ) : null}
                        {entry.currentLink ? null : (
                          <p className="text-muted" data-testid="sign-off-history-earlier-link">
                            {EARLIER_LINK}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : history.phase === "failed" ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <p className="text-meta text-danger">Couldn&apos;t load earlier sign-offs.</p>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        // Retry leaves with the error line: focus waits on the disclosure above
                        // rather than dropping to the page behind the modal.
                        toggleButton.current?.focus();
                        void load();
                      }}
                    >
                      Retry
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2" aria-busy="true">
                    <span className="sr-only">Loading earlier sign-offs</span>
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-4 w-1/2" />
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
