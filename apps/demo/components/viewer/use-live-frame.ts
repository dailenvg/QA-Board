import { useCallback, useEffect, useRef, useState } from "react";
import type { ParentMessage, RelayedKey } from "@pinpoint/live-overlay/protocol";
import {
  LIVE_COPY,
  liveNotice,
  type LiveNoticeReason,
  type LiveTicketOutcome,
} from "@/lib/live/live-outcome";
import type { FrameMessage } from "@/lib/live/messages";
import type { ToastInput } from "../ui/ToastProvider";
import { frameMessageOf, liveDomainOf, postToFrame, ticketOriginOf } from "./live-bridge";
import { forgetTicket, ticketFor } from "./live-session";
import { browserOpener, openExternal, type TabOpener } from "./open-external";
import { useLiveHistory } from "./use-live-history";

/** One budget for a live load, from asking for the ticket to the page saying it's there (S1). */
export const LIVE_BUDGET_MS = 20_000;
/** When the StageBar says the load is slow and offers the snapshot (W40). */
export const LIVE_SLOW_MS = 5_000;
/** A second expiry this soon after a quiet re-mint ends the session (W21) rather than looping. */
export const REMINT_GAP_MS = 10_000;
/** How long after the frame's load the overlay may still say `ready` before pins are given up (W60). */
export const HANDSHAKE_GRACE_MS = 1_000;

/**
 * Where the live session is. `loading`: a ticket or the page is on its way,
 * within the budget. `refused`: it can't show (the notice row may say why,
 * or the fallback is silent). `ended`: a re-mint failed (W21).
 */
export type LivePhase = "idle" | "loading" | "showing" | "refused" | "ended";

/** What the overlay relays from inside the frame, for the viewer's focus and keys. */
export type LiveRelay =
  | { type: "key"; key: RelayedKey }
  | { type: "pointerdown" }
  /** The overlay couldn't put focus on a marker (`focus-pin`), so it's on the empty frame. */
  | { type: "focus-missed" };

/**
 * What the overlay says about its page and the pins on it, and a marker picked in it, for the
 * live pins (`useLiveTracking`).
 */
export type LiveTrack = Extract<
  FrameMessage,
  { type: "ready" | "navigating" | "pins" | "pin-select" }
>;

/**
 * What the overlay says while a comment is placed on the live site (`useLiveComment`): the
 * keyboard crosshair's readout, a pin placed, and the viewport captured for its crop.
 */
export type LivePlacing = Extract<
  FrameMessage,
  { type: "probe-result" | "pin-placed" | "capture-result" }
>;

interface LiveFrameState {
  phase: LivePhase;
  /** What the frame loads: the ticket's origin and a route. Null until there's a ticket. */
  src: string | null;
  /** Bumped to load `src` afresh (Reload, a re-mint, a page the overlay can't be asked for). */
  load: number;
  /** Why it can't show, for the notice row; null for a silent fallback. */
  reason: LiveNoticeReason | null;
  slow: boolean;
  /** Reload's own load is running (W27's `Reloading…`). */
  reloading: boolean;
  /** Retry live's load is running (`Retrying…`). */
  retrying: boolean;
  /** Live websites were turned off while this session ran: the snapshot stays (S11). */
  turnedOff: boolean;
  /** The page loaded, but the overlay never said it was there: no pins on it (W60). */
  pinless: boolean;
}

const IDLE: LiveFrameState = {
  phase: "idle",
  src: null,
  load: 0,
  reason: null,
  slow: false,
  reloading: false,
  retrying: false,
  turnedOff: false,
  pinless: false,
};

export interface LiveFrameOptions {
  projectId: string;
  /** Live websites are on for this website project. */
  on: boolean;
  /** The person wants the live site (the switch is on Live site). Once started, it stays. */
  wanted: boolean;
  /** A guest on a review link: the notice row's lines are W25's. */
  guest: boolean;
  /** Asks for a ticket (`ViewerBackend.liveTicket`). */
  mint: (signal: AbortSignal) => Promise<LiveTicketOutcome | null>;
  toast: (toast: ToastInput) => void;
  /** Tests only: how new tabs are opened. */
  opener?: TabOpener;
  now?: () => number;
}

