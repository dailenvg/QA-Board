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
// to, and /pins/end has its line far down near the page's end. /pins/fade has a line far down that
// fades in on scroll, and /pins/slide one that slides in from the side too; /pins/products has
// photos under transparent links, as a store's are, and /pins/menu three closed menus. /vercel, /basic and /header are behind a login (site access, M5 PR 5): each answers 401
// with a login page unless the request carries Vercel's bypass header, a username and
// password, or a custom header with the values `e2e/site-access.spec.ts` saves. The /shots pages
// are for comments' screenshots (`e2e/live-comment.spec.ts`), in flat colors a spec can read back:
// /shots/noscript has code in a noscript at its top, /shots/scrolled a scrolled page with scrolled
// rows, /shots/images pictures that are slow, blocked or very large, /shots/backgrounds slow and
// very large backgrounds, /shots/drawings SVGs drawn from definitions elsewhere on the page,
// /shots/heavy thousands of elements below the fold, and /shots/stuck a copy that never finishes.
// /picture.png answers with one flat color, in any size.
import { createServer } from "node:http";
import { crc32, deflateSync, gzipSync } from "node:zlib";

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
 * A line far down that fades in, moving `from` its offset, once a third of it is on screen, as
 * many sites' do.
 */
const pinsFade = (from) =>
  page(
    "Pins fade",
    `<style>#fade{margin-top:2400px;height:60px;opacity:0;transform:${from};` +
      "transition:opacity .4s,transform .4s}#fade.in{opacity:1;transform:none}</style>" +
      '<p id="fade">Fades in on scroll</p><div style="height:1200px"></div>' +
      "<script>new IntersectionObserver((seen) => {" +
      'for (const { isIntersecting, target } of seen) if (isIntersecting) target.classList.add("in");' +
      '}, { threshold: 0.3 }).observe(document.getElementById("fade"));</script>',
  );

/** Two product photos, each under a transparent link with the product's name, as Shopify themes do. */
const pinsProducts = () => {
  const product = (id, name, color) =>
    '<div style="position:relative;width:300px;height:200px;margin-top:20px">' +
    `<img id="${id}" width="300" height="200" src="/picture.png?color=${color}">` +
    `<a id="${id}-link" href="/about" style="position:absolute;inset:0;opacity:0">${name}</a></div>`;
  return page(
    "Pins products",
    product("dark", "Dark roast", "6d4c41") + product("light", "Light roast", "d7ccc8"),
  );
};

/**
 * Three closed menus: one transparent that lets clicks through, one not displayed, and a
 * transparent panel off to the side. Menu opens them all.
 */
const pinsMenu = () =>
  page(
    "Pins menu",
    "<style>nav{height:60px;margin-top:20px}#clear{opacity:0;pointer-events:none}" +
      "#none{display:none}#panel{position:fixed;top:400px;left:0;width:240px;opacity:0;transform:translateX(-100%)}" +
      ".open nav{opacity:1!important;pointer-events:auto!important;display:block!important;transform:none!important}" +
      '</style><button id="toggle" onclick="document.body.classList.toggle(\'open\')">Menu</button>' +
      '<nav id="clear"><a id="clear-item" href="/about">Shop</a></nav>' +
      '<nav id="none"><a id="none-item" href="/about">Learn</a></nav>' +
      '<nav id="panel"><a id="panel-item" href="/about">Visit</a></nav>',
  );

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}

/** A PNG of one flat `color` (`rrggbb`), with `padding` bytes of ballast to make it heavy. */
function flatPng(width, height, color, padding = 0) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 3, 0, 0, 0], 8); // 8 bits a pixel, by palette.
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("PLTE", Buffer.from(color, "hex")),
    ...(padding > 0 ? [pngChunk("tEXt", Buffer.alloc(padding, "x"))] : []),
    pngChunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** One flat color, `?color=`; `w` and `h` its size, `kb` its weight. `?slow` never answers. */
function picture(request, response) {
  const { searchParams } = new URL(request.url, ORIGIN);
  if (searchParams.has("slow")) return;
  const size = (name) => Number(searchParams.get(name) ?? 8);
  const color = searchParams.get("color") ?? "000000";
  const padding = Number(searchParams.get("kb") ?? 0) * 1024;
  response.writeHead(200, { "content-type": "image/png" });
  response.end(flatPng(size("w"), size("h"), color, padding));
}

