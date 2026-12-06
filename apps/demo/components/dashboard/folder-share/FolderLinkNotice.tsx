"use client";

import { motion } from "motion/react";
import { useId } from "react";
import { useRevealVariants } from "@/lib/motion";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";

interface FolderLinkNoticeProps {
  /** Projects in the folder not on its link: unlinked, never added, or their link changed. */
  count: number;
  onAdd: () => void;
  onHide: () => void;
}

/**
 * Above the folder's projects, for a member who can manage client review links (U30): how many
 * aren't on the folder link yet, with Add (the dialog's Add view) and Hide. Projects moved or
 * made into the folder wait here, since they never join by themselves (Decision 1). It enters
 * and leaves in the folder page's AnimatePresence.
 */
export function FolderLinkNotice({ count, onAdd, onHide }: FolderLinkNoticeProps) {
  const variants = useRevealVariants();
  const lineId = useId();
  return (
    <motion.section
      aria-label={COPY.noticeRegion}
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="rounded-panel bg-panel"
      data-testid="folder-link-notice"
    >
      {/*
        Phones (U30): the line takes the whole width and Add and Hide go on one row under it,
        rather than squeezing the line into three beside them. The icon is off there, as on
        ArchivedBanner, so the line and the buttons start at one edge.
      */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-2 pl-4">
        <Icon name="link" className="size-4 shrink-0 text-ink-2 max-sm:hidden" />
        <p id={lineId} className="min-w-0 flex-1 py-1 text-body text-ink max-sm:basis-full">
          {COPY.notice(count)}
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={onAdd}
            // "Add", with what to: the line, for a screen reader that tabs straight to it.
            aria-describedby={lineId}
            data-testid="folder-link-notice-add"
          >
            <Icon name="plus" className="size-4" />
            {COPY.noticeAdd}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={onHide}
            aria-label={COPY.hideNotice}
            data-testid="folder-link-notice-hide"
          >
            <Icon name="close" className="size-5" />
          </Button>
        </div>
      </div>
    </motion.section>
  );
}
