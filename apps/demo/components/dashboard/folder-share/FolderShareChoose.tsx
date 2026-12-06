"use client";

import type { ReviewWindowChoice } from "@/lib/share/review-window";
import { CheckRow } from "../../ui/CheckRow";
import { Icon } from "../../ui/Icon";
import { StateArt } from "../../ui/line-art/StateArt";
import { Skeleton } from "../../ui/Skeleton";
import { ReviewWindowControl } from "../../viewer/ReviewWindowControl";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import { groupRows, type ShareRow } from "./folder-share-rows";
import { FolderShareFlags } from "./FolderShareFlags";

interface FolderShareChooseProps {
  folderName: string;
  rows: readonly ShareRow[];
  ticked: ReadonlySet<string>;
  onToggle: (projectId: string, on: boolean) => void;
  /** The server is being read (the Add view): skeleton rows hold the lists' place. */
  loading: boolean;
  /** A Create or Add is on its way: the boxes stay, dimmed and unchangeable. */
  sending: boolean;
  /** Projects whose link changed under an Add: their row says so. */
  replaced: ReadonlySet<string>;
  reviewWindow: ReviewWindowChoice;
  onReviewWindow: (choice: ReviewWindowChoice) => void;
}

const LEGEND = "block max-w-full text-label font-semibold wrap-break-word text-muted";

/** A group's rows while the server is read: three, the height of a row each. */
function SkeletonRows() {
  return (
    <div className="flex flex-col gap-2">
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} className="h-11 rounded-row" />
      ))}
    </div>
  );
}

/**
 * View 1 and the Add view's projects (U27, U39): those that need a link, ticked, and those
 * already shared, unticked, each with what to know first. Then the review window for new links,
 * while any needs one. From 640px the lists scroll inside the dialog past about six rows; on a
 * phone the sheet scrolls as one.
 */
export function FolderShareChoose({
  folderName,
  rows,
  ticked,
  onToggle,
  loading,
  sending,
  replaced,
  reviewWindow,
  onReviewWindow,
}: FolderShareChooseProps) {
  const { needsLink, shared } = groupRows(rows);
  if (loading && rows.length === 0) {
    return (
      <div className="flex flex-col gap-2" data-testid="folder-share-loading">
        <p role="status" className="sr-only">
          {COPY.loading}
        </p>
        <SkeletonRows />
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div
        className="flex items-center gap-4 rounded-card bg-tile p-4"
        data-testid="folder-share-empty"
      >
        <StateArt scene="folder" size="sm" surface="tile" still />
        <p className="text-body text-ink-2">{COPY.emptyFolder(folderName)}</p>
      </div>
    );
  }
  // The first box takes the dialog's focus, never Create: a stray Enter can't create (U27).
  const first = needsLink[0]?.projectId ?? shared[0]?.projectId;
  const row = (entry: ShareRow) => (
    <li key={entry.projectId}>
      <CheckRow
        checked={ticked.has(entry.projectId)}
        onChange={(on) => onToggle(entry.projectId, on)}
        label={entry.name}
        leading={<Icon name={entry.kind.icon} className="size-5" />}
        aside={entry.shared ? undefined : COPY.newLink}
        details={
          entry.shared ? (
            <FolderShareFlags flags={entry.shared} linkChanged={replaced.has(entry.projectId)} />
          ) : undefined
        }
        inactive={sending}
        autoFocus={entry.projectId === first}
        testId="folder-share-row"
      />
    </li>
  );
  return (
    <div className="flex flex-col gap-4">
      {/*
        min-w-0 on each fieldset: a fieldset's default min-inline-size is min-content, so a long
        project or client name widened it past a phone's screen and the rows' truncation never
        ran (WCAG 1.4.10). The legend wraps within it.
      */}
      <div className="-m-1 flex flex-col gap-4 p-1 sm:max-h-88 sm:overflow-y-auto">
        {needsLink.length ? (
          <fieldset className="flex min-w-0 flex-col gap-2" data-testid="folder-share-needs-link">
            <legend className={`${LEGEND} mb-2`}>{COPY.needsLink(needsLink.length)}</legend>
            <ul className="flex flex-col gap-2">{needsLink.map(row)}</ul>
          </fieldset>
        ) : null}
        {shared.length ? (
          <fieldset className="flex min-w-0 flex-col gap-2" data-testid="folder-share-shared">
            <legend className={`${LEGEND} mb-2`}>{COPY.alreadyShared(shared.length)}</legend>
            <ul className="flex flex-col gap-2">{shared.map(row)}</ul>
          </fieldset>
        ) : null}
      </div>
      {needsLink.length ? (
        <ReviewWindowControl
          title={COPY.windowTitle}
          value={reviewWindow}
          onChange={onReviewWindow}
          summary={null}
          saving={false}
          error={null}
          disabled={sending}
          layoutId="folder-share-window"
        />
      ) : null}
    </div>
  );
}
