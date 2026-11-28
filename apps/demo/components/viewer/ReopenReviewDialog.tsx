"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useState, type FormEvent } from "react";
import { useRevealVariants } from "@/lib/motion";
import {
  EXTENSION_LABELS,
  EXTENSIONS,
  reviewClosed,
  type Extension,
} from "@/lib/share/review-window";
import { reopenReview } from "@/lib/store/actions";
import type { ProjectShare } from "@/lib/store/types";
import { useNow } from "@/lib/use-now";
import type { LinkReviewState } from "@/lib/workspace/types";
import { FormAlert } from "../auth/FormAlert";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { SegmentedControl } from "../ui/SegmentedControl";
import { reopenDescription, reopenedMessage } from "./sign-off-copy";

/** What came of a Reopen, for whoever opened the dialog to say (a toast, or the row's status). */
export type ReopenOutcome =
  | { kind: "reopened"; message: string; state: LinkReviewState }
  /** Someone reopened it first: nothing is open any more. */
  | { kind: "gone"; message: string };

interface ReopenReviewDialogProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  share: ProjectShare;
  onReopened: (outcome: ReopenOutcome) => void;
  /** The control it came from, for `data-testid`s on the page. */
  testId?: string;
}

/** Preselected when an extension is needed, so there's never an empty required choice (U17). */
const DEFAULT_EXTENSION: Extension = "72h";

const EXTEND_OPTIONS = EXTENSIONS.map((value) => ({ value, label: EXTENSION_LABELS[value] }));

/**
 * "Reopen the review" (D22, U24): one step that reopens the finished review,
 * resumes paused comments, and when the window has closed too, extends it by
 * the time chosen. Not a confirm: reopening loses nothing. Waits for the
 * server; a failure says why above the buttons. No helper lines.
 */
export function ReopenReviewDialog({
  open,
  onClose,
  projectId,
  share,
  onReopened,
  testId = "reopen-review-dialog",
}: ReopenReviewDialogProps) {
  const [sending, setSending] = useState(false);
  const signOff = share.signOff;
  // By the minute: a window that closes while the dialog is open is caught by the server (422).
  const now = useNow();
  const closed = now ? reviewClosed(share.reviewEndsAt, now) : false;
  const paused = share.commentsPausedAt !== undefined;
  return (
    <Dialog
      open={open && signOff !== undefined}
      onClose={onClose}
      title="Reopen the review"
      description={signOff ? reopenDescription(signOff.name, closed, paused) : undefined}
      size="sm"
      sheet
      dismissible={!sending}
      testId={testId}
    >
      <ReopenForm
        projectId={projectId}
        closed={closed}
        paused={paused}
        sending={sending}
        setSending={setSending}
        onClose={onClose}
        onReopened={onReopened}
      />
    </Dialog>
  );
}

interface ReopenFormProps {
  projectId: string;
  closed: boolean;
  paused: boolean;
  sending: boolean;
  setSending: (sending: boolean) => void;
  onClose: () => void;
  onReopened: (outcome: ReopenOutcome) => void;
}

/** The dialog's form: mounted with each opening, so each starts from the default extension. */
function ReopenForm({
  projectId,
  closed,
  paused,
  sending,
  setSending,
  onClose,
  onReopened,
}: ReopenFormProps) {
  const reveal = useRevealVariants();
  const errorId = useId();
  const [extend, setExtend] = useState<Extension>(DEFAULT_EXTENSION);
  const [failure, setFailure] = useState<string | null>(null);
  /** The server said the window closed while the dialog was open: the choice appears. */
  const [needsExtension, setNeedsExtension] = useState(false);
  const asking = closed || needsExtension;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setFailure(null);
    const result = await reopenReview(projectId, asking ? extend : undefined);
    setSending(false);
    if (result.ok) {
      const { reviewEndsAt } = result.value;
      onReopened({
        kind: "reopened",
        message: reopenedMessage(paused, reviewEndsAt),
        state: result.value,
      });
      return;
    }
    if ("gone" in result) {
      onReopened({ kind: "gone", message: result.error });
      return;
    }
    if ("needsExtension" in result) setNeedsExtension(true);
    setFailure(result.error);
  };

  return (
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      aria-busy={sending || undefined}
      className="flex flex-col gap-5"
    >
      <AnimatePresence initial={false}>
        {asking ? (
          <motion.div key="extend" variants={reveal} initial="hidden" animate="visible" exit="exit">
            {/* The group's name is its aria-label; this is the same words, shown (PriorityField's way). */}
            <p aria-hidden="true" className="mb-2 text-body font-semibold">
              Extend by
            </p>
            <SegmentedControl
              options={EXTEND_OPTIONS}
              value={extend}
              onChange={setExtend}
              label="Extend by"
              describedBy={failure ? errorId : undefined}
              layoutId="reopen-extend-thumb"
              stretch
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
      <div id={errorId}>
        <FormAlert message={failure} testId="reopen-review-error" />
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          variant="secondary"
          onClick={sending ? undefined : onClose}
          aria-disabled={sending || undefined}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          data-autofocus
          aria-disabled={sending || undefined}
          aria-busy={sending || undefined}
          data-testid="reopen-review-submit"
        >
          {sending ? "Reopening…" : "Reopen review"}
        </Button>
      </div>
    </form>
  );
}
