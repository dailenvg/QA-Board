// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_COPY, type LiveTicketOutcome } from "@/lib/live/live-outcome";
import type { ToastInput } from "../ui/ToastProvider";
import {
  HANDSHAKE_GRACE_MS,
  LIVE_BUDGET_MS,
  LIVE_SLOW_MS,
  REMINT_GAP_MS,
  useLiveFrame,
  type LiveFrame,
  type LiveFrameOptions,
} from "./use-live-frame";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const A = "https://ta.live.squintreview.app";
const B = "https://tb.live.squintreview.app";
const HOUR = 60 * 60_000;

let ids = 0;
/** A project of its own per test: tickets are held per project for the whole tab. */
const newProject = () => `p-${(ids += 1)}`;

const ticket = (origin: string, route = "/"): LiveTicketOutcome => ({
  kind: "ticket",
  src: `${origin}${route}`,
  expiresAt: Date.now() + HOUR,
});

let container: HTMLDivElement;
let root: Root;
let live: LiveFrame;
let toasts: ToastInput[];

/** Hands each render's session to the test. */
function Harness({ onLive, ...options }: LiveFrameOptions & { onLive: (live: LiveFrame) => void }) {
  onLive(useLiveFrame(options));
  return null;
}

function render(options: Partial<LiveFrameOptions> & Pick<LiveFrameOptions, "projectId" | "mint">) {
  act(() =>
    root.render(
      createElement(Harness, {
        on: true,
        wanted: true,
        guest: false,
        toast: (toast: ToastInput) => toasts.push(toast),
        onLive: (next: LiveFrame) => {
          live = next;
        },
        ...options,
      }),
    ),
  );
}

/** Lets the mint's promise settle, and React with it. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  live.attachFrame({ contentWindow: frameWindow() } as unknown as HTMLIFrameElement);
}

/** The viewer's frame's window, as LiveStage's iframe would hand it over. */
let frame: { postMessage: ReturnType<typeof vi.fn> };

function frameWindow(): Window {
  return frame as unknown as Window;
}

/** A message from the frame's window (or `source`), on `origin`. */
function fromFrame(data: unknown, origin: string, source: unknown = frameWindow()) {
  const event = new MessageEvent("message", { data, origin });
  Object.defineProperty(event, "source", { value: source });
  act(() => {
    window.dispatchEvent(event);
  });
}

