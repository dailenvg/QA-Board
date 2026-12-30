"use client";

import type { ReactNode } from "react";
import type { ProjectStatus } from "@/lib/store/status";
import type { Project } from "@/lib/store/types";
import { useMediaQuery } from "@/lib/use-media-query";
import { ButtonLink } from "../ui/ButtonLink";
import { Icon } from "../ui/Icon";
import { SegmentedControl } from "../ui/SegmentedControl";
import { StatusChip } from "../ui/StatusChip";
import { TopBarMenu } from "./TopBarMenu";
import { useTopBarItem, useTopBarNote, type TopBarItems } from "./top-bar-items";
import type { ViewerMode } from "./types";

interface ViewerTopBarProps {
  /** What the "..." menu holds, on a phone held sideways (`TopBarMenu`). */
  bar: TopBarItems;
  project: Project;
  /** A way back (owner) or the logo (shared link). */
  leading: ReactNode;
  status: ProjectStatus;
  /**
   * The team's stage menu (`StageMenu`): beside the status from 640px up, and first among the
   * actions on phones, so the title keeps its width. Guests have none.
   */
  stage?: ReactNode;
  /** Null while the mode the viewer opens in is still being worked out: neither is selected. */
  mode: ViewerMode | null;
  onMode: (mode: ViewerMode) => void;
  /** The live site behind this project, opened in a new tab. */
  originalUrl: string | null;
  /** Project-level actions next to the original-site link, such as Export. */
  actions: ReactNode;
  /** The breakpoint switcher, on website projects. */
  breakpoints?: ReactNode;
  /** Why Comment mode is off right now, such as a closed review window; it stays visible. */
  commentLocked?: string;
  /** A rule along the top edge in `guest-accent`: a shared link's company color. */
  accentRule?: boolean;
  /**
   * Keeps the title readable (about 20 characters, from tablets up) by wrapping the controls
   * to a second row instead: a shared link, whose brand lockup and extra actions crowd one row.
   */
  titleFirst?: boolean;
}

/**
 * Leading slot, project name, status and the team's stage, Browse/Comment toggle, the
 * breakpoint switcher (websites), actions, and the original site link. A phone held sideways has
 * no height to spare, so there it's one row: Browse and Comment as icons, the main action (Share,
 * or a guest's Finish review), and the rest in a "..." menu. By CSS, so the server's page has it
 * too. It still wraps, for very large text.
 */
export function ViewerTopBar({
  bar,
  project,
  leading,
  status,
  stage,
  mode,
  onMode,
  originalUrl,
  actions,
  breakpoints,
  commentLocked,
  accentRule = false,
  titleFirst = false,
}: ViewerTopBarProps) {
  const wide = useMediaQuery("(min-width: 640px)");
  useTopBarNote("status", <StatusChip status={status} />);
  useTopBarItem(
    "original",
    originalUrl
      ? {
          label: "Original site",
          name: "Original site, opens in a new tab",
          icon: "external",
          href: originalUrl,
          external: true,
          testId: "top-bar-original",
        }
      : null,
  );
  // The title row's least width. Beside the status, the stage (up to about 136px) needs room
  // too: without it the chips overflow onto the controls and the title shrinks to nothing, so
  // from 640px up the row keeps 384px (about 8 characters of title) and the controls wrap
  // below it instead. Guests never have a stage, so `titleFirst` keeps its own minimum.
  const titleRoom = stage ? "sm:min-w-96" : titleFirst ? "md:min-w-80" : "";
  return (
    // Its own layer, so the Export menu opens over the snapshot bar and pins below it.
    <header className="relative z-40 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-panel bg-panel p-2">
      {accentRule ? (
        <span
          aria-hidden="true"
          data-testid="accent-rule"
          className="pointer-events-none absolute inset-x-6 top-0 h-1 rounded-b-pill bg-guest-accent dark:bg-guest-accent-dark"
        />
      ) : null}
      {leading}
      {/*
       * With `titleFirst` the title outranks the controls: from tablets up it keeps about 20
       * characters beside its status, and when that doesn't fit, the controls wrap below it.
       */}
      <div
        className={`flex min-w-40 flex-1 items-center gap-2 ${titleRoom} sideways-phone:min-w-24`}
      >
        <h1 title={project.name} className="truncate text-heading font-bold">
          {project.name}
        </h1>
        <StatusChip status={status} className="sideways-phone:hidden" />
        {wide ? stage : null}
      </div>
      {/*
       * Phones: the mode switch fills the row, and when the breakpoints and actions don't
       * fit beside it (Export, Share, sync retry, original site) they wrap to their own row
       * instead of pushing the bar off-screen.
       */}
      <div className="flex flex-wrap items-center justify-end gap-2 max-sm:w-full sideways-phone:w-auto">
        <SegmentedControl
          label="Mode"
          layoutId="viewer-mode-thumb"
          tone="brand"
          value={mode}
          onChange={onMode}
          labels="upright"
          className="max-sm:flex-1 max-sm:[&>button]:flex-1 sideways-phone:flex-none sideways-phone:[&>button]:flex-none"
          options={[
            {
              value: "browse",
              label: "Browse",
              icon: "pointer",
              // C is off while commenting is locked, so the tooltip doesn't offer it.
              title: commentLocked ? undefined : "Browse (C)",
              testId: "mode-browse",
            },
            {
              value: "comment",
              label: "Comment",
              icon: "messagePlus",
              title: "Comment (C)",
              testId: "mode-comment",
              disabled: Boolean(commentLocked),
              disabledReason: commentLocked,
            },
          ]}
        />
        {breakpoints}
        {/* Wraps too, so large text or a long countdown can't push the bar off-screen. */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {wide ? null : stage}
          {actions}
          {originalUrl ? (
            <ButtonLink
              href={originalUrl}
              external
              variant="secondary"
              size="icon"
              className="sideways-phone:hidden"
              ariaLabel="Open the original site in a new tab"
            >
              <Icon name="external" className="size-5" />
            </ButtonLink>
          ) : null}
          <TopBarMenu bar={bar} />
        </div>
      </div>
    </header>
  );
}
