"use client";

import { AnimatePresence } from "motion/react";
import { useMemo } from "react";
import { focusHeading } from "@/lib/focus-heading";
import {
  deleteProject,
  moveProject,
  renameProject,
  restoreProject,
  setProjectArchived,
  setProjectLabel,
} from "@/lib/store/actions";
import { isArchived, labelsOf, workspaceLabels } from "@/lib/store/archive";
import { ancestorsOf, childFolders } from "@/lib/store/folders";
import { folderSummaries } from "@/lib/store/selectors";
import { anyStaged } from "@/lib/store/stage";
import type { Folder, Project, ProjectStage } from "@/lib/store/types";
import { useDialogState } from "@/lib/use-dialog-state";
import { useNow } from "@/lib/use-now";
import { useFolderShare } from "@/lib/workspace-client/use-folder-links";
import { useCan } from "@/lib/workspace-client/use-workspace-access";
import { FolderGrid } from "../overview/FolderGrid";
import { useToast } from "../ui/ToastProvider";
import { Breadcrumb } from "./Breadcrumb";
import { DashboardEmpty } from "./DashboardEmpty";
import { DashboardHeader } from "./DashboardHeader";
import { idsOffLink } from "./folder-share/folder-share-rows";
import { FolderLinkNotice } from "./folder-share/FolderLinkNotice";
import { FolderShareButton } from "./folder-share/FolderShareButton";
import { useHiddenNotice } from "./folder-share/use-hidden-notice";
import { FolderNotFound } from "./FolderNotFound";
import { FolderSkeleton } from "./FolderSkeleton";
import { ProjectDialogs } from "./ProjectDialogs";
import { cardFocusHandoff, focusProjectCard, ProjectGrid } from "./ProjectGrid";
import { sortProjects } from "./project-sort";
import { isFiltered, matchesFilter, noMatchKind } from "./status-filter";
import { focusStatusFilter } from "./StatusFilter";
import { useFilterAnnouncement } from "./use-filter-announcement";
import { useProjectFilter } from "./use-project-filter";
import { useProjectSort } from "./use-project-sort";
import { useStageChange } from "./use-stage-change";
import { useWorkspace, type Workspace } from "./workspace-context";

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** `/f/[id]`: skeleton while loading, a way back for unknown ids, else the folder. */
export function FolderView({ folderId }: { folderId: string }) {
  const workspace = useWorkspace();
  if (!workspace) return <FolderSkeleton />;
  const folder = workspace.folders.find((entry) => entry.id === folderId);
  if (folder) return <FolderContent key={folder.id} workspace={workspace} folder={folder} />;
  return workspace.leavingFolderId === folderId ? null : <FolderNotFound />;
}

/**
 * Breadcrumb and folder header with summary chips and Share, then its subfolders as folder
 * cards, then the folder link's notice for a member who can add to it, then the projects the
 * status and label filters show (archived ones only under Archived) in the chosen order, and the
 * project dialogs.
 */