const box = (id, style, body = "") => `<div id="${id}" style="${style}">${body}</div>`;
const shotsPage = (title, body, top = "") =>
  `<!doctype html><html><head><title>${title}</title>` +
  "<style>body{margin:0}h1{margin:0;height:60px}img{display:block}</style></head>" +
  `<body>${top}<h1>${title}</h1>${body}</body></html>`;

/**
 * Trackers' code in a noscript first thing in the body, as WordPress and Shopify themes have,
 * and a button with no border, on a page where nothing else has one.
 */
const shotsNoscript = () =>
  shotsPage(
    "Shots noscript",
    '<button id="target" style="display:block;width:400px;height:200px;border:0;background:#ef6c00"></button>',
    `<noscript>${"<iframe src='https://example.com/ns.html' height='0'></iframe>".repeat(40)}</noscript>`,
  );

/**
 * Scrolled 700 px down, with a fixed bar, a bar stuck under it, two rows scrolled to their second
 * slide, one of them right to left, and two buttons that only just fit side by side.
 */
const shotsScrolled = () => {
  const slides = (row) =>
    ["c62828", "2e7d32", "f9a825"]
      .map((color, n) => box(`${row}-${n}`, `flex:0 0 400px;background:#${color}`))
      .join("");
  const row = "display:flex;overflow:hidden;width:400px;height:150px";
  return shotsPage(
    "Shots scrolled",
    box("bar", "position:fixed;top:0;left:0;right:0;height:50px;background:#6a1b9a") +
      box("stuck", "position:sticky;top:50px;height:30px;background:#ef6c00") +
      box("above", "height:800px;background:#eeeeee") +
      box("row", row, slides("row")) +
      `<div dir="rtl" id="rtl" style="${row};margin-top:20px">${slides("rtl")}</div>` +
      box(
        "buttons",
        "display:inline-flex;flex-wrap:wrap;gap:10px;height:40px;margin-top:20px",
        box("first", "width:125.96875px;background:#1565c0") +
          box("second", "width:126.890625px;height:40px;background:#1565c0"),
      ) +
      box("below", "height:2000px") +
      '<script>document.getElementById("row").scrollLeft = 400;' +
      'document.getElementById("rtl").scrollLeft = -400; scrollTo(0, 700);</script>',
  );
};

/**
 * Pictures that never come, that the browser won't let the page read, and that are huge; and one
 * whose `<source>` is for narrow screens only, as themes give phones a crop of their own.
 */
const shotsImages = () => {
  const image = (id, src) => `<img id="${id}" width="200" height="100" src="${src}">`;
  // The same server under its other name: another origin, which sends no CORS headers.
  const elsewhere = `http://localhost:${PORT}`;
  return shotsPage(
    "Shots images",
    image("red", "/picture.png?color=c62828") +
      image("green", "/picture.png?color=2e7d32") +
      `<picture><source media="(max-width: 300px)" srcset="/picture.png?color=000000">${image("wide", "/picture.png?color=6a1b9a")}</picture>` +
      image("huge", "/picture.png?color=1565c0&w=6000&h=4000&kb=12000") +
      image("blocked", `${elsewhere}/picture.png?color=f9a825`) +
      image("slow", "/picture.png?slow"),
  );
};

/**
 * A quick picture inside boxes whose own backgrounds never come, one in the next, and a very
 * large background.
 */
const shotsBackgrounds = () => {
  const slow = (inside) =>
    `<div style="width:200px;background:url(/picture.png?slow&n=${inside.length})">${inside}</div>`;
  const quick =
    '<img id="quick" width="200" height="100" style="display:block" src="/picture.png?color=2e7d32">';
  return shotsPage(
    "Shots backgrounds",
    slow(slow(slow(slow(quick)))) +
      box(
        "huge",
        "width:600px;height:300px;background:url(/picture.png?color=1565c0&w=6000&h=4000&kb=12000) 0 0/cover",
      ),
  );
};

