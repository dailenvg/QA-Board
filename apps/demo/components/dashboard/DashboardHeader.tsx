"use client";

import type { ReactNode } from "react";
import type { Folder } from "@/lib/store/types";
import { Icon } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { FOLDER_SHARE_COPY } from "./folder-share/folder-share-copy";
import { LabelFilter } from "./LabelFilter";
import { PROJECT_SORT, type ProjectSort, type SortKey } from "./project-sort";
import { SortControls } from "./SortControls";
import { StageFilter } from "./StageFilter";
import type { ProjectFilter, StageFilterValue, StatusFilterValue } from "./status-filter";
import { StatusFilter } from "./StatusFilter";

interface DashboardHeaderProps {
  folder: Folder;
  chips: readonly string[];
  /** The folder has a guest link: the summary says "Shared". */
  shared: boolean;
  /** The folder's Share button, beside its menu. */
  share: ReactNode;
  filter: ProjectFilter;
  /** The labels of the folder's projects, for the label filter. */
  labels: readonly string[];
  /** Whether any of the folder's projects has a stage, for the stage filter. */
  stagesInUse: boolean;
  onStatus: (value: StatusFilterValue) => void;
  onLabel: (label: string | null) => void;
  onStage: (stage: StageFilterValue) => void;
  sort: ProjectSort;
  onSortKey: (key: SortKey) => void;
  onReverseSort: () => void;
  /** The folder's actions (new folder inside, rename, move, delete). */
  actions: MenuItem[];
  /** Where the folder sits, above its name. */
  breadcrumb: ReactNode;
}

/**
 * Folder title with summary chips, folder actions and Share, the status, label and stage filters and the
 * sort controls.
 */
export function DashboardHeader({
  folder,
  chips,
  shared,
  share,
  filter,
  labels,
  stagesInUse,
  onStatus,
  onLabel,
  onStage,
  sort,
  onSortKey,
  onReverseSort,
  actions,
  breadcrumb,
}: DashboardHeaderProps) {
  return (
    // No horizontal padding: title, filter and project grid share main's content box.
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pt-2">
      <div className="min-w-0">
        {breadcrumb}
        <div className="flex items-center gap-1">
          <h1 className="truncate text-title font-bold">{folder.name}</h1>
          <Menu label="Folder actions" testId="folder-menu" items={actions} />
          <div className="ml-1 shrink-0">{share}</div>
        </div>
        <ul className="mt-1 flex flex-wrap gap-2" aria-label="Folder summary">
          {chips.map((chip) => (
            <li
              key={chip}
              className="rounded-pill bg-panel px-3 py-1 text-label font-medium text-ink-2"
            >
              {chip}
            </li>
          ))}
          {shared ? (
            <li
              className="inline-flex items-center gap-1 rounded-pill bg-panel px-3 py-1 text-label font-medium text-ink-2"
              data-testid="folder-shared-chip"
            >
              <Icon name="link" className="size-3.5" />
              {FOLDER_SHARE_COPY.summaryChip}
            </li>
          ) : null}
        </ul>
      </div>
      {/*
        Wraps on narrow screens: the status filter scrolls across the full width, the label and
        stage filters and sort drop below it (sort on the right; its menu opens leftward from
        there, staying on screen).
      */}
      <div className="flex max-w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <StatusFilter value={filter.status} onChange={onStatus} />
        <LabelFilter labels={labels} value={filter.label} onChange={onLabel} />
        <StageFilter inUse={stagesInUse} value={filter.stage} onChange={onStage} />
        <div className="ml-auto">
          <SortControls
            sort={sort}
            options={PROJECT_SORT}
            onKey={onSortKey}
            onReverse={onReverseSort}
          />
        </div>
      </div>
    </header>
  );
}
