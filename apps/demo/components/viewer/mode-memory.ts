import type { SurfacePick } from "./surface";
import type { ViewerMode } from "./types";

const PREFIX = "squint:viewer-mode:";

/** This visit's choices, so they still apply where storage is refused. */
const kept = new Map<string, ViewerMode>();

function isMode(value: unknown): value is ViewerMode {
  return value === "browse" || value === "comment";
}

function stored(scope: string): ViewerMode | null {
  try {
    const value = localStorage.getItem(PREFIX + scope);
    return isMode(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * The mode last picked in `scope` (a project, or a shared link) in this
 * browser, apart from the workspace data; null when none was.
 */
export function rememberedMode(scope: string): ViewerMode | null {
  return kept.get(scope) ?? stored(scope);
}

/** Remembers a mode the person picked, for the next time `scope` opens. */
export function rememberMode(scope: string, mode: ViewerMode): void {
  kept.set(scope, mode);
  try {
    localStorage.setItem(PREFIX + scope, mode);
  } catch {
    // Not remembered past this visit; the mode still applies now.
  }
}

const SURFACE_PREFIX = "squint:viewer-surface:";

/** This visit's surface picks, as `kept` is for modes. */
const keptSurfaces = new Map<string, SurfacePick>();

function isSurfacePick(value: unknown): value is SurfacePick {
  return value === "live" || value === "snapshot";
}

/**
 * The surface last picked in the StageBar's switch for `scope` in this
 * browser (D19); null when none was. Only picks are remembered: a fallback
 * the viewer made on its own (a refusal, a failed load) never is.
 */
export function rememberedSurface(scope: string): SurfacePick | null {
  const kept = keptSurfaces.get(scope);
  if (kept) return kept;
  try {
    const value = localStorage.getItem(SURFACE_PREFIX + scope);
    return isSurfacePick(value) ? value : null;
  } catch {
    return null;
  }
}

/** Remembers a surface the person picked, for the next time `scope` opens. */
export function rememberSurface(scope: string, pick: SurfacePick): void {
  keptSurfaces.set(scope, pick);
  try {
    localStorage.setItem(SURFACE_PREFIX + scope, pick);
  } catch {
    // Not remembered past this visit; the pick still applies now.
  }
}
