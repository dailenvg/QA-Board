"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { can } from "@/lib/auth/permissions";
import { focusHeading } from "@/lib/focus-heading";
import { fadeOnly } from "@/lib/motion";
import type { SignOff } from "@/lib/share/types";
import type { Project } from "@/lib/store/types";
import { useMediaQuery } from "@/lib/use-media-query";
import { useNow } from "@/lib/use-now";
import { useWorkspaceAccess } from "@/lib/workspace-client/use-workspace-access";
import { useStageChange } from "../dashboard/use-stage-change";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { useToast } from "../ui/ToastProvider";
import { ReopenReviewDialog, type ReopenOutcome } from "./ReopenReviewDialog";
import { countPhrase, quoted, signOffDay } from "./sign-off-copy";

/** From the `sm` breakpoint up the note shows (two lines at most); below it, behind its toggle. */
const WIDE = "(min-width: 40rem)";

/**
 * The viewer bar while a client has finished the review (U11): who, on which
 * day and the counts, their note, Mark as Approved for any member (D7: the
 * stage is never set by itself) and Reopen review for members with the
 * review-links switch. Lives inside `ReviewStateNotice`'s section.
 */
export function SignOffState({ project, signOff }: { project: Project; signOff: SignOff }) {
  const access = useWorkspaceAccess();
  const canManage = access !== null && can(access, "links.manage");
  const toast = useToast();
  const now = useNow();
  const changeStage = useStageChange();
  const reopenButton = useRef<HTMLButtonElement>(null);
  const [reopening, setReopening] = useState(false);
  const approved = project.stage === "approved";
  const share = project.share;

  const approve = (hadFocus: boolean) => {
    changeStage(project, "approved");
    // The button leaves: Reopen takes focus where there is one, else the page's heading.
    if (!hadFocus) return;
    requestAnimationFrame(() => {
      if (reopenButton.current) reopenButton.current.focus();
      else focusHeading();
    });
  };

  const reopened = (outcome: ReopenOutcome) => {
    setReopening(false);
    toast({ message: outcome.message });
    // The bar leaves with the sign-off: the page's heading takes focus.
    focusHeading();
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-2 pl-4">
      <Icon name="finish" className="size-4 shrink-0 text-ink-2 max-sm:hidden" />
      <div className="min-w-0 flex-1 py-1">
        <p className="text-body text-muted wrap-break-word">
          <span className="font-semibold text-ink">{signOff.name} finished the review</span>
          {now ? ` · ${signOffDay(signOff.at, now)}` : ""}
          {` · ${countPhrase(signOff.commentCount, signOff.openCount)}`}
        </p>
        {signOff.note ? <SignOffNote note={signOff.note} /> : null}
      </div>
      {/* Phones: the buttons take the bar's full width, side by side while both labels fit on
          one line, else one per row (a 375 px screen), so neither label breaks in two. */}
      <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>*]:grow">
        {/* Sync, not popLayout: Approve fades where it stands, then Reopen (at the bar's end)
            keeps its place, rather than Approve fading out on top of it. */}
        <AnimatePresence initial={false}>
          {approved ? null : (
            <motion.span
              key="approve"
              variants={fadeOnly}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="flex"
            >
              <Button
                variant="secondary"
                size="sm"
                onClick={(event) => approve(document.activeElement === event.currentTarget)}
                className="max-sm:w-full"
                data-testid="sign-off-approve"
              >
                <Icon name="sealCheck" className="size-4" />
                Mark as Approved
              </Button>
            </motion.span>
          )}
        </AnimatePresence>
        {canManage && share ? (
          <>
            <Button
              ref={reopenButton}
              variant="secondary"
              size="sm"
              onClick={() => setReopening(true)}
              data-testid="sign-off-reopen"
            >
              <Icon name="refresh" className="size-4" />
              Reopen review
            </Button>
            <ReopenReviewDialog
              open={reopening}
              onClose={() => setReopening(false)}
              projectId={project.id}
              share={share}
              onReopened={reopened}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The client's note, in curly quotes: from the `sm` breakpoint up, two lines
 * at most with Show note when it's longer; below it, behind Show note. The
 * bar's height follows (its `layout`), and the note fades.
 */
function SignOffNote({ note }: { note: string }) {
  const wide = useMediaQuery(WIDE);
  const noteId = useId();
  const clamped = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  // Whether two lines hold it, measured where it's shown clamped, and again as the bar narrows or
  // widens (a window resize within `sm` and up re-renders nothing, but rewraps the note).
  useLayoutEffect(() => {
    const element = clamped.current;
    if (!element) {
      setOverflows(false);
      return;
    }
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [note, wide, expanded]);

  const toggleable = !wide || overflows || expanded;
  const shown = wide || expanded;
  return (
    <>
      <AnimatePresence initial={false}>
        {shown ? (
          <motion.p
            key="note"
            ref={clamped}
            id={noteId}
            variants={fadeOnly}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={`text-body whitespace-pre-line text-ink-2 wrap-break-word ${expanded ? "" : "line-clamp-2"}`}
            data-testid="sign-off-note"
          >
            {quoted(note)}
          </motion.p>
        ) : null}
      </AnimatePresence>
      {toggleable ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={noteId}
          onClick={() => setExpanded((open) => !open)}
          className="-ml-1 inline-flex min-h-11 items-center rounded-kbd px-1 text-meta font-semibold text-brand-text hover:underline active:opacity-70"
          data-testid="sign-off-note-toggle"
        >
          {expanded ? "Hide note" : "Show note"}
        </button>
      ) : null}
    </>
  );
}
