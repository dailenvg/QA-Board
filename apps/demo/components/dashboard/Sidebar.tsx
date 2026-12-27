"use client";

import type { ReactNode } from "react";
import type { Folder } from "@/lib/store/types";
import { Logo } from "../brand/Logo";
import type { MenuItem } from "../ui/Menu";
import { FolderNav } from "./FolderNav";

interface SidebarProps {
  folders: readonly Folder[];
  /** Projects in each folder, its subfolders' included. */
  counts: ReadonlyMap<string, number>;
  actionsFor: (folder: Folder) => MenuItem[];
  activeId: string | null;
  overviewActive: boolean;
  /** The Folders page or a folder's page is open. */
  foldersActive: boolean;
  /** A new top-level folder (the "+" by the Folders tab). */
  onNewFolder: () => void;
  /** The profile card (who is signed in, their account menu): at the foot of the panel. */
  account?: ReactNode;
}

/**
 * The workspace's side panel on desktop, one block: the brand on Squint's lime (edged with a
 * darker lime stroke), the navigation, then the profile below a separator. The panel is sticky
 * and exactly fills the screen's height (inside the page's gutters): the brand and profile keep
 * their size and the navigation takes the rest, scrolling inside itself (on a brand scrollbar)
 * up to the separator when there are many folders. The app layout (phones and tablets) has the
 * header and the bar instead (`AppHeader`, `AppBar`).
 */
export function Sidebar({
  folders,
  counts,
  actionsFor,
  activeId,
  overviewActive,
  foldersActive,
  onNewFolder,
  account = null,
}: SidebarProps) {
  return (
    <aside
      aria-label="Workspace"
      className="sticky top-safe-4 flex h-[calc(100dvh-max(1rem,var(--safe-top))-max(1rem,var(--safe-bottom)))] w-sidebar min-w-0 shrink-0 flex-col rounded-panel bg-panel p-4 app:hidden"
    >
      <div
        data-testid="sidebar-brand"
        className="mb-5 flex shrink-0 rounded-card border border-highlight-line bg-highlight p-3"
      >
        <Logo caption="Visual review" size="large" tone="on-highlight" mark="inverse" />
      </div>

      {/*
        The navigation, scrolling up to the separator. It reaches past the panel's padding by
        a little (-mx-2 px-2), so focus rings at the rows' edges never get cut off, and its
        bottom padding sits inside the scroller, so the list scrolls right to the line;
        scroll-padding keeps that room when Tab scrolls a row into view. data-menu-bounds: a
        folder row's menu opens on whichever side has room inside this scroller, not the
        screen, so it isn't cut off at the scroller's edge.
      */}
      <div
        data-testid="sidebar-nav"
        data-menu-bounds=""
        className="scrollbar-brand -mx-2 flex min-h-0 min-w-0 flex-1 scroll-py-4 flex-col overflow-y-auto px-2 pt-1 pb-4"
      >
        <FolderNav
          folders={folders}
          counts={counts}
          actionsFor={actionsFor}
          activeId={activeId}
          overviewActive={overviewActive}
          foldersActive={foldersActive}
          onCreate={onNewFolder}
        />
      </div>

      {account ? (
        <div data-testid="sidebar-account" className="shrink-0 border-t border-line pt-3">
          {account}
        </div>
      ) : null}
    </aside>
  );
}
