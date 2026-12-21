import http from "node:http";
import type { APIRequestContext, APIResponse, Page } from "@playwright/test";
import { asApp } from "./as-app";
import { SIGNED_OUT } from "./auth-fixtures";
import { E2E_BASE_URL, E2E_LIVE_DOMAIN, E2E_PORT, LIVE_STUB_URL } from "./e2e-env";
import { setLinkPassword, shareWorkspaceProject } from "./squint-fixtures";
import { expect, test } from "./test";
import {
  e2eWorkspaceId,
  expireLiveTickets,
  liveTicketCount,
  setLiveWebsites,
} from "./workspace-db";

/**
 * The live proxy end to end (PR 2b), at the request level: minting a session through the
 * member and guest routes, then the ticket host `t<label>.live.localhost:3100` serving the
 * stub site (`e2e/live-site-stub.mjs`) through the e2e server, with Next's host rewrites,
 * middleware and route all in the path, and the live overlay (PR 3) running in those pages.
 * No viewer UI yet (PR 4a). Chromium on a desktop only: nothing here depends on the browser
 * but the navigation, cookie and frame checks.
 */

test.skip(
  ({ browserName, isMobile }) => browserName !== "chromium" || isMobile,
  "Request-level checks: one browser covers them.",
);

const PROJECT = "Live stub";
const TICKET_HOST = /^http:\/\/(t[a-z2-7]{26})\.live\.localhost:3100\//;
/** The overlay's script tag in every proxied page, with its hashed path. */
const OVERLAY_SCRIPT = /<script src="(\/__squint\/overlay-[0-9a-f]{16}\.js)"><\/script>/;

/** A live-on workspace with a linked website project showing the stub at `path`. */
async function liveProject(page: Page, path = "/") {
  await setLiveWebsites(true);
  return shareWorkspaceProject(page, PROJECT, undefined, `${LIVE_STUB_URL}${path}`);
}

async function memberMint(page: Page, projectId: string): Promise<Record<string, unknown>> {
  const response = await asApp(page.request).post(
    `/api/w/${await e2eWorkspaceId()}/projects/${projectId}/live`,
    { data: {} },
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

/** A member's session for the project: the frame's address on its ticket host. */
async function minted(page: Page, projectId: string): Promise<URL> {
  const body = await memberMint(page, projectId);
  expect(body.src).toMatch(TICKET_HOST);
  return new URL(String(body.src));
}

/** `path` on the ticket host, as a frame's navigation would ask for it. */
function onTicket(
  request: APIRequestContext,
  src: URL,
  path: string,
  headers: Record<string, string> = {},
): Promise<APIResponse> {
  return request.get(new URL(path, src).href, {
    maxRedirects: 0,
    headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe", ...headers },
  });
}

function expectTicketHostHeaders(response: APIResponse) {
  const headers = response.headers();
  expect(headers["content-security-policy"]).toContain(`frame-ancestors 'self' ${E2E_BASE_URL}`);
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["x-frame-options"]).toBeUndefined();
  expect(headers["set-cookie"]).toBeUndefined();
  expect(headers["clear-site-data"]).toBeUndefined();
}

test("a member's session serves the site through its ticket host, stripped and rewritten", async ({
  page,
  request,
}) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  expect(src.pathname).toBe("/");

  const response = await onTicket(request, src, "/");
  expect(response.status()).toBe(200);
  expectTicketHostHeaders(response);
  expect(response.headers()["content-security-policy"]).toBe(
    `frame-ancestors 'self' ${E2E_BASE_URL}`,
  );
  const html = await response.text();
  expect(html).toContain("<h1>Live stub</h1>");
  expect(html).toContain(`data-squint-live`);
  expect(html).toContain(`{"appOrigin":"${E2E_BASE_URL}","expiresAt":`);
  expect(html).toContain(`"upstreamOrigin":"${LIVE_STUB_URL}"}`);
  expect(html.indexOf("data-squint-live")).toBeLessThan(html.search(OVERLAY_SCRIPT));
  expect(html.search(OVERLAY_SCRIPT)).toBeLessThan(html.indexOf("<title>"));
  expect(html).toContain('href="/about"');
  expect(html).not.toContain('content="unsafe-url"');

  const compressed = await onTicket(request, src, "/gzip");
  expect(compressed.headers()["content-encoding"]).toBeUndefined();
  expect(await compressed.text()).toContain("data-squint-live");

  const css = await onTicket(request, src, "/style.css", {
    "sec-fetch-mode": "no-cors",
    "sec-fetch-dest": "style",
  });
  expect(await css.text()).toBe("h1{background:url(/bg.png)}");

  // A trailing slash reaches the site as it is: Next's own redirect is off on every host.
  const slashed = await onTicket(request, src, "/about/");
  expect(slashed.status()).toBe(200);
  expect(await slashed.text()).toContain("<h1>About the stub</h1>");

  // The site's own /_next/static, not the app's: the host rewrite comes before Next's files.
  const script = await onTicket(request, src, "/_next/static/app.js", {
    "sec-fetch-mode": "no-cors",
    "sec-fetch-dest": "script",
  });
  expect(await script.text()).toBe("window.stubApp = true;");
});

