"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { can } from "@/lib/auth/permissions";
import { useBlobSource } from "@/lib/blob-store/blob-source";
import { call } from "@/lib/share-client/api";
import {
  runLinking,
  retryTasks,
  type LinkTask,
  type RowState,
} from "@/lib/share-client/folder-link-runner";
import { windowHours, type ReviewWindowChoice } from "@/lib/share/review-window";
import { emitSquiggy } from "@/lib/squiggy/events";
import { requestDirect } from "@/lib/store/store";
import type { Folder, SquintData } from "@/lib/store/types";
import { notAllowedPermission } from "@/lib/workspace-client/permission-copy";
import { useClientActivity } from "@/lib/workspace-client/use-client-activity";
import { useFolderShare } from "@/lib/workspace-client/use-folder-links";
import { useWorkspaceAccess } from "@/lib/workspace-client/use-workspace-access";
import { connectedWorkspaceId, putFolderLink } from "@/lib/workspace-client/workspace-store";
import type {
  FolderEntryOutcome,
  FolderLinkEntry,
  FolderShare,
  FolderShareLink,
} from "@/lib/workspace/types";
import type { FolderLinkPatch } from "./folder-link-settings";
import { FOLDER_SHARE_COPY as COPY } from "./folder-share-copy";
import {
  entryIdsShown,
  linkAfterUndo,
  listedEntries,
  onLinkCount,
  type EntryOverlay,
  type EntryRowState,
} from "./folder-share-entries";
import { folderLinkSteps } from "./folder-link-steps";
import { useFolderInvites } from "./use-folder-invites";
import {
  initialTicks,
  rowsFromPending,
  rowsFromWorkspace,
  tasksFor,
  viewAfterAddRead,
} from "./folder-share-rows";
import { removedRow, settleRun, ticksAfterChange, undoBody } from "./folder-share-run";

/** View 1 before a link, View 2 while linking, View 3 once there's one, and its Add view (U26-U39). */
export type FolderShareView = "choose" | "linking" | "ready" | "add";

/** The company guests see when the workspace has no name, as the project dialog says it. */
const UNNAMED = "Your company";

/** Every new link opens for 3 days unless the dialog picks another window (D6). */
const NEW_WINDOW: ReviewWindowChoice = "72h";

const linkPath = (folderId: string) => `/folders/${encodeURIComponent(folderId)}/share-link`;

/** The folder link as the workspace store holds it, from the team GET's answer. */
function toFolderShare(folderId: string, link: FolderShareLink, entryProjectIds?: string[]) {
  const { entries, pending: _pending, ...rest } = link;
  const share: FolderShare = {
    folderId,
    ...rest,
    entryProjectIds: entryProjectIds ?? entries.map((entry) => entry.projectId).sort(),
  };
  return share;
}

/** One message at a time in the dialog's status, replaced (U26); `n` re-announces the same words. */
interface Status {
  text: string;
  n: number;
}

interface Options {
  folder: Folder;
  data: SquintData;
  /** Opened from the folder page's notice: straight to the Add view, and Cancel closes. */
  startAdd: boolean;
  onClose: () => void;
}

/**
 * Everything FolderShareDialog does: reads the folder's link (`GET …/share-link`), makes it,
 * links and adds the ticked projects (`runLinking`), takes one off and puts it back, emails its
 * invitations (PR 8), and revokes the link. Every result speaks through the dialog's own status,
 * never a toast (U26), and the workspace store hears of each change at once (`putFolderLink`).
 */
