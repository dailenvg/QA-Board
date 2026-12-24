import { can } from "../auth/permissions";
import { siteAccessOriginOf } from "../live/site-access-schema";
import type { ProjectSource } from "../store/types";
import type { SignedInWorkspace } from "../workspace/types";
import { useWorkspaceAccess } from "./use-workspace-access";

/** What site access the member is offered for a project. */
export interface SiteAccessOffer {
  /** Edit site access shows (D37, F6): the card item, the lock, Add site access. */
  editable: boolean;
  /** And a snapshot taken here uses it (D38), so CaptureFailed offers it too (W17). */
  capture: boolean;
}

const NONE: SiteAccessOffer = { editable: false, capture: false };

/**
 * Whether site access is offered for `source` (D37): a member who may change
 * the workspace, live websites on with a usable key (`siteAccess`), and a
 * website project over https (F6). Pure, for tests.
 */
export function siteAccessOfferFor(
  access: SignedInWorkspace | null,
  source: ProjectSource,
): SiteAccessOffer {
  if (!access?.siteAccess || !can(access, "workspace.write") || source.kind !== "url") return NONE;
  if (siteAccessOriginOf(source.url, access.siteAccessLocalOrigin) === null) return NONE;
  return { editable: true, capture: access.captureUsesSiteAccess };
}

/** `siteAccessOfferFor` the signed-in member; nothing outside a workspace (a review link). */
export function useSiteAccessOffer(source: ProjectSource): SiteAccessOffer {
  return siteAccessOfferFor(useWorkspaceAccess(), source);
}
