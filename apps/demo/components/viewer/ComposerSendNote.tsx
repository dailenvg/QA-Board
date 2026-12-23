"use client";

import { motion } from "motion/react";
import { fadeOnly } from "@/lib/motion";
import { Icon } from "../ui/Icon";
import { LIVE_COMMENT_COPY } from "./live-comment-copy";
import type { Draft } from "./types";

interface ComposerSendNoteProps {
  draft: Draft;
  /** The note's id, for Send's (or Copy text's) description. */
  id: string;
}

const NOTE_CLASS =
  "flex items-start gap-2 rounded-field bg-danger-soft px-3 py-2 text-meta font-semibold text-danger";

/**
 * Why the draft isn't posted: the last send's failure, read out as it comes,
 * with Retry beside it; or, for a draft kept from sending because live
 * websites are off (W54), a note that says to copy its text, which the toast (W20)
 * has already announced. Either fades in and out (opacity only, so reduced
 * motion needs nothing else) inside the composer's `AnimatePresence`.
 */
export function ComposerSendNote({ draft, id }: ComposerSendNoteProps) {
  const fade = { variants: fadeOnly, initial: "hidden", animate: "visible", exit: "exit" } as const;
  if (draft.liveOff) {
    return (
      <motion.p id={id} data-testid="composer-kept-note" className={NOTE_CLASS} {...fade}>
        <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
        {LIVE_COMMENT_COPY.keptNote}
      </motion.p>
    );
  }
  if (!draft.error) return null;
  return (
    <motion.p
      id={id}
      role="alert"
      data-testid="composer-send-error"
      className={NOTE_CLASS}
      {...fade}
    >
      <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
      {draft.error}
    </motion.p>
  );
}
