"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useSwapVariants } from "@/lib/motion";
import { shareUrl } from "@/lib/share-client/api";
import type { Folder, SquintData } from "@/lib/store/types";
import { useIsClient } from "@/lib/use-is-client";
import { ownerLabel } from "@/lib/workspace-client/permission-copy";
import { FormAlert } from "../../auth/FormAlert";
import { CopyLinkField } from "../../review-link/CopyLinkField";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Dialog } from "../../ui/Dialog";
import { Icon } from "../../ui/Icon";
import { StateArt } from "../../ui/line-art/StateArt";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import { groupRows, tasksFor } from "./folder-share-rows";
import { FolderShareChoose } from "./FolderShareChoose";
import { FolderShareFooter } from "./FolderShareFooter";
import { FolderShareProgress } from "./FolderShareProgress";
import { FolderShareReady } from "./FolderShareReady";
import { useFolderShareDialog, type FolderShareController } from "./use-folder-share-dialog";

interface FolderShareDialogProps {
  open: boolean;
  folder: Folder;
  /** The whole workspace, archived projects included (they're left out of the lists). */
  data: SquintData;
  /** Opened from the folder page's notice: on the Add view, and Cancel closes. */
  startAdd: boolean;
  onClose: () => void;
}

/** The description, one paragraph with no helper lines (U27, U39). */
function description(ctrl: FolderShareController, folderName: string): string | undefined {
  if (ctrl.view === "linking" || ctrl.view === "ready") return COPY.ready;
  if (!ctrl.canManage) return undefined;
  const { needsLink, shared } = groupRows(ctrl.rows);
  const lead =
    ctrl.view === "add"
      ? COPY.adding(folderName, ctrl.rows.length)
      : COPY.before(folderName, ctrl.rows.length);
  return [lead, shared.length ? COPY.bothWays : "", needsLink.length ? COPY.newWindow : ""]
    .filter(Boolean)
    .join(" ");
}

/**
 * "Share folder with clients" (4b-4 §5.3, U26-U44): one guest link for the projects added to it
 * from the folder. Before there's a link, the projects to put on it (View 1); while linking,
 * the progress (View 2); then the link, what's on it and what isn't yet (View 3), and the Add
 * view for those. Every result speaks through its own status, never a toast: toasts sit outside
 * the modal, and its focus trap keeps a keyboard from their actions (U26).
 */
export function FolderShareDialog({
  open,
  folder,
  data,
  startAdd,
  onClose,
}: FolderShareDialogProps) {
  const isClient = useIsClient();
  const swap = useSwapVariants();
  const content = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState(false);
  /** Back from the revoke question, or a failed revoke: focus returns to Revoke link. */
  const [backToRevoke, setBackToRevoke] = useState(false);
  /** Back from the Add view: focus returns to the Add that opened it (U39). */
  const backToAdd = useRef(false);
  const ctrl = useFolderShareDialog({ folder, data, startAdd, onClose });
  const close = () => {
    // Closing while linking finishes the project on its way and stops (U28).
    if (ctrl.view === "linking") ctrl.stop();
    onClose();
  };
  const token = ctrl.link?.token ?? ctrl.known?.token ?? null;
  const url = token && isClient ? shareUrl(token) : null;

  // A view replacing the one with focus: focus goes to the new view's first control (the first
  // box, Stop linking, Copy link), or back to the Add that opened the Add view.
  const { view, loading } = ctrl;
  useEffect(() => {
    const root = content.current?.querySelector<HTMLElement>(`[data-view="${view}"]`);
    if (!open || !root) return;
    if (backToAdd.current) {
      backToAdd.current = false;
      root.querySelector<HTMLElement>("[data-add-pending]")?.focus();
      return;
    }
    if (content.current?.contains(document.activeElement)) return;
    const target =
      root.querySelector<HTMLElement>("[data-view-focus], [data-autofocus]") ??
      root.querySelector<HTMLElement>("button, input");
    target?.focus();
  }, [open, view, loading]);

  const cancelAdd = () => {
    backToAdd.current = !startAdd;
    ctrl.cancelAdd();
  };

  const body = (() => {
    switch (view) {
      case "choose":
        return ctrl.canManage ? (
          <FolderShareChoose
            folderName={folder.name}
            rows={ctrl.rows}
            ticked={ctrl.ticked}
            onToggle={ctrl.toggle}
            loading={false}
            sending={ctrl.sending}
            replaced={ctrl.replaced}
            reviewWindow={ctrl.reviewWindow}
            onReviewWindow={ctrl.setReviewWindow}
          />
        ) : (
          <div
            className="flex items-start gap-2 rounded-card bg-tile p-4 text-body text-ink-2 sm:p-5"
            data-testid="folder-share-no-link"
          >
            <Icon name="link" className="mt-1 size-4 shrink-0" />
            <p className="text-pretty">{COPY.noLinkAsk(ownerLabel(ctrl.ownerName))}</p>
          </div>
        );
      case "add":
        return (
          <FolderShareChoose
            folderName={folder.name}
            rows={ctrl.rows}
            ticked={ctrl.ticked}
            onToggle={ctrl.toggle}
            loading={ctrl.loading}
            sending={ctrl.sending}
            replaced={ctrl.replaced}
            reviewWindow={ctrl.reviewWindow}
            onReviewWindow={ctrl.setReviewWindow}
          />
        );
      case "linking":
        return (
          <div className="flex flex-col gap-4">
            {url ? (
              <CopyLinkField
                url={url}
                label={COPY.linkLabel}
                openLabel={null}
                testId="folder-link-url"
                className=""
              />
            ) : null}
            <FolderShareProgress
              folderName={folder.name}
              run={ctrl.run}
              linkIds={ctrl.linkIds}
              nameOf={ctrl.nameOf}
              onStop={ctrl.stop}
              stopping={ctrl.stopRequested}
            />
          </div>
        );
      case "ready":
        return <FolderShareReady ctrl={ctrl} folderName={folder.name} token={url ? token : null} />;
    }
  })();

  const count = tasksFor(ctrl.rows, ctrl.ticked).length;
  return (
    <>
      <Dialog
        open={open && !confirming}
        onClose={close}
        title={COPY.title}
        description={description(ctrl, folder.name)}
        testId="folder-share-dialog"
        // A Create or Add on its way can't be left: its result shows here (U44).
        dismissible={!ctrl.sending}
        fitKeyboard
        sheet
        tall={ctrl.canManage}
        size="wide"
        art={<StateArt scene="invite" size="sm" still />}
        footer={
          <FolderShareFooter
            ctrl={ctrl}
            count={count}
            onCancel={view === "add" ? cancelAdd : close}
            onDone={close}
            onRevoke={() => {
              setBackToRevoke(true);
              setConfirming(true);
            }}
            backToRevoke={backToRevoke}
          />
        }
      >
        {/* One message at a time, replaced; always present, so each is heard (U26). */}
        <p role="status" className="sr-only" data-testid="folder-share-status">
          <span key={ctrl.status.n}>{ctrl.status.text}</span>
        </p>
        <div ref={content} className="flex flex-col gap-4">
          {view === "choose" || view === "add" ? <FormAlert message={ctrl.formError} /> : null}
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={view}
              data-view={view}
              variants={swap}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="relative"
            >
              {body}
            </motion.div>
          </AnimatePresence>
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={COPY.revokeTitle}
        description={COPY.revokeBody}
        confirmLabel={COPY.revoke}
        onConfirm={() => {
          setConfirming(false);
          void ctrl.revoke().then((revoked) => setBackToRevoke(!revoked));
        }}
      />
    </>
  );
}
