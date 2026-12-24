"use client";

import { motion } from "motion/react";
import { useContext } from "react";
import { fadeOnly } from "@/lib/motion";
import { ViewerBackendContext } from "@/lib/viewer-backend/backend";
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
 * with Retry beside it; or, for a live draft kept from sending (W54), a note
 * that says to copy its text. That note isn't an alert: after a refused send,
 * the toast (W20) has already said it once. It's chosen by who's viewing: the
 * member's names the setting, and anyone else gets the guest's, which gives
 * no reason (D41). Either fades in and out (opacity only, so reduced motion
 * needs nothing else) inside the composer's `AnimatePresence`.
 */
export function ComposerSendNote({ draft, id }: ComposerSendNoteProps) {
  const member = useContext(ViewerBackendContext)?.role === "owner";
  const fade = { variants: fadeOnly, initial: "hidden", animate: "visible", exit: "exit" } as const;
  if (draft.liveOff) {
    return (
      <motion.p id={id} data-testid="composer-kept-note" className={NOTE_CLASS} {...fade}>
        <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
        {member ? LIVE_COMMENT_COPY.keptNote : LIVE_COMMENT_COPY.keptNoteGuest}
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