/** W21: the connection ended and a new ticket couldn't be had. */
function endedFrom(current: LiveFrameState): LiveFrameState {
  return {
    ...current,
    phase: "ended",
    reason: null,
    slow: false,
    reloading: false,
    retrying: false,
  };
}

/** The route a ticket's address opens on. */
function routeOf(src: string): string {
  const url = new URL(src);
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The live site's session for one website project: its ticket (one per
 * project per tab, or per review link for a guest, `live-session`), the
 * frame's address and load, the 20 s budget with its 5 s line, messages both
 * ways (`live-bridge`), and quiet re-mints when the proxy says the ticket
 * ended (D27). With live websites turned off mid-session, it falls back to
 * the snapshot and says so (W53); a guest's link stops offering the live
 * site, and the guest is moved to the snapshot silently (F8).
 */
export function useLiveFrame({
  projectId,
  on,
  wanted,
  guest,
  mint,
  toast,
  opener,
  now = Date.now,
}: LiveFrameOptions) {
  const [state, setState] = useState<LiveFrameState>(IDLE);
  const history = useLiveHistory("/");
  const { report, restart } = history;
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  /** The iframe, as LiveStage mounts it (a callback ref, so a reload's new frame is picked up). */
  const attachFrame = useCallback((frame: HTMLIFrameElement | null) => {
    frameRef.current = frame;
  }, []);
  const frameOf = useCallback(() => frameRef.current, []);
  const startRef = useRef<() => void>(() => {});
  /** The overlay said `ready` on the page loaded now, so it can be asked to navigate. */
  const overlayReady = useRef(false);
  const startedAt = useRef(0);
  const lastRemint = useRef(-Infinity);
  const asking = useRef<AbortController | null>(null);
  const relays = useRef(new Set<(relay: LiveRelay) => void>());
  const trackers = useRef(new Set<(message: LiveTrack) => void>());
  const placers = useRef(new Set<(message: LivePlacing) => void>());
  /** The page loaded now is one of the proxy's interstitials, which has no overlay. */
  const interstitial = useRef(false);
  const handshake = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ state, route: history.route, on, guest, mint, toast, now });
  useEffect(() => {
    latest.current = { state, route: history.route, on, guest, mint, toast, now };
  });

  /** Starts a load's budget over. */
  const loading = useCallback((patch: Partial<LiveFrameState>) => {
    startedAt.current = latest.current.now();
    overlayReady.current = false;
    setState((current) => ({
      ...current,
      phase: "loading",
      // Retry live keeps the line it answers, so its `Retrying…` shows beside it.
      reason: patch.retrying ? current.reason : null,
      slow: false,
      pinless: false,
      ...patch,
    }));
  }, []);

  /** A refusal or a failed ask, as the session's state; toasts for the ones Squint itself caused (W24). */
  const settleRefusal = useCallback(
    (outcome: Exclude<LiveTicketOutcome, { kind: "ticket" }>, retry: () => void) => {
      const { toast: show } = latest.current;
      if (outcome.kind === "failed" && outcome.failure !== "failed") {
        show(
          outcome.failure === "offline"
            ? {
                message: LIVE_COPY.offline,
                tone: "error",
                action: { label: "Retry", onAction: retry },
              }
            : { message: LIVE_COPY.rateLimited, tone: "error" },
        );
      }
      const reason: LiveNoticeReason | null =
        outcome.kind === "refused"
          ? outcome.reason
          : outcome.failure === "failed"
            ? "incomplete"
            : null;
      setState((current) => ({
        ...current,
        phase: "refused",
        reason,
        slow: false,
        retrying: false,
        reloading: false,
      }));
    },
    [],
  );

  const turnOff = useCallback(() => {
    asking.current?.abort();
    if (!latest.current.guest) latest.current.toast({ message: LIVE_COPY.turnedOff });
    setState((current) => ({ ...current, phase: "refused", reason: null, turnedOff: true }));
  }, []);

  /**
   * Asks for a ticket (the held one when there is), then loads it at
   * `route`, or at the ticket's own page for the session's first load.
   */
  const ask = useCallback(
    (
      route: string | null,
      onFail: (outcome: Exclude<LiveTicketOutcome, { kind: "ticket" }>) => void,
    ) => {
      asking.current?.abort();
      const controller = new AbortController();
      asking.current = controller;
      void ticketFor(projectId, latest.current.mint, controller.signal, latest.current.now).then(
        (outcome) => {
          if (!outcome || controller.signal.aborted) return;
          if (outcome.kind !== "ticket") {
            if (
              outcome.kind === "refused" &&
              outcome.reason === "off" &&
              latest.current.state.src
            ) {
              turnOff();
              return;
            }
            onFail(outcome);
            return;
          }
          const origin = ticketOriginOf(outcome.src);
          if (!origin) {
            onFail({ kind: "failed", failure: "failed" });
            return;
          }
          const first = route === null;
          const page = route ?? routeOf(outcome.src);
          if (first) restart(page);
          overlayReady.current = false;
          // Loading again, even if the expired page's own load came in meanwhile.
          setState((current) => ({
            ...current,
            phase: "loading",
            src: `${origin}${page}`,
            load: current.load + 1,
          }));
        },
      );
    },
    [projectId, restart, turnOff],
  );

  const start = useCallback(() => {
    loading({ retrying: latest.current.state.phase === "refused" });
    ask(null, (outcome) => settleRefusal(outcome, () => startRef.current()));
  }, [ask, loading, settleRefusal]);
  useEffect(() => {
    startRef.current = start;
  }, [start]);

  /** The proxy said the ticket ended: a new one, quietly, on the same page (D27). */
  const remint = useCallback(() => {
    const at = latest.current.now();
    forgetTicket(projectId);
    if (at - lastRemint.current < REMINT_GAP_MS) {
      setState(endedFrom);
      return;
    }
    lastRemint.current = at;
    loading({});
    ask(latest.current.route, () => setState(endedFrom));
  }, [ask, loading, projectId]);

  /** Loads `route` afresh in a new frame: Reload, an interstitial's Go back, a step with no overlay. */
  const loadRoute = useCallback(
    (route: string, patch: Partial<LiveFrameState> = {}) => {
      const origin = latest.current.state.src ? ticketOriginOf(latest.current.state.src) : null;
      if (!origin) return;
      loading(patch);
      setState((current) => ({ ...current, src: `${origin}${route}`, load: current.load + 1 }));
    },
    [loading],
  );

  /** The page is in: a refusal a retry answered is over, so its line goes. */
  const loaded = useCallback(() => {
    setState((current) =>
      current.phase === "loading"
        ? {
            ...current,
            phase: "showing",
            reason: null,
            slow: false,
            reloading: false,
            retrying: false,
          }
        : current,
    );
  }, []);

  /**
   * The iframe loaded a page. Pins need the overlay to have said `ready` on it: an interstitial
   * has none, and any other page without one gets W60 after a grace for the message to arrive.
   */
  const frameLoaded = useCallback(() => {
    loaded();
    clearTimeout(handshake.current);
    if (overlayReady.current || interstitial.current) return;
    handshake.current = setTimeout(() => {
      if (overlayReady.current || interstitial.current) return;
      setState((current) => (current.src ? { ...current, pinless: true } : current));
    }, HANDSHAKE_GRACE_MS);
  }, [loaded]);

  const post = useCallback((message: ParentMessage) => {
    const { src } = latest.current.state;
    if (!src) return false;
    return postToFrame(frameRef.current?.contentWindow ?? null, src, message);
  }, []);

  /** Back, Forward and the route menu: asked of the overlay, or loaded afresh without one. */
  const navigate = useCallback(
    (route: string) => {
      if (overlayReady.current && post({ type: "navigate", route })) return;
      loadRoute(route);
    },
    [loadRoute, post],
  );

  const onMessage = useCallback(
    (message: FrameMessage) => {
      switch (message.type) {
        case "ready":
          overlayReady.current = true;
          clearTimeout(handshake.current);
          setState((current) => (current.pinless ? { ...current, pinless: false } : current));
          // The overlay starts in Browse; `useLiveComment` tells it the mode, hearing this too.
          loaded();
          trackers.current.forEach((listen) => listen(message));
          return;
        case "route":
          report(message.route);
          return;
        case "navigating":
          overlayReady.current = false;
          interstitial.current = false;
          trackers.current.forEach((listen) => listen(message));
          return;
        case "pins":
        case "pin-select":
          trackers.current.forEach((listen) => listen(message));
          return;
        case "probe-result":
        case "pin-placed":
        case "capture-result":
          placers.current.forEach((listen) => listen(message));
          return;
        case "proxy-error":
          interstitial.current = true;
          // Ended is sticky: only Reload leaves it, so a page can't force a mint.
          if (latest.current.state.phase === "ended") return;
          // A ticket that ended: `session-expired` on a member's, `retry` on a guest's (D41).
          if (message.reason === "session-expired" || message.reason === "retry") remint();
          // Any other interstitial explains itself, with its own way back.
          else loaded();
          return;
        case "go-back":
          loadRoute(latest.current.route);
          return;
        case "open": {
          const domain = latest.current.state.src ? liveDomainOf(latest.current.state.src) : null;
          if (domain) openExternal(message.url, domain, opener ?? browserOpener());
          return;
        }
        case "key":
        case "pointerdown":
        case "focus-missed":
          relays.current.forEach((listen) =>
            listen(message.type === "key" ? { type: "key", key: message.key } : message),
          );
          return;
        default:
          return;
      }
    },
    [report, loadRoute, loaded, opener, remint],
  );

  // The session starts the first time the live site is wanted, and stays.
  const startWhen = on && wanted && state.phase === "idle";
  useEffect(() => {
    if (startWhen) start();
  }, [startWhen, start]);

  useEffect(
    () => () => {
      asking.current?.abort();
      clearTimeout(handshake.current);
    },
    [],
  );

  // Turned off mid-session (S11): the snapshot, and a toast that says why.
  const wasOn = useRef(on);
  useEffect(() => {
    const { phase, turnedOff } = latest.current.state;
    if (wasOn.current && !on && phase !== "idle" && !turnedOff) turnOff();
    wasOn.current = on;
  }, [on, turnOff]);

  const { src } = state;
  useEffect(() => {
    if (!src) return;
    const onWindowMessage = (event: MessageEvent) => {
      const message = frameMessageOf(event, frameRef.current?.contentWindow ?? null, src);
      if (message) onMessage(message);
    };
    window.addEventListener("message", onWindowMessage);
    return () => window.removeEventListener("message", onWindowMessage);
  }, [src, onMessage]);

  // The budget: a line at 5 s, and the notice at 20 s if the page never said it was there.
  const budgeted = state.phase === "loading";
  useEffect(() => {
    if (!budgeted) return;
    const spent = now() - startedAt.current;
    const slow = setTimeout(
      () => setState((current) => ({ ...current, slow: true })),
      Math.max(0, LIVE_SLOW_MS - spent),
    );
    const over = setTimeout(
      () => {
        asking.current?.abort();
        setState((current) => ({
          ...current,
          phase: "refused",
          reason: "incomplete",
          slow: false,
          reloading: false,
          retrying: false,
        }));
      },
      Math.max(0, LIVE_BUDGET_MS - spent),
    );
    return () => {
      clearTimeout(slow);
      clearTimeout(over);
    };
  }, [budgeted, now]);

  const listen = useCallback((listener: (relay: LiveRelay) => void) => {
    relays.current.add(listener);
    return () => {
      relays.current.delete(listener);
    };
  }, []);

  /** Hears the page's readiness and its pins' reports (`LiveTrack`); returns the way to stop. */
  const listenPins = useCallback((listener: (message: LiveTrack) => void) => {
    trackers.current.add(listener);
    return () => {
      trackers.current.delete(listener);
    };
  }, []);

  /** Hears a comment being placed in the page (`LivePlacing`); returns the way to stop. */
  const listenPlacing = useCallback((listener: (message: LivePlacing) => void) => {
    placers.current.add(listener);
    return () => {
      placers.current.delete(listener);
    };
  }, []);

  /** Reload (W27): the page again, or after W21 a new ticket on the same page. */
  const reload = useCallback(() => {
    if (!state.src) {
      start();
      return;
    }
    if (state.phase === "ended") {
      lastRemint.current = -Infinity;
      remint();
      setState((current) => ({ ...current, reloading: true }));
      return;
    }
    loadRoute(history.route, { reloading: true });
  }, [history.route, loadRoute, remint, start, state.phase, state.src]);

  /** Retry live: the same ticket's page again when it has one, else a new ask. */
  const retry = useCallback(() => {
    if (state.src && state.phase !== "ended") loadRoute(history.route, { retrying: true });
    else start();
  }, [history.route, loadRoute, start, state.phase, state.src]);

  /**
   * Site access changed (U19): a new ticket, so the proxy sends what's saved now (it holds a
   * ticket's access for a while), on the page shown when there is one; a refusal shows as a
   * first load's would. Nothing before the session has started.
   */
  const renew = useCallback(() => {
    const { phase, src } = latest.current.state;
    if (phase === "idle") return;
    forgetTicket(projectId);
    lastRemint.current = -Infinity;
    loading({ retrying: phase === "refused" });
    ask(src ? latest.current.route : null, (outcome) =>
      settleRefusal(outcome, () => startRef.current()),
    );
  }, [ask, loading, projectId, settleRefusal]);

  const notice = state.reason ? liveNotice(state.reason, guest) : null;

  return {
    phase: state.phase,
    /**
     * Live websites apply to this session: on, or for a member turned off after it started,
     * when the snapshot stays rather than the plain frame (D39). A guest's link turned off
     * offers the live site no more, as if it never had (F8).
     */
    applies: guest ? on && !state.turnedOff : on || state.phase !== "idle",
    /**
     * The live site can show, or is on its way (a session not started yet starts as soon as
     * it's wanted); false falls back to the snapshot (D39).
     */
    usable: on && !state.turnedOff && ["idle", "loading", "showing"].includes(state.phase),
    started: state.phase !== "idle",
    src: state.src,
    load: state.load,
    loading: state.phase === "loading",
    slow: state.slow && state.phase === "loading",
    reloading: state.reloading,
    retrying: state.retrying,
    ended: state.phase === "ended",
    /** Live websites were turned off while this session ran (W53 said so). */
    turnedOff: state.turnedOff,
    /** The page on show has no overlay, so no pins (W60). */
    pinless: state.pinless && state.phase === "showing",
    /** Why it can't show, for the notice row (`notice`, null for a silent fallback); else null. */
    reason: state.reason,
    notice,
    route: history.route,
    back: history.back,
    forward: history.forward,
    attachFrame,
    frameOf,
    onFrameLoad: frameLoaded,
    navigate,
    /** Sends the overlay a message, on the ticket's origin only; false when it can't go. */
    post,
    reload,
    retry,
    renew,
    listen,
    listenPins,
    listenPlacing,
  };
}

export type LiveFrame = ReturnType<typeof useLiveFrame>;
