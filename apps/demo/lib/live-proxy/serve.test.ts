import type { ServerResponse } from "node:http";
import zlib from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LIVE_APP_ORIGIN,
  LIVE_TEST_DOMAIN,
  liveEnv,
  liveWorld,
  setSiteUrl,
  startLiveSite,
  type LiveSite,
  type LiveWorld,
} from "@/test/live-site-fixture";
import { TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { applySiteAccess, siteAccessTarget } from "../workspace/site-access";
import { OVERLAY_PATH } from "./overlay-asset";
import { PAGE_CONFIG_ATTRIBUTE } from "./page-config";
import { proxyRetryAfter } from "./rate-limit";
import { serveLive, type ServeOptions } from "./serve";
import { forgetTicketAccess } from "./ticket-access";
import { insertTicket, TICKET_TTL_MS, type TicketHolder } from "./tickets";
import { UPSTREAM_LIMITS } from "./upstream";

// Each test's requests come from one address and ticket; the brakes have their own tests.
vi.mock("./rate-limit", () => ({ proxyRetryAfter: vi.fn(() => null) }));

let site: LiveSite;
let world: LiveWorld;
const now = Date.now();

beforeAll(async () => {
  site = await startLiveSite();
});

afterAll(() => site.close());

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  forgetTicketAccess();
  site.requests.length = 0;
  site.handle(html("<html><head><title>Acme</title></head><body>Hi</body></html>"));
  world = await liveWorld(`${site.origin}/`);
});

/** A page whose headers are the ones the proxy must not pass on, and then some. */
function html(body: string | Buffer, headers: Record<string, string> = {}) {
  return (_request: unknown, response: ServerResponse) => {
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "x-frame-options": "DENY",
      "content-security-policy": "frame-ancestors 'none'; script-src 'self'",
      "set-cookie": ["session=upstream; Path=/", "other=1; Domain=localhost"],
      "clear-site-data": '"*"',
      "origin-agent-cluster": "?0",
      "referrer-policy": "unsafe-url",
      ...headers,
    });
    response.end(body);
  };
}

async function mintLabel(holder?: TicketHolder, at = now): Promise<string> {
  const { label } = await insertTicket(world.db, {
    workspaceId: world.owner.workspaceId,
    projectId: "p1",
    holder: holder ?? { kind: "member", userId: world.owner.userId },
    upstreamOrigin: site.origin,
    appOrigin: LIVE_APP_ORIGIN,
    now: at,
  });
  return label;
}

const NAVIGATION = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" };
const SUBRESOURCE = { "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image" };
const SCRIPT = { "sec-fetch-mode": "no-cors", "sec-fetch-dest": "script" };

interface Visit {
  path?: string;
  host?: string;
  routeLabel?: string;
  init?: RequestInit;
  headers?: Record<string, string>;
  options?: ServeOptions;
}

/** A request on the label's ticket host, as the host rewrite hands it to the route. */
function visit(
  label: string,
  { path = "/", host, routeLabel, init, headers, options }: Visit = {},
) {
  const ticketHost = host ?? `${label}.${LIVE_TEST_DOMAIN}`;
  const request = new Request(`http://${ticketHost}${path}`, {
    ...init,
    headers: { host: ticketHost, ...NAVIGATION, ...headers },
  });
  return serveLive(request, routeLabel ?? label, {
    env: liveEnv(site),
    now,
    db: world.db,
    ...options,
  });
}

const lastRequest = () => site.requests.at(-1);

function expectTicketHostHeaders(response: Response) {
  expect(response.headers.get("content-security-policy")).toContain(
    `frame-ancestors 'self' ${LIVE_APP_ORIGIN}`,
  );
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  expect(response.headers.has("set-cookie")).toBe(false);
}

/** Where a request comes from that isn't its ticket's own host: `LABEL` and `UPPER` stand in. */
const OFF_TICKET: Array<[string, { host?: string; routeLabel?: string }]> = [
  ["the app's host", { host: "127.0.0.1:3100" }],
  ["the live domain itself", { host: LIVE_TEST_DOMAIN }],
  ["another port", { host: "LABEL.live.localhost:3200" }],
  ["a label in upper case", { host: "UPPER" }],
  ["another ticket's label in the path", { routeLabel: "tabcdefghijklmnopqrstuvwxyz" }],
];

