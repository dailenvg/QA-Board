import type {
  SiteAccessChange,
  SiteAccessCheck,
  SiteAccessEntry,
} from "../live/site-access-schema";
import { call, type ApiResult } from "../share-client/api";
import { connectedWorkspace, requestWorkspace } from "./workspace-store";

/** What `GET` answers: the saved kinds, never a value (D36). */
export interface SiteAccessList {
  entries: SiteAccessEntry[];
}

/** What a Save answers: the saved kinds as they now stand, and what the check found (W50). */
export interface SiteAccessSaved extends SiteAccessList {
  check: SiteAccessCheck;
}

const path = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/site-access`;

/** The project's saved site access, once this tab has connected to its workspace. */
export async function fetchSiteAccess(projectId: string): Promise<ApiResult<SiteAccessList>> {
  const workspaceId = await connectedWorkspace();
  if (!workspaceId) return { ok: false, status: 0, error: "unavailable" };
  return call<SiteAccessList>(`/api/w/${encodeURIComponent(workspaceId)}${path(projectId)}`);
}

/**
 * One dialog Save (D36): every kind's change in one request, which holds
 * secrets, so it never goes through the store's queue of actions.
 */
export function saveSiteAccess(
  projectId: string,
  change: SiteAccessChange,
): Promise<ApiResult<SiteAccessSaved>> {
  return requestWorkspace<SiteAccessSaved>("PUT", path(projectId), change);
}

/** Remove site access (W18): every kind. */
export function removeSiteAccess(projectId: string): Promise<ApiResult<undefined>> {
  return requestWorkspace<undefined>("DELETE", path(projectId), {});
}
