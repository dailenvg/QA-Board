"use client";

import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import type { FolderShareController } from "./use-folder-share-dialog";

interface FolderShareFooterProps {
  ctrl: FolderShareController;
  /** Ticked projects: what Add counts. */
  count: number;
  onCancel: () => void;
  onDone: () => void;
  onRevoke: () => void;
  /** Focus starts on Revoke link when the dialog comes back from its question. */
  backToRevoke: boolean;
}

/**
 * The dialog's closing actions, pinned under its body (U44): Cancel and Create link, or Add
 * with its count; Revoke link and Done once there's a link; Done alone for a member who can't
 * manage links. A busy or empty primary stays focusable (`aria-disabled`) and does nothing.
 */
export function FolderShareFooter({
  ctrl,
  count,
  onCancel,
  onDone,
  onRevoke,
  backToRevoke,
}: FolderShareFooterProps) {
  const { view, canManage, sending } = ctrl;
  // Keyed, here and below: from one view's footer to the next, a focused button never turns
  // into another one in place (Done into Revoke link, Add into Done).
  const done = (
    <Button
      key="done"
      size="sm"
      onClick={onDone}
      // Without a link or a way to make one, Done is where focus starts (as ShareDialog's).
      data-autofocus={!canManage && view === "choose" ? true : undefined}
      data-testid="folder-share-done"
    >
      {COPY.done}
    </Button>
  );
  // A failed read leaves nothing to act on but leaving (U41).
  if (!canManage || view === "linking" || (view === "ready" && ctrl.loadFailed)) {
    return <div className="flex items-center justify-end gap-2">{done}</div>;
  }
  if (view === "ready") {
    return (
      <div className="flex items-center justify-between gap-2">
        <Button
          key="revoke"
          variant="danger-ghost"
          size="sm"
          aria-disabled={ctrl.revoking || undefined}
          onClick={ctrl.revoking ? undefined : onRevoke}
          data-autofocus={backToRevoke || undefined}
          data-testid="folder-share-revoke"
        >
          <Icon name="trash" className="size-4" />
          {ctrl.revoking ? COPY.revoking : COPY.revoke}
        </Button>
        {done}
      </div>
    );
  }
  const adding = view === "add";
  // Nothing ticked in the Add view: "Add 0 projects", inert on click and Enter (U39).
  const inert = sending || (adding && count === 0) || (adding && ctrl.loading);
  // While a Create or Add is sent, Cancel says it's unavailable and does nothing: Escape and
  // Close are off then too, so the result shows here (U44).
  const cancel = (
    <Button
      key="cancel"
      variant="secondary"
      size="sm"
      onClick={sending ? undefined : onCancel}
      aria-disabled={sending || undefined}
      className="max-sm:flex-1"
    >
      {COPY.cancel}
    </Button>
  );
  // The Add view's read failed: nothing to add, so Cancel alone (U41).
  if (adding && ctrl.loadFailed && ctrl.rows.length === 0) {
    return <div className="flex items-center justify-end gap-2">{cancel}</div>;
  }
  return (
    <div className="flex items-center justify-end gap-2">
      {cancel}
      <Button
        key="primary"
        size="sm"
        onClick={inert ? undefined : () => void (adding ? ctrl.add() : ctrl.create())}
        aria-disabled={inert || undefined}
        aria-busy={sending || undefined}
        className="max-sm:flex-1"
        data-testid={adding ? "folder-share-add" : "folder-share-create"}
      >
        {adding ? null : <Icon name="link" className="size-4" />}
        {adding
          ? sending
            ? COPY.addingButton
            : COPY.add(count)
          : sending
            ? COPY.creating
            : COPY.create}
      </Button>
    </div>
  );
}
