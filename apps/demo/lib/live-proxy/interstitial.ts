import { randomBytes } from "node:crypto";
import { liveSecurityHeaders } from "./response-headers";
import { scriptLiteral } from "./script-literal";

/**
 * Self-contained pages the proxy serves in the frame instead of an upstream
 * page (U14, U15). Each tells the parent why with
 * `{ type: "proxy-error", reason }`, posted only to the app's origin, and
 * hands Go back and Open in new tab to the parent (`script`); on
 * guest tickets the reason collapses to `unavailable` or `retry` (D41, F3).
 * The text names no host and no reason, so one page serves members and
 * guests alike (W11, W12, W55).
 *
 * Motion is CSS, not Framer Motion: these pages load nothing but themselves.
 * That's the recorded deviation D42 (S14); the durations and easing are
 * lib/motion's, and reduced motion turns them off.
 */

export type InterstitialKind =
  "left-site" | "too-large" | "timeout" | "blocked" | "session-expired";

/** What a guest's parent learns: try again, or not. */
export type GuestProxyError = "unavailable" | "retry";

export interface InterstitialOptions {
  /** The ticket's `app_origin`: the only origin the message goes to, and the only framer. */
  appOrigin: string;
  /** A guest ticket: the posted reason is collapsed (D41). */
  guest: boolean;
  /**
   * `liveDomain()`'s host (`live.squintreview.app`, or `live.localhost:3100`). No link ever
   * points at it or a ticket host under it (§4.13, M10).
   */
  liveDomain: string;
  /**
   * Left-site only: where the redirect pointed. Linked only when it's http(s) and not on the
   * live domain or the app's host.
   */
  destination?: string;
}

/**
 * lib/motion's `duration.micro`, `.component`, `.loop`, `ease.out`, `ease.breathe` and `rise`,
 * copied because importing lib/motion would pull Framer Motion into the route.
 */
export const INTERSTITIAL_MOTION = {
  microSeconds: 0.18,
  componentSeconds: 0.32,
  loopSeconds: 1.6,
  easeOut: [0.22, 1, 0.36, 1],
  easeBreathe: [0.45, 0, 0.55, 1],
  risePx: 16,
} as const;

/**
 * The app's tokens (app/globals.css), light and dark. The page is `--panel` and the card
 * `--card` in both themes, as in the app. `brandSoft` is `--brand-soft` already laid over the
 * card (the secondary button's hover and press, as in button-styles.ts), so it can be checked
 * as a solid color. Pairs are checked for AA by the test.
 */
export const INTERSTITIAL_PALETTE = {
  light: {
    page: "#f4f4f5",
    card: "#ffffff",
    ink: "#18181b",
    muted: "#62626b",
    fieldLine: "#8a8a93",
    brand: "#0c54cc",
    brandHover: "#0a47ad",
    brandText: "#0c54cc",
    brandSoft: "#e7eefa",
    onBrand: "#ffffff",
    focus: "#0c54cc",
  },
  dark: {
    page: "#1b1b1f",
    card: "#27272c",
    ink: "#f4f4f5",
    muted: "#a8a8b0",
    fieldLine: "#7a7a83",
    brand: "#0c54cc",
    brandHover: "#2d6be4",
    brandText: "#8db2ff",
    brandSoft: "#353a4a",
    onBrand: "#ffffff",
    focus: "#8db2ff",
  },
} as const;

interface Copy {
  title: string;
  body: string;
  /** Going back helps: the previous page is still on the ticket. */
  back: boolean;
}

/** W11, W12 and W55, verbatim. */
const COPY: Record<InterstitialKind, Copy> = {
  "left-site": {
    title: "This page is on another site",
    body: "Squint shows pages from the site you're reviewing. You can go back, or open this one in a new tab.",
    back: true,
  },
  "too-large": {
    title: "This page is too large to show here",
    body: "Go back to keep reviewing.",
    back: true,
  },
  timeout: {
    title: "This page took too long to load",
    body: "The site didn't respond in time. Go back, or reload to try again.",
    back: true,
  },
  blocked: {
    title: "This page can't be shown here",
    body: "Go back to keep reviewing.",
    back: true,
  },
  "session-expired": {
    title: "Reconnecting to the site",
    body: "This takes a moment. If this page stays, reload it.",
    back: false,
  },
};

/**
 * Left-site with no http(s) destination, so there's no new-tab link to offer. W11's first
 * sentence, with the second cut to what the page offers. NEW copy, not in W11: approved by Dailen 2026-12-16.
 */
const LEFT_SITE_NO_LINK_BODY =
  "Squint shows pages from the site you're reviewing. You can go back.";

const BACK_LABEL = "Go back";
const NEW_TAB_LABEL = "Open in new tab";

