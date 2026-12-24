"use client";

import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import { ConfirmDialog } from "../ui/ConfirmDialog";

const COPY = SITE_ACCESS_COPY.removeConfirm;

interface RemoveSiteAccessDialogProps {
  open: boolean;
  /** The removal is on its way: the dialog stays up, saying so, until it's answered. */
  pending: boolean;
  onConfirm: () => void;
  /** Back to the site access dialog. */
  onClose: () => void;
  /** Where focus goes as it closes, instead of its opener (`Dialog`'s `returnFocus`). */
  returnFocus?: () => HTMLElement | null;
}

/** Remove site access? (W18, U20): danger, Cancel focused first. */
export function RemoveSiteAccessDialog({
  open,
  pending,
  onConfirm,
  onClose,
  returnFocus,
}: RemoveSiteAccessDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      title={COPY.title}
      description={COPY.body}
      confirmLabel={COPY.confirm}
      pending={pending}
      pendingLabel={COPY.pending}
      onConfirm={onConfirm}
      returnFocus={returnFocus}
    />
  );
}
