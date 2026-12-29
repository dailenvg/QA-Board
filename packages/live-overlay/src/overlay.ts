import { captureFrame } from "./capture";
import { createCommentMode } from "./comment-mode";
import type { PageConfig } from "./config";
import { relayInput } from "./keys";
import { interceptNewTabs } from "./links";
import { navigateToRoute, stepHistory } from "./navigate";
import { createOutline } from "./outline";
import { acceptsFrom, parseParentMessage } from "./parent-messages";
import { pinPlaced } from "./place";
import { trackPins } from "./pins";
import { createMarkers } from "./markers";
import { createPost } from "./post";
import { elementAt, probe, scrollPage } from "./probe";
import type { ParentMessage } from "./protocol";
import { revealAnchor } from "./reveal";
import { startRouteReports } from "./route";
import { pageSignature, watchSettle, type Settle } from "./settle";
import type { Shim } from "./shim";

/**
 * The overlay proper, for a page framed by the app's viewer: reports
 * (route, readiness, pins), the pins' markers (D14), Comment mode, the keyboard crosshair, key and
 * new-tab relays, and the parent's commands. Placing and probing look past the markers to the
 * page under them, and a capture leaves out everything of the overlay's own. It talks only to
 * `window.parent`, on the app's origin, in both directions (§4.10).
 * Listeners go on in a fixed order: the pointerdown relay before Comment
 * mode (which stops the page's events), Comment mode before the new-tab
 * links (so a click in Comment mode places a pin and opens nothing).
 */
export function startOverlay(
  win: Window & typeof globalThis,
  config: PageConfig,
  shim: Shim,
): void {
  const parent = win.parent;
  const post = createPost(parent, config.appOrigin);
  const outline = createOutline(win);

  relayInput(win, post);

  // Pins wait for the page to settle, and the page has settled when its pins' elements hold still.
  let settle: Settle | null = null;
  // Made now, before the page's own scripts run, so none of them can reach its root.
  const markers = createMarkers(win, post);
  const tracker = trackPins(win, post, () => settle?.isSettled() ?? false, {
    onReport: markers.place,
    own: markers.host,
  });
  settle = watchSettle(
    win,
    () => pageSignature(win, tracker.rects()),
    () => {
      post({ type: "settled" });
      tracker.refresh();
    },
  );
  const settling = settle;

  const route = startRouteReports(win, post, () => {
    settling.restart();
    tracker.refresh();
  });
  shim.onHistoryChange(route.check);
  const startSettling = () => settling.restart();
  if (win.document.readyState === "loading") {
    win.document.addEventListener("DOMContentLoaded", startSettling, { once: true });
  } else startSettling();

  const place = (element: Element, point: { x: number; y: number }) => {
    const current = route.current();
    if (current) post(pinPlaced(win, element, point, current));
  };
  const comment = createCommentMode(win, outline, place, markers.host);
  interceptNewTabs(win, post, config.upstreamOrigin);

  const handle = (message: ParentMessage) => {
    switch (message.type) {
      case "mode":
        comment.set(message.mode === "comment");
        markers.setMode(message.mode === "comment");
        return;
      case "scale":
        outline.setScale(message.scale);
        markers.setScale(message.scale);
        comment.setScale(message.scale);
        return;
      case "pins":
        tracker.setPins(message.pins);
        return;
      case "markers":
        markers.set(message);
        return;
      case "focus-pin":
        if (!markers.focus(message.id)) post({ type: "focus-missed" });
        return;
      case "probe-clear":
        outline.hide();
        return;
      case "probe-at":
        if (comment.isOn()) probe(win.document, message, outline, post, markers.host());
        return;
      case "place-at": {
        const element = comment.isOn() ? elementAt(win.document, message, markers.host()) : null;
        if (element) place(element, message);
        return;
      }
      case "scroll":
        scrollPage(win, message.unit, message.direction);
        return;
      case "reveal": {
        const pin = tracker.find(message.id);
        if (pin) revealAnchor(win, pin.anchor, message.bottomInset);
        return;
      }
      case "navigate":
        if ("route" in message) navigateToRoute(win, message.route);
        else stepHistory(win, message.step);
        return;
      case "capture": {
        // The outline has no host before its first use, and then nothing to leave out.
        const outlineHost = outline.host();
        const exclude = outlineHost ? [outlineHost, markers.host()] : [markers.host()];
        void captureFrame(exclude, message.id).then(post);
        return;
      }
    }
  };

  win.addEventListener(
    "message",
    (event) => {
      if (!acceptsFrom(event, parent, config.appOrigin)) return;
      const message = parseParentMessage(event.data);
      if (message) handle(message);
    },
    { capture: true },
  );
}
