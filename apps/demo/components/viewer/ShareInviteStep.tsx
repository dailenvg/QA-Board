"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, type ComponentProps, type ReactNode } from "react";
import { usePopVariants } from "@/lib/motion";
import { minutesLeft, sendLabel, sentToLine } from "@/lib/share-client/invites";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { InviteChipsField } from "./InviteChipsField";
import { ShareClientNameField } from "./ShareClientNameField";
import { ShareOtherWays } from "./ShareOtherWays";
import { ShareStep } from "./ShareStep";
import type { SettingsFocus } from "./share-review";
import type { ShareInvites } from "./use-share-invites";

interface ShareInviteStepProps {
  /** Null on a phone's tab, which needs no number. */
  step: number | null;
  clientName: ComponentProps<typeof ShareClientNameField>;
  invites: ShareInvites;
  /**
   * Why invitations can't go now (comments paused, or the review window
   * closed), and the setting that changes it; null while they can.
   */
  blocked: { message: string; focus: SettingsFocus } | null;
  /**
   * What clients will find that doesn't stop a send (a folder link where no project takes
   * comments, D6): shown as the closed notice is, read with Send, and Send stays on.
   */
  notice?: string | null;
  /**
   * Takes the owner to that setting (Pause, or Extend), to take comments again. Left out where
   * no refusal has a setting (a folder link has no window of its own).
   */
  onOpenSettings?: (focus: SettingsFocus) => void;
  /** The invitation as a message, for Messages. */
  message: string;
  url: string;
  /** How many different people the link's invitations have reached. */
  invitedCount: number;
  /** Under the other ways: a project link's sync notice. */
  after?: ReactNode;
}

/** Where "Go to settings" goes after the server refused a send for the link's closure. */
const REFUSAL_FOCUS: Partial<Record<string, SettingsFocus>> = {
  "review-closed": "extend",
  "comments-paused": "pause",
  "signed-off": "reopen",
};

/** Why Send is off, read with it. */
function sendBlocker(invites: ShareInvites, closed: string | null): string | null {
  if (closed) return closed;
  if (invites.waitSeconds > 0) return `Wait ${minutesLeft(invites.waitSeconds)} to send more.`;
  if (invites.chips.length === 0) return "Add at least one email address to send.";
  if (!invites.ready && !invites.sending) return "Remove the marked addresses first.";
  return null;
}

/**
 * Step 1, who's reviewing and how it reaches them: the client's name, then
 * email (the main way: chips and Send, with how many people it has reached),
 * then the other ways (Messages, Copy link), and what follows them (`after`:
 * a project link's notice, only when it's uploading or out of sync). The
 * project and folder Share dialogs both use it.
 */
export function ShareInviteStep({
  step,
  clientName,
  invites,
  blocked,
  notice = null,
  onOpenSettings,
  message,
  url,
  invitedCount: invited,
  after,
}: ShareInviteStepProps) {
  const variants = usePopVariants();
  const blockerId = useId();
  const errorId = useId();
  const closed = blocked?.message ?? null;
  const blocker = sendBlocker(invites, closed);
  const count = invites.chips.length;
  const error = closed ?? invites.error;
  // An error says what's in the way; the notice, only what clients will find, while nothing is.
  const shown = error ?? notice;
  const settings = blocked?.focus ?? (invites.failure ? REFUSAL_FOCUS[invites.failure] : undefined);
  return (
    <ShareStep step={step} title="Who's reviewing?" testId="share-invite-step">
      <ShareClientNameField {...clientName} />
      <InviteChipsField
        chips={invites.chips}
        onChange={invites.setChips}
        readOnly={invites.sending}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-meta text-muted" data-testid="invites-sent">
          <Icon name={invited ? "check" : "mail"} className="size-4 shrink-0" />
          {sentToLine(invited)}
        </p>
        <Button
          // Off while anything's in the way (a closed window included): only the reason is read.
          onClick={blocker === null ? () => void invites.send() : undefined}
          aria-disabled={blocker !== null || invites.sending || undefined}
          aria-describedby={
            `${blocker ? blockerId : ""} ${shown ? errorId : ""}`.trim() || undefined
          }
          className="max-sm:w-full"
          data-testid="send-invites"
        >
          <Icon name="send" className="size-4" />
          {sendLabel(count, invites.sending)}
        </Button>
        {blocker ? (
          <span id={blockerId} className="sr-only">
            {blocker}
          </span>
        ) : null}
      </div>
      <AnimatePresence initial={false}>
        {shown ? (
          <motion.div
            key={error ? "invite-error" : "invite-notice"}
            variants={variants}
            initial="hidden"
            animate="visible"
            exit="exit"
            role={error ? "alert" : undefined}
            id={errorId}
            className="flex flex-col items-start gap-2 rounded-tile bg-danger-soft p-3 text-meta text-danger"
            data-testid={error ? "invite-error" : "invite-notice"}
          >
            <p className="flex items-start gap-2">
              <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
              <span>{shown}</span>
            </p>
            {error && settings && onOpenSettings ? (
              <Button variant="secondary" size="sm" onClick={() => onOpenSettings(settings)}>
                Go to settings
              </Button>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
      <ShareOtherWays message={message} url={url} unavailable={closed} />
      {after}
    </ShareStep>
  );
}
