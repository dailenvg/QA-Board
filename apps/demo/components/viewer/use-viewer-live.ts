import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sameRoute } from "@/lib/live/comment-live";
import type { Comment } from "@/lib/store/types";
import { useIsClient } from "@/lib/use-is-client";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import type { ToastInput } from "../ui/ToastProvider";
import type { LiveLanding } from "./comment-link-plan";
import type { LiveNoticeLine } from "./LiveNotice";
import type { LivePage } from "./LiveRouteMenu";
import { rememberedSurface, rememberSurface } from "./mode-memory";
import type { LiveState, SurfacePick } from "./surface";
import { useLiveFrame } from "./use-live-frame";

interface ViewerLiveOptions {
  /** Whose ticket this tab holds (`live-session`): the project's, or a guest's link's. */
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
 * they pick it, D19), a pick for now (a card from the other surface, W36), the
 * live session, and what the stage needs from both (`LiveState`). Null `state`
 * with live websites off for the project.
 */
export function useViewerLive({ projectId, on, scope, guest, backend, toast }: ViewerLiveOptions) {
  // Storage is read after hydration, so the server's render and the first client one agree;
  // nothing is minted until then, in case the remembered pick is the snapshot.
  const hydrated = useIsClient();
  const [stored] = useState(() => rememberedSurface(scope));
  const [chosen, setChosen] = useState<SurfacePick | null>(null);
  /** A card's surface, shown for now and never remembered (W36); null for the pick itself. */
  const [forNow, setForNow] = useState<SurfacePick | null>(null);
  const picked: SurfacePick = chosen ?? (hydrated ? stored : null) ?? "live";
  const pick = forNow ?? picked;
  /** A page to show once the session has one: a live card picked before it started. */
  const pendingRoute = useRef<string | null>(null);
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

  const { phase, navigate, route: shownRoute } = frame;
  /** The page a card last took the site to, and the page the site was on then (`landing`). */
  const [asked, setAsked] = useState<{ route: string; from: string } | null>(null);
  const goTo = useCallback(
    (route: string, from: string) => {
      setAsked({ route, from });
      navigate(route);
    },
    [navigate],
  );
  useEffect(() => {
    const route = pendingRoute.current;
    if (phase !== "showing" || route === null) return;
    pendingRoute.current = null;
    // The site may have opened on that page already (a link to a comment on the project's own).
    if (!sameRoute(route, shownRoute)) goTo(route, shownRoute);
  }, [phase, goTo, shownRoute]);
  // The site reports each page it loads before saying ready, so the first other page it
  // reports after a card asked is where it landed.
  const landing: LiveLanding | null =
    asked && !sameRoute(shownRoute, asked.from) ? { asked: asked.route, landed: shownRoute } : null;

  /** A pick from the switch: remembered. Live site again after a fallback also retries it. */
  const choose = (next: SurfacePick) => {
    rememberSurface(scope, next);
    setForNow(null);
    setChosen(next);
    if (next === "live" && frame.started && !frame.usable) frame.retry();
  };

  /** A card's comment is on `route`: the live site goes there, now or once it has loaded. */
  const showRoute = (route: string) => {
    if (sameRoute(route, frame.route) && frame.src) return;
    if (frame.src) goTo(route, frame.route);
    else pendingRoute.current = route;
  };

  return {
    frame,
    pick,
    state,
    choose,
    /** A card's surface for now, not remembered (W36). */
    showForNow: (next: SurfacePick) => setForNow(next === picked ? null : next),
    /** "Back to live site" (W36), while a card put the snapshot on the stage for now. */
    backToLive: forNow === "snapshot" ? () => setForNow(null) : null,
    showRoute,
    /** Where the site landed after a card last took it to a page (S12), null until it has. */
    landing,
    /** Use snapshot, from the slow line (W40) or the pinless one (W60): for now, not remembered. */
    chooseSnapshot: () => {
      setForNow(null);
      setChosen("snapshot");
    },
  };
}

/**
 * The notice row's line: only while the live site is picked, in either mode. `locked`:
 * commenting is locked (Comment is disabled), which W60 says without offering to comment.
 */
export function liveNoticeLine(
  live: ReturnType<typeof useViewerLive>,
  locked = false,
): LiveNoticeLine | null {
  const { frame } = live;
  if (live.pick !== "live" || frame.turnedOff) return null;
  if (frame.ended) return { kind: "ended" };
  if (frame.notice)
    return { kind: "refused", ...frame.notice, login: frame.reason === "protected" };
  if (frame.pinless) return { kind: "pinless", locked };
  return frame.slow ? { kind: "slow" } : null;
}

/**
 * A fallback from the live site the person can see, by reason, for Squiggy (D28): a notice
 * line's (W7, W21), or live websites turned off, which a member's toast says (W53). Null for a
 * silent fallback, or none.
 */
export function liveFallbackReason(
  live: ReturnType<typeof useViewerLive>,
  guest: boolean,
): string | null {
  const { frame } = live;
  if (frame.turnedOff) return guest ? null : "off";
  const line = liveNoticeLine(live);
  if (line?.kind === "ended") return "ended";
  return line?.kind === "refused" ? frame.reason : null;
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
