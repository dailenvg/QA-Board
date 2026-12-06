"use client";

import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";

interface FolderShareButtonProps {
  /** The folder has a guest link: the button carries the live-link dot. */
  linked: boolean;
  onClick: () => void;
}

/**
 * The folder page's Share (U25), beside its menu, as the viewer has one for a project: icon and
 * word, icon-only below 640px, named for the folder and whether its link is on.
 */
export function FolderShareButton({ linked, onClick }: FolderShareButtonProps) {
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={onClick}
      className="max-sm:size-11 max-sm:px-0"
      aria-label={linked ? COPY.buttonLinked : COPY.buttonLabel}
      data-testid="folder-share-button"
    >
      <span className="relative">
        <Icon name="link" className="size-5" />
        {linked ? (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 size-2 rounded-pill bg-resolved ring-2 ring-card forced-colors:bg-[CanvasText]"
          />
        ) : null}
      </span>
      <span className="max-sm:sr-only">{COPY.button}</span>
    </Button>
  );
}
