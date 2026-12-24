"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { Project } from "@/lib/store/types";
import { useSiteAccessOffer } from "@/lib/workspace-client/use-site-access-offer";
import { SiteAccessDialog, type SiteAccessChanged } from "../dashboard/SiteAccessDialog";
import { ViewerSiteAccessContext, type SiteAccessOpener } from "./site-access-context";

interface ViewerSiteAccessProps {
  project: Project;
  /** A Save or Remove went through: what uses the site tries again (U19). */
  onChanged: (change: SiteAccessChanged) => void;
  children: ReactNode;
}

/**
 * The StageBar's Review on switch, at the surface it shows: there on the live
 * site and the snapshot alike, so focus can land on it after a change.
 */
function stageBarSwitch(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '[data-testid="stage-bar"] [role="radio"][aria-checked="true"]',
  );
}

/**
 * Site access for the viewer's project, where it's offered (D37): the
 * dialog, and the way to it for the StageBar's lock, the notice row and
 * CaptureFailed (`useViewerSiteAccess`). Opened from the notice or
 * CaptureFailed, a change that went through sends focus to the StageBar's
 * switch, since that opener leaves as the site tries again (WCAG 2.4.3).
 */
export function ViewerSiteAccess({ project, onChanged, children }: ViewerSiteAccessProps) {
  const offer = useSiteAccessOffer(project.source);
  const [dialog, setDialog] = useState<{ open: boolean; from: SiteAccessOpener }>({
    open: false,
    from: "bar",
  });
  const value = useMemo(
    () =>
      offer.editable
        ? {
            open: (from: SiteAccessOpener) => setDialog({ open: true, from }),
            capture: offer.capture,
          }
        : null,
    [offer.capture, offer.editable],
  );
  return (
    <ViewerSiteAccessContext.Provider value={value}>
      {children}
      <SiteAccessDialog
        open={dialog.open && value !== null}
        project={value ? project : null}
        onClose={() => setDialog((current) => ({ ...current, open: false }))}
        onChanged={onChanged}
        returnFocusAfterChange={dialog.from === "bar" ? undefined : stageBarSwitch}
      />
    </ViewerSiteAccessContext.Provider>
  );
}
