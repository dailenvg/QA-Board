"use client";

import { motion, useReducedMotion } from "motion/react";
import { useState, type MouseEvent } from "react";
import { can } from "@/lib/auth/permissions";
import { focusHeading } from "@/lib/focus-heading";
import { useRevealVariants } from "@/lib/motion";
import { setCommentsPaused } from "@/lib/store/actions";
import type { Project } from "@/lib/store/types";
import { useNow } from "@/lib/use-now";
import { useWorkspaceAccess } from "@/lib/workspace-client/use-workspace-access";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { useToast } from "../ui/ToastProvider";
import { openUntil } from "./review-window-summary";
import { SignOffState } from "./SignOffState";

const COPY = {
  region: "Review status",
  headline: "Comments paused",
  readable: "Clients can still read every comment.",
  resume: "Resume",
  resuming: "Resuming…",
  resumed: "Comments resumed. Clients can comment again.",
  failed: "Couldn't resume comments.",
} as const;

/**
 * A slim bar under the viewer's top bar while the project's link doesn't take
 * comments by someone's decision: a client finished the review
 * (`SignOffState`), or else the team paused comments. One bar at a time, and
 * finished wins (U11). Its exit lives in the viewer's AnimatePresence; it
 * grows and shrinks with what it says (`layout`).
 */
export function ReviewStateNotice({ project }: { project: Project }) {
  const variants = useRevealVariants();
  // Reduced motion: the bar takes its new height at once (the note still fades).
  const reduce = useReducedMotion() ?? false;
  const signOff = project.share?.signOff;
  return (
    <motion.section
      aria-label={COPY.region}
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      layout={!reduce}
      data-testid="review-state-notice"
      data-state={signOff ? "finished" : "paused"}
      className="shrink-0 rounded-panel bg-panel"
    >
      {/* The section's `layout` resizes it by scaling: this counter-scales what it says, so the
          words and buttons keep their shape while the bar grows or shrinks around them. */}
      <motion.div layout={reduce ? false : "position"}>
        {signOff ? (
          <SignOffState project={project} signOff={signOff} />
        ) : (
          <PausedState project={project} />
        )}
      </motion.div>
    </motion.section>
  );
}

/**
 * The bar while comments are paused: since when, that clients can still
 * read, and Resume for members with the review-links switch (the others only
 * read it). Resume waits for the server; the bar then leaves and a toast
 * says so.
 */
function PausedState({ project }: { project: Project }) {
  const toast = useToast();
  const access = useWorkspaceAccess();
  const canManage = access !== null && can(access, "links.manage");
  // The time waits for the browser's clock and locale (`now` is 0 on the server).
  const now = useNow();
  const [resuming, setResuming] = useState(false);
  const pausedAt = project.share?.commentsPausedAt;

  const resume = async (hadFocus: boolean) => {
    setResuming(true);
    const result = await setCommentsPaused(project.id, false);
    setResuming(false);
    if (result.ok) {
      toast({ message: COPY.resumed });
      if (hadFocus) focusHeading();
      return;
    }
    toast({
      tone: "error",
      message: result.notAllowed ? result.error : COPY.failed,
      // The switch went off meanwhile: trying again can't work, so no Retry.
      ...(result.notAllowed
        ? {}
        : { action: { label: "Retry", onAction: () => void resume(false) } }),
    });
  };

  const onResume = (event: MouseEvent<HTMLButtonElement>) => {
    if (resuming) return;
    void resume(document.activeElement === event.currentTarget);
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-2 pl-4">
      <Icon name="pause" className="size-4 shrink-0 text-ink-2 max-sm:hidden" />
      <p className="min-w-0 flex-1 py-1 text-body text-muted">
        <span className="font-semibold text-ink">{COPY.headline}</span>
        {pausedAt !== undefined && now ? (
          <>
            {" since "}
            <time dateTime={new Date(pausedAt).toISOString()} className="text-ink">
              {openUntil(pausedAt)}
            </time>
            .
          </>
        ) : (
          "."
        )}
        {/* Beside Resume on phones there's no room to show it, so it's only read out there and
              the bar stays two lines (ArchivedBanner's way). Without Resume it has the room. */}
        <span className={canManage ? "max-sm:sr-only" : undefined}> {COPY.readable}</span>
      </p>
      {canManage ? (
        <Button
          variant="secondary"
          size="sm"
          onClick={onResume}
          aria-disabled={resuming || undefined}
          data-testid="review-state-resume"
        >
          <Icon name="play" className="size-4" />
          {resuming ? COPY.resuming : COPY.resume}
        </Button>
      ) : null}
    </div>
  );
}
