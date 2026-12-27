"use client";

import type { ReactNode } from "react";
import type { Folder } from "@/lib/store/types";
import { Icon } from "../ui/Icon";
import { Menu, MENU_TRIGGER_CLASS, type MenuItem } from "../ui/Menu";
import { SUMMARY_ITEM, SUMMARY_LIST } from "../ui/summary-text";
import { FOLDER_SHARE_COPY } from "./folder-share/folder-share-copy";
import { LabelFilter } from "./LabelFilter";
import { NewFolderButton } from "./NewFolderButton";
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
  /** Opens New folder, inside this one (the app layout's; the toolbar has it on desktop). */
  onNewFolder: () => void;
  /** The folder's actions (new folder inside, rename, move, delete). */
  actions: MenuItem[];
  /** Where the folder sits, above its name. */
  breadcrumb: ReactNode;
}

/** The app layout's menu has no title beside it: a face like Share's, so the row reads as buttons. */
const APP_MENU_TRIGGER_CLASS = `${MENU_TRIGGER_CLASS} app:bg-card app:text-ink app:ring-1 app:ring-line-strong app:ring-inset`;

/**
 * Folder title with its summary, folder actions and Share, the status, label and stage filters and the
 * sort controls. In the app layout the header shows the name, so the title is only read out, and
 * the summary and actions share one row. Both layouts are this one document, arranged by CSS, so the
 * page is right before it hydrates.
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
  onNewFolder,
  actions,
  breadcrumb,
}: DashboardHeaderProps) {
  return (
    // No horizontal padding: title, filter and project grid share main's content box.
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pt-2">
      <div className="min-w-0 app:@container app:w-full">
        {breadcrumb}
        {/*
          In the app layout one row, as on Folders: the summary, then the actions. The actions drop
          below only when large text leaves the summary no room. Then the folder's name shows here
          too, whole, above them: the header has room for only its start.
        */}
        <div className="app:flex app:flex-wrap app:items-center app:gap-x-3 app:gap-y-2">
          <div className="flex items-center gap-1 app:order-1 app:ml-auto app:shrink-0 app:gap-2 app:@max-[16rem]:order-none app:@max-[16rem]:w-full app:@max-[16rem]:shrink app:@max-[16rem]:flex-wrap">
            <h1 className="truncate text-title font-bold app:sr-only app:@max-[16rem]:not-sr-only app:@max-[16rem]:w-full app:@max-[16rem]:wrap-anywhere">
              {folder.name}
            </h1>
            {/* The menu is here twice, one shown: before Share on desktop, last in the app layout,
                so Tab follows what's seen in both. */}
            <Menu
              label="Folder actions"
              testId="folder-menu"
              items={actions}
              className="app:hidden"
            />
            <NewFolderButton inside={folder.name} onClick={onNewFolder} />
            <div className="ml-1 shrink-0 app:ml-0">{share}</div>
            <Menu
              label="Folder actions"
              testId="folder-menu"
              items={actions}
              className="desktop:hidden"
              triggerClassName={APP_MENU_TRIGGER_CLASS}
            />
          </div>
          {/* Shown before the actions in the app layout. Nothing in it takes focus. */}
          <ul
            className={`mt-1 ${SUMMARY_LIST} app:mt-0 app:min-w-0 app:flex-1 app:basis-24`}
            aria-label="Folder summary"
          >
            {chips.map((chip) => (
              <li key={chip} className={SUMMARY_ITEM}>
                {chip}
              </li>
            ))}
            {shared ? (
              <li className={SUMMARY_ITEM} data-testid="folder-shared-chip">
                <Icon name="link" className="size-3.5" />
                {FOLDER_SHARE_COPY.summaryChip}
              </li>
            ) : null}
          </ul>
        </div>
      </div>
      {/*
        Wraps on narrow screens: the status filter scrolls across the full width, the label and
        stage filters and sort drop below it (sort on the right; its menu opens leftward from
        there, staying on screen).
      */}
      <div className="flex max-w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 app:w-full">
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
