"use client";

import { useEffect } from "react";
import { emitSquiggy } from "./events";
import type { Project } from "../store/types";
import { firstSighting } from "./seen-sign-offs";

/**
 * Squiggy's "resolved" for a client sign-off, the first time this browser
 * sees it (D33): in the viewer for its project, on the Overview for every
 * project. Once seen, a sign-off never reacts again here, on either page.
 */
export function useSignOffSighting(projects: readonly Project[]): void {
  const key = projects.map((project) => project.share?.signOff?.id ?? "").join(",");
  useEffect(() => {
    const open = projects.flatMap((project) =>
      project.share?.signOff ? [{ ...project.share.signOff, projectName: project.name }] : [],
    );
    const sighted = firstSighting(open);
    if (sighted) {
      emitSquiggy({
        type: "review-signed-off",
        name: sighted.name,
        projectName: sighted.projectName,
      });
    }
    // Only a new sign-off matters, not every change to the projects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
