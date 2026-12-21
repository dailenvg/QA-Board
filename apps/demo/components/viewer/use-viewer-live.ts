import { useMemo, useState } from "react";
import type { Comment } from "@/lib/store/types";
import { useIsClient } from "@/lib/use-is-client";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import type { ToastInput } from "../ui/ToastProvider";
import type { LiveNoticeLine } from "./LiveNotice";
import type { LivePage } from "./LiveRouteMenu";
import { rememberedSurface, rememberSurface } from "./mode-memory";
import type { LiveState, SurfacePick } from "./surface";
import type { ViewerMode } from "./types";
import { useLiveFrame } from "./use-live-frame";

/** Why Live site can't be picked in Comment mode, until live pins can be placed (D50). */
export const LIVE_IN_COMMENT_MODE = "Switch to Browse to see the live site.";

interface ViewerLiveOptions {
  projectId: string;
  /** Live websites are on for this website project. */
  on: boolean;
  /** Where the surface pick is remembered: the project, or a shared link. */
  scope: string;
  guest: boolean;
  backend: ViewerBackend;
  toast: (toast: ToastInput) => void;
}

/**
 * The viewer's live website: the person's surface pick (remembered only when
 * they pick it, D19), the live session, and what the stage needs from both
 * (`LiveState`). Null `state` with live websites off for the project.
 */
export function useViewerLive({ projectId, on, scope, guest, backend, toast }: ViewerLiveOptions) {
  // Storage is read after hydration, so the server's render and the first client one agree;
  // nothing is minted until then, in case the remembered pick is the snapshot.
  const hydrated = useIsClient();
  const [stored] = useState(() => rememberedSurface(scope));
  const [chosen, setChosen] = useState<SurfacePick | null>(null);
  const pick: SurfacePick = chosen ?? (hydrated ? stored : null) ?? "live";
  const frame = useLiveFrame({
    projectId,
    on,
    wanted: hydrated && pick === "live",
    guest,
    mint: (signal) => backend.liveTicket(projectId, signal),
    toast,
  });
  const state: LiveState | null = frame.applies
    ? { pick, usable: frame.usable, route: frame.route }
    : null;

  /** A pick from the switch: remembered. Live site again after a fallback also retries it. */
  const choose = (next: SurfacePick) => {
    rememberSurface(scope, next);
    setChosen(next);
    if (next === "live" && frame.started && !frame.usable) frame.retry();
  };

  return {
    frame,
    pick,
    state,
    choose,
    /** Use snapshot, from the slow line (W40): for now, not remembered. */
    useSnapshot: () => setChosen("snapshot"),
  };
}

/** The notice row's line: only while the live site is picked in Browse. */
export function liveNoticeLine(
  live: ReturnType<typeof useViewerLive>,
  mode: ViewerMode,
): LiveNoticeLine | null {
  const { frame } = live;
  if (live.pick !== "live" || mode !== "browse" || frame.turnedOff) return null;
  if (frame.ended) return { kind: "ended" };
  if (frame.notice) return { kind: "refused", ...frame.notice };
  return frame.slow ? { kind: "slow" } : null;
}

/** The live site's pages with active comments, most first (W38). */
export function useLivePages(comments: readonly Comment[]): LivePage[] {
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const comment of comments) {
      if (!comment.live || comment.status !== "active") continue;
      counts.set(comment.live.route, (counts.get(comment.live.route) ?? 0) + 1);
    }
    return [...counts]
      .map(([route, count]) => ({ route, count }))
      .sort((a, b) => b.count - a.count || a.route.localeCompare(b.route));
  }, [comments]);
}