test("the browser's cookies never reach the site, however big", async ({ page, request }) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  const cookie = `big=${"x".repeat(12 * 1024)}; squint_session=not-for-the-site`;
  const response = await onTicket(request, src, "/echo?q=%2F", {
    cookie,
    authorization: "Bearer not-for-the-site",
    "sec-fetch-mode": "cors",
    "sec-fetch-dest": "empty",
  });
  expect(response.status()).toBe(200);
  expect(response.headers()["set-cookie"]).toBeUndefined();
  const echo = (await response.json()) as { url: string; headers: Record<string, string> };
  expect(echo.url).toBe("/echo?q=%2F");
  expect(echo.headers.cookie).toBeUndefined();
  expect(echo.headers.authorization).toBeUndefined();
  expect(echo.headers.host).toBe("127.0.0.1:3102");
  expect(JSON.stringify(echo.headers)).not.toContain(src.hostname.split(".")[0]);
});

test("redirects stay on the ticket host, and leaving the site is the browser's to do", async ({
  page,
  request,
}) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);

  const same = await onTicket(request, src, "/redirect");
  expect(same.status()).toBe(302);
  expect(same.headers().location).toBe("/about");

  const away = await onTicket(request, src, "/away");
  expect(away.status()).toBe(200);
  expectTicketHostHeaders(away);
  expect(await away.text()).toContain("https://example.com/elsewhere");

  const asset = await onTicket(request, src, "/away", {
    "sec-fetch-mode": "no-cors",
    "sec-fetch-dest": "image",
  });
  expect(asset.status()).toBe(302);
  expect(asset.headers().location).toBe("https://example.com/elsewhere");
});

test("an ended session shows the session-expired page, and no site", async ({ page, request }) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  await expireLiveTickets();
  const response = await onTicket(request, src, "/");
  expect(response.status()).toBe(401);
  expectTicketHostHeaders(response);
  const html = await response.text();
  expect(html).toContain("session-expired");
  expect(html).not.toContain("Live stub</h1>");
});

test("a site's service worker is refused on its ticket host", async ({ page, request }) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  const worker = await onTicket(request, src, "/sw.js", { "service-worker": "script" });
  expect(worker.status()).toBe(404);
});

test("the site check says why a site can't show live, and mints nothing", async ({ page }) => {
  const { projectId } = await liveProject(page, "/protected");
  expect(await memberMint(page, projectId)).toEqual({ reason: "protected" });
  await setLiveWebsites(false);
  expect(await memberMint(page, projectId)).toEqual({ reason: "off" });
  expect(await liveTicketCount()).toBe(0);
});

/**
 * A GET of `path` exactly as written, on `host`: browsers and Playwright resolve `..` and
 * `%2e%2e` before sending, but any other client can send them.
 */
function rawGet(host: string, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const outgoing = http.get(
      { host: "127.0.0.1", port: E2E_PORT, path, headers: { host } },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (body += chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    outgoing.on("error", reject);
  });
}