beforeEach(() => {
  toasts = [];
  frame = { postMessage: vi.fn() };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("useLiveFrame", () => {
  it("mints once for the project, across re-renders and a remount", async () => {
    const projectId = newProject();
    const mint = vi.fn(() => Promise.resolve(ticket(A, "/app")));
    render({ projectId, mint });
    await settle();
    expect(live.src).toBe(`${A}/app`);
    // Breakpoint and mode switches re-render the viewer; the session carries on.
    render({ projectId, mint });
    render({ projectId, mint });
    act(() => root.render(null));
    render({ projectId, mint });
    await settle();
    expect(mint).toHaveBeenCalledTimes(1);
    expect(live.src).toBe(`${A}/app`);
  });

  it("waits until the live site is wanted", async () => {
    const mint = vi.fn(() => Promise.resolve(ticket(A)));
    const projectId = newProject();
    render({ projectId, mint, wanted: false });
    await settle();
    expect(mint).not.toHaveBeenCalled();
    expect(live.started).toBe(false);
    render({ projectId, mint, wanted: true });
    await settle();
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it("lifts the skeleton on `ready`, and posts to the overlay on the ticket's origin", async () => {
    render({ projectId: newProject(), mint: () => Promise.resolve(ticket(A)) });
    await settle();
    expect(live.loading).toBe(true);
    fromFrame({ type: "ready" }, A);
    expect(live.loading).toBe(false);
    expect(live.phase).toBe("showing");
    // The mode is `useLiveComment`'s to send: the overlay starts in Browse.
    expect(frame.postMessage).not.toHaveBeenCalled();
    act(() => {
      live.post({ type: "mode", mode: "comment" });
    });
    expect(frame.postMessage).toHaveBeenCalledWith({ type: "mode", mode: "comment" }, A);
  });

  it("hands a comment's placing messages to their listeners, and nothing else", async () => {
    render({ projectId: newProject(), mint: () => Promise.resolve(ticket(A)) });
    await settle();
    const heard: string[] = [];
    const stop = live.listenPlacing((message) => heard.push(message.type));
    fromFrame({ type: "ready" }, A);
    fromFrame({ type: "probe-result", none: true }, A);
    fromFrame({ type: "capture-result", failed: true }, A);
    stop();
    fromFrame({ type: "probe-result", none: true }, A);
    expect(heard).toEqual(["probe-result", "capture-result"]);
  });

  it("ignores messages from another origin or another window", async () => {
    render({ projectId: newProject(), mint: () => Promise.resolve(ticket(A)) });
    await settle();
    fromFrame({ type: "ready" }, "https://evil.example");
    fromFrame({ type: "ready" }, A, window);
    fromFrame({ type: "route", route: "//evil.example/x" }, A);
    expect(live.phase).toBe("loading");
    expect(live.route).toBe("/");
  });

  it("says the load is slow at 5 s, and gives up at 20 s", () => {
    vi.useFakeTimers();
    render({ projectId: newProject(), mint: () => new Promise(() => {}) });
    act(() => {
      vi.advanceTimersByTime(LIVE_SLOW_MS - 1);
    });
    expect(live.slow).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(live.slow).toBe(true);
    expect(live.usable).toBe(true);
    act(() => {
      vi.advanceTimersByTime(LIVE_BUDGET_MS - LIVE_SLOW_MS);
    });
    expect(live.usable).toBe(false);
    expect(live.slow).toBe(false);
    expect(live.notice).toEqual({ line: "The live site didn't finish loading.", retry: true });
  });

  it("re-mints quietly when the ticket ends, on the same page", async () => {
    const projectId = newProject();
    const mint = vi
      .fn<() => Promise<LiveTicketOutcome>>()
      .mockResolvedValueOnce(ticket(A))
      .mockResolvedValueOnce(ticket(B));
    render({ projectId, mint });
    await settle();
    fromFrame({ type: "route", route: "/pricing" }, A);
    fromFrame({ type: "ready" }, A);
    fromFrame({ type: "proxy-error", reason: "session-expired" }, A);
    await settle();
    expect(mint).toHaveBeenCalledTimes(2);
    expect(live.src).toBe(`${B}/pricing`);
    expect(live.ended).toBe(false);
    expect(toasts).toEqual([]);
  });

  it("asks for a new ticket on the same page once site access changes (U19)", async () => {
    const projectId = newProject();
    const mint = vi
      .fn<() => Promise<LiveTicketOutcome>>()
      .mockResolvedValueOnce(ticket(A))
      .mockResolvedValueOnce(ticket(B));
    render({ projectId, mint });
    await settle();
    fromFrame({ type: "route", route: "/pricing" }, A);
    fromFrame({ type: "ready" }, A);
    act(() => live.renew());
    await settle();
    expect(mint).toHaveBeenCalledTimes(2);
    expect(live.src).toBe(`${B}/pricing`);
  });

  it("retries a login the live site was behind once site access is saved (U19)", async () => {
    const projectId = newProject();
    const mint = vi
      .fn<() => Promise<LiveTicketOutcome>>()
      .mockResolvedValueOnce({ kind: "refused", reason: "protected" })
      .mockResolvedValueOnce(ticket(A, "/app"));
    render({ projectId, mint });
    await settle();
    expect(live.reason).toBe("protected");
    act(() => live.renew());
    expect(live.retrying).toBe(true);
    await settle();
    expect(mint).toHaveBeenCalledTimes(2);
    expect(live.src).toBe(`${A}/app`);
    // The login's line stays beside Retrying… until the page is in.
    expect(live.reason).toBe("protected");
    fromFrame({ type: "ready" }, A);
    expect(live.reason).toBeNull();
    expect(live.notice).toBeNull();
  });

  it("asks for nothing on a change before the session has started", async () => {
    const mint = vi.fn(() => Promise.resolve(ticket(A)));
    render({ projectId: newProject(), mint, wanted: false });
    act(() => live.renew());
    await settle();
    expect(mint).not.toHaveBeenCalled();
  });

  it("ends the session (W21) when a re-mint fails, and Reload asks again", async () => {
    const projectId = newProject();
    const mint = vi
      .fn<() => Promise<LiveTicketOutcome>>()
      .mockResolvedValueOnce(ticket(A))
      .mockResolvedValueOnce({ kind: "failed", failure: "offline" })
      .mockResolvedValueOnce(ticket(B));
    render({ projectId, mint });
    await settle();
    fromFrame({ type: "proxy-error", reason: "session-expired" }, A);
    await settle();
    expect(live.ended).toBe(true);
    expect(live.usable).toBe(false);
    act(() => live.reload());
    await settle();
    expect(mint).toHaveBeenCalledTimes(3);
    expect(live.ended).toBe(false);
    expect(live.src).toBe(`${B}/`);
  });

  it("ends the session when the ticket ends twice within the re-mint gap, without a third mint", async () => {
    const projectId = newProject();
    let at = 1_000_000;
    const mint = vi
      .fn<() => Promise<LiveTicketOutcome>>()
      .mockResolvedValueOnce(ticket(A))
      .mockResolvedValueOnce(ticket(B))
      .mockResolvedValue(ticket(A));
    render({ projectId, mint, now: () => at });
    await settle();
    fromFrame({ type: "proxy-error", reason: "session-expired" }, A);
    await settle();
    expect(mint).toHaveBeenCalledTimes(2);
    at += REMINT_GAP_MS - 1;
    fromFrame({ type: "proxy-error", reason: "retry" }, B);
    await settle();
    expect(live.ended).toBe(true);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("stays ended whatever the page says, until Reload", async () => {
    const projectId = newProject();
    let at = 1_000_000;
    const mint = vi
      .fn<() => Promise<LiveTicketOutcome>>()
      .mockResolvedValueOnce(ticket(A))
      .mockResolvedValueOnce({ kind: "failed", failure: "offline" })
      .mockResolvedValue(ticket(B));
    render({ projectId, mint, now: () => at });
    await settle();
    fromFrame({ type: "proxy-error", reason: "session-expired" }, A);
    await settle();
    expect(live.ended).toBe(true);
    at += REMINT_GAP_MS * 3;
    fromFrame({ type: "proxy-error", reason: "session-expired" }, A);
    fromFrame({ type: "proxy-error", reason: "retry" }, A);
    fromFrame({ type: "proxy-error", reason: "blocked" }, A);
    await settle();
    expect(live.ended).toBe(true);
    expect(mint).toHaveBeenCalledTimes(2);
    act(() => live.reload());
    await settle();
    expect(live.ended).toBe(false);
    expect(mint).toHaveBeenCalledTimes(3);
  });

  it("falls back to the snapshot with a toast when live websites are turned off mid-session", async () => {
    const projectId = newProject();
    const mint = () => Promise.resolve(ticket(A));
    render({ projectId, mint });
    await settle();
    render({ projectId, mint, on: false });
    expect(live.usable).toBe(false);
    expect(live.applies).toBe(true);
    expect(toasts.map((toast) => toast.message)).toEqual([LIVE_COPY.turnedOff]);
  });

  it("offers a guest the live site no more once their link turns it off, without a toast (F8)", async () => {
    const projectId = newProject();
    const mint = () => Promise.resolve(ticket(A));
    render({ projectId, mint, guest: true });
    await settle();
    expect(live.applies).toBe(true);
    render({ projectId, mint, guest: true, on: false });
    expect(live.turnedOff).toBe(true);
    expect(live.applies).toBe(false);
    expect(toasts).toEqual([]);
  });

  it("offers a guest the live site no more when a new ticket finds the link turned off", async () => {
    const projectId = newProject();
    let at = 1_000_000;
    const mint = vi
      .fn<() => Promise<LiveTicketOutcome>>()
      .mockResolvedValueOnce(ticket(A))
      .mockResolvedValue({ kind: "refused", reason: "off" });
    render({ projectId, mint, guest: true, now: () => at });
    await settle();
    at += REMINT_GAP_MS * 3;
    fromFrame({ type: "proxy-error", reason: "retry" }, A);
    await settle();
    expect(live.ended).toBe(false);
    expect(live.turnedOff).toBe(true);
    expect(live.applies).toBe(false);
    expect(toasts).toEqual([]);
  });

  it("says nothing of a silent refusal, and names a lasting one without Retry", async () => {
    render({
      projectId: newProject(),
      mint: () => Promise.resolve({ kind: "refused", reason: "unavailable" }),
    });
    await settle();
    expect(live.usable).toBe(false);
    expect(live.notice).toBeNull();

    act(() => root.render(null));
    render({
      projectId: newProject(),
      mint: () => Promise.resolve({ kind: "refused", reason: "too-large" }),
    });
    await settle();
    expect(live.notice).toEqual({ line: "This page is too large to load live.", retry: false });
  });

  it("toasts when Squint can't be reached (W24), with Retry", async () => {
    render({
      projectId: newProject(),
      mint: () => Promise.resolve({ kind: "failed", failure: "offline" }),
    });
    await settle();
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.message).toBe(LIVE_COPY.offline);
    expect(toasts[0]?.action?.label).toBe("Retry");
    expect(live.notice).toBeNull();
  });

  describe("a page with no overlay (W60)", () => {
    it("says pins can't show once the page loads without `ready`, and drops it when one comes", async () => {
      render({ projectId: newProject(), mint: () => Promise.resolve(ticket(A)) });
      await settle();
      vi.useFakeTimers();
      act(() => live.onFrameLoad());
      expect(live.phase).toBe("showing");
      act(() => {
        vi.advanceTimersByTime(HANDSHAKE_GRACE_MS - 1);
      });
      expect(live.pinless).toBe(false);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(live.pinless).toBe(true);
      fromFrame({ type: "ready" }, A);
      expect(live.pinless).toBe(false);
    });

    it("waits out the grace for a `ready` that comes just after the load", async () => {
      render({ projectId: newProject(), mint: () => Promise.resolve(ticket(A)) });
      await settle();
      vi.useFakeTimers();
      act(() => live.onFrameLoad());
      fromFrame({ type: "ready" }, A);
      act(() => {
        vi.advanceTimersByTime(HANDSHAKE_GRACE_MS);
      });
      expect(live.pinless).toBe(false);
    });

    it("never says it of an interstitial, which explains itself", async () => {
      render({ projectId: newProject(), mint: () => Promise.resolve(ticket(A)) });
      await settle();
      vi.useFakeTimers();
      act(() => live.onFrameLoad());
      fromFrame({ type: "proxy-error", reason: "too-large" }, A);
      act(() => {
        vi.advanceTimersByTime(HANDSHAKE_GRACE_MS);
      });
      expect(live.pinless).toBe(false);
    });
  });

  it("hands the page's pin messages to the live pins, and nothing else", async () => {
    render({ projectId: newProject(), mint: () => Promise.resolve(ticket(A)) });
    await settle();
    const heard: string[] = [];
    act(() => {
      live.listenPins((message) => heard.push(message.type));
    });
    fromFrame({ type: "ready" }, A);
    fromFrame({ type: "pins", pins: [{ id: "c1", x: 1, y: 2, state: "attached" }] }, A);
    fromFrame({ type: "pin-select", id: "c1" }, A);
    fromFrame({ type: "route", route: "/x" }, A);
    fromFrame({ type: "navigating" }, A);
    expect(heard).toEqual(["ready", "pins", "pin-select", "navigating"]);
  });
});