const STATUS: Record<InterstitialKind, number> = {
  "left-site": 200,
  "too-large": 502,
  timeout: 504,
  blocked: 403,
  "session-expired": 401,
};

/**
 * The reason posted to the parent: the kind for members; only try-again-or-not for guests.
 * Only an ended ticket is `retry` (a quiet re-mint): a page that took too long says so itself,
 * as a member's does, rather than minting again each time it times out.
 */
export function proxyErrorReason(
  kind: InterstitialKind,
  guest: boolean,
): InterstitialKind | GuestProxyError {
  if (!guest) return kind;
  return kind === "session-expired" ? "retry" : "unavailable";
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Text or an attribute value, safe between tags and inside double quotes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/** The hostname, lower case (as the URL parser gives it), without a trailing dot. */
function bareHostname(url: URL): string {
  return url.hostname.replace(/\.$/, "");
}

/** An origin's or a `host[:port]`'s bare hostname; null when it doesn't parse. */
function hostnameOf(originOrHost: string): string | null {
  try {
    return bareHostname(
      new URL(originOrHost.includes("//") ? originOrHost : `http://${originOrHost}`),
    );
  } catch {
    return null;
  }
}

/** Squint's own hosts: the app's, the live domain, and every ticket host under it. */
function isSquintHost(hostname: string, options: InterstitialOptions): boolean {
  const live = hostnameOf(options.liveDomain);
  return (
    hostname === hostnameOf(options.appOrigin) ||
    (live !== null && (hostname === live || hostname.endsWith(`.${live}`)))
  );
}

/** The destination as an http(s) URL to link to; null for anything else, Squint's hosts included. */
export function linkableDestination(options: InterstitialOptions): string | null {
  if (!options.destination) return null;
  try {
    const url = new URL(options.destination);
    const web = url.protocol === "http:" || url.protocol === "https:";
    return web && !isSquintHost(bareHostname(url), options) ? url.href : null;
  } catch {
    return null;
  }
}

function styles(): string {
  const { light, dark } = INTERSTITIAL_PALETTE;
  const { microSeconds, componentSeconds, loopSeconds, easeOut, easeBreathe, risePx } =
    INTERSTITIAL_MOTION;
  const tokens = (palette: typeof light | typeof dark) =>
    Object.entries(palette)
      .map(([name, value]) => `--${name}:${value};`)
      .join("");
  return `
:root{${tokens(light)}--micro:${microSeconds}s;--component:${componentSeconds}s;--loop:${loopSeconds}s;--ease:cubic-bezier(${easeOut.join(",")});--breathe:cubic-bezier(${easeBreathe.join(",")});color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{${tokens(dark)}}}
*{box-sizing:border-box}
html{height:100%}
body{display:grid;place-items:center;min-height:100%;margin:0;padding:clamp(1rem,4vw,2.5rem);background:var(--page);color:var(--ink);font:400 1rem/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;text-size-adjust:100%}
main{width:min(100%,30rem);padding:clamp(1.5rem,5vw,2.5rem);border-radius:1.25rem;background:var(--card);box-shadow:0 1px 2px rgb(0 0 0/.06),0 12px 32px rgb(0 0 0/.08);animation:enter var(--component) var(--ease) both}
h1{margin:0 0 .5rem;font-size:clamp(1.25rem,1.1rem + .6vw,1.5rem);line-height:1.25;font-weight:600}
p{margin:0;color:var(--muted)}
.sr-only{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.actions{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:1.5rem}
.button{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;padding:0 1.25rem;border-radius:999px;font:inherit;font-weight:600;text-align:center;text-decoration:none;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:background-color var(--micro) var(--ease),color var(--micro) var(--ease),border-color var(--micro) var(--ease),transform var(--micro) var(--ease)}
.button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.primary{border:0;background:var(--brand);color:var(--onBrand)}
.secondary{border:1px solid var(--fieldLine);background:transparent;color:var(--ink)}
@media (hover:hover){.button:not(:disabled):hover{transform:scale(1.03)}.primary:not(:disabled):hover{background:var(--brandHover)}.secondary:hover{background:var(--brandSoft);color:var(--brandText);border-color:var(--brandText)}}
.button:not(:disabled):active{transform:scale(.97)}
.primary:not(:disabled):active{background:var(--brandHover)}
.secondary:active{background:var(--brandSoft);color:var(--brandText);border-color:var(--brandText)}
.button:disabled{cursor:not-allowed;opacity:.5}
.pulse{display:flex;gap:.5rem;margin-top:1.5rem}
.pulse span{width:.5rem;height:.5rem;border-radius:999px;background:var(--muted);animation:breathe var(--loop) var(--breathe) infinite}
.pulse span:nth-child(2){animation-delay:calc(var(--loop)/6)}
.pulse span:nth-child(3){animation-delay:calc(var(--loop)/3)}
@keyframes enter{from{opacity:0;transform:translateY(${risePx}px)}}
@keyframes breathe{50%{opacity:.3}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}.button{transform:none!important}}
`;
}

/**
 * The page's controls. Go back is described by the title and text, so a screen reader that
 * lands on it hears why it's there. With no controls (the expired session, W55), an empty
 * status region gets the title and text once the page has loaded, so it's announced even
 * when focus is in the app around the frame; the dots are decoration.
 */
function actions(kind: InterstitialKind, destination: string | null): string {
  const buttons: string[] = [];
  if (COPY[kind].back) {
    buttons.push(
      `<button type="button" id="back" class="button primary" aria-describedby="title message">${BACK_LABEL}</button>`,
    );
  }
  if (kind === "left-site" && destination) {
    buttons.push(
      `<a id="out" class="button secondary" href="${escapeHtml(destination)}" target="_blank" rel="noopener noreferrer">${NEW_TAB_LABEL}</a>`,
    );
  }
  if (buttons.length > 0) return `<div class="actions">${buttons.join("")}</div>`;
  return '<div class="pulse" aria-hidden="true"><span></span><span></span><span></span></div><div id="status" class="sr-only" role="status"></div>';
}

/** How long the status region waits before it speaks: long enough for screen readers to register it. */
const STATUS_DELAY_MS = 250;

/**
 * Wires Go back first, so a failed post can't leave it dead. Go back takes focus only when the
 * frame already has it (the person was using the site), never pulling it out of the app.
 *
 * In the viewer's own frame (the app's direct child), both buttons ask the viewer: the frame's
 * sandbox allows no popups, so only the viewer can open the new tab (`open`, checked there as
 * every new tab is), and the viewer takes Go back to the page it last showed (`go-back`), so a
 * frame whose history starts here never steps the app's own page back. Opened on its own, or
 * if the post fails, they work as plain controls. Only `window.*` globals: the test runs this
 * in a bare context.
 */
function script(reason: string, appOrigin: string): string {
  return `(function(){
var reason=${scriptLiteral(reason)},target=${scriptLiteral(appOrigin)};
var framed=window.parent!==window&&window.parent===window.top;
function tell(message){if(!framed){return false;}try{window.parent.postMessage(message,target);return true;}catch(e){return false;}}
document.addEventListener("touchstart",function(){},{passive:true});
var back=document.getElementById("back");
if(back){back.addEventListener("click",function(){if(!tell({type:"go-back"})){history.back();}});if(document.hasFocus()){back.focus();}}
var out=document.getElementById("out");
if(out){out.addEventListener("click",function(event){if(tell({type:"open",url:out.href})){event.preventDefault();}});}
var status=document.getElementById("status");
if(status){var lines=["title","message"].map(function(id){return document.getElementById(id).textContent;});window.setTimeout(function(){lines.forEach(function(text){var line=document.createElement("p");line.textContent=text;status.appendChild(line);});},${STATUS_DELAY_MS});}
tell({type:"proxy-error",reason:reason});
})();`;
}

/** The page's HTML. `nonce` allows its one inline style and script under its own CSP. */
export function interstitialHtml(
  kind: InterstitialKind,
  options: InterstitialOptions,
  nonce: string,
): string {
  const reason = proxyErrorReason(kind, options.guest);
  const destination = linkableDestination(options);
  const { title } = COPY[kind];
  const body = kind === "left-site" && !destination ? LEFT_SITE_NO_LINK_BODY : COPY[kind].body;
  const safeNonce = escapeHtml(nonce);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<style nonce="${safeNonce}">${styles()}</style>
</head>
<body>
<main aria-labelledby="title">
<h1 id="title">${escapeHtml(title)}</h1>
<p id="message">${escapeHtml(body)}</p>
${actions(kind, destination)}
</main>
<script nonce="${safeNonce}">${script(reason, options.appOrigin)}</script>
</body>
</html>`;
}

/**
 * The interstitial as a response: its own CSP (nonce-only), plus every ticket-host header.
 * `status` replaces the kind's own (an unknown ticket's expired page is still a 404).
 */
export function interstitialResponse(
  kind: InterstitialKind,
  options: InterstitialOptions,
  status: number = STATUS[kind],
): Response {
  const nonce = randomBytes(16).toString("base64");
  const headers = liveSecurityHeaders(options.appOrigin);
  const framing = headers.get("content-security-policy");
  headers.set(
    "content-security-policy",
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; ${framing}`,
  );
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(interstitialHtml(kind, options, nonce), { status, headers });
}