test("a ticket host's encoded dot segments never step out of the proxy", async ({ page }) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  for (const path of [
    "/%2e%2e/%2e%2e/login",
    "/%2E%2E/%2E%2E/login",
    "/%2e./%2e./login",
    "/a/%2e%2e/%2e%2e/%2e%2e/login",
    "/_next/static/%2e%2e/%2e%2e/%2e%2e/login",
  ]) {
    const response = await rawGet(src.host, path);
    expect(response.status, path).toBe(404);
    expect(response.body, path).not.toContain("Squint");
    expect(response.body, path).not.toContain("Live stub");
  }
});

test("everything else on the live domain, and the proxy's paths on the app's host, are 404s", async ({
  page,
  request,
}) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  const label = src.hostname.split(".")[0] ?? "";
  // One of the app's own chunks, which the live domain must never serve.
  const home = await (await request.get("/login")).text();
  const chunk = /\/_next\/static\/[^"']+\.js/.exec(home)?.[0];
  expect(chunk).toBeTruthy();
  expect((await request.get(chunk ?? "")).status()).toBe(200);

  const live = `http://${E2E_LIVE_DOMAIN}`;
  for (const url of [
    `${live}/`,
    `${live}/login`,
    `${live}${chunk}`,
    `http://www.${E2E_LIVE_DOMAIN}/`,
    `http://tbad.${E2E_LIVE_DOMAIN}/`,
    `http://t${"a".repeat(26)}.${E2E_LIVE_DOMAIN}/`,
    `http://x.${label}.${E2E_LIVE_DOMAIN}/`,
    `${E2E_BASE_URL}/px/${label}`,
    `${E2E_BASE_URL}/px/${label}/x`,
    `${E2E_BASE_URL}/px-none`,
  ]) {
    const response = await request.get(url, { maxRedirects: 0 });
    expect(response.status(), url).toBe(404);
    expect(await response.text(), url).not.toContain("Live stub");
  }
});

test("a guest's session needs the link's pass, and learns nothing but whether to retry", async ({
  page,
  playwright,
}) => {
  await setLiveWebsites(true);
  const { token, projectId } = await shareWorkspaceProject(
    page,
    PROJECT,
    undefined,
    `${LIVE_STUB_URL}/`,
  );
  const guest = await playwright.request.newContext({
    baseURL: E2E_BASE_URL,
    storageState: SIGNED_OUT,
  });
  const mint = () => asApp(guest).post(`/api/s/${token}/live`, { data: {} });

  const open = await mint();
  expect(open.status()).toBe(200);
  const body = (await open.json()) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(["expiresAt", "src"]);
  expect(body.src).toMatch(TICKET_HOST);
  const site = await onTicket(guest, new URL(String(body.src)), "/");
  expect(await site.text()).toContain("<h1>Live stub</h1>");

  await setLinkPassword(page, projectId, "live password");
  const locked = await mint();
  expect(locked.status()).toBe(401);
  expect(await locked.json()).toEqual({ error: "password-required" });
  // The ticket minted before the password ends with it within TICKET_RECHECK_MS (30 s, the
  // in-instance check cache): tickets.test.ts covers it, too slow to wait for here.

  const unlocked = await asApp(guest).post(`/api/s/${token}/unlock`, {
    data: { password: "live password" },
  });
  expect(unlocked.status()).toBe(200);
  expect((await mint()).status()).toBe(200);

  await setLiveWebsites(false);
  expect(await (await mint()).json()).toEqual({ reason: "unavailable" });
  await guest.dispose();
});

test("Chromium opens a ticket host on this machine, and the page keeps no cookie of the site's", async ({
  page,
  context,
}) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  const tab = await context.newPage();
  const response = await tab.goto(src.href);
  expect(response?.status()).toBe(200);
  await expect(tab).toHaveTitle("Live stub");
  expect(
    await tab.evaluate(() => (window as { __SQUINT_LIVE__?: unknown }).__SQUINT_LIVE__),
  ).toMatchObject({ appOrigin: E2E_BASE_URL, upstreamOrigin: LIVE_STUB_URL });
  await tab.locator("#about").click();
  await expect(tab).toHaveURL(new URL("/about", src).href);
  await expect(tab).toHaveTitle("About the stub");
  const cookies = await context.cookies(src.origin);
  expect(cookies.map((cookie) => cookie.name)).not.toContain("stub_session");
  expect(cookies.map((cookie) => cookie.name)).not.toContain("stub_wide");
});

