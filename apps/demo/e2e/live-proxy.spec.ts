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
 * middleware and route all in the path. No viewer UI yet (PR 3). Chromium on a desktop only:
 * nothing here depends on the browser but the one navigation check.
 */

test.skip(
  ({ browserName, isMobile }) => browserName !== "chromium" || isMobile,
  "Request-level checks: one browser covers them.",
);

const PROJECT = "Live stub";
const TICKET_HOST = /^http:\/\/(t[a-z2-7]{26})\.live\.localhost:3100\//;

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
  expect(headers["content-security-policy"]).toContain(`frame-ancestors ${E2E_BASE_URL}`);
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
  expect(response.headers()["content-security-policy"]).toBe(`frame-ancestors ${E2E_BASE_URL}`);
  const html = await response.text();
  expect(html).toContain("<h1>Live stub</h1>");
  expect(html).toContain(`data-squint-live`);
  expect(html).toContain(`{"appOrigin":"${E2E_BASE_URL}"}`);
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
  ).toEqual({
    appOrigin: E2E_BASE_URL,
  });
  await tab.locator("#about").click();
  await expect(tab).toHaveURL(new URL("/about", src).href);
  await expect(tab).toHaveTitle("About the stub");
  const cookies = await context.cookies(src.origin);
  expect(cookies.map((cookie) => cookie.name)).not.toContain("stub_session");
  expect(cookies.map((cookie) => cookie.name)).not.toContain("stub_wide");
});