export function useFolderShareDialog({ folder, data, startAdd, onClose }: Options) {
  const access = useWorkspaceAccess();
  const canManage = access !== null && can(access, "links.manage");
  const known = useFolderShare(folder.id);
  const activity = useClientActivity();
  const blobs = useBlobSource();
  const path = linkPath(folder.id);
  const askContext = { ownerName: access?.ownerName ?? null, workspaceName: access?.name ?? "" };

  const [link, setLinkState] = useState<FolderShareLink | null>(null);
  // The latest link, so a row's change reads what the last read or Undo left, not a render's.
  const linkNow = useRef<FolderShareLink | null>(null);
  const setLink = useCallback((next: FolderShareLink | null) => {
    linkNow.current = next;
    setLinkState(next);
  }, []);
  const [loading, setLoading] = useState(known !== null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [view, setView] = useState<FolderShareView>(
    known ? (startAdd ? "add" : "ready") : "choose",
  );
  const [ticked, setTicked] = useState<Set<string>>(() =>
    known ? new Set() : initialTicks(rowsFromWorkspace(data, folder.id, activity)),
  );
  const [reviewWindow, setReviewWindow] = useState<ReviewWindowChoice>(NEW_WINDOW);
  const [sending, setSending] = useState(false);
  /** Why the Create or Add didn't happen (FormAlert), or that someone made the link first. */
  const [formError, setFormError] = useState<string | null>(null);
  const [exists, setExists] = useState(false);
  const [run, setRun] = useState<ReadonlyMap<string, RowState>>(new Map());
  /** The run's projects that need a link: what View 2 counts. */
  const [linkIds, setLinkIds] = useState<readonly string[]>([]);
  /** Rows the last run couldn't add, for View 3's FormAlert and its Try again. */
  const [failures, setFailures] = useState<ReadonlyMap<string, RowState>>(new Map());
  /** Projects whose link changed under an Add: their row says so (W35). */
  const [replaced, setReplaced] = useState<ReadonlySet<string>>(new Set());
  const [overlay, setOverlay] = useState<EntryOverlay>(new Map());
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({ text: "", n: 0 });
  /** Above View 1 after a send or a setting found the link gone, until a link is made. */
  const [goneNote, setGoneNote] = useState<string | null>(null);
  const stopping = useRef(false);
  const [stopRequested, setStopRequested] = useState(false);

  const say = useCallback((text: string) => setStatus((last) => ({ text, n: last.n + 1 })), []);
  const nameOf = useCallback(
    (projectId: string) =>
      data.projects.find((project) => project.id === projectId)?.name ?? projectId,
    [data.projects],
  );

  /** Takes the server's answer as the link's state here and in the workspace store. */
  const adopt = useCallback(
    (next: FolderShareLink | null) => {
      setLink(next);
      if (next) setGoneNote(null);
      putFolderLink(folder.id, next ? toFolderShare(folder.id, next) : null);
    },
    [folder.id, setLink],
  );

  /**
   * Reads the folder's link: its state, `gone` without one (View 1 then), or `failed`
   * (`loadFailed`, with Try again).
   */
  const fetchLink = useCallback(async (): Promise<FolderShareLink | "gone" | "failed"> => {
    const workspaceId = connectedWorkspaceId();
    if (!workspaceId) return "failed";
    setLoading(true);
    const result = await call<FolderShareLink>(`/api/w/${encodeURIComponent(workspaceId)}${path}`);
    setLoading(false);
    if (result.ok) {
      setLoadFailed(false);
      adopt(result.value);
      return result.value;
    }
    if (result.status === 404) {
      adopt(null);
      setLoadFailed(false);
      setView("choose");
      return "gone";
    }
    setLoadFailed(true);
    return "failed";
  }, [adopt, path]);

  /**
   * A send or a setting found the link gone (404): it's read again, and once it's confirmed gone,
   * View 1 says why above its boxes and the dialog's status says it once. Set before the read, so
   * View 1 opens with it; a read that finds the link, or fails, takes it back.
   */
  const linkGone = useCallback(
    async (after: "send" | "setting") => {
      const note = after === "send" ? COPY.goneAfterSend : COPY.goneAfterSetting;
      setGoneNote(note);
      if ((await fetchLink()) === "gone") say(note);
      else setGoneNote(null);
    },
    [fetchLink, say],
  );

  /**
   * The Add view once its read lands: what waits, the projects needing a link ticked; or, with
   * nothing it can list, back to the link (the read already brought the notice and chips up to
   * date).
   */
  const enterAdd = useCallback(
    (fresh: FolderShareLink) => {
      const rows = rowsFromPending(fresh.pending, data);
      setTicked(initialTicks(rows));
      setView(viewAfterAddRead(rows));
    },
    [data],
  );

  // A known link is read once the dialog opens: its projects, and what's waiting.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !known) return;
    opened.current = true;
    void fetchLink().then((found) => {
      if (typeof found === "object" && startAdd) enterAdd(found);
    });
  }, [known, fetchLink, startAdd, enterAdd]);

  const chooseRows = useMemo(
    () =>
      view !== "add"
        ? rowsFromWorkspace(data, folder.id, activity)
        : link
          ? rowsFromPending(link.pending, data)
          : [],
    [view, link, data, folder.id, activity],
  );

  const listed = useMemo(
    () => listedEntries(link?.entries ?? [], overlay, nameOf),
    [link, overlay, nameOf],
  );

  // The latest overlay, so a Remove and an Undo landing together each change the other's result.
  const overlayNow = useRef<EntryOverlay>(overlay);
  const replaceOverlay = useCallback((next: EntryOverlay) => {
    overlayNow.current = next;
    setOverlay(next);
  }, []);

  /** Changes a row of "On the link", and shows the projects on it on the folder page at once. */
  const changeRow = useCallback(
    (entry: FolderLinkEntry, state: EntryRowState | null) => {
      const next = new Map(overlayNow.current);
      if (state) next.set(entry.projectId, { entry, state });
      else next.delete(entry.projectId);
      replaceOverlay(next);
      const current = linkNow.current;
      if (!current) return;
      const ids = entryIdsShown(listedEntries(current.entries, next, nameOf));
      putFolderLink(folder.id, toFolderShare(folder.id, current, ids));
    },
    [folder.id, nameOf, replaceOverlay],
  );

  /** The ticked rows' work goes through the runner; View 2 shows it when any needs a link. */
  const submit = useCallback(
    async (tasks: LinkTask[]) => {
      const linkingIds = tasks.filter((task) => task.step !== "add").map((task) => task.projectId);
      const linking = linkingIds.length;
      stopping.current = false;
      setStopRequested(false);
      setFailures(new Map());
      setRun(new Map());
      setLinkIds(linkingIds);
      if (linking > 0) {
        setSending(false);
        setView("linking");
      }
      const rows = new Map<string, RowState>();
      const steps = folderLinkSteps(folder.id, windowHours(reviewWindow), (key) => blobs.get(key));
      // Leaving the page mid-upload asks first: the project on its way would be left half linked.
      const guard = (event: BeforeUnloadEvent) => event.preventDefault();
      if (linking > 0) window.addEventListener("beforeunload", guard);
      const { stopped } = await runLinking(tasks, steps, {
        onRow: (projectId, state) => {
          rows.set(projectId, state);
          setRun(new Map(rows));
          if (linking === 0) return;
          if (state.kind === "added") say(COPY.rowAdded(nameOf(projectId)));
          if (state.kind === "failed") say(COPY.rowFailed(nameOf(projectId)));
        },
        stopped: () => stopping.current,
      }).finally(() => window.removeEventListener("beforeunload", guard));
      const fresh = await fetchLink();
      setSending(false);
      const pending =
        typeof fresh === "object" ? new Set(fresh.pending.map((entry) => entry.projectId)) : null;
      const settled = settleRun(rows, { direct: linking === 0, pending });
      setReplaced((current) => new Set([...current, ...settled.changed]));
      setFailures(settled.failures);
      if (settled.refused) setFormError(COPY.refused);
      if (stopped) say(COPY.stopped);
      if (linking === 0) {
        const message = [
          COPY.addedStatus(settled.added, settled.changed.length),
          settled.failures.size ? COPY.someFailed(settled.failures.size) : "",
          settled.refused ? COPY.refused : "",
        ]
          .filter(Boolean)
          .join(" ");
        if (message) say(message);
      }
      // A changed link comes back unticked, with its new flags, for the member to judge again;
      // a failed row shows why above the lists, unticked, with Try again.
      if (settled.stayOnAdd) {
        if (pending && typeof fresh === "object") {
          const unticked = [...settled.changed, ...settled.failures.keys()];
          setTicked((current) => ticksAfterChange(current, pending, unticked));
          setView(viewAfterAddRead(rowsFromPending(fresh.pending, data)));
        }
        return;
      }
      if (fresh !== "gone") setView("ready");
    },
    [blobs, data, fetchLink, folder.id, nameOf, reviewWindow, say],
  );

  const create = useCallback(async () => {
    if (sending || !canManage) return;
    setSending(true);
    setFormError(null);
    const made = await requestDirect<FolderShareLink>("POST", path, {});
    if (!made.ok) {
      setSending(false);
      if (made.status === 409) {
        setExists(true);
        if ((await fetchLink()) !== "gone") setView("ready");
        return;
      }
      setFormError(notAllowedPermission(made.status, made.body) ? COPY.refused : COPY.createFailed);
      return;
    }
    adopt(made.value);
    say(COPY.linkCreated);
    emitSquiggy({ type: "folder-shared", folderName: folder.name });
    await submit(tasksFor(chooseRows, ticked));
  }, [adopt, canManage, chooseRows, fetchLink, folder.name, path, say, sending, submit, ticked]);

  const add = useCallback(async () => {
    const tasks = tasksFor(chooseRows, ticked);
    // At 0 the button is aria-disabled: a click or Enter does nothing, and says nothing (U39).
    if (sending || tasks.length === 0) return;
    setSending(true);
    setFormError(null);
    setExists(false);
    await submit(tasks);
  }, [chooseRows, sending, submit, ticked]);

  const tryAgain = useCallback(async () => {
    const tasks = retryTasks(failures);
    if (sending || tasks.length === 0) return;
    setSending(true);
    await submit(tasks);
  }, [failures, sending, submit]);

  const openAdd = useCallback(async () => {
    replaceOverlay(new Map());
    // The Add view lists what's still waiting, failed ones included: View 3's failures go.
    setFailures(new Map());
    setFormError(null);
    setExists(false);
    setView("add");
    const fresh = await fetchLink();
    if (typeof fresh === "object") enterAdd(fresh);
  }, [enterAdd, fetchLink, replaceOverlay]);

  /** Cancel in the Add view: back to the link, or closed when the folder page's notice opened it. */
  const cancelAdd = useCallback(() => {
    if (startAdd) onClose();
    else setView("ready");
  }, [onClose, startAdd]);

  const remove = useCallback(
    async (entry: FolderLinkEntry) => {
      const name = nameOf(entry.projectId);
      changeRow(entry, { kind: "removing", shareId: entry.shareId });
      const result = await requestDirect<{ shareId: string }>(
        "DELETE",
        `${path}/entries/${encodeURIComponent(entry.projectId)}`,
        undefined,
      );
      const row = removedRow(entry, result);
      changeRow(entry, row);
      say(row.kind === "removed" ? COPY.removedStatus(name) : COPY.removeFailedStatus(name));
    },
    [changeRow, nameOf, path, say],
  );

  const undo = useCallback(
    async (entry: FolderLinkEntry, shareId: string): Promise<FolderEntryOutcome | "failed"> => {
      const name = nameOf(entry.projectId);
      changeRow(entry, { kind: "removed", shareId, undoing: true });
      const result = await requestDirect<{
        results: Array<{ projectId: string; outcome: FolderEntryOutcome }>;
      }>("PUT", `${path}/entries`, undoBody(entry.projectId, shareId));
      if (!result.ok) {
        changeRow(entry, { kind: "removed", shareId, failed: true });
        say(COPY.undoFailedStatus(name));
        return "failed";
      }
      const outcome = result.value.results[0]?.outcome ?? "not-in-folder";
      if (outcome === "added") {
        // Back on the link where it was: the row stays, and focus stays on its button.
        if (linkNow.current) setLink(linkAfterUndo(linkNow.current, entry, shareId));
        changeRow(entry, null);
        say(COPY.backStatus(name));
        return outcome;
      }
      say(
        outcome === "link-replaced" ? COPY.undoReplacedStatus(name) : COPY.undoFailedStatus(name),
      );
      return outcome;
    },
    [changeRow, nameOf, path, say, setLink],
  );

  /** A row an Undo couldn't put back leaves the list: the project waits under Not on the link yet. */
  const dropRow = useCallback(
    (entry: FolderLinkEntry) => {
      const current = linkNow.current;
      if (current) {
        const entries = current.entries.filter((item) => item.projectId !== entry.projectId);
        setLink({ ...current, entries });
      }
      const next = new Map(overlayNow.current);
      next.delete(entry.projectId);
      replaceOverlay(next);
      void fetchLink();
    },
    [fetchLink, replaceOverlay, setLink],
  );

  /**
   * A setting the server saved (client name, password), here and in the workspace store, which
   * keeps the projects on the link as it has them.
   */
  const patchLink = useCallback(
    (patch: FolderLinkPatch) => {
      const current = linkNow.current;
      if (!current) return;
      const next = { ...current, ...patch };
      setLink(next);
      putFolderLink(folder.id, known ? { ...known, ...patch } : toFolderShare(folder.id, next));
    },
    [folder.id, known, setLink],
  );

  /** The invite step's chips and Send, kept here so they outlast a phone's tab switch and the Add view. */
  const invites = useFolderInvites({
    folderId: folder.id,
    linkId: link?.id ?? known?.id ?? null,
    projects: onLinkCount(listed),
    context: askContext,
    onSaved: patchLink,
    onGone: () => void linkGone("send"),
    onEmpty: () => void fetchLink(),
    onSent: say,
  });

  /** Revokes the link; whether it's gone. */
  const revoke = useCallback(async (): Promise<boolean> => {
    setRevoking(true);
    setRevokeError(null);
    const result = await requestDirect("DELETE", path, undefined);
    setRevoking(false);
    if (!result.ok && result.status !== 404) {
      setRevokeError(
        notAllowedPermission(result.status, result.body) ? COPY.refused : COPY.revokeFailed,
      );
      return false;
    }
    adopt(null);
    replaceOverlay(new Map());
    setFailures(new Map());
    setTicked(initialTicks(rowsFromWorkspace(data, folder.id, activity)));
    setView("choose");
    say(COPY.revokedStatus);
    return true;
  }, [activity, adopt, data, folder.id, path, replaceOverlay, say]);

  const toggle = useCallback((projectId: string, on: boolean) => {
    setTicked((current) => {
      const next = new Set(current);
      if (on) next.add(projectId);
      else next.delete(projectId);
      return next;
    });
  }, []);

  /** Closing while linking finishes the project on its way and stops (U28). */
  const stop = useCallback(() => {
    stopping.current = true;
    setStopRequested(true);
  }, []);

  return {
    canManage,
    ownerName: access?.ownerName ?? null,
    /** Who a refusal names. */
    askContext,
    /** The company guests see, as the invitation names it. */
    company: access?.name.trim() || UNNAMED,
    invites,
    known,
    link,
    loading,
    loadFailed,
    view,
    rows: chooseRows,
    ticked,
    toggle,
    reviewWindow,
    setReviewWindow,
    sending,
    formError,
    exists,
    run,
    linkIds,
    stopRequested,
    failures,
    replaced,
    listed,
    overlay,
    revoking,
    revokeError,
    status,
    goneNote,
    linkGone,
    create,
    add,
    tryAgain,
    openAdd,
    cancelAdd,
    remove,
    undo,
    dropRow,
    revoke,
    stop,
    fetchLink,
    nameOf,
    patchLink,
  };
}

export type FolderShareController = ReturnType<typeof useFolderShareDialog>;
