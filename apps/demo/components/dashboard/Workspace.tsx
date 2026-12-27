"use client";

import { useParams, usePathname, useRouter } from "next/navigation";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { DESKTOP_LAYOUT_QUERY } from "@/lib/app-layout";
import {
  FOLDERS_HREF,
  OVERVIEW_HREF,
  folderHref,
  isAccountPath,
  isFoldersPath,
  projectHref,
} from "@/lib/routes";
import { useAttentionWhile } from "@/lib/squiggy/attention";
import { createFolder, deleteFolder, moveFolder, renameFolder } from "@/lib/store/actions";
import { activeData } from "@/lib/store/archive";
import {
  canDeleteFolder,
  folderContents,
  folderMoveProblem,
  projectsInside,
  subtreeIds,
  type FolderContents,
} from "@/lib/store/folders";
import { pickFolder, sortedFolders } from "@/lib/store/selectors";
import type { Folder, Project, SquintData } from "@/lib/store/types";
import { useSquint } from "@/lib/store/use-squint";
import { useReactionSighting } from "@/lib/squiggy/use-reaction-sighting";
import { useSignOffSighting } from "@/lib/squiggy/use-sign-off-sighting";
import { NO_WAITING, waitingCounts } from "@/lib/store/waiting-comments";
import { useDialogState } from "@/lib/use-dialog-state";
import { useMediaQuery } from "@/lib/use-media-query";
import { useShortcut } from "@/lib/use-shortcut";
import { useClientActivity } from "@/lib/workspace-client/use-client-activity";
import { useCan } from "@/lib/workspace-client/use-workspace-access";
import { WorkspaceError } from "../app-state/WorkspaceError";
import { NEW_FOLDER } from "../new-project/FolderPicker";
import { NewProjectDialog } from "../new-project/NewProjectDialog";
import { SearchQueryProvider } from "../search/SearchQueryProvider";
import { WorkspaceSearch } from "../search/WorkspaceSearch";
import { useToast } from "../ui/ToastProvider";
import { AppBar } from "./AppBar";
import { FOLDERS_SUMMARY_LABEL, foldersSummary } from "../overview/folders-summary";
import { AppHeader } from "./AppHeader";
import { appPage } from "./app-page";
import { FolderDialogs } from "./FolderDialogs";
import { FOLDER_SHARE_COPY } from "./folder-share/folder-share-copy";
import { FolderShareDialog } from "./folder-share/FolderShareDialog";
import { MoveFolderDialog } from "./MoveFolderDialog";
import { Sidebar } from "./Sidebar";
import { SidebarSkeleton } from "./SidebarSkeleton";
import { WorkspaceToolbar } from "./WorkspaceToolbar";
import { WorkspaceContext, type Workspace as WorkspaceValue } from "./workspace-context";

interface WorkspaceProps {
  children: ReactNode;
  /** The profile card (who is signed in, their account menu), for the foot of the sidebar. */
  account?: ReactNode;
}

/** Counts the folder share dialog's openings: each one starts it afresh (its key). */
let shareSessions = 0;

/**
 * Persistent shell for the Overview, Folders, folder and account pages: the sidebar on desktop,
 * or the header and bar on phones and tablets (the app layout), stay mounted across them (so
 * their active indicator glides between items), and
 * search, New project and the folder dialogs live here so every page shares them
 * (the account settings have neither search nor the toolbar). Pages read
 * the data through `useWorkspace()`, which is null while loading. Render it
 * inside `WorkspaceProvider`, which connects it to the server.
 */
export function Workspace({ children, account }: WorkspaceProps) {
  const state = useSquint();
  if (state.status === "error") return <WorkspaceError reason={state.reason} />;
  return (
    <SearchQueryProvider>
      <WorkspaceShell data={state.status === "ready" ? state.data : null} account={account}>
        {children}
      </WorkspaceShell>
    </SearchQueryProvider>
  );
}

interface WorkspaceShellProps {
  /** Null while the workspace loads: skeletons stand in for the sidebar and page. */
  data: SquintData | null;
  account: ReactNode;
  children: ReactNode;
}

