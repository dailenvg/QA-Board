"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { firstShown } from "@/lib/first-shown";
import type { ClientBrand } from "@/lib/share/types";
import type { ReviewerReviewState } from "../overview/welcome/reviewer-stories";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { useTopBarItem, useTopBarItems } from "../viewer/top-bar-items";
import { ReviewGuide } from "./ReviewGuide";

/** Set once the guide has opened by itself in this browser, for every shared link. */
const SEEN_KEY = "squint:review-guide-seen";

function seenBefore(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    // Storage blocked: show it, as on a first visit.
    return false;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // Not remembered; it opens again next visit.
  }
}

interface ReviewGuideTriggerProps {
  /**
   * The review didn't take comments on arrival (its window closed, or comments
   * paused): the guide's steps don't apply now, so it waits.
   */
  reviewClosed: boolean;
  token: string;
  brand: ClientBrand;
  /** The shared project's name, for the guide's invitation. */
  project: string;
  /** Who the link is for, for the guide's invitation; null: "invited you". */
  client: string | null;
  /** The link's review window in hours, for the guide's last step; null for no limit. */
  reviewWindowHours: number | null;
  /** Where an Extend moved the window's end, and whether comments are paused, for that step. */
  review: ReviewerReviewState;
}

/**
 * The shared review's "How it works" button and guide. The guide opens by
 * itself on a client's first visit in this browser (unless the review window
 * has closed or comments are paused, which doesn't count as that visit), and
 * from the button any time (on a phone held sideways, from the bar's "..."
 * menu). Render it on the client only: it reads localStorage on mount.
 */
export function ReviewGuideTrigger({
  reviewClosed,
  token,
  brand,
  project,
  client,
  reviewWindowHours,
  review,
}: ReviewGuideTriggerProps) {
  const [firstVisit] = useState(() => !reviewClosed && !seenBefore());
  const [open, setOpen] = useState(firstVisit);
  const button = useRef<HTMLButtonElement>(null);

  // A layout effect runs before the dialog's focus trap notes where focus was: opened by
  // itself, the guide then hands focus back to this button on close, the way back in.
  useLayoutEffect(() => {
    if (!firstVisit) return;
    markSeen();
    button.current?.focus({ preventScroll: true });
  }, [firstVisit]);

  const bar = useTopBarItems();
  useTopBarItem("guide", {
    label: "How it works",
    icon: "help",
    onSelect: () => setOpen(true),
    testId: "top-bar-guide",
  });

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        ref={button}
        onClick={() => setOpen(true)}
        className="max-sm:size-11 max-sm:px-0 sideways-phone:hidden"
        data-testid="review-guide-button"
      >
        <Icon name="help" className="size-5" />
        {/* Named by its text (sr-only on phones), so the spoken name matches the visible one. */}
        <span className="max-sm:sr-only">How it works</span>
      </Button>
      <ReviewGuide
        open={open}
        onClose={() => setOpen(false)}
        // To the way back in, whichever way the phone is held by then.
        returnFocus={() => firstShown(button.current, bar?.trigger())}
        token={token}
        brand={brand}
        project={project}
        client={client}
        reviewWindowHours={reviewWindowHours}
        review={review}
      />
    </>
  );
}
