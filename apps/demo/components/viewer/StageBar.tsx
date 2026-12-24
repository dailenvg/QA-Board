"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode, Ref } from "react";
import { LIVE_COPY } from "@/lib/live/live-outcome";
import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import { duration, instant, useRevealVariants, useSwapVariants } from "@/lib/motion";
import { useMediaQuery } from "@/lib/use-media-query";
import { Button } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import { LiveNotice, type LiveNoticeLine } from "./LiveNotice";
import { LIVE_PIN_COPY } from "./live-pin-copy";
import { LiveRouteMenu, type LivePage } from "./LiveRouteMenu";
import { useViewerSiteAccess } from "./site-access-context";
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
  /** Hide pins is on (U36, W57). */
  pinsHidden: boolean;
  onTogglePins: () => void;
}

interface StageBarProps {
  /** What the stage shows: the live site, or the snapshot (picked, or the fallback). */
  shown: SurfacePick;
  onPick: (pick: SurfacePick) => void;
  /** Back, Forward, the route menu and Reload, on the live site; null on the snapshot. */
  live: LiveControls | null;
  /** The snapshot's own controls (`SnapshotBar`, embedded), on the snapshot. */
  snapshot: ReactNode;
  /** The snapshot's capture notes (`SnapshotNotes`, embedded): a full-width row under the controls. */
  snapshotNotes: ReactNode;
  /** "Back to live site" (W36), while a card put the snapshot on the stage for now; else null. */
  onBackToLive: (() => void) | null;
  /** What the last Hide pins toggle did (W57), said politely; empty before the first. */
  pinsStatus: string;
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
 * notice row under them. On phones Back and Reload stay as icons, and Forward,
 * Hide pins and the site access lock move into the address's menu (U23).
 */
export function StageBar({
  shown,
  onPick,
  live,
  snapshot,
  snapshotNotes,
  onBackToLive,
  pinsStatus,
  notice,
  retrying,
  onRetry,
  onUseSnapshot,
  onReloadAfterEnd,
  reloadingAfterEnd,
  barRef,
}: StageBarProps) {
  const phone = useMediaQuery("(max-width: 639px)");
  // Where site access is offered (D37): the lock on the live site (W28; in the address's menu on
  // phones) and Add site access beside a login (W7e).
  const siteAccess = useViewerSiteAccess();
  const onSiteAccess = siteAccess ? () => siteAccess.open("bar") : null;
  const onNoticeSiteAccess = siteAccess ? () => siteAccess.open("notice") : null;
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
        <SurfaceSwitch value={shown} onChange={onPick} />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={live ? "live" : "snapshot"}
            variants={swap}
            initial="hidden"
            animate="visible"
            exit="exit"
            // On phones the snapshot's row wraps: Back to live site takes a row of its own under
            // the snapshot's controls, so neither is squeezed beside the switch (no short label).
            className={`flex min-w-0 flex-1 items-center gap-2 ${live ? "" : "max-sm:flex-wrap"}`}
          >
            {live ? (
              <LiveBarControls live={live} phone={phone} onSiteAccess={onSiteAccess} />
            ) : (
              <>
                {snapshot}
                {onBackToLive ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0 max-sm:w-full"
                    data-testid="back-to-live"
                    onClick={(event) => {
                      // The button leaves with the snapshot's controls: focus goes to Live site
                      // in the switch, now picked, rather than falling to the page (WCAG 2.4.3).
                      const liveOption = event.currentTarget
                        .closest('[role="group"]')
                        ?.querySelector<HTMLElement>('[data-testid="surface-live"]');
                      onBackToLive();
                      liveOption?.focus();
                    }}
                  >
                    {LIVE_COPY.backToLive}
                  </Button>
                ) : null}
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
      {/* Empty (and hidden) unless the last capture failed or got only part of the page. */}
      <div className="flex flex-col gap-2 px-1 pt-2 empty:hidden">{snapshotNotes}</div>
      <p role="status" className="sr-only" data-testid="pins-status">
        {pinsStatus}
      </p>
      <LiveNotice
        notice={notice}
        retrying={retrying}
        reloading={reloadingAfterEnd}
        onRetry={onRetry}
        onUseSnapshot={onUseSnapshot}
        onReload={onReloadAfterEnd}
        onSiteAccess={onNoticeSiteAccess}
      />
    </motion.div>
  );
}

interface LiveBarControlsProps {
  live: LiveControls;
  phone: boolean;
  onSiteAccess: (() => void) | null;
}

function LiveBarControls({ live, phone, onSiteAccess }: LiveBarControlsProps) {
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
        hidePins={phone ? { hidden: live.pinsHidden, onToggle: live.onTogglePins } : null}
        onSiteAccess={phone ? onSiteAccess : null}
      />
      <BarButton
        icon="refresh"
        label={reloadLabel}
        testId="live-reload"
        busy={live.reloading}
        onClick={live.reloading ? null : live.onReload}
      />
      {phone ? null : (
        <BarButton
          icon={live.pinsHidden ? "eye" : "eyeSlash"}
          label={live.pinsHidden ? LIVE_PIN_COPY.show : LIVE_PIN_COPY.hide}
          title={live.pinsHidden ? LIVE_PIN_COPY.showTip : LIVE_PIN_COPY.hideTip}
          // The label says what a press does (Hide / Show), so no aria-pressed as well: a
          // toggle whose name changes reads twice ("Show pins, pressed"). The H is spoken here.
          keyShortcuts="H"
          testId="hide-pins"
          onClick={live.onTogglePins}
        />
      )}
      {phone || !onSiteAccess ? null : (
        <BarButton
          icon="lock"
          label={SITE_ACCESS_COPY.edit}
          testId="site-access-lock"
          onClick={onSiteAccess}
        />
      )}
    </>
  );
}

interface BarButtonProps {
  icon: IconName;
  /** Name and tooltip alike (W27, W37). */
  label: string;
  /** A tooltip that adds the shortcut (W57); the label otherwise. */
  title?: string;
  /** Its shortcut, for assistive tech (`aria-keyshortcuts`); the tooltip shows it to the eye. */
  keyShortcuts?: string;
  testId: string;
  /** Null: unavailable (aria-disabled, so focus stays on it). */
  onClick: (() => void) | null;
  busy?: boolean;
}

/** An icon button in the bar, 44 px square; Reload's icon turns while it loads. */
function BarButton({
  icon,
  label,
  title = label,
  keyShortcuts,
  testId,
  onClick,
  busy = false,
}: BarButtonProps) {
  const reduce = useReducedMotion();
  const spinning = busy && !reduce;
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-keyshortcuts={keyShortcuts}
      title={title}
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
