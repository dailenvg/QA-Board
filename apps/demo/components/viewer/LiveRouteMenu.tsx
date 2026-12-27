"use client";

import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import { Icon } from "../ui/Icon";
import { LIVE_PIN_COPY } from "./live-pin-copy";
import { Menu, type MenuItem } from "../ui/Menu";

/** A page of the live site, with the comments placed on it. */
export interface LivePage {
  route: string;
  count: number;
}

interface LiveRouteMenuProps {
  /** The frame's page now, as the overlay reported it. */
  route: string;
  /** Pages with comments, most first (W38). */
  pages: readonly LivePage[];
  onNavigate: (route: string) => void;
  /** Phones: Forward is in this menu, not in the bar (U23). Null on wider screens. */
  forward: { route: string | null; onForward: () => void } | null;
  /** Phones: Hide pins is in this menu too (U36, W57). Null on wider screens. */
  hidePins?: { hidden: boolean; onToggle: () => void } | null;
  /** Phones, where it's offered (D37): Edit site access is in this menu, not the bar (U23, W38). */
  onSiteAccess?: (() => void) | null;
}

const TRIGGER =
  "flex min-h-11 w-full min-w-20 min-[360px]:min-w-24 items-center gap-2 rounded-pill bg-card px-4 text-left text-body text-ink ring-1 ring-line ring-inset transition-colors hover:bg-hover active:bg-seg active:press-tint aria-expanded:bg-hover";

/** W38's empty line: a note, never an item, so it reads at full strength. */
export const NO_PAGES = "No comments on any page yet.";

function commentCount(count: number): string {
  return count === 1 ? "1 comment" : `${count} comments`;
}

/**
 * The menu's items: Forward, Hide pins and Edit site access on phones, then the pages with
 * comments (none: see `NO_PAGES`).
 */
export function liveRouteItems(
  route: string,
  pages: readonly LivePage[],
  onNavigate: (route: string) => void,
  forward: LiveRouteMenuProps["forward"],
  hidePins: LiveRouteMenuProps["hidePins"] = null,
  onSiteAccess: LiveRouteMenuProps["onSiteAccess"] = null,
): MenuItem[] {
  const items: MenuItem[] = [];
  if (forward) {
    items.push({
      id: "forward",
      label: "Forward",
      icon: "chevronRight",
      disabled: forward.route === null,
      onSelect: forward.onForward,
    });
  }
  if (hidePins) {
    items.push({
      id: "hide-pins",
      label: hidePins.hidden ? LIVE_PIN_COPY.show : LIVE_PIN_COPY.hide,
      icon: hidePins.hidden ? "eye" : "eyeSlash",
      onSelect: hidePins.onToggle,
    });
  }
  if (onSiteAccess) {
    items.push({
      id: "site-access",
      label: SITE_ACCESS_COPY.edit,
      icon: "lock",
      onSelect: onSiteAccess,
    });
  }
  for (const page of pages) {
    items.push({
      id: `page:${page.route}`,
      label: page.route,
      count: page.count,
      name: `${page.route}, ${commentCount(page.count)}`,
      group: "Pages with comments",
      current: page.route === route,
      onSelect: () => onNavigate(page.route),
    });
  }
  return items;
}

/**
 * The StageBar's address (U9, W38): the frame's page, read-only, never the
 * live host. Long routes are cut from the start, so the end of the path (the
 * page itself) stays in view; the full route is in the name. It opens the
 * pages with comments, and on phones Forward, Hide pins and Edit site access too. With no pages,
 * it says so: under those two on a phone, else as the trigger's reason (a menu
 * needs an item).
 */
export function LiveRouteMenu({
  route,
  pages,
  onNavigate,
  forward,
  hidePins = null,
  onSiteAccess = null,
}: LiveRouteMenuProps) {
  const items = liveRouteItems(route, pages, onNavigate, forward, hidePins, onSiteAccess);
  const empty = pages.length === 0;
  return (
    <Menu
      label={`Current page: ${route}`}
      sheetTitle="Page options"
      testId="live-route"
      // 96 px from 360 up (U23); 80 px below, so the bar still fits a 320 px screen (WCAG 1.4.10).
      className="min-w-20 flex-1 min-[360px]:min-w-24"
      triggerClassName={TRIGGER}
      items={items}
      note={empty && items.length > 0 ? NO_PAGES : undefined}
      disabledReason={items.length === 0 ? NO_PAGES : null}
      triggerContent={
        <>
          {/* Cut from the start: right-to-left overflow, with the route itself kept left-to-right. */}
          <span
            data-testid="live-route-text"
            className="min-w-0 flex-1 truncate text-left [direction:rtl]"
          >
            <bdi dir="ltr">{route}</bdi>
          </span>
          <Icon name="chevronDown" className="size-3.5 shrink-0 text-muted" />
        </>
      }
    />
  );
}
