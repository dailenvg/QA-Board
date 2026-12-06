"use client";

import { retryTasks } from "@/lib/share-client/folder-link-runner";
import { FormAlert } from "../../auth/FormAlert";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import { FolderShareRowState } from "./FolderShareRowState";
import type { FolderShareController } from "./use-folder-share-dialog";

interface FolderShareFailuresProps {
  ctrl: FolderShareController;
  folderName: string;
}

/**
 * What the last run couldn't add, each with its reason, and Try again for those that can go
 * again (U28, U39): on View 3 after linking, and on the Add view when an Add stays there.
 */
export function FolderShareFailures({ ctrl, folderName }: FolderShareFailuresProps) {
  const { failures } = ctrl;
  if (failures.size === 0) return null;
  const retrying = retryTasks(failures).length > 0;
  return (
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
      {retrying && ctrl.canManage ? (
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
  );
}
