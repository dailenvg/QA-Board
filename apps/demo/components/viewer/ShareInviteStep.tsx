"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, type ComponentProps, type ReactNode } from "react";
import { usePopVariants } from "@/lib/motion";
import { minutesLeft, sendLabel, sentToLine } from "@/lib/share-client/invites";
import { Button } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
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
   * Why Send can't go that isn't the link's closure (a folder link with no projects on it yet):
   * read with Send and shown in the danger tone as `blocked` is, with no setting to go to, and
   * only Copy link stays, as on a closed link. Its `action`, when there is one, is the box's
   * button where "Go to settings" would be (Share folder's Add).
   */
  cannotSend?: CannotSend | null;
  /**
   * The step's own blockers (`blocked`, `cannotSend`) aren't alerts: they're there from the start
   * and read with Send. A send's answer still is. Left out by the project dialog, whose closed box
   * stays an alert.
   */
  quietBlockers?: boolean;
  /**
   * What clients will find that doesn't stop a send (a folder link where no project takes
   * comments, D6): shown where the closed notice is, in a neutral tone (it isn't an error), read
   * with Send, and Send stays on.
   */
  notice?: string | null;
  /**
   * Takes the owner to that setting (Pause, or Extend), to take comments again. Left out where
   * no refusal has a setting (a folder link has no window of its own).
   */
  onOpenSettings?: (focus: SettingsFocus) => void;
  /**
   * Share folder's line under Send once a send went (`message`, null otherwise), and what
   * forgets it as the field's text changes. Not a live region: the dialog's own status says it.
   * Left out by the project dialog, which says it in a toast.
   */
  sent?: { message: string | null; onType: () => void };
  /** The invitation as a message, for Messages. */
  message: string;
  url: string;
  /** How many different people the link's invitations have reached. */
  invitedCount: number;
  /** Under the other ways: a project link's sync notice. */
  after?: ReactNode;
}

/** Why Send can't go, and the box's way forward, if it has one. */
export interface CannotSend {
  message: string;
  action?: { label: string; icon: IconName; onClick: () => void };
}

/** Where "Go to settings" goes after the server refused a send for the link's closure. */
const REFUSAL_FOCUS: Partial<Record<string, SettingsFocus>> = {
  "review-closed": "extend",
  "comments-paused": "pause",
  "signed-off": "reopen",
};

/** What's in the way of a send, in the danger tone. */
const ERROR_TONE = "bg-danger-soft text-danger";
/**
 * What clients will find, which isn't wrong and doesn't stop Send: the step's neutral inner card,
 * as its setting rows have it, with FormAlert's note icon and ink.
 */
const NOTICE_TONE = "bg-card text-ink-2 ring-1 ring-line ring-inset";

/** Why Send is off, read with it. */
function sendBlocker(invites: ShareInvites, stop: string | null): string | null {
  if (stop) return stop;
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
  cannotSend = null,
  quietBlockers = false,
  notice = null,
  sent,
  onOpenSettings,
  message,
  url,
  invitedCount: invited,
  after,
}: ShareInviteStepProps) {
  const variants = usePopVariants();
  const blockerId = useId();
  // One id each: the box on its way out keeps its own, so Send is never described by it.
  const errorId = useId();
  const noticeId = useId();
  const closed = blocked?.message ?? null;
  const stop = closed ?? cannotSend?.message ?? null;
  // What the box offers for an empty folder link (its Add); a closed link has Go to settings.
  const action = closed === null ? cannotSend?.action : undefined;
  const blocker = sendBlocker(invites, stop);
  // An empty folder link's reason is the box Send already points at: said once, not twice.
  const ownLine = blocker !== null && !(closed === null && cannotSend !== null);
  const count = invites.chips.length;
  const error = stop ?? invites.error;
  // An error says what's in the way; the notice, only what clients will find, while nothing is.
  const shown = error ?? notice;
  const shownId = error ? errorId : noticeId;
  // A send's answer is announced; a blocker the step opened with is only read with Send.
  const alert = error !== null && (!quietBlockers || invites.error !== null);
  const settings = blocked?.focus ?? (invites.failure ? REFUSAL_FOCUS[invites.failure] : undefined);
  return (
    <ShareStep step={step} title="Who's reviewing?" testId="share-invite-step">
      <ShareClientNameField {...clientName} />
      <InviteChipsField
        chips={invites.chips}
        onChange={invites.setChips}
        readOnly={invites.sending}
        onType={sent?.onType}
      />
      <div className="flex flex-col gap-2">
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
              `${ownLine ? blockerId : ""} ${shown ? shownId : ""}`.trim() || undefined
            }
            className="max-sm:w-full"
            data-testid="send-invites"
          >
            <Icon name="send" className="size-4" />
            {sendLabel(count, invites.sending)}
          </Button>
          {ownLine ? (
            <span id={blockerId} className="sr-only">
              {blocker}
            </span>
          ) : null}
        </div>
        <AnimatePresence initial={false}>
          {sent?.message ? (
            <motion.p
              key="invite-sent"
              variants={variants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="flex items-start gap-2 text-meta text-resolved-text"
              data-testid="invite-sent-line"
            >
              <Icon name="check" className="mt-0.5 size-4 shrink-0" />
              {sent.message}
            </motion.p>
          ) : null}
        </AnimatePresence>
      </div>
      <AnimatePresence initial={false}>
        {shown ? (
          <motion.div
            key={error ? "invite-error" : "invite-notice"}
            variants={variants}
            initial="hidden"
            animate="visible"
            exit="exit"
            role={alert ? "alert" : undefined}
            id={shownId}
            className={`flex flex-col items-start gap-2 rounded-tile p-3 text-meta ${
              error ? ERROR_TONE : NOTICE_TONE
            }`}
            data-testid={error ? "invite-error" : "invite-notice"}
          >
            <p className="flex items-start gap-2">
              <Icon name={error ? "alert" : "info"} className="mt-0.5 size-4 shrink-0" />
              <span>{shown}</span>
            </p>
            {error && settings && onOpenSettings ? (
              <Button variant="secondary" size="sm" onClick={() => onOpenSettings(settings)}>
                Go to settings
              </Button>
            ) : null}
            {error && action ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={action.onClick}
                data-testid="invite-error-action"
              >
                <Icon name={action.icon} className="size-4" />
                {action.label}
              </Button>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
      <ShareOtherWays message={message} url={url} unavailable={stop} />
      {after}
    </ShareStep>
  );
}