test("the overlay is served for good at its hashed path, and nothing else under /__squint/", async ({
  page,
  request,
}) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  const html = await (await onTicket(request, src, "/")).text();
  const path = OVERLAY_SCRIPT.exec(html)?.[1] ?? "";
  expect(path).toBeTruthy();
  const script = { "sec-fetch-mode": "no-cors", "sec-fetch-dest": "script" };
  const overlay = await onTicket(request, src, path, script);
  expect(overlay.status()).toBe(200);
  expect(overlay.headers()["content-type"]).toBe("text/javascript; charset=utf-8");
  expect(overlay.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
  expect(overlay.headers()["x-content-type-options"]).toBe("nosniff");
  expect(overlay.headers()["content-security-policy"]).toBe(
    `frame-ancestors 'self' ${E2E_BASE_URL}`,
  );
  expect((await overlay.text()).length).toBeGreaterThan(1000);
  for (const other of [
    "/__squint/overlay-0000000000000000.js",
    "/__squint/overlay.js",
    "/__squint/",
  ]) {
    const response = await onTicket(request, src, other, script);
    expect(response.status(), other).toBe(404);
    expect(await response.text(), other).toBe("");
  }
});

test("the overlay boots before the site's scripts and keeps the page's cookies host-only", async ({
  page,
  context,
}) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  const tab = await context.newPage();
  await tab.goto(src.href);
  const config = await tab.evaluate(
    () => (window as { __SQUINT_LIVE__?: Record<string, unknown> }).__SQUINT_LIVE__,
  );
  expect(config).toMatchObject({ appOrigin: E2E_BASE_URL, upstreamOrigin: LIVE_STUB_URL });
  const expiresAt = Number(config?.expiresAt);
  expect(expiresAt).toBeGreaterThan(Date.now());

  const liveDomain = E2E_LIVE_DOMAIN.split(":")[0] ?? "";
  const shim = await tab.evaluate(async (domain) => {
    document.cookie = `a=1; Domain=${domain}; Path=/`;
    document.cookie = `b=1; Domain=.${domain}; Path=/; Max-Age=31536000`;
    const image = document.createElement("img");
    image.referrerPolicy = "unsafe-url";
    image.setAttribute("referrerpolicy", "unsafe-url");
    const worker = await navigator.serviceWorker
      ?.register("/sw.js")
      .then(() => "registered")
      .catch((error: Error) => error.name);
    return {
      policy: image.referrerPolicy,
      attribute: image.getAttribute("referrerpolicy"),
      worker,
    };
  }, liveDomain);
  expect(shim).toEqual({ policy: "", attribute: null, worker: "SecurityError" });

  const cookies = await context.cookies(src.origin);
  for (const name of ["a", "b"]) {
    const cookie = cookies.find((each) => each.name === name);
    expect(cookie?.domain, name).toBe(src.hostname);
    expect(cookie?.expires, name).toBeGreaterThan(0);
    expect(cookie?.expires ?? Infinity, name).toBeLessThanOrEqual(expiresAt / 1000 + 1);
  }
  expect(
    cookies.some((cookie) => cookie.domain.endsWith(liveDomain) && cookie.domain.startsWith(".")),
  ).toBe(false);
});

test("in a frame of the app, the overlay reports its route and readiness to the app only", async ({
  page,
}) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  await page.goto("/login");
  const messages = await page.evaluate(
    (frameSrc) =>
      new Promise<Array<{ origin: string; data: unknown }>>((resolve) => {
        const received: Array<{ origin: string; data: unknown }> = [];
        const frame = document.createElement("iframe");
        window.addEventListener("message", (event) => {
          if (event.source !== frame.contentWindow) return;
          received.push({ origin: event.origin, data: event.data as unknown });
          if ((event.data as { type?: string }).type === "ready") resolve(received);
        });
        frame.src = frameSrc;
        document.body.appendChild(frame);
      }),
    src.href,
  );
  expect(messages).toEqual([
    { origin: src.origin, data: { type: "route", route: "/" } },
    { origin: src.origin, data: { type: "ready" } },
  ]);
});

