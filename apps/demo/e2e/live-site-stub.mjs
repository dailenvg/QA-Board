// A website for the live proxy's e2e spec only: Playwright starts it (playwright.config.ts) on
// 127.0.0.1:3102, and the e2e server may reach it through the live proxy only because
// SQUINT_LIVE_ALLOW_LOCAL names exactly this origin (lib/live/live-config.ts, never on Vercel).
// Its pages send what the proxy must strip (framing headers, cookies, a referrer policy) and
// link to themselves by absolute URL, which the proxy must rewrite. /echo answers with the
// headers it received, so a spec can prove the browser's Cookie never arrives. /app is a
// single-page app (client-side routes, a fetch, room to scroll), /bust tries to leave the
// viewer's frame, /links has a link to a new tab and nothing else, and /down drops every
// connection, as a site that's down does. /pins is a tall page for live pins, whose button
// `window.stubPins` can hide, cover, remove and restore; /pins/two is the page its link leads
// to, and /pins/end has its line far down near the page's end. /vercel, /basic and /header are behind a login (site access, M5 PR 5): each answers 401
// with a login page unless the request carries Vercel's bypass header, a username and
// password, or a custom header with the values `e2e/site-access.spec.ts` saves.
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";

const PORT = 3102;
const ORIGIN = `http://127.0.0.1:${PORT}`;

/** What every page sends that must never reach the browser through the proxy. */
const HOSTILE_HEADERS = {
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
  "set-cookie": [
    "stub_session=upstream; Path=/; HttpOnly",
    "stub_wide=1; Path=/; Domain=localhost",
  ],
  "referrer-policy": "unsafe-url",
  "clear-site-data": '"cookies"',
};

/** What site access must send to get past each protected path (`e2e/site-access.spec.ts`). */
const SITE_ACCESS = {
  bypass: "StubBypassSecret0123456789abcdef",
  basic: `Basic ${Buffer.from("stub-user:stub-pass").toString("base64")}`,
  header: ["x-preview-token", "stub-token"],
};

const page = (title, body) =>
  `<!doctype html><html><head><meta name="referrer" content="unsafe-url"><title>${title}</title>` +
  `<link rel="stylesheet" href="${ORIGIN}/style.css"></head>` +
  `<body><h1>${title}</h1><a id="about" href="${ORIGIN}/about">About</a>${body}</body></html>`;

function html(response, status, body, headers = {}) {
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    ...HOSTILE_HEADERS,
    ...headers,
  });
  response.end(body);
}

/**
 * A single-page app: its links change the route with `pushState`, and its list comes from a
 * fetch, so a spec sees client-side routes in the viewer's address bar.
 */
const SPA_SCRIPT = `
const title = document.querySelector("h1");
const show = () => { title.textContent = "App " + location.pathname; };
document.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-route]");
  if (!link) return;
  event.preventDefault();
  history.pushState(null, "", link.getAttribute("href"));
  show();
});
addEventListener("popstate", show);
fetch("/api/items").then((r) => r.json()).then(({ items }) => {
  document.getElementById("items").textContent = items.join(", ");
});
show();
`;

/**
 * The app's pages: its links and list, then a plan button lower down and room below it, so
 * the page scrolls in the frame (`e2e/live-acceptance.spec.ts` pins the button and scrolls).
 */
const spa = () =>
  page(
    "App",
    '<nav><a data-route href="/app/pricing">Pricing</a> <a data-route href="/app/team">Team</a></nav>' +
      '<p id="items"></p><input id="field" aria-label="Stub field">' +
      '<button id="plan" style="display:block;margin-top:360px;width:240px;height:48px">Choose plan</button>' +
      `<div style="height:2400px"></div><script>${SPA_SCRIPT}</script>`,
  );

/** Tries every way out of the frame: the top window, a popup, and a new-tab link. */
const BUST_SCRIPT = `
try { top.location = "${ORIGIN}/about"; } catch (error) { document.title = "stayed"; }
try { window.open("https://example.com/popup"); } catch (error) {}
document.documentElement.dataset.asked = "open";
`;

/**
 * Toggles for the live pins spec: the target button hidden, covered by another element, removed,
 * or back as it was. Called from the spec in the frame.
 */
const PINS_SCRIPT = `
const target = document.getElementById("target");
const slot = target.parentElement;
const cover = document.createElement("div");
cover.id = "cover";
cover.style.cssText = "position:absolute;inset:0;background:#fde68a";
const restore = () => {
  target.style.display = "";
  cover.remove();
  if (!target.isConnected) slot.append(target);
};
window.stubPins = {
  hide: () => { restore(); target.style.display = "none"; },
  cover: () => { restore(); slot.append(cover); },
  remove: () => { restore(); target.remove(); },
  restore,
};
`;

