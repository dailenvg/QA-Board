import { createContext, useContext } from "react";

/**
 * What opened site access in the viewer: the StageBar's lock (or its route
 * menu on phones), or a control that leaves as the site tries again after a
 * Save, the protected notice's and CaptureFailed's Add site access.
 */
export type SiteAccessOpener = "bar" | "notice" | "capture-failed";

/** Site access in the viewer, where it's offered (D37): the way to its dialog. */
export interface ViewerSiteAccess {
  open: (from: SiteAccessOpener) => void;
  /** A snapshot taken here uses it (D38), so CaptureFailed offers it at a login (W17). */
  capture: boolean;
}

export const ViewerSiteAccessContext = createContext<ViewerSiteAccess | null>(null);

/** The viewer's site access; null where it isn't offered (guests, http projects, flag off). */
export function useViewerSiteAccess(): ViewerSiteAccess | null {
  return useContext(ViewerSiteAccessContext);
}