/**
 * The ticket host in a frame of the app's page, sandboxed as the viewer will be, popups
 * still allowed (so nothing here leans on the browser blocking them). Resolves once the
 * overlay says it's ready; `opened()` is every `open` message the app has had since.
 */
async function framedTicket(page: Page, src: URL) {
  await page.goto("/login");
  await page.evaluate(
    (frameSrc) =>
      new Promise<void>((resolve) => {
        const frame = document.createElement("iframe");
        const record = window as unknown as { opened: string[] };
        record.opened = [];
        window.addEventListener("message", (event) => {
          if (event.source !== frame.contentWindow) return;
          const data = event.data as { type?: string; url?: string };
          if (data.type === "open") record.opened.push(String(data.url));
          if (data.type === "ready") resolve();
        });
        frame.sandbox.value = "allow-scripts allow-same-origin allow-forms allow-popups";
        frame.src = frameSrc;
        document.body.appendChild(frame);
      }),
    src.href,
  );
  const frame = page.frames().find((each) => each.url().startsWith(src.origin));
  if (!frame) throw new Error("The ticket host's frame didn't load");
  const opened = () => page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  return { frame, opened };
}

test("in the app's frame, links, forms and window.open never open the ticket host in a tab", async ({
  page,
  context,
}) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  const { frame, opened } = await framedTicket(page, src);
  const tabs: string[] = [];
  context.on("page", (tab) => tabs.push(tab.url()));

  await frame.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      '<a id="lead" href="/one" target=" _self">one</a>' +
        '<a id="trail" href="/two" target="_self ">two</a>' +
        '<form id="get" action="/three" target="_blank"><input name="q" value="red">' +
        '<button id="go">Go</button></form>' +
        '<form id="post" method="post" action="/four" target="_blank">' +
        '<button id="send">Send</button></form>',
    );
  });
  await frame.click("#lead");
  await frame.click("#trail");
  await frame.click("#go");
  await frame.click("#send");
  await frame.evaluate(() => {
    window.open("/five", "_self ");
    window.open(`${location.protocol}//${location.hostname}.:${location.port}/six`);
    (document.getElementById("post") as HTMLFormElement).submit();
  });

  await expect
    .poll(opened)
    .toEqual([
      `${LIVE_STUB_URL}/one`,
      `${LIVE_STUB_URL}/two`,
      `${LIVE_STUB_URL}/three?q=red`,
      `${LIVE_STUB_URL}/five`,
      `${LIVE_STUB_URL}/six`,
    ]);
  await page.waitForTimeout(500);
  expect(tabs).toEqual([]);
  expect(new URL(frame.url()).pathname).toBe("/");
});

test("a referrer meta added at run time never puts the ticket host in a Referer", async ({
  page,
  context,
}) => {
  const { projectId } = await liveProject(page);
  const src = await minted(page, projectId);
  const tab = await context.newPage();
  const referers = new Map<string, string | null>();
  const sent: Array<Promise<void>> = [];
  tab.on("request", (request) => {
    const probe = /\/referrer-probe-(\w+)$/.exec(request.url())?.[1];
    if (probe) {
      sent.push(request.headerValue("referer").then((value) => void referers.set(probe, value)));
    }
  });
  await tab.goto(src.href);

  await tab.evaluate(async (stub) => {
    const image = (name: string) => (new Image().src = `${stub}/referrer-probe-${name}`);
    const meta = document.createElement("meta");
    meta.name = "referrer";
    meta.content = "unsafe-url";
    document.head.append(meta);
    image("created");
    const proxyMeta = document.querySelector('meta[name="referrer"]') as HTMLMetaElement;
    proxyMeta.setAttribute("content", "unsafe-url");
    image("changed");
    navigator.sendBeacon(`${stub}/referrer-probe-beacon`);
    document.body.insertAdjacentHTML("beforeend", '<meta name="referrer" content="unsafe-url">');
    await new Promise((resolve) => setTimeout(resolve, 0));
    image("parsed");
  }, LIVE_STUB_URL);

  await expect.poll(() => referers.size).toBe(4);
  await Promise.all(sent);
  // Chromium reports a Referer it withheld as empty rather than absent.
  expect(Object.fromEntries(referers)).toEqual({
    created: "",
    changed: "",
    beacon: "",
    parsed: "",
  });
});
