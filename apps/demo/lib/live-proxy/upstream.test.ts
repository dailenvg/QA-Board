import type * as Dns from "node:dns";
import { lookup, type LookupAddress } from "node:dns";
import http, { type ClientRequestArgs, type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import type { AddressInfo, LookupFunction } from "node:net";
import type { Duplex } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { guardedLookup } from "../capture/guard";
import { upstreamRequestHeaders } from "./request-headers";
import {
  fetchUpstream,
  MAX_REDIRECTS,
  UPSTREAM_LIMITS,
  UpstreamBodyError,
  upstreamUrl,
  type UpstreamDeps,
  type UpstreamRequest,
  type UpstreamResult,
} from "./upstream";

// No network: DNS answers come from `answers`, and every socket the guard
// lets through goes to a local server standing in for the public host.
vi.mock("node:dns", async (importOriginal) => {
  const actual = await importOriginal<typeof Dns>();
  return { ...actual, lookup: vi.fn() };
});

const PUBLIC = "93.184.215.14";
let answers: string[] = [];

type Handler = (request: IncomingMessage, response: ServerResponse) => void;
let handler: Handler = (_request, response) => response.end("ok");
const hits: IncomingMessage[] = [];
let server: http.Server;
let port = 0;

class LocalAgent extends http.Agent {
  override createConnection(
    options: ClientRequestArgs,
    callback?: (error: Error | null, stream: Duplex) => void,
  ) {
    return super.createConnection({ ...options, port }, callback);
  }
}

/** The real guard on the stubbed answer; once it passes, the socket goes to the local server. */
const viaGuard: LookupFunction = (hostname, options, callback) => {
  guardedLookup(hostname, options, (error, address) => {
    if (error) {
      callback(error, "", 4);
      return;
    }
    expect(address).not.toBe("127.0.0.1");
    if (options.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
    else callback(null, "127.0.0.1", 4);
  });
};

function deps(limits: Partial<UpstreamDeps["limits"]> = {}): Partial<UpstreamDeps> {
  return {
    lookup: viaGuard,
    // Every test origin is http:, so the https agent is never used.
    agents: { "http:": new LocalAgent(), "https:": new https.Agent() },
    limits: { ...UPSTREAM_LIMITS, ...limits },
  };
}

function request(overrides: Partial<UpstreamRequest> = {}): UpstreamRequest {
  return {
    upstreamOrigin: "http://site.test",
    rawPath: "/",
    method: "GET",
    headers: {},
    maxRedirects: 0,
    ...overrides,
  };
}

async function text(result: UpstreamResult): Promise<string> {
  if (result.kind !== "response") throw new Error(`expected a response, got ${result.kind}`);
  const chunks: Uint8Array[] = [];
  for await (const chunk of result.body) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function dnsCalls(): number {
  return vi.mocked(lookup).mock.calls.length;
}

beforeAll(async () => {
  server = http.createServer((incoming, response) => {
    hits.push(incoming);
    handler(incoming, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  answers = [PUBLIC];
  hits.length = 0;
  handler = (_request, response) => response.end("ok");
  vi.mocked(lookup).mockReset();
  vi.mocked(lookup).mockImplementation(((
    _hostname: string,
    _options: unknown,
    callback: (error: Error | null, addresses: LookupAddress[]) => void,
  ) => {
    const address = answers.length > 1 ? (answers.shift() ?? PUBLIC) : (answers[0] ?? PUBLIC);
    callback(null, [{ address, family: address.includes(":") ? 6 : 4 }]);
  }) as unknown as typeof lookup);
});

describe("upstreamUrl", () => {
  it("resolves the raw path on the upstream origin", () => {
    expect(upstreamUrl("/pricing?plan=pro", "https://site.test")?.href).toBe(
      "https://site.test/pricing?plan=pro",
    );
    expect(upstreamUrl("/a//b", "https://site.test")?.pathname).toBe("/a//b");
  });

  it.each(["//evil.example/x", "/\\evil.example/x", "evil", "https://evil.example/"])(
    "refuses %s",
    (raw) => {
      expect(upstreamUrl(raw, "https://site.test")).toBeNull();
    },
  );
});

describe("fetchUpstream", () => {
  it("fetches through the guard, resolving once for the one connection", async () => {
    const result = await fetchUpstream(request({ rawPath: "/a//b?x=1" }), deps());
    expect(await text(result)).toBe("ok");
    expect(hits[0]?.url).toBe("/a//b?x=1");
    expect(hits[0]?.headers.host).toBe("site.test");
    expect(dnsCalls()).toBe(1);
  });

  it.each([
    ["private IPv4", "10.0.0.7"],
    ["loopback", "127.0.0.1"],
    ["cloud metadata", "169.254.169.254"],
    ["private IPv6", "fd00::1"],
    ["IPv6 loopback", "::1"],
    ["IPv4-mapped IPv6", "::ffff:10.0.0.7"],
  ])("refuses a %s answer before connecting", async (_name, address) => {
    answers = [address];
    expect(await fetchUpstream(request(), deps())).toEqual({ kind: "failed", reason: "blocked" });
    expect(hits).toHaveLength(0);
  });

  it.each([
    "http://127.0.0.1",
    "http://[::1]",
    "http://[::ffff:7f00:1]",
    "http://localhost",
    "http://printer.local",
    "http://site.test:22",
    "http://site.test:6379",
    "https://site.test:8443",
    "http://user:secret@site.test",
    "ftp://site.test",
  ])("refuses the origin %s without resolving it", async (upstreamOrigin) => {
    expect(await fetchUpstream(request({ upstreamOrigin }), deps())).toEqual({
      kind: "failed",
      reason: "blocked",
    });
    expect(dnsCalls()).toBe(0);
  });

  it.each(["TRACE", "TRACK", "CONNECT", "PROPFIND", "get "])(
    "refuses the method %s without resolving",
    async (method) => {
      expect(await fetchUpstream(request({ method }), deps())).toEqual({
        kind: "failed",
        reason: "invalid-method",
      });
      expect(dnsCalls()).toBe(0);
    },
  );

  it.each(["get", "HEAD", "OPTIONS", "DELETE"])("sends the method %s", async (method) => {
    handler = (incoming, response) => response.end(incoming.method);
    const result = await fetchUpstream(request({ method }), deps());
    if (method !== "HEAD") expect(await text(result)).toBe(method.toUpperCase());
    else expect(result.kind === "response" && result.status).toBe(200);
    expect(hits[0]?.method).toBe(method.toUpperCase());
  });

  it("refuses paths that start with // or leave the origin", async () => {
    for (const rawPath of ["//evil.example/x", "/\\evil.example/x"]) {
      expect(await fetchUpstream(request({ rawPath }), deps())).toEqual({
        kind: "failed",
        reason: "invalid-path",
      });
    }
    expect(dnsCalls()).toBe(0);
  });

  it("refuses a rebinding answer: public, then private on the next resolution", async () => {
    answers = [PUBLIC, "10.0.0.7"];
    expect(await text(await fetchUpstream(request(), deps()))).toBe("ok");
    expect(await fetchUpstream(request(), deps())).toEqual({ kind: "failed", reason: "blocked" });
    expect(dnsCalls()).toBe(2);
    expect(hits).toHaveLength(1);
  });

  it("re-checks every redirect hop: a same-origin hop that now resolves private is refused", async () => {
    answers = [PUBLIC, "192.168.1.1"];
    handler = (incoming, response) => {
      if (incoming.url === "/start") response.writeHead(302, { location: "/next" }).end();
      else response.end("next");
    };
    const result = await fetchUpstream(request({ rawPath: "/start", maxRedirects: 4 }), deps());
    expect(result).toEqual({ kind: "failed", reason: "blocked" });
    expect(hits).toHaveLength(1);
  });

  it("follows same-origin redirects up to the limit and hands back the next one", async () => {
    handler = (incoming, response) => {
      const step = Number(incoming.url?.slice(1) ?? 0);
      response.writeHead(302, { location: `/${step + 1}` }).end();
    };
    const result = await fetchUpstream(request({ rawPath: "/0", maxRedirects: 10 }), deps());
    expect(result.kind).toBe("response");
    if (result.kind !== "response") return;
    result.discard();
    expect(hits).toHaveLength(MAX_REDIRECTS + 1);
    expect(result.status).toBe(302);
    expect(result.url.pathname).toBe(`/${MAX_REDIRECTS}`);
  });

  it("hands every redirect to the browser when asked not to follow", async () => {
    handler = (_incoming, response) => response.writeHead(301, { location: "/docs/" }).end();
    const result = await fetchUpstream(request({ rawPath: "/docs" }), deps());
    expect(result.kind === "response" && result.status).toBe(301);
    expect(hits).toHaveLength(1);
  });

  it("never follows a redirect to another origin, even a private one", async () => {
    handler = (_incoming, response) =>
      response.writeHead(302, { location: "http://10.0.0.1/admin" }).end();
    const result = await fetchUpstream(request({ maxRedirects: 4 }), deps());
    expect(result).toEqual({ kind: "left-site", destination: "http://10.0.0.1/admin" });
    expect(dnsCalls()).toBe(1);
  });

  it("treats a redirect to a blob: URL of the same origin as leaving the site", async () => {
    handler = (_incoming, response) =>
      response.writeHead(302, { location: "blob:http://site.test/0b6f" }).end();
    const result = await fetchUpstream(request({ maxRedirects: 4 }), deps());
    expect(result).toEqual({ kind: "left-site", destination: "blob:http://site.test/0b6f" });
  });

  it("treats an https redirect from an http origin as leaving the site", async () => {
    handler = (_incoming, response) =>
      response.writeHead(301, { location: "https://site.test/" }).end();
    const result = await fetchUpstream(request({ maxRedirects: 4 }), deps());
    expect(result).toEqual({ kind: "left-site", destination: "https://site.test/" });
  });

  it("refuses a body over the cap it declares", async () => {
    handler = (_incoming, response) =>
      response.writeHead(200, { "content-length": "5000" }).end("x".repeat(5000));
    const result = await fetchUpstream(request(), deps({ otherBytes: 1024 }));
    expect(result).toEqual({ kind: "failed", reason: "too-large" });
  });

  it("stops a body mid-stream once it passes the cap", async () => {
    handler = (_incoming, response) => {
      response.writeHead(200, { "content-type": "image/png" });
      response.write("x".repeat(800));
      setTimeout(() => response.end("x".repeat(800)), 10);
    };
    const result = await fetchUpstream(request(), deps({ otherBytes: 1024 }));
    await expect(text(result)).rejects.toEqual(new UpstreamBodyError("too-large"));
  });

  it("caps HTML by its own limit", async () => {
    handler = (_incoming, response) => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("x".repeat(2000));
    };
    const limits = { otherBytes: 10_000, htmlBytes: 1024 };
    await expect(text(await fetchUpstream(request(), deps(limits)))).rejects.toMatchObject({
      reason: "too-large",
    });
  });

  it("times out waiting for headers", async () => {
    handler = () => undefined;
    const result = await fetchUpstream(request(), deps({ headersMs: 50 }));
    expect(result).toEqual({ kind: "failed", reason: "timeout" });
  });

  it("times out a body that stalls past the total deadline", async () => {
    handler = (_incoming, response) => {
      response.writeHead(200);
      response.write("partial");
    };
    const result = await fetchUpstream(request(), deps({ totalMs: 100 }));
    await expect(text(result)).rejects.toMatchObject({ reason: "timeout" });
  });

  it("lets the deadline close a body nobody reads, quietly", async () => {
    handler = (_incoming, response) => {
      response.writeHead(200);
      response.write("partial");
    };
    const result = await fetchUpstream(request(), deps({ totalMs: 30 }));
    expect(result.kind).toBe("response");
    await new Promise((resolve) => setTimeout(resolve, 80));
  });

  it("gives up at once when the caller has already gone", async () => {
    const result = await fetchUpstream(request({ signal: AbortSignal.abort() }), deps());
    expect(result).toEqual({ kind: "failed", reason: "unreachable" });
  });

  it("refuses a request body over 2 MB without connecting", async () => {
    const body = new Uint8Array(UPSTREAM_LIMITS.requestBodyBytes + 1);
    expect(await fetchUpstream(request({ method: "POST", body }), deps())).toEqual({
      kind: "failed",
      reason: "too-large",
    });
    expect(dnsCalls()).toBe(0);
  });

  it("sends a request body with its length", async () => {
    let received = "";
    handler = (incoming, response) => {
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk: string) => (received += chunk));
      incoming.on("end", () => response.end(incoming.headers["content-length"]));
    };
    const body = new TextEncoder().encode("a=1&b=2");
    const result = await fetchUpstream(request({ method: "POST", body }), deps());
    expect(await text(result)).toBe("7");
    expect(received).toBe("a=1&b=2");
  });

  it("proxies under a cookie bomb: a 15 KB Cookie is never forwarded", async () => {
    const incoming = new Headers({
      cookie: `bomb=${"x".repeat(15 * 1024)}`,
      authorization: "Basic c2VjcmV0",
      accept: "text/html",
    });
    const headers = upstreamRequestHeaders(incoming, {
      ticketOrigin: "https://tabc.live.squintreview.app",
      upstreamOrigin: "http://site.test",
    });
    const result = await fetchUpstream(request({ headers }), deps());
    expect(await text(result)).toBe("ok");
    expect(hits[0]?.headers.cookie).toBeUndefined();
    expect(hits[0]?.headers.authorization).toBeUndefined();
    expect(hits[0]?.headers.accept).toBe("text/html");
  });
});
