"use client";

import { AnimatePresence, motion } from "motion/react";
import { LIVE_COPY } from "@/lib/live/live-outcome";
import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import { useRevealVariants } from "@/lib/motion";
import { Button } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";

/** What the notice row says now, if anything. */
export type LiveNoticeLine =
  /** W40, at 5 s: the load is slow; the snapshot is offered. */
  | { kind: "slow" }
  /**
   * W7 or W25: why the live site can't show, with Retry live when it may next time. `login`:
   * it's behind one (W7e), where Add site access may help.
   */
  | { kind: "refused"; line: string; retry: boolean; login: boolean }
  /** W21: a re-mint failed. */
  | { kind: "ended" }
  /**
   * W60: the page loaded, but without the overlay, so pins can't show or be placed on it; the
   * snapshot is offered. `locked`: commenting is locked, so the line says only to see them.
   */
  | { kind: "pinless"; locked: boolean };

interface LiveNoticeProps {
  notice: LiveNoticeLine | null;
  retrying: boolean;
  reloading: boolean;
  onRetry: () => void;
  onUseSnapshot: () => void;
  onReload: () => void;
  /** Add site access beside a login (W7e), where it's offered (D37); null: the line alone (F6). */
  onSiteAccess: (() => void) | null;
}

/**
 * The StageBar's notice row (S2, U13): one line under the bar's controls,
 * never over the site. A status region that's always there, so each line is
 * read once as it arrives.
 */
export function LiveNotice({
  notice,
  retrying,
  reloading,
  onRetry,
  onUseSnapshot,
  onReload,
  onSiteAccess,
}: LiveNoticeProps) {
  const variants = useRevealVariants();
  return (
    <div role="status" data-testid="live-notice">
      <AnimatePresence initial={false}>
        {notice ? (
          <motion.div
            key={notice.kind}
            variants={variants}
            initial="hidden"
            animate="visible"
            exit="exit"
            // 44 px whether or not it has a button, so a line alone doesn't hug the bar's edge
            // and the bar keeps its height as one line gives way to the next.
            className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 pt-2 pl-3"
          >
            <Icon name={iconOf(notice)} className="size-4 shrink-0 text-muted" />
            <p className="min-w-0 flex-1 text-meta text-ink">{lineOf(notice)}</p>
            <NoticeAction
              notice={notice}
              retrying={retrying}
              reloading={reloading}
              onRetry={onRetry}
              onUseSnapshot={onUseSnapshot}
              onReload={onReload}
              onSiteAccess={onSiteAccess}
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/** A slow load only informs; anything else is a problem. */
function iconOf(notice: LiveNoticeLine): IconName {
  return notice.kind === "slow" ? "info" : "alert";
}

function lineOf(notice: LiveNoticeLine): string {
  if (notice.kind === "slow") return LIVE_COPY.slow;
  if (notice.kind === "pinless") return notice.locked ? LIVE_COPY.pinlessLocked : LIVE_COPY.pinless;
  if (notice.kind === "ended") return LIVE_COPY.ended;
  return notice.line;
}

/**
 * The row's one action: Use snapshot, Retry live, Reload or Add site access; none for a lasting
 * reason.
 */
function NoticeAction({
  notice,
  retrying,
  reloading,
  onRetry,
  onUseSnapshot,
  onReload,
  onSiteAccess,
}: { notice: LiveNoticeLine } & Omit<LiveNoticeProps, "notice">) {
  if (notice.kind === "slow" || notice.kind === "pinless") {
    return (
      <Button variant="secondary" size="sm" onClick={onUseSnapshot}>
        {LIVE_COPY.useSnapshot}
      </Button>
    );
  }
  if (notice.kind === "refused" && notice.login && onSiteAccess) {
    return (
      <Button
        variant="secondary"
        size="sm"
        busy={retrying}
        onClick={retrying ? undefined : onSiteAccess}
        data-testid="live-add-site-access"
      >
        {retrying ? LIVE_COPY.retrying : SITE_ACCESS_COPY.add}
      </Button>
    );
  }
  const busy = notice.kind === "ended" ? reloading : retrying;
  const label =
    notice.kind === "ended"
      ? reloading
        ? LIVE_COPY.reloading
        : LIVE_COPY.reload
      : retrying
        ? LIVE_COPY.retrying
        : LIVE_COPY.retry;
  if (notice.kind === "refused" && !notice.retry) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      busy={busy}
      onClick={busy ? undefined : notice.kind === "ended" ? onReload : onRetry}
    >
      {label}
    </Button>
  );
}
