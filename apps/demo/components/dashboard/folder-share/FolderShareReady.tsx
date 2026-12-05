"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useState } from "react";
import { useRevealVariants } from "@/lib/motion";
import { retryTasks } from "@/lib/share-client/folder-link-runner";
import { shareUrl } from "@/lib/share-client/api";
import { useNow } from "@/lib/use-now";
import { ownerLabel } from "@/lib/workspace-client/permission-copy";
import type { FolderLinkEntry } from "@/lib/workspace/types";
import { FormAlert } from "../../auth/FormAlert";
import { CopyLinkField } from "../../review-link/CopyLinkField";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { Skeleton } from "../../ui/Skeleton";
import { ShareSettingRow } from "../../viewer/ShareSettingRow";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import { focusAfterLeaving, notOnLinkCount, onLinkCount } from "./folder-share-entries";
import { FolderShareEntry } from "./FolderShareEntry";
import { FolderShareRowState } from "./FolderShareRowState";
import type { FolderShareController } from "./use-folder-share-dialog";

/** Focus on a row's action once it's on screen, else on the list's disclosure. */
function focusAction(projectId: string | null): void {
  requestAnimationFrame(() => {
    const target = projectId
      ? document.querySelector<HTMLElement>(`[data-entry-action="${CSS.escape(projectId)}"]`)
      : null;
    (target ?? document.querySelector<HTMLElement>("[data-entries-toggle]"))?.focus();
  });
}

interface FolderShareReadyProps {
  ctrl: FolderShareController;
  folderName: string;
  /** The link's token as the workspace already knows it: the field shows before the read. */
  token: string | null;
}

/**
 * View 3 (U29): the link and Copy, the projects on it with the chip their guests see (Remove for
 * a member who can manage links), and the ones not on it yet (Add for that member, else who to
 * ask). Above them, whatever didn't work: a run's failures with Try again, a failed read or
 * revoke, or that someone made the link first.
 */
export function FolderShareReady({ ctrl, folderName, token }: FolderShareReadyProps) {
  const reveal = useRevealVariants();
  const now = useNow();
  const listId = useId();
  const notOnTitleId = useId();
  const notOnSummaryId = useId();
  const [open, setOpen] = useState(true);
  const { link, listed, canManage, failures } = ctrl;
  const url = token ? shareUrl(token) : null;
  const onCount = onLinkCount(listed);
  const waiting = link ? notOnLinkCount(link.pending, ctrl.overlay) : 0;
  const retrying = retryTasks(failures).length > 0;

  const undo = async (entry: FolderLinkEntry, shareId: string) => {
    const outcome = await ctrl.undo(entry, shareId);
    if (outcome === "added" || outcome === "failed") return;
    // It couldn't go back (its link changed): the row leaves, and focus moves on with it.
    const next = focusAfterLeaving(listed, entry.projectId);
    ctrl.dropRow(entry);
    focusAction(next);
  };

  return (
    <div className="flex flex-col gap-4" data-testid="folder-share-ready">
      {ctrl.exists ? <FormAlert tone="note" message={COPY.exists} /> : null}
      {failures.size ? (
        <div className="flex flex-col gap-3" data-testid="folder-share-failures">
          <FormAlert message={COPY.someFailed(failures.size)} />
          <ul className="flex flex-col gap-2">
            {[...failures].map(([projectId, state]) => (
              <FolderShareRowState
                key={projectId}
                name={ctrl.nameOf(projectId)}
                state={state}
                folderName={folderName}
              />
            ))}
          </ul>
          {retrying && canManage ? (
            <Button
              variant="secondary"
              onClick={ctrl.sending ? undefined : () => void ctrl.tryAgain()}
              aria-disabled={ctrl.sending || undefined}
              className="self-start max-sm:self-stretch"
            >
              <Icon name="refresh" className="size-4" />
              {COPY.tryAgain}
            </Button>
          ) : null}
        </div>
      ) : null}
      {ctrl.revokeError ? <FormAlert message={ctrl.revokeError} /> : null}
      {ctrl.loadFailed ? (
        <div className="flex flex-col gap-3">
          <FormAlert message={COPY.loadFailed(folderName)} />
          <Button
            variant="secondary"
            // aria-disabled while it reads: still focusable, and a press does nothing.
            onClick={ctrl.loading ? undefined : () => void ctrl.fetchLink()}
            aria-disabled={ctrl.loading || undefined}
            className="self-start max-sm:self-stretch"
          >
            <Icon name="refresh" className="size-4" />
            {COPY.tryAgain}
          </Button>
        </div>
      ) : null}
      {url ? (
        <CopyLinkField
          url={url}
          label={COPY.linkLabel}
          openLabel={null}
          testId="folder-link-url"
          className=""
        />
      ) : null}
      {ctrl.loadFailed ? null : !link ? (
        <div className="flex flex-col gap-2" data-testid="folder-share-loading">
          <p role="status" className="sr-only">
            {COPY.loading}
          </p>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-11 rounded-row" />
          ))}
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            {listed.length ? (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={listId}
                onClick={() => setOpen(!open)}
                className="-ml-1 inline-flex min-h-11 items-center gap-1 self-start rounded-kbd px-1 text-body font-semibold text-ink hover:text-brand-text active:opacity-70"
                data-entries-toggle
                data-testid="folder-share-entries-toggle"
              >
                {COPY.onLink(onCount)}
                <Icon name={open ? "chevronUp" : "chevronDown"} className="size-4" />
              </button>
            ) : (
              // Focusable from code only: where focus lands when the last row leaves.
              <p
                tabIndex={-1}
                className="text-body text-muted outline-none"
                data-entries-toggle
                data-testid="folder-share-none-on-link"
              >
                {COPY.noneOnLink}
              </p>
            )}
            <AnimatePresence initial={false}>
              {open && listed.length ? (
                <motion.ul
                  key="entries"
                  id={listId}
                  variants={reveal}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="flex flex-col gap-2"
                >
                  <AnimatePresence mode="popLayout" initial={false}>
                    {listed.map(({ entry, state }) => (
                      <FolderShareEntry
                        key={entry.projectId}
                        entry={entry}
                        name={ctrl.nameOf(entry.projectId)}
                        state={state}
                        now={now}
                        canManage={canManage}
                        onRemove={() => void ctrl.remove(entry)}
                        onUndo={(shareId) => void undo(entry, shareId)}
                      />
                    ))}
                  </AnimatePresence>
                </motion.ul>
              ) : null}
            </AnimatePresence>
          </div>
          {waiting > 0 ? (
            <ShareSettingRow
              icon="link"
              titleId={notOnTitleId}
              title={COPY.notOnLink}
              summary={
                canManage
                  ? COPY.notOnLinkSummary(waiting)
                  : COPY.notOnLinkAsk(waiting, ownerLabel(ctrl.ownerName))
              }
              summaryId={notOnSummaryId}
              testId="folder-share-not-on-link"
              aside={
                canManage ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void ctrl.openAdd()}
                    aria-describedby={`${notOnTitleId} ${notOnSummaryId}`}
                    data-add-pending
                    data-testid="folder-share-add-pending"
                  >
                    <Icon name="plus" className="size-4" />
                    {COPY.addAside}
                  </Button>
                ) : null
              }
            />
          ) : null}
        </>
      )}
    </div>
  );
}
