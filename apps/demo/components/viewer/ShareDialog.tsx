"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { useSwapVariants } from "@/lib/motion";
import { clientNameError, storedClientName } from "@/lib/share/client-name";
import { inviteMessage, type InviteDetails } from "@/lib/share/invite-copy";
import { closure } from "@/lib/share/review-state";
import {
  INVITE_CLOSED,
  INVITE_FINISHED,
  INVITE_PAUSED,
  type InviteResult,
} from "@/lib/share-client/invites";
import type { SyncStatus } from "@/lib/share-client/owner-sync";
import type { Result } from "@/lib/store/store";
import type { ProjectShare } from "@/lib/store/types";
import { useMediaQuery } from "@/lib/use-media-query";
import { useNow } from "@/lib/use-now";
import { ownerLabel } from "@/lib/workspace-client/permission-copy";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { StateArt } from "../ui/line-art/StateArt";
import { ShareInviteStep } from "./ShareInviteStep";
import { ShareLinkSkeleton } from "./ShareLinkSkeleton";
import { ShareReadOnlyStep } from "./ShareReadOnlyStep";
import type { SettingsFocus, ShareReview } from "./share-review";
import { ShareSettingsStep } from "./ShareSettingsStep";
import { panelId, SHARE_TABS, ShareTabs, tabId, type ShareTab } from "./ShareTabs";
import { useShareInvites } from "./use-share-invites";

interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  share: ProjectShare | undefined;
  url: string | null;
  status: SyncStatus;
  /** Why the project is too big to share, so no link is made; null when it fits. */
  tooBig: string | null;
  /** The link is being made (opening the window makes it): a placeholder holds its place. */
  creating: boolean;
  revoking: boolean;
  error: string | null;
  /** The link's review window, Extend and Pause, as its Settings step shows them. */
  review: ShareReview;
  /** Sets the link's password, or with null removes it; resolves with the server's answer. */
  onPasswordChange: (password: string | null) => Promise<Result>;
  /** The project's id, for the Settings step's sign-off history. */
  projectId: string;
  /** The project's name, as the invitation names it. */
  projectName: string;
  /** The company guests see (the workspace's name), as the invitation names it. */
  company: string;
  /** Saves who the link is for (blank clears it); resolves with the server's answer. */
  onClientNameChange: (name: string) => Promise<Result>;
  /** Emails the link to these addresses; resolves with what came of it. */
  onSendInvites: (addresses: string[]) => Promise<InviteResult>;
  /** Says a send went (a toast). */
  onInvitesSent: (message: string) => void;
  /**
   * The dialog steps aside for a confirmation (closing the review, revoking)
   * and opens again after it: the control the question came from, which gets
   * focus back rather than the Close button.
   */
  returnFocus?: "window" | "revoke" | "reopen" | "signoff" | null;
  onCreate: () => void;
  onRetry: () => void;
  onRevoke: () => void;
  /**
   * The member may make, change and revoke the link (`links.manage`). Without
   * it the window only sends and syncs a link someone else made, and says who
   * to ask for the rest.
   */
  canManage: boolean;
  /** The workspace owner's name, for "Ask {Owner}"; null until they give one. */
  ownerName: string | null;
  /** The switch went off while this window tried to make the link: it says so above the rest. */
  refused: boolean;
  /** The folder whose guest link the project is also on, by name; null when it's on none. */
  folderLinkName: string | null;
}

const TITLE = "Share with clients";
const DESCRIPTION =
  "Clients can view and add comments, and edit their own until they're resolved. Only your team can resolve or delete them.";
const alsoOnFolderLink = (folder: string) => `This project is also on the ${folder} folder link.`;
const GONE =
  "This project's share link no longer works. It was revoked, or the server no longer has it. Create a new link to share again.";
/** Without the review-links switch: there's nothing to create, so each line says who can. */
const readOnly = (owner: string) => ({
  noLink: `This project has no share link yet. Ask ${owner} to create one.`,
  gone: `This project's share link no longer works. It was revoked, or the server no longer has it. Ask ${owner} to create a new one.`,
  closed: `The review window has closed, so clients can't comment. Ask ${owner} to reopen it.`,
  paused: `Comments are paused, so clients can't comment. Ask ${owner} to resume them.`,
  finished: `This review is finished, so clients can't comment. Ask ${owner} to reopen it.`,
});
const REFUSED = "You can no longer create or change share links.";
const NAME_SAVE_FAILED = "The client name didn't save. Check your connection and try again.";
/** How long "Saved" stands in for "Optional" beside the client's name. */
const NAME_SAVED_MS = 3000;

