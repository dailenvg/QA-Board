import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WRITE_EXEMPTIONS } from "@/lib/auth/same-origin";
import { HOST_SESSION_COOKIE } from "@/lib/auth/session-cookie";
import { isProxyPath } from "@/lib/live-proxy/host-routing";
import { config, middleware } from "./middleware";

/**
 * The write check, the app host's headers and the old session cookie, run
 * through the middleware itself against every route handler and page on disk,
 * so a new route can't skip the check without a deliberate exemption here.
 * The live proxy's routes are the live domain's alone: on the app's host
 * they're a 404, whatever the method (`PROXY_WRITES`).
 */

const APP = "https://squintreview.app";
const TICKET = "https://tabc.live.squintreview.app";
const APP_DIR = fileURLToPath(new URL("./app", import.meta.url));
const SIGNED_IN = `${HOST_SESSION_COOKIE}=abc.def`;
const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const HTTP_METHODS = new Set([...WRITES, "GET", "HEAD", "OPTIONS"]);

/**
 * Every write the middleware lets through without the app's origin, and the
 * header it needs, if any. Adding a route here is a decision: its handler must
 * not read the session cookie (see `WRITE_EXEMPTIONS`).
 */
const EXPECTED_EXEMPT: { route: string; method: string; headers: Record<string, string> }[] = [
  { route: "/api/notify/unsubscribe", method: "POST", headers: {} },
  { route: "/api/pinpoint", method: "PATCH", headers: {} },
  { route: "/api/pinpoint", method: "POST", headers: {} },
  {
    route: "/api/w/[workspaceId]/blobs/token",
    method: "POST",
    headers: { "x-vercel-signature": "signed" },
  },
];

/** Files named `name` under `dir`, as paths relative to app/. */
function filesNamed(dir: string, names: readonly string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesNamed(path, names);
    return names.includes(entry.name) ? [relative(APP_DIR, path).split(sep).join("/")] : [];
  });
}

/** The route a file under app/ serves: route groups dropped, the folder names kept. */
function routeOf(file: string): string {
  const folders = file.split("/").slice(0, -1);
  return `/${folders.filter((folder) => !/^\(.+\)$/.test(folder)).join("/")}`;
}

/** A path for `route`, each dynamic segment filled in. */
function samplePath(route: string): string {
  return route.replace(/\[\.\.\.[^\]]+\]/g, "a/b").replace(/\[[^\]]+\]/g, "x1");
}

/** The names a module exports, read from its source: `export const|function|{ … }` alike. */
function exportedNames(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(APP_DIR, file), "utf8"),
    ts.ScriptTarget.Latest,
  );
  const names: string[] = [];
  const isExported = (node: ts.Node) =>
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const bindingNames = (name: ts.BindingName): string[] =>
    ts.isIdentifier(name)
      ? [name.text]
      : name.elements.flatMap((element) =>
          ts.isOmittedExpression(element) ? [] : bindingNames(element.name),
        );
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && isExported(statement) && statement.name) {
      names.push(statement.name.text);
    } else if (ts.isVariableStatement(statement) && isExported(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        names.push(...bindingNames(declaration.name));
      }
    } else if (ts.isExportDeclaration(statement) && statement.exportClause) {
      if (ts.isNamedExports(statement.exportClause)) {
        names.push(...statement.exportClause.elements.map((element) => element.name.text));
      }
    }
  }
  return names;
}

interface RouteWrite {
  route: string;
  method: string;
}

const ROUTE_FILES = filesNamed(APP_DIR, ["route.ts", "route.tsx"]);
const PAGE_ROUTES = filesNamed(APP_DIR, ["page.tsx", "page.ts"]).map(routeOf);
const ALL_WRITES: RouteWrite[] = ROUTE_FILES.flatMap((file) =>
  exportedNames(file)
    .filter((name) => WRITES.has(name))
    .map((method) => ({ route: routeOf(file), method })),
);
const ROUTE_WRITES = ALL_WRITES.filter((write) => !isProxyPath(write.route));
const PROXY_WRITES = ALL_WRITES.filter((write) => isProxyPath(write.route));

function request(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  base = APP,
): NextRequest {
  return new NextRequest(new URL(path, base), {
    method,
    headers: { cookie: SIGNED_IN, ...headers },
  });
}

function isRefused(response: Response): boolean {
  return response.status === 403;
}

function exemptHeaders({ route, method }: RouteWrite): Record<string, string> | null {
  const entry = EXPECTED_EXEMPT.find((e) => e.route === route && e.method === method);
  return entry ? entry.headers : null;
}

beforeEach(() => {
  vi.stubEnv("AUTH_URL", APP);
  vi.stubEnv("VERCEL_ENV", "production");
});