describe("serveLive: who gets in", () => {
  it.each(OFF_TICKET)("answers a bare 404 on %s", async (_case, given) => {
    const label = await mintLabel();
    const host =
      given.host === "UPPER"
        ? `${label.toUpperCase()}.${LIVE_TEST_DOMAIN}`
        : given.host?.replace("LABEL", label);
    const response = await visit(label, { host, routeLabel: given.routeLabel });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(site.requests).toHaveLength(0);
  });

  it("answers a page on a label no ticket has with the expired page, so the viewer mints again (D27)", async () => {
    const response = await visit("tabcdefghijklmnopqrstuvwxyz");
    expect(response.status).toBe(404);
    expectTicketHostHeaders(response);
    const page = await response.text();
    expect(page).toContain("Reconnecting to the site");
    // Who it was for is unknown, so the reason is the collapsed one (D41).
    expect(page).toContain('var reason="retry"');
    const asset = await visit("tabcdefghijklmnopqrstuvwxyz", { headers: SUBRESOURCE });
    expect(asset.status).toBe(404);
    expect(await asset.text()).toBe("");
    expect(site.requests).toHaveLength(0);
  });

  it("answers 404 for a label no ticket has, or with no live domain", async () => {
    expect((await visit("tabcdefghijklmnopqrstuvwxyz")).status).toBe(404);
    const label = await mintLabel();
    const off = await visit(label, { options: { env: liveEnv(site, { SQUINT_LIVE_DOMAIN: "" }) } });
    expect(off.status).toBe(404);
    expect(site.requests).toHaveLength(0);
  });

  it("answers 404 with no database, and 503 when it fails, logging no label", async () => {
    const label = await mintLabel();
    expect((await visit(label, { options: { db: null } })).status).toBe(404);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = { query: () => Promise.reject(new Error(`no ${label}`)) };
    expect((await visit(label, { options: { db: broken } })).status).toBe(503);
    expect(error).toHaveBeenCalledOnce();
    expect(JSON.stringify(error.mock.calls)).not.toContain(label);
    error.mockRestore();
  });

  it("refuses every service worker script before looking at the ticket", async () => {
    const label = await mintLabel();
    const response = await visit(label, { headers: { "service-worker": "script" } });
    expect(response.status).toBe(404);
    expect(site.requests).toHaveLength(0);
  });

  it("slows a ticket or address down past its limit", async () => {
    vi.mocked(proxyRetryAfter).mockReturnValueOnce(12);
    const label = await mintLabel();
    const response = await visit(label);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("12");
    expect(site.requests).toHaveLength(0);
  });

  it("shows an expired ticket's page the session-expired interstitial", async () => {
    const label = await mintLabel(undefined, now - TICKET_TTL_MS);
    const response = await visit(label);
    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await response.text()).toContain("session-expired");
    expectTicketHostHeaders(response);
    expect(site.requests).toHaveLength(0);
  });

  it("shows the same page once the ticket is revoked, with a guest's reason for a guest", async () => {
    const label = await mintLabel({
      kind: "guest",
      shareId: world.linked.shareId,
      folderLinkId: null,
    });
    await world.db.query("UPDATE workspaces SET live_proxy_enabled = false");
    const response = await visit(label);
    expect(response.status).toBe(401);
    const page = await response.text();
    expect(page).toContain('"retry"');
    expect(page).not.toContain("session-expired");
    expect(site.requests).toHaveLength(0);
  });

  it("serves the overlay at its hashed path, and keeps every other Squint path off the site", async () => {
    const label = await mintLabel();
    const overlay = await visit(label, { path: OVERLAY_PATH, headers: SCRIPT });
    expect(overlay.status).toBe(200);
    expect(overlay.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(overlay.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expectTicketHostHeaders(overlay);
    for (const path of [
      "/__squint/overlay.js",
      "/__squint/overlay-0000000000000000.js",
      "/__squint/",
    ]) {
      const response = await visit(label, { path, headers: SCRIPT });
      expect(response.status, path).toBe(404);
      expect(await response.text(), path).toBe("");
      expectTicketHostHeaders(response);
    }
    const posted = await visit(label, { path: OVERLAY_PATH, init: { method: "POST", body: "x" } });
    expect(posted.status).toBe(404);
    expect(site.requests).toHaveLength(0);
  });

  it("serves the overlay only on a live ticket", async () => {
    const label = await mintLabel(undefined, now - TICKET_TTL_MS);
    const response = await visit(label, { path: OVERLAY_PATH, headers: SCRIPT });
    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });
});

describe("serveLive: the request upstream", () => {
  it("sends the raw path and query, not a decoded one", async () => {
    const label = await mintLabel();
    await visit(label, { path: "/a%2Fb/c%20d?q=%2F&x=1+2" });
    expect(lastRequest()?.url).toBe("/a%2Fb/c%20d?q=%2F&x=1+2");
  });

  it("never sends the browser's Cookie or Authorization, a 12 KB cookie included", async () => {
    const label = await mintLabel();
    const response = await visit(label, {
      headers: {
        cookie: `big=${"x".repeat(12 * 1024)}; __Host-squint.session=secret`,
        authorization: "Bearer secret",
        "user-agent": "Browser/1.0",
      },
    });
    expect(response.status).toBe(200);
    const headers = lastRequest()?.headers ?? {};
    expect(headers).not.toHaveProperty("cookie");
    expect(headers).not.toHaveProperty("authorization");
    expect(headers["user-agent"]).toBe("Browser/1.0");
    expect(JSON.stringify(headers)).not.toContain(label);
  });

  it("sends the project's site access to its origin, in place of the browser's Authorization", async () => {
    const env = liveEnv(site, { PROJECT_AUTH_KEY: Buffer.alloc(32, 4).toString("base64") });
    const target = await siteAccessTarget(world.db, world.owner.workspaceId, "p1", env);
    if (typeof target === "string") throw new Error(target);
    const actor = { userId: world.owner.userId, workspaceId: world.owner.workspaceId };
    const change = {
      basic: { set: { username: "ana", password: "pw-123" } },
      header: { set: { name: "X-Preview-Token", value: "tok-456" } },
    };
    await applySiteAccess(world.db, actor, target, change, now);
    const label = await mintLabel();
    const response = await visit(label, {
      headers: { authorization: "Bearer from-the-page", "x-preview-token": "from-the-page" },
      options: { env },
    });
    expect(response.status).toBe(200);
    const headers = lastRequest()?.headers ?? {};
    expect(headers.authorization).toBe(`Basic ${Buffer.from("ana:pw-123").toString("base64")}`);
    expect(headers["x-preview-token"]).toBe("tok-456");
    expect(headers).not.toHaveProperty("x-vercel-set-bypass-cookie");
    const shown = JSON.stringify([...response.headers]) + (await response.text());
    expect(shown).not.toContain("pw-123");
    expect(shown).not.toContain("tok-456");
    // Without the key, nothing saved opens: the site gets none of it.
    forgetTicketAccess();
    await visit(label);
    expect(lastRequest()?.headers).not.toHaveProperty("x-preview-token");
  });

  it("sends nothing saved for another origin the project had (§4.5)", async () => {
    const env = liveEnv(site, { PROJECT_AUTH_KEY: Buffer.alloc(32, 4).toString("base64") });
    await setSiteUrl(world, "https://other-site.example/");
    const elsewhere = await siteAccessTarget(world.db, world.owner.workspaceId, "p1", env);
    if (typeof elsewhere === "string") throw new Error(elsewhere);
    const actor = { userId: world.owner.userId, workspaceId: world.owner.workspaceId };
    const change = { header: { set: { name: "X-Preview-Token", value: "tok-456" } } };
    await applySiteAccess(world.db, actor, elsewhere, change, now);
    await setSiteUrl(world, `${site.origin}/`);
    const response = await visit(await mintLabel(), { options: { env } });
    expect(response.status).toBe(200);
    expect(lastRequest()?.headers).not.toHaveProperty("x-preview-token");
  });

  it("answers 503 when the site access can't be read, logging no value or label", async () => {
    const label = await mintLabel();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const flaky = {
      query: (...args: Parameters<typeof world.db.query>) =>
        String(args[0]).includes("project_site_access")
          ? Promise.reject(new Error(`no ${label}`))
          : world.db.query(...args),
    };
    const env = liveEnv(site, { PROJECT_AUTH_KEY: Buffer.alloc(32, 4).toString("base64") });
    const response = await visit(label, { options: { db: flaky as never, env } });
    expect(response.status).toBe(503);
    expect(site.requests).toHaveLength(0);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("site access read failed"));
    expect(JSON.stringify(error.mock.calls)).not.toContain(label);
    error.mockRestore();
  });

  it("sends a form's body on, and refuses one past 2 MB", async () => {
    site.handle((request, response) => {
      let size = 0;
      request.on("data", (chunk: Buffer) => (size += chunk.length));
      request.on("end", () => response.end(`got ${size}`));
    });
    const label = await mintLabel();
    const posted = await visit(label, {
      path: "/form",
      init: { method: "POST", body: "a=1&b=2" },
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(await posted.text()).toContain("got 7");
    const big = new Uint8Array(UPSTREAM_LIMITS.requestBodyBytes + 1);
    const tooBig = await visit(label, {
      init: { method: "POST", body: big },
      headers: SUBRESOURCE,
    });
    expect(tooBig.status).toBe(413);
    const page = await visit(label, { init: { method: "POST", body: big } });
    expect(page.status).toBe(502);
    expect(await page.text()).toContain("too-large");
    expect(site.requests).toHaveLength(1);
  });

  it("answers 405 for a method the proxy doesn't send", async () => {
    const label = await mintLabel();
    const response = await visit(label, { init: { method: "PROPFIND" } });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS");
    expect(site.requests).toHaveLength(0);
  });
});

describe("serveLive: the page", () => {
  it("rewrites the page: config first, the site's framing, cookies and policies gone", async () => {
    const label = await mintLabel();
    const response = await visit(label);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("x-frame-options")).toBe(false);
    expect(response.headers.has("clear-site-data")).toBe(false);
    expect(response.headers.get("origin-agent-cluster")).toBe("?1");
    expect(response.headers.get("content-security-policy")).toBe(
      `frame-ancestors 'self' ${LIVE_APP_ORIGIN}`,
    );
    expectTicketHostHeaders(response);
    const page = await response.text();
    expect(page).toContain(`<script ${PAGE_CONFIG_ATTRIBUTE}>`);
    expect(page).toContain(
      JSON.stringify({
        appOrigin: LIVE_APP_ORIGIN,
        expiresAt: now + TICKET_TTL_MS,
        upstreamOrigin: site.origin,
      }),
    );
    const overlay = page.indexOf(`<script src="${OVERLAY_PATH}"></script>`);
    expect(page.indexOf(PAGE_CONFIG_ATTRIBUTE)).toBeLessThan(overlay);
    expect(overlay).toBeLessThan(page.indexOf("<title>"));
  });

  it.each([
    ["XHTML", { "content-type": "application/xhtml+xml" }],
    ["a page with no Content-Type", { "content-type": "" }],
  ])("treats %s as a page", async (_case, headers) => {
    site.handle((_request, response) => {
      if (headers["content-type"]) response.setHeader("content-type", headers["content-type"]);
      response.end("<html><head></head><body>Hi</body></html>");
    });
    const label = await mintLabel();
    const page = await (await visit(label)).text();
    expect(page).toContain(PAGE_CONFIG_ATTRIBUTE);
  });

  it.each([
    ["gzip", zlib.gzipSync],
    ["x-gzip", zlib.gzipSync],
    ["br", zlib.brotliCompressSync],
    ["deflate", zlib.deflateSync],
    ["deflate", zlib.deflateRawSync],
  ])("undoes %s before rewriting, and drops the length and encoding", async (encoding, pack) => {
    const body = pack(Buffer.from("<html><head></head><body>Compressed</body></html>"));
    site.handle(
      html(body, { "content-encoding": encoding, "content-length": String(body.length) }),
    );
    const label = await mintLabel();
    const response = await visit(label);
    expect(response.headers.has("content-encoding")).toBe(false);
    expect(response.headers.has("content-length")).toBe(false);
    const page = await response.text();
    expect(page).toContain("Compressed");
    expect(page).toContain(PAGE_CONFIG_ATTRIBUTE);
  });

  it("reads the page's own charset and sends it as UTF-8", async () => {
    site.handle(
      html(Buffer.from([0x63, 0x61, 0x66, 0xe9]), {
        "content-type": "text/html; charset=windows-1252",
      }),
    );
    const label = await mintLabel();
    expect(await (await visit(label)).text()).toContain("café");
  });

  it("won't send a page it can't decode: a navigation gets a page, anything else a 502", async () => {
    site.handle(html("x", { "content-encoding": "compress" }));
    const label = await mintLabel();
    const navigation = await visit(label);
    expect(navigation.status).toBe(403);
    expect(await navigation.text()).toContain("blocked");
    const fetched = await visit(label, {
      headers: { "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" },
    });
    expect(fetched.status).toBe(502);
    expect(await fetched.text()).toBe("");
  });

  it("never rewrites a byte range", async () => {
    const bytes = "<html><head></head>";
    site.handle((_request, response) => {
      response.writeHead(206, {
        "content-type": "text/html",
        "content-range": `bytes 0-${bytes.length - 1}/100`,
        "content-length": String(bytes.length),
      });
      response.end(bytes);
    });
    const label = await mintLabel();
    const response = await visit(label, { headers: { range: "bytes=0-18" } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 0-${bytes.length - 1}/100`);
    expect(await response.text()).toBe(bytes);
  });

  it("rewrites CSS references to the site onto the ticket host", async () => {
    site.handle((_request, response) => {
      response.writeHead(200, { "content-type": "text/css" });
      response.end(`body{background:url(${site.origin}/bg.png)}`);
    });
    const label = await mintLabel();
    const css = await (await visit(label, { path: "/site.css", headers: SUBRESOURCE })).text();
    expect(css).toBe("body{background:url(/bg.png)}");
  });

  it("passes anything else through untouched, its encoding and length kept", async () => {
    const body = zlib.gzipSync(Buffer.from('{"items":[]}'));
    site.handle((_request, response) => {
      response.writeHead(200, {
        "content-type": "application/json",
        "content-encoding": "gzip",
        "content-length": String(body.length),
        "set-cookie": "tracking=1",
      });
      response.end(body);
    });
    const label = await mintLabel();
    const response = await visit(label, { path: "/api/items", headers: SUBRESOURCE });
    expect(response.headers.get("content-encoding")).toBe("gzip");
    expect(response.headers.get("content-length")).toBe(String(body.length));
    expect(Buffer.from(await response.arrayBuffer())).toEqual(body);
    expectTicketHostHeaders(response);
  });

  it("sends no body for HEAD or a 304", async () => {
    const label = await mintLabel();
    const head = await visit(label, { init: { method: "HEAD" } });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    site.handle((_request, response) => {
      response.writeHead(304, { etag: '"v1"' });
      response.end();
    });
    const notModified = await visit(label, { headers: { "if-none-match": '"v1"' } });
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("etag")).toBe('"v1"');
  });
});

describe("serveLive: redirects", () => {
  it("passes the site's own redirect back for the browser to follow on the ticket host", async () => {
    site.handle((_request, response) => {
      response.writeHead(302, { location: `${site.origin}/next?x=1` });
      response.end();
    });
    const label = await mintLabel();
    const response = await visit(label, { path: "/start" });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/next?x=1");
    expect(site.requests).toHaveLength(1);
  });

  it("shows a navigation off the site the left-site page, with a way out", async () => {
    site.handle((_request, response) => {
      response.writeHead(302, { location: "https://elsewhere.example/login" });
      response.end();
    });
    const label = await mintLabel();
    const response = await visit(label);
    expect(response.status).toBe(200);
    const page = await response.text();
    expect(page).toContain("https://elsewhere.example/login");
    expectTicketHostHeaders(response);
  });

  it("sends anything else off the site straight there, but never to a Squint host", async () => {
    let location = "https://cdn.example/logo.png";
    site.handle((_request, response) => {
      response.writeHead(301, { location });
      response.end();
    });
    const label = await mintLabel();
    const image = await visit(label, { path: "/logo.png", headers: SUBRESOURCE });
    expect(image.status).toBe(302);
    expect(image.headers.get("location")).toBe("https://cdn.example/logo.png");
    for (location of [
      `${LIVE_APP_ORIGIN}/api/me`,
      `http://tabcdefghijklmnopqrstuvwxyz.${LIVE_TEST_DOMAIN}/`,
    ]) {
      const refused = await visit(label, { path: "/logo.png", headers: SUBRESOURCE });
      expect(refused.status, location).toBe(502);
      expect(refused.headers.has("location")).toBe(false);
    }
  });

  it("treats a request with no Fetch Metadata as a navigation", async () => {
    site.handle((_request, response) => {
      response.writeHead(302, { location: "https://elsewhere.example/" });
      response.end();
    });
    const label = await mintLabel();
    const ticketHost = `${label}.${LIVE_TEST_DOMAIN}`;
    const request = new Request(`http://${ticketHost}/`, { headers: { host: ticketHost } });
    const response = await serveLive(request, label, { env: liveEnv(site), now, db: world.db });
    expect(response.status).toBe(200);
    expect(response.headers.has("location")).toBe(false);
  });
});

describe("serveLive: a site that fails", () => {
  it("shows a navigation the timeout page and anything else a 504", async () => {
    site.handle(() => undefined);
    const label = await mintLabel();
    const limits = { ...UPSTREAM_LIMITS, headersMs: 50, totalMs: 50 };
    const page = await visit(label, { options: { upstream: { limits } } });
    expect(page.status).toBe(504);
    expect(await page.text()).toContain("timeout");
    const asset = await visit(label, { headers: SUBRESOURCE, options: { upstream: { limits } } });
    expect(asset.status).toBe(504);
    expect(await asset.text()).toBe("");
  });

  it("reaches no origin but the ticket's: a ticket for a private address is blocked", async () => {
    await world.db.query(`UPDATE projects SET source = '{"kind":"url","url":"http://10.0.0.1/"}'`);
    const label = await mintLabel();
    await world.db.query("UPDATE live_tickets SET upstream_origin = 'http://10.0.0.1'");
    const page = await visit(label);
    expect(page.status).toBe(403);
    expect(await page.text()).toContain("blocked");
    const asset = await visit(label, { headers: SUBRESOURCE });
    expect(asset.status).toBe(403);
    expect(site.requests).toHaveLength(0);
  });
});

describe("serveLive: a guest's interstitials (D41, F3)", () => {
  const guest = (): TicketHolder => ({
    kind: "guest",
    shareId: world.linked.shareId,
    folderLinkId: null,
  });

  /** The reason the page posts to the viewer (`var reason=…` in its script). */
  async function postedReason(response: Response): Promise<string | undefined> {
    return /var reason="([^"]*)"/.exec(await response.text())?.[1];
  }

  function offSite() {
    site.handle((_request, response) => {
      response.writeHead(302, { location: "https://elsewhere.example/login" });
      response.end();
    });
  }

  it("tell the viewer only 'unavailable' for a page off the site, where a member's say why", async () => {
    offSite();
    expect(await postedReason(await visit(await mintLabel()))).toBe("left-site");
    expect(await postedReason(await visit(await mintLabel(guest())))).toBe("unavailable");
  });

  it("tell the viewer only 'unavailable' for a page too large to send", async () => {
    const big = new Uint8Array(UPSTREAM_LIMITS.requestBodyBytes + 1);
    const page = await visit(await mintLabel(guest()), { init: { method: "POST", body: big } });
    expect(page.status).toBe(502);
    expect(await postedReason(page)).toBe("unavailable");
  });

  it("tell the viewer only 'unavailable' for a page that took too long, so it isn't minted again", async () => {
    site.handle(() => undefined);
    const limits = { ...UPSTREAM_LIMITS, headersMs: 50, totalMs: 50 };
    const page = await visit(await mintLabel(guest()), { options: { upstream: { limits } } });
    expect(page.status).toBe(504);
    expect(await postedReason(page)).toBe("unavailable");
  });

  it("tell the viewer only 'retry' for an ended ticket", async () => {
    const label = await mintLabel(guest(), now - TICKET_TTL_MS);
    expect(await postedReason(await visit(label))).toBe("retry");
  });
});