/** Why invites can't go while the link doesn't take comments, and which setting puts it right. */
const BLOCKED = {
  open: null,
  closed: { message: INVITE_CLOSED, focus: "extend" },
  "comments-paused": { message: INVITE_PAUSED, focus: "pause" },
  "signed-off": { message: INVITE_FINISHED, focus: "reopen" },
} as const satisfies Record<string, { message: string; focus: SettingsFocus } | null>;

/** Phones: a bottom sheet with tabs. */
const PHONE = "(max-width: 39.999rem)";

const RADIO = '[role="radiogroup"] [role="radio"][tabindex="0"]';

/**
 * Where focus goes back to inside the link view after a question: the window's choice; Reopen,
 * when "Reopen the review" was cancelled; after a Reopen, the history's disclosure where there
 * is one (U24), else the window's choice (`querySelector` takes the first in the page's order).
 */
const RETURN_TARGETS = {
  window: RADIO,
  reopen: "[data-reopen]",
  signoff: `[data-testid="sign-off-history-toggle"], ${RADIO}`,
} as const;

/**
 * The Share window. Opening it makes the link, so it opens on the link's
 * steps: a placeholder while the link is made, or why it couldn't be, with
 * a way to try again. With the link: 1, who's reviewing and how it reaches
 * them (client name, email invites, other ways, the link itself), and 2,
 * its settings (review window, password). On phones, a bottom sheet with
 * Invite and Settings tabs. Revoke link and Done stay at the bottom. Without
 * `canManage`, nothing is made: the link, if there's one that works, can be
 * sent and synced, and the rest says who to ask.
 */