describe("the route inventory", () => {
  it("finds the route handlers and their writes on disk", () => {
    expect(ROUTE_FILES.length).toBeGreaterThan(90);
    expect(ROUTE_WRITES.length).toBeGreaterThan(90);
    expect(PAGE_ROUTES).toContain("/s/[token]");
    for (const file of ROUTE_FILES) {
      const methods = exportedNames(file).filter((name) => HTTP_METHODS.has(name));
      expect(methods.length, file).toBeGreaterThan(0);
    }
  });

  it("finds the live proxy's routes, every write method on each", () => {
    expect(PROXY_WRITES.map((write) => write.route).sort()).toEqual([
      ...Array<string>(4).fill("/px-none"),
      ...Array<string>(4).fill("/px/[label]/[[...path]]"),
    ]);
  });

  it("names the exemptions this test expects, and no others", () => {
    expect(WRITE_EXEMPTIONS.map((exemption) => exemption.route).sort()).toEqual(
      [...new Set(EXPECTED_EXEMPT.map((entry) => entry.route))].sort(),
    );
    for (const entry of EXPECTED_EXEMPT) {
      expect(ROUTE_WRITES).toContainEqual({ route: entry.route, method: entry.method });
    }
  });
});

describe("a write from a live website", () => {
  it.each(ROUTE_WRITES)("$method $route is refused with a ticket Origin", (write) => {
    const path = samplePath(write.route);
    const response = middleware(request(write.method, path, { origin: TICKET }));
    const exempt = exemptHeaders(write);
    if (exempt && Object.keys(exempt).length === 0) {
      expect(isRefused(response)).toBe(false);
      return;
    }
    expect(response.status).toBe(403);
    expect(response.headers.get("content-type")).toMatch(/^application\/json/);
    if (exempt) {
      const allowed = middleware(request(write.method, path, { origin: TICKET, ...exempt }));
      expect(isRefused(allowed)).toBe(false);
    }
  });

  it.each(ROUTE_WRITES)("$method $route is refused with Sec-Fetch-Site: same-site", (write) => {
    const path = samplePath(write.route);
    const headers = { origin: APP, "sec-fetch-site": "same-site" };
    const exempt = exemptHeaders(write);
    const response = middleware(request(write.method, path, { ...headers, ...exempt }));
    expect(isRefused(response)).toBe(exempt === null);
  });

  it.each(ROUTE_WRITES)("$method $route is refused without an Origin", (write) => {
    const exempt = exemptHeaders(write);
    const response = middleware(request(write.method, samplePath(write.route), { ...exempt }));
    expect(isRefused(response)).toBe(exempt === null);
  });

  it.each(ROUTE_WRITES)("$method $route passes from the app's own origin", (write) => {
    const headers = { origin: APP, "sec-fetch-site": "same-origin" };
    const response = middleware(request(write.method, samplePath(write.route), headers));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it.each(PAGE_ROUTES)("a POST to the page %s (a server action) is refused", (route) => {
    const headers = { origin: TICKET, "next-action": "abc123" };
    expect(middleware(request("POST", samplePath(route), headers)).status).toBe(403);
  });

  it("is refused before the session is looked at or renewed", () => {
    const response = middleware(request("POST", "/api/account/profile", { origin: TICKET }));
    expect(response.status).toBe(403);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("is refused on a public path too", () => {
    for (const path of ["/api/s/x1/comments", "/api/shares", "/api/auth/login", "/login"]) {
      expect(middleware(request("POST", path, { origin: TICKET })).status).toBe(403);
    }
  });

  it("refuses nothing a GET asks for, so images embedded elsewhere keep loading", () => {
    for (const path of ["/api/notify/crops/x1", "/api/s/x1/brand/icon", "/api/s/x1"]) {
      const response = middleware(
        request("GET", path, { origin: TICKET, "sec-fetch-site": "same-site" }),
      );
      expect(isRefused(response)).toBe(false);
    }
  });
});

describe("the dev and e2e server", () => {
  it("takes writes from its own pages on any loopback name", () => {
    vi.stubEnv("AUTH_URL", "");
    vi.stubEnv("VERCEL_ENV", "");
    const local = "http://127.0.0.1:3100";
    const headers = { origin: local, cookie: "squint_session=abc" };
    const response = middleware(request("POST", "/api/account/profile", headers, local));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("the matcher", () => {
  it("runs the middleware for every route handler and page", () => {
    for (const route of [...ROUTE_FILES.map(routeOf), ...PAGE_ROUTES]) {
      const url = `${APP}${samplePath(route)}`;
      expect(unstable_doesMiddlewareMatch({ config, url }), route).toBe(true);
    }
  });

  it("leaves only Next's static files and image optimizer out", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: `${APP}/_next/static/x.js` })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config, url: `${APP}/_next/image?url=x` })).toBe(false);
  });
});

describe("the app host's headers", () => {
  it.each(["/", "/account", "/admin", "/s/abc123", "/login", "/p/x1"])(
    "%s may be framed by the app alone, in its own agent cluster",
    (path) => {
      for (const cookie of [SIGNED_IN, ""]) {
        const response = middleware(request("GET", path, { cookie }));
        expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
        expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
        expect(response.headers.get("origin-agent-cluster")).toBe("?1");
      }
    },
  );

  it("leaves an API route's own Content-Security-Policy to it", () => {
    const response = middleware(request("GET", "/api/s/x1/blobs/k"));
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(response.headers.get("origin-agent-cluster")).toBe("?1");
  });

  it("go on refusals and redirects too", () => {
    const refused = middleware(request("POST", "/api/shares", { origin: TICKET }));
    const redirected = middleware(request("GET", "/account", { cookie: "" }));
    expect(redirected.status).toBe(307);
    for (const response of [refused, redirected]) {
      expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
      expect(response.headers.get("origin-agent-cluster")).toBe("?1");
    }
  });

  it("never allow another origin to read a response (no CORS)", () => {
    const response = middleware(request("OPTIONS", "/api/shares", { origin: TICKET }));
    for (const [name] of response.headers) {
      expect(name).not.toMatch(/^access-control-/i);
    }
  });
});

describe("the session cookie over https", () => {
  it("is renewed under __Host-squint_session with Priority=High", () => {
    const response = middleware(request("GET", "/account"));
    const [cookie] = response.headers.getSetCookie();
    expect(cookie).toMatch(/^__Host-squint_session=abc\.def;/);
    expect(cookie).toMatch(/; Secure/);
    expect(cookie).toMatch(/Priority=high/i);
    expect(cookie).not.toMatch(/Domain=/i);
  });

  it("is never read from the old name: that one is expired, never copied over", () => {
    const response = middleware(request("GET", "/account", { cookie: "squint_session=planted" }));
    expect(response.status).toBe(307);
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^squint_session=;.*Max-Age=0/);
    expect(cookies.join("\n")).not.toContain("planted");
  });

  it("reads no session from a nameless cookie that looks like it", () => {
    const response = middleware(request("GET", "/account", { cookie: "=__Host-squint_session=x" }));
    expect(response.status).toBe(307);
  });
});

describe("the live proxy's routes on the app's host", () => {
  it.each(PROXY_WRITES)("$method $route is a 404, whatever its origin", (write) => {
    const path = samplePath(write.route);
    for (const origin of [APP, TICKET]) {
      const response = middleware(request(write.method, path, { origin }));
      expect(response.status).toBe(404);
      expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    }
  });

  it.each(["/px", "/px/tabc/x", "/px-none", "/px-none/x"])("GET %s is a 404", (path) => {
    for (const cookie of [SIGNED_IN, ""]) {
      const response = middleware(request("GET", path, { cookie }));
      expect(response.status).toBe(404);
      expect(response.headers.get("x-middleware-next")).toBeNull();
      expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    }
  });

  it("answers /px/<label>/ with a 404 too, before any trailing-slash redirect", () => {
    expect(middleware(request("GET", "/px/tabc/", { cookie: "" })).status).toBe(404);
  });

  it("leaves paths that only start alike to the app", () => {
    const response = middleware(request("GET", "/pxy", { cookie: "" }));
    expect(response.status).toBe(307);
  });
});

describe("a live website's host", () => {
  const LIVE = "live.squintreview.app";
  const LABEL = `t${"a".repeat(26)}`;
  const ticketHost = `${LABEL}.${LIVE}`;

  beforeEach(() => {
    vi.stubEnv("SQUINT_LIVE_DOMAIN", LIVE);
    vi.stubEnv("SQUINT_LIVE_DOMAIN_BUILD", LIVE);
  });

  function onHost(host: string, method = "GET", path = "/", headers: Record<string, string> = {}) {
    return middleware(
      new NextRequest(`https://${host}${path}`, { method, headers: { host, ...headers } }),
    );
  }

  function expectUntouched(response: Response) {
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("x-middleware-override-headers")).toBeNull();
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(response.headers.get("x-frame-options")).toBeNull();
    expect(response.headers.get("content-security-policy")).toBeNull();
  }

  it("lets a ticket host's every request on to the proxy, untouched, signed in or not", () => {
    for (const path of ["/", "/account", "/api/shares", "/login", "/px/x", "/s/abc"]) {
      for (const cookie of [SIGNED_IN, "squint_session=old", ""]) {
        expectUntouched(onHost(ticketHost, "GET", path, { cookie }));
      }
    }
  });

  it("leaves a ticket host's trailing slashes to the site", () => {
    for (const path of ["/about/", "/a//", "/blog/?page=2"]) {
      expectUntouched(onHost(ticketHost, "GET", path));
    }
  });

  it("takes a ticket host's writes from anywhere: the site's own forms and frames post there", () => {
    for (const origin of ["https://pay.example", `https://${ticketHost}`, APP, "null"]) {
      expectUntouched(onHost(ticketHost, "POST", "/checkout", { origin, cookie: SIGNED_IN }));
    }
    expectUntouched(onHost(ticketHost, "PUT", "/api/x", { "sec-fetch-site": "cross-site" }));
  });

  it.each([
    ["the live domain itself", LIVE],
    ["www.", `www.${LIVE}`],
    ["a 25-character label", `t${"a".repeat(25)}.${LIVE}`],
    ["a 27-character label", `t${"a".repeat(27)}.${LIVE}`],
    ["a label in upper case", `${LABEL.toUpperCase()}.${LIVE}`],
    ["a label with characters base32 hasn't", `t${"a".repeat(25)}1.${LIVE}`],
    ["a label without its t", `${"a".repeat(27)}.${LIVE}`],
    ["an extra label in front", `x.${ticketHost}`],
    ["an extra label between", `${LABEL}.x.${LIVE}`],
    ["a trailing dot", `${ticketHost}.`],
    ["a port", `${ticketHost}:8443`],
    ["the live domain in upper case", LIVE.toUpperCase()],
  ])("answers %s with a bare 404, before any session or write check", (_case, host) => {
    for (const method of ["GET", "POST"]) {
      const response = onHost(host, method, "/account", {
        cookie: "squint_session=old",
        origin: "https://evil.example",
      });
      expect(response.status).toBe(404);
      expect(response.headers.get("x-middleware-next")).toBeNull();
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
    }
  });

  it("leaves the app's own host as it was", () => {
    const response = middleware(request("GET", "/account", { cookie: "" }));
    expect(response.status).toBe(307);
    const refused = middleware(request("POST", "/api/shares", { origin: `https://${ticketHost}` }));
    expect(refused.status).toBe(403);
  });

  it("is nothing special with no live domain set: the app's host rules apply", () => {
    vi.stubEnv("SQUINT_LIVE_DOMAIN", "");
    vi.stubEnv("SQUINT_LIVE_DOMAIN_BUILD", "");
    const response = onHost(ticketHost, "GET", "/account");
    expect(response.status).toBe(307);
  });

  describe("when the build's live domain isn't the runtime's", () => {
    const OTHER = "preview-live.squintreview.app";

    const ON_LIVE = [ticketHost, LIVE, `www.${LIVE}`];
    const ON_OTHER = [`${LABEL}.${OTHER}`, OTHER];

    it.each([
      ["built without one", "", LIVE, ON_LIVE],
      ["built for another", OTHER, LIVE, [...ON_LIVE, ...ON_OTHER]],
      ["run without one", LIVE, "", ON_LIVE],
    ])("answers every live host of either with a 404, %s", (_case, built, runtime, hosts) => {
      vi.stubEnv("SQUINT_LIVE_DOMAIN_BUILD", built);
      vi.stubEnv("SQUINT_LIVE_DOMAIN", runtime);
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      for (const host of hosts) {
        for (const method of ["GET", "POST"]) {
          const response = onHost(host, method, "/account", { cookie: SIGNED_IN });
          expect(response.status, host).toBe(404);
          expect(response.headers.get("x-middleware-next"), host).toBeNull();
          expect(response.headers.getSetCookie(), host).toEqual([]);
        }
      }
      expect(JSON.stringify(error.mock.calls)).not.toContain(LIVE);
    });

    it("leaves the app's own host as it was", () => {
      vi.stubEnv("SQUINT_LIVE_DOMAIN_BUILD", OTHER);
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(middleware(request("GET", "/account", { cookie: "" })).status).toBe(307);
      expect(middleware(request("GET", `/px/${LABEL}/x`)).status).toBe(404);
    });
  });
});

describe("a trailing slash on the app's host", () => {
  it("is redirected away, as Next would, keeping the query", () => {
    const response = middleware(request("GET", "/account/?tab=profile"));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(`${APP}/account?tab=profile`);
    expect(middleware(request("GET", "/api/shares//")).headers.get("location")).toBe(
      `${APP}/api/shares`,
    );
  });

  it("stays on the app's host, whatever the path looks like", () => {
    const response = middleware(new NextRequest(`${APP}//evil.example/`));
    expect(response.status).toBe(308);
    expect(new URL(response.headers.get("location") ?? "").origin).toBe(APP);
  });

  it("leaves the root and paths without one alone", () => {
    expect(middleware(request("GET", "/")).status).not.toBe(308);
    expect(middleware(request("GET", "/account")).status).not.toBe(308);
  });
});
