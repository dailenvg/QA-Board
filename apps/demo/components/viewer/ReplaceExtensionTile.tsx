"use client";

import { motion } from "motion/react";
import { useRevealVariants } from "@/lib/motion";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { replaceExtensionNote } from "./review-window-summary";

interface ReplaceExtensionTileProps {
  /** The window picked, as its choice reads ("3 days", "No limit"). */
  choice: string;
  /** Where the extension it would replace ends (epoch ms). */
  extendedUntil: number;
  onReplace: () => void;
  onKeep: () => void;
}

/**
 * Asked in place, under the window's choices, before a window replaces an
 * extension (D37): Undo can't bring the extension back. Nothing is sent
 * until Replace; Keep, or Escape inside it, puts the window back. Its words
 * are said by a polite status that's always there (in the Settings step), so
 * the tile's arrival and each choice arrowed to are heard. A keyed
 * motion element: it enters and leaves in its parent's AnimatePresence.
 */
export function ReplaceExtensionTile({
  choice,
  extendedUntil,
  onReplace,
  onKeep,
}: ReplaceExtensionTileProps) {
  const variants = useRevealVariants();
  return (
    <motion.div
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      // Escape keeps the extension here, before the dialog would close.
      data-popup-open
      onKeyDown={(event) => {
        if (event.key === "Escape") onKeep();
      }}
      className="flex flex-col gap-3 rounded-tile bg-warning-soft px-4 py-3 text-meta text-warning-text"
      data-testid="replace-extension"
    >
      {/* Not a live region itself: one mounted with its text is often not announced. The
          Settings step's persistent status says it (ShareSettingsStep). */}
      <p className="flex items-start gap-2">
        <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
        <span>{replaceExtensionNote(choice, extendedUntil)}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={onReplace}
          data-testid="replace-extension-yes"
        >
          Replace extension
        </Button>
        <Button variant="ghost" size="sm" onClick={onKeep} data-testid="replace-extension-keep">
          Keep extension
        </Button>
      </div>
    </motion.div>
  );
}
