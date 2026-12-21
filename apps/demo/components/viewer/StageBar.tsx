"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode, Ref } from "react";
import { LIVE_COPY } from "@/lib/live/live-outcome";
import { duration, instant, useRevealVariants, useSwapVariants } from "@/lib/motion";
import { useMediaQuery } from "@/lib/use-media-query";
import { Button } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import { LiveNotice, type LiveNoticeLine } from "./LiveNotice";
import { LiveRouteMenu, type LivePage } from "./LiveRouteMenu";
import type { SurfacePick } from "./surface";
import { SurfaceSwitch } from "./SurfaceSwitch";

/** The live site's controls, while it's on the stage. */
export interface LiveControls {
  route: string;
  back: string | null;
  forward: string | null;
  pages: readonly LivePage[];
  onNavigate: (route: string) => void;
  onReload: () => void;
  reloading: boolean;
}

interface StageBarProps {
  /** What the stage shows: the live site, or the snapshot (picked, or the fallback). */
  shown: SurfacePick;
  onPick: (pick: SurfacePick) => void;
  /** Why Live site can't be picked now; null when it can. */
  liveUnavailable: string | null;
  /** Back, Forward, the route menu and Reload, on the live site; null on the snapshot. */
  live: LiveControls | null;
  /** The snapshot's own controls (`SnapshotBar`, embedded), on the snapshot. */
  snapshot: ReactNode;
  /** The snapshot's capture notes (`SnapshotNotes`, embedded): a full-width row under the controls. */
  snapshotNotes: ReactNode;
  notice: LiveNoticeLine | null;
  retrying: boolean;
  onRetry: () => void;
  onUseSnapshot: () => void;
  onReloadAfterEnd: () => void;
  reloadingAfterEnd: boolean;
  barRef: Ref<HTMLDivElement>;
}

/**
 * One bar above the stage, in the page flow, never over the site (M1, U25):
 * the Live site / Snapshot switch, then the live site's Back, address and
 * Reload, or the snapshot's own controls in the same spot (U3, N9), and a
 * notice row under them. On phones Back and Reload stay as icons and Forward
 * moves into the address's menu (U23).
 */
export function StageBar({
  shown,
  onPick,
  liveUnavailable,
  live,
  snapshot,
  snapshotNotes,
  notice,
  retrying,
  onRetry,
  onUseSnapshot,
  onReloadAfterEnd,
  reloadingAfterEnd,
  barRef,
}: StageBarProps) {
  const phone = useMediaQuery("(max-width: 639px)");
  const reveal = useRevealVariants();
  const swap = useSwapVariants();
  return (
    <motion.div
      variants={reveal}
      initial="hidden"
      animate="visible"
      data-testid="stage-bar"
      className="rounded-card bg-panel p-1 ring-1 ring-line"
    >
      {/*
        A labelled group, not a toolbar: every control is its own Tab stop (no roving
        tabindex), so it doesn't promise a toolbar's arrow keys. Items start-aligned, so the
        switch stays level with the first row when the snapshot's notes stack under it.
      */}
      <div ref={barRef} role="group" aria-label="Site" className="flex min-w-0 items-start gap-2">
        <SurfaceSwitch value={shown} onChange={onPick} liveUnavailable={liveUnavailable} />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={live ? "live" : "snapshot"}
            variants={swap}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="flex min-w-0 flex-1 items-center gap-2"
          >
            {live ? <LiveBarControls live={live} phone={phone} /> : snapshot}
          </motion.div>
        </AnimatePresence>
      </div>
      {/* Empty (and hidden) unless the last capture failed or got only part of the page. */}
      <div className="flex flex-col gap-2 px-1 pt-2 empty:hidden">{snapshotNotes}</div>
      <LiveNotice
        notice={notice}
        retrying={retrying}
        reloading={reloadingAfterEnd}
        onRetry={onRetry}
        onUseSnapshot={onUseSnapshot}
        onReload={onReloadAfterEnd}
      />
    </motion.div>
  );
}

function LiveBarControls({ live, phone }: { live: LiveControls; phone: boolean }) {
  const reloadLabel = live.reloading ? LIVE_COPY.reloading : LIVE_COPY.reload;
  return (
    <>
      <BarButton
        icon="chevronLeft"
        label="Back"
        testId="live-back"
        onClick={live.back === null ? null : () => live.onNavigate(live.back as string)}
      />
      {phone ? null : (
        <BarButton
          icon="chevronRight"
          label="Forward"
          testId="live-forward"
          onClick={live.forward === null ? null : () => live.onNavigate(live.forward as string)}
        />
      )}
      <LiveRouteMenu
        route={live.route}
        pages={live.pages}
        onNavigate={live.onNavigate}
        forward={
          phone
            ? {
                route: live.forward,
                onForward: () => live.forward !== null && live.onNavigate(live.forward),
              }
            : null
        }
      />
      <BarButton
        icon="refresh"
        label={reloadLabel}
        testId="live-reload"
        busy={live.reloading}
        onClick={live.reloading ? null : live.onReload}
      />
    </>
  );
}

interface BarButtonProps {
  icon: IconName;
  /** Name and tooltip alike (W27, W37). */
  label: string;
  testId: string;
  /** Null: unavailable (aria-disabled, so focus stays on it). */
  onClick: (() => void) | null;
  busy?: boolean;
}

/** An icon button in the bar, 44 px square; Reload's icon turns while it loads. */
function BarButton({ icon, label, testId, onClick, busy = false }: BarButtonProps) {
  const reduce = useReducedMotion();
  const spinning = busy && !reduce;
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      // Busy (Reload's `Reloading…`) stays at full strength; unavailable (Back at the start) dims.
      busy={busy}
      aria-disabled={onClick === null || undefined}
      data-testid={testId}
      onClick={onClick ?? undefined}
    >
      <motion.span
        className="inline-flex"
        animate={{ rotate: spinning ? 360 : 0 }}
        transition={
          spinning ? { duration: duration.loop, ease: "linear", repeat: Infinity } : instant
        }
      >
        <Icon name={icon} className="size-5" />
      </motion.span>
    </Button>
  );
}
