import type { ApiResult } from "@/lib/share-client/api";
import type { AddFailure, LinkSteps, StepResult } from "@/lib/share-client/folder-link-runner";
import { rereadShare } from "@/lib/share-client/linked-share";
import { pushNow } from "@/lib/share-client/owner-sync";
import { shareImages, shareSizeProblem } from "@/lib/share-client/share-size";
import { getSnapshot, requestDirect } from "@/lib/store/store";
import type { Project, SquintData } from "@/lib/store/types";
import { notAllowedPermission } from "@/lib/workspace-client/permission-copy";
import type { FolderEntryOutcome } from "@/lib/workspace/types";
import { makeShareLink } from "../../viewer/make-share-link";
import { projectLinkSteps } from "../../viewer/project-link-steps";

const fail = (reason: AddFailure): StepResult<never> => ({ ok: false, reason });

/** No connection, as far as the browser knows: a failure then says so rather than blaming Squint. */
const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/** Why a request to the server failed, in the dialog's terms. */
export function requestFailure(result: Extract<ApiResult<unknown>, { ok: false }>): AddFailure {
  if (notAllowedPermission(result.status, result.body)) return "refused";
  if (result.status === 0) return "offline";
  if (result.status === 413) return "too-big";
  return "server";
}

function held(projectId: string): { data: SquintData; project: Project } | null {
  const state = getSnapshot();
  if (state.status !== "ready") return null;
  const project = state.data.projects.find((entry) => entry.id === projectId);
  return project ? { data: state.data, project } : null;
}

/** The base of the folder link's team API, under the connected workspace. */
const entriesPath = (folderId: string) =>
  `/folders/${encodeURIComponent(folderId)}/share-link/entries`;

/**
 * The linking runner's steps against the server, as the project Share dialog takes them for one
 * project (4b-4 §5.3): a link with the dialog's review window (`hours`) and its images checked
 * for size first, the owner's push and upload, then the folder link's Add. A project another tab
 * linked first goes on with that tab's link. `read` gets the workspace's images.
 */
export function folderLinkSteps(
  folderId: string,
  hours: number | null,
  read: (key: string) => Promise<Blob | null>,
): LinkSteps {
  return {
    async link(projectId) {
      const found = held(projectId);
      if (!found) return fail("server");
      const { data, project } = found;
      if (project.folderId !== folderId) return fail("not-in-folder");
      // Linked since the view opened (a teammate, another tab): this one goes on with that link.
      if (project.share) return { ok: true, value: project.share.id };
      let problem: string | null;
      try {
        problem = shareSizeProblem(await shareImages(data, project, read));
      } catch {
        return fail("server");
      }
      if (problem) return fail("too-big");
      const made = await makeShareLink(false, {
        unshare: () => Promise.resolve({ ok: true, value: undefined }),
        ...projectLinkSteps(project, hours),
      });
      if (!made.ok && made.refused) return fail("refused");
      if (!made.ok) {
        if (made.error === "too-large") return fail("too-big");
        return fail(made.error === "offline" || offline() ? "offline" : "server");
      }
      if (!made.alreadyLinked) return { ok: true, value: made.created.shareId };
      const share = await rereadShare(projectId);
      return share ? { ok: true, value: share.id } : fail("unlinked");
    },

    async sync(projectId) {
      const outcome = await pushNow(projectId);
      if (outcome === "done") return { ok: true, value: null };
      if (outcome === "gone") return fail("unlinked");
      if (outcome === "missing") return fail("server");
      return fail(offline() ? "offline" : "upload");
    },

    async add(entries) {
      const result = await requestDirect<{
        results: Array<{ projectId: string; outcome: FolderEntryOutcome }>;
      }>("PUT", entriesPath(folderId), { entries });
      if (!result.ok) return fail(requestFailure(result));
      return {
        ok: true,
        value: new Map(result.value.results.map((entry) => [entry.projectId, entry.outcome])),
      };
    },
  };
}