function FolderContent({ workspace, folder }: { workspace: Workspace; folder: Folder }) {
  const { allData, waiting, folders, report } = workspace;
  const toast = useToast();
  const now = useNow();
  const { sort, setKey, reverse } = useProjectSort();
  const folderLink = useFolderShare(folder.id);
  const canManageLinks = useCan("links.manage");

  // Archived projects included: the Archived filter shows them.
  const summaries = useMemo(
    () => folderSummaries(allData, folder.id, waiting),
    [allData, folder.id, waiting],
  );
  const labels = useMemo(() => labelsOf(summaries.map((entry) => entry.project)), [summaries]);
  const allLabels = useMemo(() => workspaceLabels(allData), [allData]);
  const stagesInUse = useMemo(
    () => anyStaged(summaries.map((entry) => entry.project)),
    [summaries],
  );
  const { filter, setStatus, setLabel, setStage, reset } = useProjectFilter(labels);
  const active = useMemo(
    () => summaries.filter((entry) => !isArchived(entry.project)),
    [summaries],
  );
  const subfolders = useMemo(() => childFolders(folders, folder.id), [folders, folder.id]);
  const ancestors = useMemo(() => ancestorsOf(folders, folder.id), [folders, folder.id]);
  const visible = useMemo(
    () =>
      sortProjects(
        summaries.filter((entry) => matchesFilter(entry.project, entry.status, filter)),
        sort.key,
        sort.direction,
      ),
    [summaries, filter, sort],
  );

  // The projects not on the folder link: each card says so, and the notice counts them (U30, U42).
  const offLinkIds = useMemo(
    () => idsOffLink(allData, folder.id, folderLink?.entryProjectIds ?? null),
    [allData, folder.id, folderLink],
  );
  const offLink = useMemo(() => new Set(offLinkIds), [offLinkIds]);
  const notice = useHiddenNotice(folder.id, offLinkIds);
  const showNotice = canManageLinks && offLinkIds.length > 0 && !notice.hidden;

  const shownCount = useFilterAnnouncement(
    isFiltered(filter) ? `${plural(visible.length, "project")} shown` : "",
    filter,
  );

  const projectRename = useDialogState<Project>();
  const projectMove = useDialogState<Project>();
  const projectLabel = useDialogState<Project>();
  const projectSiteAccess = useDialogState<Project>();
  const projectDelete = useDialogState<Project>();

  const withComments = active.filter((entry) => entry.status === "comments").length;
  const chips = [
    plural(active.length, "project"),
    ...(subfolders.length ? [plural(subfolders.length, "subfolder")] : []),
    ...(withComments > 0 ? [`${withComments} with active comments`] : []),
  ];
  // Nothing to review here (archived projects aside): the folder's own empty state.
  const empty = active.length === 0 && !isFiltered(filter);

  // Either way the card leaves the list it's in (archived ones show under Archived only), so
  // focus moves to its neighbour; Undo brings it back and puts focus on it again.
  const archive = (project: Project) => {
    const archiving = !isArchived(project);
    const handOffFocus = cardFocusHandoff(project.id);
    if (!report(setProjectArchived(project.id, archiving))) return;
    handOffFocus();
    toast({
      message: archiving ? `Archived ${project.name}` : `Unarchived ${project.name}`,
      action: {
        label: "Undo",
        onAction: () => {
          if (report(setProjectArchived(project.id, !archiving))) focusProjectCard(project.id);
        },
      },
    });
  };

  const changeStage = useStageChange({ onUndo: focusProjectCard });
  // Under a stage filter, a card whose stage no longer matches leaves: focus moves on with it.
  const stage = (project: Project, next: ProjectStage | null) => {
    const leaves = filter.stage !== "all" && filter.stage !== (next ?? "none");
    const handOffFocus = leaves ? cardFocusHandoff(project.id) : () => {};
    changeStage(project, next);
    handOffFocus();
  };

  return (
    <>
      <DashboardHeader
        folder={folder}
        chips={chips}
        shared={folderLink !== null}
        share={
          <FolderShareButton
            linked={folderLink !== null}
            onClick={() => workspace.shareFolder(folder)}
          />
        }
        filter={filter}
        labels={labels}
        stagesInUse={stagesInUse}
        onStatus={setStatus}
        onLabel={setLabel}
        onStage={setStage}
        sort={sort}
        onSortKey={setKey}
        onReverseSort={reverse}
        onNewFolder={() => workspace.newFolder(folder.id)}
        actions={workspace.folderActions(folder)}
        breadcrumb={<Breadcrumb ancestors={ancestors} current={folder} />}
      />
      {subfolders.length ? (
        <section aria-labelledby="subfolders-heading" className="flex flex-col gap-2">
          <h2 id="subfolders-heading" className="text-heading font-bold">
            Subfolders
          </h2>
          {/*
           * On touch, folder cards pull their headroom up (FolderCard); on the Overview the
           * hero's padding takes it, here this padding does, so the first row clears the heading.
           */}
          <div className="[@media(hover:none)]:pt-8">
            <FolderGrid
              workspace={workspace}
              folders={subfolders}
              labelledBy="subfolders-heading"
            />
          </div>
        </section>
      ) : null}
      {subfolders.length ? <h2 className="text-heading font-bold">Projects</h2> : null}
      <AnimatePresence initial={false}>
        {showNotice ? (
          <FolderLinkNotice
            key="folder-link-notice"
            count={offLinkIds.length}
            onAdd={() => workspace.shareFolder(folder, true)}
            onHide={() => {
              notice.hide();
              focusHeading();
            }}
          />
        ) : null}
      </AnimatePresence>
      <p className="sr-only" aria-live="polite" data-testid="filter-count">
        {shownCount}
      </p>
      {/*
        One at a time: when the last card is archived (or filtered away) the grid fades out
        with it before the empty state comes in, rather than vanishing.
      */}
      <AnimatePresence mode="wait">
        {empty ? (
          <DashboardEmpty
            key="empty-folder"
            kind="folder"
            onAction={() => workspace.openNewProject(folder.id)}
          />
        ) : visible.length === 0 ? (
          <DashboardEmpty
            key="empty-filter"
            kind={noMatchKind(filter, "folder")}
            onAction={() => {
              reset();
              focusStatusFilter();
            }}
          />
        ) : (
          <ProjectGrid
            key="grid"
            summaries={visible}
            canMove={folders.length > 1}
            now={now}
            offLink={offLink}
            onRename={projectRename.show}
            onMove={projectMove.show}
            onLabel={projectLabel.show}
            onSiteAccess={projectSiteAccess.show}
            onStage={stage}
            onArchive={archive}
            onDelete={projectDelete.show}
          />
        )}
      </AnimatePresence>

      <ProjectDialogs
        folders={folders}
        labels={allLabels}
        rename={projectRename}
        move={projectMove}
        label={projectLabel}
        siteAccess={projectSiteAccess}
        remove={projectDelete}
        onRename={(project, name) => {
          const result = renameProject(project.id, name);
          if (!result.ok) return result.error;
          projectRename.close();
          return null;
        }}
        onMove={(project, folderId) => {
          projectMove.close();
          const target = folders.find((entry) => entry.id === folderId);
          report(moveProject(project.id, folderId), `Moved to ${target?.name ?? "folder"}`);
        }}
        onLabel={(project, label) => {
          projectLabel.close();
          report(
            setProjectLabel(project.id, label),
            label === null ? `Removed the label from ${project.name}` : undefined,
          );
        }}
        onDelete={(project) => {
          projectDelete.close();
          const comments = allData.comments.filter((comment) => comment.projectId === project.id);
          const snapshots = allData.snapshots.filter(
            (snapshot) => snapshot.projectId === project.id,
          );
          const replies = allData.replies.filter((reply) => reply.projectId === project.id);
          // The project goes to the workspace's trash, so Undo brings it back whole.
          if (!report(deleteProject(project.id))) return;
          toast({
            message: `Deleted ${project.name}`,
            action: {
              label: "Undo",
              // Focus goes to the restored card, not to the page as the toast leaves.
              onAction: () => {
                const restored = report(
                  restoreProject(project, comments, snapshots, replies),
                  `Restored ${project.name}`,
                );
                if (restored) focusProjectCard(project.id);
              },
            },
          });
        }}
      />
    </>
  );
}
