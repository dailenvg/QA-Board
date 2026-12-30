"use client";

import { AnimatePresence } from "motion/react";
import { useRef, useState, type ReactNode, type Ref } from "react";
import type { Breakpoint } from "@/lib/store/breakpoints";
import { deriveStatus, type CommentCounts } from "@/lib/store/status";
import type { Comment, Project, SquintData } from "@/lib/store/types";
import { DeletionNotice } from "../ui/DeletionNotice";
import { DELETION_EXPLANATION, deletionWhen } from "../ui/deletion-when";
import type { MenuHandle } from "../ui/Menu";
import { BreakpointSwitch } from "./BreakpointSwitch";
import { ExportMenu } from "./ExportMenu";
import { createTopBarItems, TopBarItemsContext } from "./top-bar-items";
import type { ViewerMode } from "./types";
import type { usePinMove } from "./use-pin-move";
import type { useViewerSurface } from "./use-viewer-surface";
import { ViewerTopBar } from "./ViewerTopBar";

interface ViewerHeaderProps {
  /** Measures the top bar, so the docked comments sheet stops below it. */
  topBarRef: Ref<HTMLDivElement>;
  data: SquintData;
  project: Project;
  comments: readonly Comment[];
  /** Every comment's counts, for the project's status. */
  counts: CommentCounts;
  view: Pick<ReturnType<typeof useViewerSurface>, "mode" | "modeDecided" | "breakpoint">;
  chooseMode: (mode: ViewerMode) => void;
  setBreakpoint: (breakpoint: Breakpoint) => void;
  /** Active comments at each breakpoint. */
  breakpointCounts: Readonly<Record<Breakpoint, number>>;
  /** The viewer is the team's, not a guest's. */
  owner: boolean;
  now: number;
  /** The viewer opened on a snapshot in Comment mode because the site can't be framed. */
  openedOnSnapshot: boolean;
  /** What a priority change from More, or a reaction's, says to screen readers. */
  changeNote: string;
  /** W58: a link's live comment on its way, said politely; empty otherwise. */
  linkOpening: string;
  pinMove: Pick<ReturnType<typeof usePinMove>, "note">;
  leading: ReactNode;
  actions?: ReactNode;
  stage?: ReactNode;
  commentLocked?: string;
  accentRule?: boolean;
  notice?: ReactNode;
  expiresAt?: number;
}

/**
 * The viewer's top: the top bar, with the breakpoint switch and Export, the
 * screen-reader status lines, and the notices under the bar (archived,
 * deletion), which enter and leave together.
 */
export function ViewerHeader({
  topBarRef,
  data,
  project,
  comments,
  counts,
  view,
  chooseMode,
  setBreakpoint,
  breakpointCounts,
  owner,
  now,
  openedOnSnapshot,
  changeNote,
  linkOpening,
  pinMove,
  leading,
  actions,
  stage,
  commentLocked,
  accentRule,
  notice,
  expiresAt,
}: ViewerHeaderProps) {
  const exportMenuRef = useRef<MenuHandle>(null);
  const [bar] = useState(createTopBarItems);
  const { mode, breakpoint } = view;
  const { source } = project;
  const website = source.kind === "url";
  const originalUrl = source.kind === "url" ? source.url : (source.referenceUrl ?? null);
  const deletion = expiresAt === undefined ? null : deletionWhen(expiresAt, now);
  // The owner's notice offers Export (the top bar's menu, so formats and progress stay in one place).
  const canExport = owner && comments.length > 0;

  return (
    <TopBarItemsContext value={bar}>
      {/* Measured, so the docked comments sheet stops below it. */}
      <div ref={topBarRef}>
        <ViewerTopBar
          bar={bar}
          project={project}
          leading={leading}
          status={deriveStatus(counts)}
          stage={stage}
          mode={view.modeDecided ? mode : null}
          onMode={chooseMode}
          commentLocked={commentLocked}
          accentRule={accentRule}
          titleFirst={!owner}
          originalUrl={originalUrl}
          breakpoints={
            website ? (
              <BreakpointSwitch
                value={breakpoint}
                onChange={setBreakpoint}
                counts={breakpointCounts}
              />
            ) : null
          }
          actions={
            <>
              <ExportMenu
                data={data}
                project={project}
                commentCount={comments.length}
                team={owner}
                handle={exportMenuRef}
              />
              {actions}
            </>
          }
        />
      </div>
      {/* Empty until then, so the sentence is announced when it arrives (and only once). */}
      <p role="status" className="sr-only">
        {openedOnSnapshot
          ? "This site can't be shown here, so it opened on a snapshot in Comment mode."
          : ""}
      </p>
      {/*
       * Always present and empty until a priority is changed from More, a reaction is picked or
       * a chip taken away, so each change is heard.
       */}
      <p role="status" className="sr-only" data-testid="change-status">
        {changeNote}
      </p>
      <p role="status" className="sr-only" data-testid="link-opening-status">
        {linkOpening}
      </p>
      {/* Says a cancelled move only: a save is the toast's to say (W6). */}
      <p role="status" className="sr-only" data-testid="pin-move-status">
        {pinMove.note}
      </p>
      <AnimatePresence>
        {notice}
        {deletion ? (
          <DeletionNotice
            key="deletion-notice"
            when={deletion}
            explanation={
              !owner
                ? DELETION_EXPLANATION.client
                : canExport
                  ? DELETION_EXPLANATION.owner
                  : DELETION_EXPLANATION.ownerEmpty
            }
            onExport={canExport ? (opener) => exportMenuRef.current?.open(opener) : undefined}
          />
        ) : null}
      </AnimatePresence>
    </TopBarItemsContext>
  );
}
