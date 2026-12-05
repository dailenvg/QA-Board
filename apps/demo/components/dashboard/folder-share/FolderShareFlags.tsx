import { BADGE_SHELL, NEUTRAL_BADGE } from "../../ui/StatusChip";
import { Icon } from "../../ui/Icon";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import type { SharedFlags } from "./folder-share-rows";

// Forced colors drop the fills: a CanvasText edge keeps each chip's shape.
const EDGE = "forced-colors:border forced-colors:border-[CanvasText]";

interface FolderShareFlagsProps {
  flags: SharedFlags;
  /** Its link changed under an Add: said first, in the short reason's words (W35). */
  linkChanged: boolean;
}

/**
 * What to know before putting an already-shared project on the folder link (D5, U27): another
 * client's name in the warning tone (the R1 risk, in words as well as colour), then client
 * comments, a password and a finished review as quiet badges. They describe its checkbox.
 */
export function FolderShareFlags({ flags, linkChanged }: FolderShareFlagsProps) {
  const { clientName, clientComments, hasPassword, finished } = flags;
  return (
    <>
      {linkChanged ? (
        <span className="w-full text-meta text-muted" data-testid="folder-share-row-note">
          {COPY.linkChanged}
        </span>
      ) : null}
      {clientName ? (
        <span
          className={`${BADGE_SHELL} max-w-full min-w-0 bg-warning-soft font-semibold text-warning-text ${EDGE}`}
          data-testid="folder-share-flag-client"
        >
          <Icon name="alert" className="size-4 shrink-0" />
          {/* A long client name truncates: the whole of it shows on hover. */}
          <span className="truncate" title={COPY.sharedWith(clientName)}>
            {COPY.sharedWith(clientName)}
          </span>
        </span>
      ) : null}
      {clientComments > 0 ? (
        <span className={`${BADGE_SHELL} ${NEUTRAL_BADGE} font-semibold ${EDGE}`}>
          <Icon name="message" className="size-4 shrink-0" />
          {COPY.clientComments(clientComments)}
        </span>
      ) : null}
      {hasPassword ? (
        <span className={`${BADGE_SHELL} ${NEUTRAL_BADGE} font-semibold ${EDGE}`}>
          <Icon name="lock" className="size-4 shrink-0" />
          {COPY.password}
        </span>
      ) : null}
      {finished ? (
        <span className={`${BADGE_SHELL} ${NEUTRAL_BADGE} font-semibold ${EDGE}`}>
          <Icon name="finish" className="size-4 shrink-0" />
          {COPY.finished}
        </span>
      ) : null}
    </>
  );
}