export function ShareDialog({
  open,
  onClose,
  share,
  url,
  status,
  tooBig,
  creating,
  revoking,
  error,
  review,
  onPasswordChange,
  projectId,
  projectName,
  company,
  onClientNameChange,
  onSendInvites,
  onInvitesSent,
  returnFocus = null,
  onCreate,
  onRetry,
  onRevoke,
  canManage,
  ownerName,
  refused,
  folderLinkName,
}: ShareDialogProps) {
  const now = useNow();
  const phone = useMediaQuery(PHONE);
  const swap = useSwapVariants();
  const errorId = useId();
  const tabsId = useId();
  const gone = status.phase === "gone";
  // The store shows a new link before the server has kept it. Hold the link view until it has, so
  // a refused save doesn't flash a link (and announce "Link created.") and then take it back.
  const linked = Boolean(share && url && !gone && !creating);
  const linkedView = useRef<HTMLDivElement>(null);
  const createView = useRef<HTMLDivElement>(null);
  const revokeButton = useRef<HTMLButtonElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const wasLinked = useRef(linked);
  const ask = readOnly(ownerLabel(ownerName));

  // Phones' tab, and which way the last switch went (for the slide).
  const [tab, setTab] = useState<{ value: ShareTab; direction: number }>({
    value: "invite",
    direction: 1,
  });
  const chooseTab = (value: ShareTab) => {
    const from = SHARE_TABS.findIndex((item) => item.value === tab.value);
    const to = SHARE_TABS.findIndex((item) => item.value === value);
    setTab({ value, direction: to >= from ? 1 : -1 });
  };
  /**
   * "Go to settings" asks for a setting's focus (`settingsFocus`); the Settings step takes it once
   * it's on screen and says so (it's cleared). On a phone that's after the Invite tab has faded
   * out, whenever that is.
   */
  const [settingsFocus, setSettingsFocus] = useState<SettingsFocus | null>(null);

  // The client's name as typed, for this link; null shows the saved one.
  const shareId = share?.id ?? null;
  const [nameDraft, setNameDraft] = useState<{ shareId: string | null; value: string } | null>(
    null,
  );
  const [nameState, setNameState] = useState<{ status: string; error: string | null }>({
    status: "",
    error: null,
  });
  const savedName = share?.clientName ?? "";
  const nameValue = nameDraft?.shareId === shareId ? nameDraft.value : savedName;

  const invites = useShareInvites({ shareId, onSend: onSendInvites, onSent: onInvitesSent });

  // Each save's number: only the latest one's "Saved" fades back to "Optional".
  const nameSave = useRef(0);
  const savedTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
    },
    [],
  );

  const commitName = async () => {
    const invalid = clientNameError(nameValue);
    if (invalid) {
      setNameState({ status: "", error: invalid });
      return;
    }
    if (storedClientName(nameValue) === (share?.clientName ?? null)) {
      setNameDraft(null);
      setNameState((current) => ({ ...current, error: null }));
      return;
    }
    const save = ++nameSave.current;
    const saving = nameValue;
    setNameState({ status: "Saving…", error: null });
    const result = await onClientNameChange(saving);
    if (save !== nameSave.current) return;
    if (!result.ok) {
      setNameState({ status: "", error: result.error || NAME_SAVE_FAILED });
      return;
    }
    // Typing on while it saved keeps what was typed; the next blur or Enter saves that.
    setNameDraft((current) => (current && current.value !== saving ? current : null));
    setNameState({ status: "Saved", error: null });
    if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => {
      if (save !== nameSave.current) return;
      setNameState((current) =>
        current.status === "Saved" ? { ...current, status: "" } : current,
      );
    }, NAME_SAVED_MS);
  };

  // Creating the link replaces the focused Create button with the link view; the link going
  // away (revoked, or gone in another tab) does the reverse. Carry focus to the view's main
  // control (the client's name, or Create), so it doesn't fall to the page behind the modal.
  useEffect(() => {
    if (open && linked !== wasLinked.current) {
      const view = linked ? linkedView.current : createView.current;
      if (view && !view.contains(document.activeElement)) {
        const main = view.querySelector<HTMLElement>("[data-view-focus]");
        (main ?? view.querySelector<HTMLElement>("button"))?.focus();
      }
    }
    wasLinked.current = linked;
  }, [open, linked]);

  // Back from a confirmation: focus returns to the window's selected choice (the new one, if
  // confirmed) or to Revoke, where the keyboard user left off. Runs after the Dialog's own
  // first focus (child effects run first), so it wins over the Close button.
  useEffect(() => {
    if (!open || !returnFocus) return;
    const target =
      returnFocus === "revoke"
        ? revokeButton.current
        : linkedView.current?.querySelector<HTMLElement>(RETURN_TARGETS[returnFocus]);
    target?.focus();
  }, [open, returnFocus]);

  // A refused create swaps the placeholder for why there's no link: Done is the way on.
  useEffect(() => {
    if (open && refused) doneButton.current?.focus();
  }, [open, refused]);

  const openSettings = (target: SettingsFocus) => {
    if (phone) chooseTab("settings");
    setSettingsFocus(target);
  };

  // Finished wins over paused, and paused over a closed window: Reopen resumes and extends too,
  // and Extend never resumes. `now` is 0 before the browser has a clock: never closed then.
  const notTaking = share
    ? closure(
        {
          reviewEndsAt: share.reviewEndsAt,
          commentsPaused: share.commentsPausedAt !== undefined,
          signedOff: share.signOff !== undefined,
        },
        now,
      )
    : "open";
  const details: InviteDetails | null =
    share && url
      ? {
          company,
          project: projectName,
          client: storedClientName(nameValue),
          link: url,
          reviewEndsAt: share.reviewEndsAt,
          hasPassword: share.passwordSetAt !== undefined,
          // The other ways' message says what an email sent now would.
          ...(now ? { sentAt: now } : {}),
        }
      : null;

  const inviteStep = (step: number | null) =>
    share && url && details ? (
      <ShareInviteStep
        step={step}
        clientName={{
          value: nameValue,
          onChange: (value) => {
            setNameDraft({ shareId, value });
            setNameState((current) => ({
              status: "",
              error: current.error ? clientNameError(value) : null,
            }));
          },
          onCommit: () => void commitName(),
          status: nameState.status,
          error: nameState.error,
        }}
        invites={invites}
        blocked={BLOCKED[notTaking]}
        onOpenSettings={openSettings}
        message={inviteMessage(details)}
        url={url}
        share={share}
        status={status}
        onRetry={onRetry}
      />
    ) : null;

  const settingsStep = (step: number | null) =>
    share ? (
      <ShareSettingsStep
        step={step}
        projectId={projectId}
        share={share}
        review={review}
        onPasswordChange={onPasswordChange}
        revoking={revoking}
        focus={settingsFocus}
        onFocused={() => setSettingsFocus(null)}
      />
    ) : null;

  const readOnlyBody =
    share && url && details ? (
      <ShareReadOnlyStep
        message={inviteMessage(details)}
        url={url}
        closed={
          notTaking === "signed-off"
            ? ask.finished
            : notTaking === "comments-paused"
              ? ask.paused
              : notTaking === "closed"
                ? ask.closed
                : null
        }
        owner={ownerLabel(ownerName)}
        share={share}
        status={status}
        onRetry={onRetry}
      />
    ) : null;

  const linkedBody = !canManage ? (
    readOnlyBody
  ) : phone ? (
    <div className="flex flex-col gap-4">
      <ShareTabs value={tab.value} onChange={chooseTab} panelIdPrefix={tabsId} />
      <AnimatePresence mode="wait" initial={false} custom={tab.direction}>
        <motion.div
          key={tab.value}
          role="tabpanel"
          id={panelId(tabsId, tab.value)}
          aria-labelledby={tabId(tabsId, tab.value)}
          custom={tab.direction}
          variants={swap}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="flex flex-col gap-4"
        >
          {tab.value === "invite" ? inviteStep(null) : settingsStep(null)}
        </motion.div>
      </AnimatePresence>
    </div>
  ) : (
    <div className="flex flex-col gap-4">
      {inviteStep(1)}
      {settingsStep(2)}
    </div>
  );

  const done = (
    <Button
      ref={doneButton}
      size="sm"
      onClick={onClose}
      data-testid="share-done"
      // Without a link or a way to make one, Done is where focus starts.
      data-autofocus={!canManage && !linked ? true : undefined}
    >
      Done
    </Button>
  );

  const footer = !canManage ? (
    <div className="flex items-center justify-end gap-3">{done}</div>
  ) : linked ? (
    <div className="flex items-center justify-between gap-3">
      <Button
        ref={revokeButton}
        variant="danger-ghost"
        size="sm"
        aria-disabled={revoking || undefined}
        onClick={revoking ? undefined : onRevoke}
        data-return-focus="revoke"
      >
        <Icon name="trash" className="size-4" />
        {revoking ? "Revoking…" : "Revoke link"}
      </Button>
      {done}
    </div>
  ) : undefined;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={TITLE}
      description={
        folderLinkName ? `${DESCRIPTION} ${alsoOnFolderLink(folderLinkName)}` : DESCRIPTION
      }
      testId="share-dialog"
      fitKeyboard
      sheet
      // One size from the placeholder to the link, and for Invite and Settings on a phone's tabs.
      // Read-only has no tabs and no placeholder (except a refused create's), so its one short
      // panel sizes the sheet instead of floating at the top of an empty one.
      tall={canManage || refused}
      size="wide"
      art={<StateArt scene="invite" size="sm" still />}
      footer={footer}
    >
      {/* Always present, so the change is announced when the link view replaces Create. */}
      <p role="status" className="sr-only">
        {linked ? "Link created." : ""}
      </p>
      <AnimatePresence mode="popLayout" initial={false}>
        {linked ? (
          <motion.div
            key="linked"
            ref={linkedView}
            variants={swap}
            initial="hidden"
            animate="visible"
            exit="exit"
          >
            {linkedBody}
          </motion.div>
        ) : (
          <motion.div
            key="create"
            ref={createView}
            variants={swap}
            initial="hidden"
            animate="visible"
            exit="exit"
            // `relative`: popLayout positions the placeholder leaving against this view.
            className="relative"
          >
            {/* The placeholder fades into why there's no link (a failed or refused create). */}
            <AnimatePresence mode="popLayout" initial={false}>
              {creating ? (
                <motion.div
                  key="making"
                  variants={swap}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                >
                  <ShareLinkSkeleton />
                </motion.div>
              ) : (
                <motion.div
                  key="no-link"
                  variants={swap}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="flex flex-col gap-4"
                >
                  {refused ? (
                    <p role="alert" className="flex items-start gap-2 text-body text-danger">
                      <Icon name="alert" className="mt-1 size-4 shrink-0" />
                      <span>{REFUSED}</span>
                    </p>
                  ) : null}
                  {!canManage ? (
                    <NoLinkTile gone={gone} text={gone ? ask.gone : ask.noLink} />
                  ) : (
                    // Why there's no link: a failure in the danger tone, a project too big or a
                    // link gone in the tile's. Each but too big has its way forward.
                    <div
                      className={`flex flex-col items-start gap-4 rounded-card p-4 sm:p-5 ${
                        error && !tooBig ? "bg-danger-soft text-danger" : "bg-tile text-ink-2"
                      }`}
                      data-testid="share-link-problem"
                    >
                      <p
                        role="alert"
                        id={errorId}
                        className="flex items-start gap-2 text-body text-pretty"
                      >
                        <Icon name="alert" className="mt-1 size-4 shrink-0" />
                        <span>{tooBig ?? error ?? GONE}</span>
                      </p>
                      {/* Too big to share: no button, as there's nothing to try again. */}
                      {tooBig ? null : (
                        <Button
                          onClick={onCreate}
                          aria-describedby={errorId}
                          className="max-sm:w-full"
                          data-view-focus
                          data-testid="create-share-link"
                        >
                          <Icon name="link" className="size-4" />
                          {error ? "Try again" : "Create a new link"}
                        </Button>
                      )}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </Dialog>
  );
}

/**
 * Why there's no link, for a member who can't make one: a link that stopped
 * working is news (an alert); none yet isn't. Neither has a button.
 */
function NoLinkTile({ gone, text }: { gone: boolean; text: string }) {
  return (
    <div
      className="flex flex-col items-start gap-4 rounded-card bg-tile p-4 text-ink-2 sm:p-5"
      data-testid="share-link-problem"
    >
      <p role={gone ? "alert" : undefined} className="flex items-start gap-2 text-body text-pretty">
        <Icon name={gone ? "alert" : "link"} className="mt-1 size-4 shrink-0" />
        <span>{text}</span>
      </p>
    </div>
  );
}
