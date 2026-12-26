"use client";

import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";

interface NewFolderButtonProps {
  /** The folder it creates in; null at the top level. */
  inside: string | null;
  onClick: () => void;
}

/**
 * New folder on Folders and folder pages in the app layout; on desktop the toolbar has it. On a
 * folder's page it's icon-only on phones, as Share beside it is, so the row has room for both.
 */
export function NewFolderButton({ inside, onClick }: NewFolderButtonProps) {
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={onClick}
      aria-label={inside ? `New folder in ${inside}` : undefined}
      data-testid="page-new-folder"
      className={`shrink-0 desktop:hidden ${inside ? "max-sm:size-11 max-sm:px-0" : ""}`}
    >
      <Icon name="folderPlus" className="size-5" />
      <span className={inside ? "max-sm:sr-only" : undefined}>New folder</span>
    </Button>
  );
}