/**
 * SVGs drawn from definitions elsewhere on the page, as icon sprites are: in a hidden box, off
 * the screen, in a shadow root, and in another file. `#clipped` and `#masked` show their left half.
 */
const shotsDrawings = () => {
  const symbol = (id, color) =>
    `<svg><symbol id="${id}" viewBox="0 0 10 10" preserveAspectRatio="none"><rect width="10" height="10" fill="#${color}"/></symbol></svg>`;
  const drawing = (id, inside) =>
    `<svg id="${id}" width="200" height="80" style="display:block">${inside}</svg>`;
  const icon = (href) => `<use ${href} width="200" height="80"/>`;
  const all = '<rect width="200" height="80"';
  return shotsPage(
    "Shots drawings",
    `<div style="display:none">${symbol("plain", "c62828")}${symbol("older", "2e7d32")}</div>` +
      drawing("sprite", icon('href="#plain"')) +
      drawing("xlink", icon('xlink:href="#older"')) +
      drawing("elsewhere", icon('xlink:href="/sprite.svg#icon"')) +
      drawing("gradient", `${all} fill="url(#fade)"/>`) +
      drawing("masked", `${all} fill="#6a1b9a" mask="url(#veil)"/>`) +
      box("clipped", "width:200px;height:80px;background:#ef6c00;clip-path:url(#cut)") +
      box("host", "width:200px;height:80px") +
      '<div style="position:absolute;top:-900px"><div><svg width="9" height="9">' +
      '<linearGradient id="tones"><stop stop-color="#1565c0"/></linearGradient>' +
      '<linearGradient id="fade" href="#tones"/>' +
      '<mask id="veil"><rect width="100" height="80" fill="#fff"/></mask>' +
      '<clipPath id="cut"><rect width="100" height="80"/></clipPath></svg></div></div>' +
      '<script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = ' +
      `\`<div style="display:none">${symbol("inner", "c62828")}</div>${drawing("shadow", icon('href="#inner"'))}\`;</script>`,
  );
};

/** A page that breaks the browser's own image decoding, so its copy never finishes. */
const shotsStuck = () =>
  shotsPage(
    "Shots stuck",
    box("target", "width:400px;height:200px;background:#ef6c00") +
      "<script>HTMLImageElement.prototype.decode = () => new Promise(() => {});</script>",
  );

/**
 * A long store page: thousands of elements, most far below what's on screen, and a theme's
 * hundreds of custom properties, which slow Safari's copying of each element that is.
 */
const shotsHeavy = () => {
  const item =
    '<li style="display:flex"><a href="/about"><span>Name</span><b>Price</b></a><p><i>Text</i></p></li>';
  const theme = Array.from({ length: 300 }, (_, n) => `--theme-${n}:${n}px`).join(";");
  const swatch = '<i style="width:8px;height:8px;background:#eeeeee"></i>';
  return shotsPage(
    "Shots heavy",
    `<style>:root{${theme}}</style>` +
      box("target", "width:400px;height:200px;background:#ef6c00") +
      box("swatches", "display:flex;flex-wrap:wrap;width:600px", swatch.repeat(800)) +
      `<div style="height:2000px"></div><ul>${item.repeat(4000)}</ul>`,
  );
};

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
  "/pins/fade": (_request, response) => html(response, 200, pinsFade("translateY(40px)")),
  "/pins/slide": (_request, response) => html(response, 200, pinsFade("translateX(-30%)")),
  "/pins/products": (_request, response) => html(response, 200, pinsProducts()),
  "/pins/menu": (_request, response) => html(response, 200, pinsMenu()),
  "/shots/noscript": (_request, response) => html(response, 200, shotsNoscript()),
  "/shots/scrolled": (_request, response) => html(response, 200, shotsScrolled()),
  "/shots/images": (_request, response) => html(response, 200, shotsImages()),
  "/shots/backgrounds": (_request, response) => html(response, 200, shotsBackgrounds()),
  "/shots/drawings": (_request, response) => html(response, 200, shotsDrawings()),
  "/shots/heavy": (_request, response) => html(response, 200, shotsHeavy()),
  "/shots/stuck": (_request, response) => html(response, 200, shotsStuck()),
  "/picture.png": picture,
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
