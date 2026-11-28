"use client";

import { motion } from "motion/react";
import { useId, useState } from "react";
import { focusHeading } from "@/lib/focus-heading";
import { fadeOnly } from "@/lib/motion";
import type { FinishOutcome } from "@/lib/share-client/finish-review";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { useToast } from "../ui/ToastProvider";
import { FinishReviewDialog, type FinishInput } from "./FinishReviewDialog";

interface FinishReviewButtonProps {
  /** A comment or reply is on its way: Finish waits for it, saying why. */
  posting: boolean;
  authorName: string | null;
  company: string;
  counts: { count: number; open: number };
  /** Whether an unsent comment is kept in this tab (read when the dialog opens). */
  hasDraft: () => boolean;
  onFinish: (input: FinishInput) => Promise<FinishOutcome>;
}

const POSTING_REASON = "Wait for your comment to post, then finish the review.";

/**
 * A guest's "Finish review" (U12): opens the dialog that signs the review
 * off. In the top bar's actions of a workspace's link, also while the window
 * has closed or comments are paused (D19), and gone once the review is
 * finished (its exit lives in the actions' AnimatePresence, swapping with
 * the "Review finished" chip). "Finish" on phones, by the same name.
 */
export function FinishReviewButton({
  posting,
  authorName,
  company,
  counts,
  hasDraft,
  onFinish,
}: FinishReviewButtonProps) {
  const toast = useToast();
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(false);

  const settle = (outcome: Exclude<FinishOutcome, { kind: "failed" }>) => {
    setOpen(false);
    if (outcome.kind === "left") return;
    if (outcome.kind === "taken") {
      toast({
        message: outcome.name
          ? `${outcome.name} already finished this review.`
          : "This review is already finished.",
      });
    }
    // This button leaves with the finished review: the page's heading takes focus instead.
    focusHeading();
  };

  return (
    <motion.span variants={fadeOnly} initial="hidden" animate="visible" exit="exit">
      <Button
        variant="secondary"
        size="sm"
        aria-label="Finish review"
        aria-disabled={posting || undefined}
        aria-describedby={posting ? reasonId : undefined}
        onClick={() => {
          if (posting) return;
          setDraft(hasDraft());
          setOpen(true);
        }}
        data-testid="finish-review"
      >
        <Icon name="finish" className="size-5" />
        <span aria-hidden="true" className="sm:hidden">
          Finish
        </span>
        <span aria-hidden="true" className="max-sm:hidden">
          Finish review
        </span>
      </Button>
      <span id={reasonId} hidden>
        {POSTING_REASON}
      </span>
      <FinishReviewDialog
        open={open}
        onClose={() => setOpen(false)}
        authorName={authorName}
        company={company}
        counts={counts}
        hasDraft={draft}
        onFinish={onFinish}
        onSettled={settle}
      />
    </motion.span>
  );
}