function WorkspaceShell({ data, account, children }: WorkspaceShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { id: routeFolderId } = useParams<{ id?: string }>();
  const toast = useToast();
  const onOverview = pathname === OVERVIEW_HREF;
  const inFolders = isFoldersPath(pathname);
  const onAccount = isAccountPath(pathname);
  /**
   * Only for where the one search is mounted. The layouts themselves are both rendered and chosen
   * in CSS, so the right one shows before hydration.
   */
  const desktop = useMediaQuery(DESKTOP_LAYOUT_QUERY);

  // The folder page being left after deleting its folder. The store updates at once but the
  // navigation doesn't, so this keeps that page from flashing "not found" meanwhile.
  const [leaving, setLeaving] = useState<{ folderId: string; from: string } | null>(null);
  if (leaving && leaving.from !== pathname) setLeaving(null);
  const leavingFolderId = leaving?.folderId ?? null;

  const folders = useMemo(() => (data ? sortedFolders(data) : []), [data]);
  // Archived projects stay out of counts, search and the Overview; the Archived filter shows them.
  const active = useMemo(() => (data ? activeData(data) : null), [data]);
  // Squiggy greets a client's sign-off on the Overview, where it lives, the first time it's seen.
  useSignOffSighting(onOverview && active ? active.projects : []);
  // Then others' new comment reactions, once, unless a sign-off is being greeted (U19).
  useReactionSighting(onOverview ? active : null);
  const activity = useClientActivity();
  const waiting = useMemo(
    () => (data ? waitingCounts(data, activity) : NO_WAITING),
    [data, activity],
  );
  const counts = useMemo(
    () =>
      new Map(
        active
          ? folders.map((folder) => [folder.id, projectsInside(active, folder.id).length])
          : [],
      ),
    [active, folders],
  );

  const newProject = useDialogState<{ folderId?: string }>();
  const newFolder = useDialogState<{ parentId: string | null }>();
  const folderRename = useDialogState<Folder>();
  const folderMove = useDialogState<Folder>();
  const folderDelete = useDialogState<{ folder: Folder; contents: FolderContents }>();
  // Closed, the dialog stays mounted, so a project on its way to the link finishes and the
  // dialog leaves with its exit.
  const folderShare = useDialogState<{ folderId: string; adding: boolean; session: number }>();
  const { show: showNewProject } = newProject;
  const { show: showNewFolder } = newFolder;
  const { show: showRename } = folderRename;
  const { show: showMove } = folderMove;
  const { show: showDelete } = folderDelete;
  const { show: showShare } = folderShare;
  const shareFolder = useCallback(
    (folder: Folder, adding = false) => {
      shareSessions += 1;
      showShare({ folderId: folder.id, adding, session: shareSessions });
    },
    [showShare],
  );

  /**
   * The toolbar's New folder, beside New project: like it, it works where the person is, inside
   * the open folder (the dialog says so), else at the top level. The "+" by the sidebar's
   * Folders tab always makes a top-level one.
   */
  const hereFolder = folders.find((folder) => folder.id === routeFolderId) ?? null;
  const newFolderHere = () => showNewFolder({ parentId: hereFolder?.id ?? null });

  useShortcut("n", () => showNewProject({}), data !== null);
  useAttentionWhile("new-project-dialog", newProject.open);

  const report = useCallback(
    (result: { ok: boolean; error?: string }, success?: string) => {
      if (!result.ok)
        toast({ tone: "error", message: result.error ?? "Something went wrong. Try again." });
      else if (success) toast({ message: success });
      return result.ok;
    },
    [toast],
  );

  // Deleting a folder trashes its projects first: without the trash switch, only an empty one goes.
  const canTrash = useCan("projects.trash");

  const workspace = useMemo<WorkspaceValue | null>(() => {
    if (!data || !active) return null;
    const deleteFolder = (folder: Folder) =>
      showDelete({ folder, contents: folderContents(data, folder.id) });
    const holdsProjects = (folder: Folder) =>
      !canTrash && folderContents(data, folder.id).projects > 0;
    const deletable = (folder: Folder) =>
      canDeleteFolder(folders, folder.id) && !holdsProjects(folder);
    // Somewhere to go: the top level, or any folder outside this one.
    const movable = (folder: Folder) =>
      [null, ...folders.map((entry) => entry.id)].some(
        (parentId) => !folderMoveProblem(folders, folder.id, parentId),
      );
    return {
      data: active,
      allData: data,
      waiting,
      folders,
      openNewProject: (folderId) => showNewProject({ folderId }),
      newFolder: (parentId) => showNewFolder({ parentId }),
      renameFolder: showRename,
      moveFolder: showMove,
      deleteFolder,
      shareFolder,
      canDeleteFolder: deletable,
      folderActions: (folder) => [
        {
          label: FOLDER_SHARE_COPY.menuItem,
          icon: "link",
          onSelect: () => shareFolder(folder),
        },
        {
          label: "New folder inside",
          icon: "folderPlus",
          onSelect: () => showNewFolder({ parentId: folder.id }),
        },
        { label: "Rename folder", icon: "pencil", onSelect: () => showRename(folder) },
        {
          label: movable(folder) ? "Move folder" : "Nowhere to move it yet",
          icon: "folder",
          onSelect: () => showMove(folder),
          disabled: !movable(folder),
        },
        {
          label: deletable(folder)
            ? "Delete folder"
            : folders.length === 1
              ? "Can't delete your only folder"
              : holdsProjects(folder)
                ? "Can't delete: move its projects out first"
                : "Can't delete: every other folder is inside it",
          icon: "trash",
          onSelect: () => deleteFolder(folder),
          danger: true,
          disabled: !deletable(folder),
        },
      ],
      report,
      leavingFolderId,
    };
  }, [
    data,
    active,
    waiting,
    folders,
    canTrash,
    showNewProject,
    showNewFolder,
    showRename,
    showMove,
    showDelete,
    shareFolder,
    report,
    leavingFolderId,
  ]);

  /**
   * One project opens, unless it was made on the Overview or Folders: Folders shows the new
   * sheet drop into its folder, and the Overview lists it among the recent projects, so stay
   * and offer a way in. Several stay put and offer their folder.
   */
  const onCreated = (projects: Project[]) => {
    newProject.close();
    const [project] = projects;
    if (!project) return;
    const folder = folders.find((entry) => entry.id === project.folderId);
    if (projects.length > 1) {
      const added = `Added ${projects.length} projects`;
      toast({
        message: folder ? `${added} to ${folder.name}` : added,
        action: { label: "Open folder", onAction: () => router.push(folderHref(project.folderId)) },
      });
      return;
    }
    if (!onOverview && pathname !== FOLDERS_HREF) {
      router.push(projectHref(project.id));
      return;
    }
    toast({
      message: folder ? `Added ${project.name} to ${folder.name}` : `Added ${project.name}`,
      action: { label: "Open", onAction: () => router.push(projectHref(project.id)) },
    });
  };

  /**
   * One search, mounted in one place: the page's toolbar on desktop, the header in the app
   * layout. Crossing between them remounts it; the query lives in `SearchQueryProvider`, so it
   * carries over.
   * None on the account settings, which aren't about projects or folders. It isn't mounted
   * there, so the / and ⌘K shortcuts don't listen either.
   */
  const search = workspace && !onAccount ? <WorkspaceSearch data={workspace.data} /> : null;
  const foldersHeaderSummary =
    data && active
      ? { label: FOLDERS_SUMMARY_LABEL, items: foldersSummary(folders, active, data) }
      : null;
  const foldersCurrent = inFolders ? (routeFolderId === undefined ? "page" : "true") : undefined;
  const shareTarget = folders.find((folder) => folder.id === folderShare.payload?.folderId);

  return (
    <WorkspaceContext.Provider value={workspace}>
      {/* overflow-x-clip: an open folder's fan may reach into the gutters, never past the screen. */}
      <div className="flex min-h-dvh flex-col gap-4 overflow-x-clip p-safe-4 app:pt-0 app:pb-[calc(var(--app-bar-space)+1rem)] desktop:flex-row desktop:items-start">
        <AppHeader
          page={appPage(pathname, routeFolderId ?? null, data ? folders : null)}
          summary={pathname === FOLDERS_HREF ? foldersHeaderSummary : undefined}
          search={onAccount ? undefined : desktop ? null : search}
        />
        <AppBar
          overview={onOverview ? "page" : undefined}
          folders={foldersCurrent}
          account={onAccount ? "page" : undefined}
          onNewProject={workspace ? () => showNewProject({}) : null}
          newProjectOpen={newProject.open}
        />
        {workspace ? (
          <Sidebar
            folders={folders}
            counts={counts}
            actionsFor={workspace.folderActions}
            activeId={routeFolderId ?? null}
            overviewActive={onOverview}
            foldersActive={inFolders}
            onNewFolder={() => showNewFolder({ parentId: null })}
            account={account}
          />
        ) : (
          <SidebarSkeleton tree={inFolders} />
        )}
        <main id="main" className="flex min-w-0 flex-1 flex-col gap-4 self-stretch">
          {/*
            Not on the account settings: no search there, and the create actions would compete
            with the page's own Save buttons ("here" means nothing there). The page opens on its
            heading instead.
          */}
          {onAccount ? null : (
            <WorkspaceToolbar
              search={desktop ? search : null}
              onNewProject={() => showNewProject({})}
              onNewFolder={newFolderHere}
              newFolderIn={hereFolder?.name ?? null}
            />
          )}
          {children}
        </main>
      </div>

      {workspace ? (
        <>
          <NewProjectDialog
            open={newProject.open}
            onClose={newProject.close}
            folders={folders}
            // No folders yet: the dialog starts on "New folder…", asking for the first one's name.
            defaultFolderId={
              pickFolder(folders, newProject.payload?.folderId ?? routeFolderId ?? null)?.id ??
              NEW_FOLDER
            }
            onCreated={onCreated}
          />
          <MoveFolderDialog
            open={folderMove.open}
            folder={folderMove.payload}
            folders={folders}
            onClose={folderMove.close}
            onMove={(parentId) => {
              const target = folderMove.payload;
              folderMove.close();
              if (!target) return;
              const parent = folders.find((entry) => entry.id === parentId);
              report(
                moveFolder(target.id, parentId),
                `Moved ${target.name} ${parent ? `into ${parent.name}` : "to the top level"}`,
              );
            }}
          />
          {folderShare.payload && shareTarget ? (
            <FolderShareDialog
              key={folderShare.payload.session}
              open={folderShare.open}
              folder={shareTarget}
              data={workspace.allData}
              startAdd={folderShare.payload.adding}
              onClose={folderShare.close}
            />
          ) : null}
          <FolderDialogs
            create={newFolder}
            rename={folderRename}
            remove={folderDelete}
            parentOf={(parentId) => folders.find((folder) => folder.id === parentId) ?? null}
            onCreate={(name, parentId) => {
              const result = createFolder(name, parentId);
              if (!result.ok) return result.error;
              newFolder.close();
              router.push(folderHref(result.value.id), { scroll: false });
              return null;
            }}
            onRename={(target, name) => {
              const result = renameFolder(target.id, name);
              if (!result.ok) return result.error;
              folderRename.close();
              return null;
            }}
            onDelete={(target) => {
              folderDelete.close();
              // The folder's page, or a subfolder's, is open: leave it once the folder is gone.
              const viewing =
                routeFolderId !== undefined && subtreeIds(folders, target.id).has(routeFolderId);
              if (viewing) setLeaving({ folderId: target.id, from: pathname });
              if (!report(deleteFolder(target.id), `Deleted ${target.name}`)) {
                setLeaving(null);
              } else if (viewing) {
                router.replace(OVERVIEW_HREF, { scroll: false });
              }
            }}
          />
        </>
      ) : null}
    </WorkspaceContext.Provider>
  );
}