/** A page taller than the frame: the target in view, a line far down, and a link to /pins/two. */
const pins = () =>
  page(
    "Pins",
    '<a id="two" href="/pins/two">Page two</a>' +
      '<div style="position:relative;margin-top:200px;width:240px;height:48px">' +
      '<button id="target" style="width:240px;height:48px">Start free trial</button></div>' +
      '<p id="tablet-only" style="margin-top:80px">Only placed on at Tablet</p>' +
      '<p id="track" style="margin-top:1400px;height:40px">Scroll track</p>' +
      '<p id="far" style="margin-top:1400px">Far below</p>' +
      '<div style="height:1200px"></div>' +
      `<script>${PINS_SCRIPT}</script>`,
  );

/** A page whose line far down is near its end, so the page can't scroll it to the middle. */
const pinsEnd = () =>
  page(
    "Pins end",
    '<p id="far" style="margin-top:2400px">Far below</p><div style="height:300px"></div>',
  );

/**
 * A path behind a login: the page when `allowed(request)`, else 401 and a page that reads as
 * a login wall (Vercel's heading), as a protected preview does.
 */
const guarded =
  (allowed, title, challenge = {}) =>
  (request, response) =>
    allowed(request)
      ? html(response, 200, page(title, '<p id="inside">Behind the login</p>'))
      : html(
          response,
          401,
          page("Log in to Vercel", '<form><input type="password"></form>'),
          challenge,
        );

const routes = {
  "/health": (_request, response) => response.end("ok"),
  "/": (_request, response) => html(response, 200, page("Live stub", "")),
  "/about": (_request, response) => html(response, 200, page("About the stub", "")),
  // As many sites do: the slashed path is the page, the other redirects to it.
  "/about/": (_request, response) => html(response, 200, page("About the stub", "")),
  "/gzip": (_request, response) =>
    html(response, 200, gzipSync(page("Compressed stub", "")), { "content-encoding": "gzip" }),
  "/echo": (request, response) => {
    response.writeHead(200, { "content-type": "application/json", "set-cookie": "echo=1" });
    response.end(
      JSON.stringify({ method: request.method, url: request.url, headers: request.headers }),
    );
  },
  "/redirect": (_request, response) => {
    response.writeHead(302, { location: `${ORIGIN}/about` });
    response.end();
  },
  "/away": (_request, response) => {
    response.writeHead(302, { location: "https://example.com/elsewhere" });
    response.end();
  },
  "/protected": (_request, response) => {
    response.writeHead(401, { "www-authenticate": 'Basic realm="stub"' });
    response.end();
  },
  "/vercel": guarded(
    (request) => request.headers["x-vercel-protection-bypass"] === SITE_ACCESS.bypass,
    "Vercel preview",
  ),
  "/basic": guarded(
    (request) => request.headers.authorization === SITE_ACCESS.basic,
    "Basic preview",
    { "www-authenticate": 'Basic realm="stub"' },
  ),
  "/header": guarded(
    (request) => request.headers[SITE_ACCESS.header[0]] === SITE_ACCESS.header[1],
    "Header preview",
  ),
  "/style.css": (_request, response) => {
    response.writeHead(200, { "content-type": "text/css" });
    response.end(`h1{background:url(${ORIGIN}/bg.png)}`);
  },
  "/_next/static/app.js": (_request, response) => {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end("window.stubApp = true;");
  },
  "/app": (_request, response) => html(response, 200, spa()),
  "/app/pricing": (_request, response) => html(response, 200, spa()),
  "/app/team": (_request, response) => html(response, 200, spa()),
  "/bust": (_request, response) =>
    html(
      response,
      200,
      page(
        "Frame buster",
        '<a id="tab" target="_blank" href="https://example.com/tab">New tab</a>' +
          `<script>${BUST_SCRIPT}</script>`,
      ),
    ),
  "/links": (_request, response) =>
    html(
      response,
      200,
      page("Links", '<a id="tab" target="_blank" href="https://example.com/tab">New tab</a>'),
    ),
  "/pins": (_request, response) => html(response, 200, pins()),
  "/pins/two": (_request, response) =>
    html(response, 200, page("Pins two", '<h2 id="second">Second page</h2>')),
  "/pins/end": (_request, response) => html(response, 200, pinsEnd()),
  "/down": (request) => request.socket.destroy(),
  "/api/items": (_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ items: [1, 2, 3] }));
  },
};

createServer((request, response) => {
  const path = new URL(request.url ?? "/", ORIGIN).pathname;
  const route = routes[path];
  if (route) route(request, response);
  else html(response, 404, page("Not found", ""));
}).listen(PORT, "127.0.0.1");
