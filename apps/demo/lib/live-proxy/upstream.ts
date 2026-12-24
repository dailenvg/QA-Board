import http, { type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { guardedLookup, isBlockedError, isBlockedHost } from "../capture/guard";
import { isUpstreamUrl } from "./rewrite-url";

/**
 * The proxy's only way out: one request to the ticket's upstream origin,
 * guarded against SSRF (§4.4). Hosts resolve through `guardedLookup`, whose
 * one checked answer is the address the socket connects to, so a rebinding
 * DNS answer can't slip in after the check. Ports 80 and 443 only, no
 * userinfo, manual redirects re-checked at every hop, and a redirect to
 * another origin is never followed. Sizes and times are capped (D21, §4.11).
 * Site access (PR 5, D20) rides only on requests to the upstream origin
 * itself, over https (`accessApplies`).
 */

export const UPSTREAM_LIMITS = {
  requestBodyBytes: 2 * 1024 * 1024,
  htmlBytes: 8 * 1024 * 1024,
  otherBytes: 50 * 1024 * 1024,
  /** Until the response headers arrive. */
  headersMs: 15_000,
  /** The whole exchange, body included. */
  totalMs: 55_000,
} as const;

export type UpstreamLimits = { [Key in keyof typeof UPSTREAM_LIMITS]: number };

/** The most same-origin redirects followed for one request. */
export const MAX_REDIRECTS = 4;

const ALLOWED_PORTS = new Set([80, 443]);
/** What a page can send. TRACE, CONNECT and anything unknown are refused. */
export const UPSTREAM_METHODS = [
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
] as const;
const ALLOWED_METHODS: ReadonlySet<string> = new Set(UPSTREAM_METHODS);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type UpstreamFailure =
  /** The path starts with `//` or leaves the upstream origin (B3). */
  | "invalid-path"
  /** Not GET, HEAD, POST, PUT, PATCH, DELETE or OPTIONS. */
  | "invalid-method"
  /** A non-public address, a port other than 80/443, userinfo, or not http(s). */
  | "blocked"
  | "unreachable"
  | "timeout"
  | "too-large";

export type UpstreamResult =
  | {
      kind: "response";
      /** The URL that answered, after any redirects followed. */
      url: URL;
      status: number;
      headers: IncomingHttpHeaders;
      /** Capped as it streams: throws `UpstreamBodyError` past the cap or the deadline. */
      body: AsyncIterable<Uint8Array>;
      /** Closes the connection without reading the body. */
      discard: () => void;
    }
  /** A redirect to another origin, not followed: the left-site interstitial's case. */
  | { kind: "left-site"; destination: string }
  | { kind: "failed"; reason: UpstreamFailure };

/** The body stopped partway: past its size cap, past the deadline, or the connection broke. */
export class UpstreamBodyError extends Error {
  constructor(readonly reason: "too-large" | "timeout" | "unreachable") {
    super(`Upstream body failed: ${reason}`);
    this.name = "UpstreamBodyError";
  }
}

export interface UpstreamRequest {
  /** The upstream origin fixed at mint. */
  upstreamOrigin: string;
  /** The browser's raw request target (path and query), never decoded route params. */
  rawPath: string;
  method: string;
  /** From `upstreamRequestHeaders`. */
  headers: Record<string, string>;
  body?: Uint8Array | null;
  /**
   * Same-origin redirects to follow (at most `MAX_REDIRECTS`), GET and HEAD
   * only. 0 hands every redirect to the browser, which keeps the page's
   * relative URLs resolving against the URL it really came from.
   */
  maxRedirects: number;
  signal?: AbortSignal;
  /**
   * Site access (`siteAccessHeaders`): headers added on top of `headers`, only on a hop to
   * `upstreamOrigin` itself over https (`accessApplies`). Null or absent: none.
   */
  access?: Readonly<Record<string, string>> | null;
}

interface UpstreamAgents {
  "http:": http.Agent;
  "https:": https.Agent;
}

/** What the request goes out through; tests swap in stubs, production uses the defaults. */
export interface UpstreamDeps {
  lookup: LookupFunction;
  /** Keep connections open and use them again: safe methods only (`SAFE_METHODS`). */
  agents: UpstreamAgents;
  /** Open a new connection for each request: every other method. */
  freshAgents: UpstreamAgents;
  limits: UpstreamLimits;
  /**
   * Playwright only (`liveLocalUpstream`): the one exact origin let past the address and port
   * checks, the e2e stub's. Null everywhere else.
   */
  localOrigin: string | null;
}

const DEFAULT_DEPS: UpstreamDeps = {
  lookup: guardedLookup,
  agents: {
    "http:": new http.Agent({ keepAlive: true }),
    "https:": new https.Agent({ keepAlive: true }),
  },
  freshAgents: { "http:": new http.Agent(), "https:": new https.Agent() },
  limits: UPSTREAM_LIMITS,
  localOrigin: null,
};

/**
 * The upstream origin as a URL when it's one the proxy may reach; null otherwise. `localOrigin`
 * is `UpstreamDeps.localOrigin`.
 */
export function parseUpstreamOrigin(origin: string, localOrigin: string | null = null): URL | null {
  try {
    const url = new URL(origin);
    return url.origin === origin && blockedReason(url, localOrigin) === null ? url : null;
  } catch {
    return null;
  }
}

/**
 * The upstream URL for a raw request target: resolved on the upstream
 * origin, refused when it starts with `//` or resolves anywhere else
 * (`/\evil.example` does). `/a//b` is fine.
 */
export function upstreamUrl(rawPath: string, upstreamOrigin: string): URL | null {
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) return null;
  try {
    const url = new URL(rawPath, upstreamOrigin);
    url.hash = "";
    return url.origin === new URL(upstreamOrigin).origin ? url : null;
  } catch {
    return null;
  }
}

function effectivePort(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === "https:" ? 443 : 80;
}

/** Why a hop's URL can't be fetched, or null when it can. */
function blockedReason(url: URL, localOrigin: string | null): UpstreamFailure | null {
  if (localOrigin !== null && url.origin === localOrigin) return null;
  const allowed =
    (url.protocol === "http:" || url.protocol === "https:") &&
    !url.username &&
    !url.password &&
    ALLOWED_PORTS.has(effectivePort(url)) &&
    !isBlockedHost(url.hostname);
  return allowed ? null : "blocked";
}

function maxBodyBytes(headers: IncomingHttpHeaders, limits: UpstreamLimits): number {
  const type = headers["content-type"] ?? "";
  return /^\s*text\/html\b/i.test(type) ? limits.htmlBytes : limits.otherBytes;
}

class TimeoutSignal extends Error {}

/** One exchange's deadlines: headers, then the whole thing; both abort the connection. */
function deadlines(limits: UpstreamLimits, outer: AbortSignal | undefined) {
  const controller = new AbortController();
  const abort = () => controller.abort(new TimeoutSignal());
  const total = setTimeout(abort, limits.totalMs);
  const headers = setTimeout(abort, limits.headersMs);
  const onOuter = () => controller.abort(outer?.reason);
  if (outer?.aborted) onOuter();
  else outer?.addEventListener("abort", onOuter, { once: true });
  return {
    signal: controller.signal,
    timedOut: () => controller.signal.reason instanceof TimeoutSignal,
    headersArrived: () => clearTimeout(headers),
    clear: () => {
      clearTimeout(total);
      clearTimeout(headers);
      outer?.removeEventListener("abort", onOuter);
    },
  };
}

type Deadlines = ReturnType<typeof deadlines>;

interface Hop {
  url: URL;
  method: string;
  /** Only the first hop carries the body: redirects are followed for GET and HEAD only. */
  body: Uint8Array | null;
}

/** Errors the next request gets on a keep-alive socket the upstream closed while it sat idle. */
const STALE_SOCKET_ERRORS = new Set(["ECONNRESET", "EPIPE"]);
/**
 * The safe methods (RFC 9110): the only ones sent on a pooled socket, and so
 * the only ones retried when it turns out stale. A form post can't be sent
 * again, so it never goes out on a connection the upstream may have closed
 * while this instance was busy or frozen. PUT and DELETE are idempotent on
 * paper, but many sites' APIs don't treat them so.
 */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Whether `error` looks like a pooled socket's that the upstream closed while
 * it sat idle, just as this request went out on it: sites close idle
 * connections after a few seconds, and a busy instance can pick one up as that
 * happens. Most likely the upstream never read the request, but nothing proves
 * it, so only a safe method is sent again, and only before any response.
 */
function isStaleSocket(error: unknown, outgoing: http.ClientRequest, method: string): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code ?? "";
  return outgoing.reusedSocket && STALE_SOCKET_ERRORS.has(code) && SAFE_METHODS.has(method);
}

/**
 * Whether site access may ride on a request for `url` (D20): only a request for
 * the ticket's upstream origin exactly, over https, so it never reaches another
 * origin or travels in the clear. The e2e stub's origin (`localOrigin`, never
 * set on Vercel) counts as https, so Playwright can cover it.
 */
export function accessApplies(
  url: URL,
  upstreamOrigin: string,
  localOrigin: string | null,
): boolean {
  if (url.origin !== upstreamOrigin) return false;
  return url.protocol === "https:" || (localOrigin !== null && url.origin === localOrigin);
}

/** The headers a hop goes out with: the browser's filtered ones, then site access where it applies. */
function hopHeaders(
  hop: Hop,
  request: UpstreamRequest,
  deps: UpstreamDeps,
): Record<string, string> {
  const headers = { ...request.headers };
  if (request.access && accessApplies(hop.url, request.upstreamOrigin, deps.localOrigin)) {
    for (const [name, value] of Object.entries(request.access)) {
      const lower = name.toLowerCase();
      for (const existing of Object.keys(headers)) {
        if (existing.toLowerCase() === lower) delete headers[existing];
      }
      headers[lower] = value;
    }
  }
  if (hop.body) headers["content-length"] = String(hop.body.length);
  return headers;
}

function send(
  hop: Hop,
  request: UpstreamRequest,
  deps: UpstreamDeps,
  signal: AbortSignal,
  retries = 1,
): Promise<IncomingMessage> {
  const { url, method, body } = hop;
  const headers = hopHeaders(hop, request, deps);
  return new Promise((resolve, reject) => {
    const secure = url.protocol === "https:";
    const transport = secure ? https : http;
    const agents = SAFE_METHODS.has(method) ? deps.agents : deps.freshAgents;
    // Once a response is in, a socket error is its body's (`cappedBody`): never a retry.
    let responded = false;
    const outgoing = transport.request(
      url,
      {
        method,
        headers,
        lookup: deps.lookup,
        agent: agents[secure ? "https:" : "http:"],
        signal,
      },
      (response) => {
        responded = true;
        resolve(response);
      },
    );
    outgoing.on("error", (error) => {
      if (responded) return;
      if (retries > 0 && !signal.aborted && isStaleSocket(error, outgoing, method)) {
        send(hop, request, deps, signal, retries - 1).then(resolve, reject);
      } else reject(error);
    });
    outgoing.end(body ?? undefined);
  });
}

function failure(error: unknown, timers: Deadlines): UpstreamFailure {
  if (isBlockedError(error)) return "blocked";
  return timers.timedOut() ? "timeout" : "unreachable";
}

async function* cappedBody(
  response: IncomingMessage,
  cap: number,
  timers: Deadlines,
): AsyncGenerator<Uint8Array> {
  let received = 0;
  try {
    for await (const chunk of response) {
      const bytes = chunk as Uint8Array;
      received += bytes.length;
      if (received > cap) throw new UpstreamBodyError("too-large");
      yield bytes;
    }
  } catch (error) {
    if (error instanceof UpstreamBodyError) throw error;
    throw new UpstreamBodyError(timers.timedOut() ? "timeout" : "unreachable");
  } finally {
    response.destroy();
    timers.clear();
  }
}

/** The method a redirect is followed with, as fetch does it. */
function redirectMethod(status: number, method: string): string {
  return status === 303 || ((status === 301 || status === 302) && method === "POST")
    ? "GET"
    : method;
}

/** Where a redirect points, or null when this response isn't one. */
function redirectTarget(response: IncomingMessage, from: URL): URL | null {
  const location = response.headers.location;
  if (!REDIRECT_STATUSES.has(response.statusCode ?? 0) || location === undefined) return null;
  try {
    return new URL(location, from);
  } catch {
    return null;
  }
}

function settle(response: IncomingMessage, url: URL, deps: UpstreamDeps, timers: Deadlines) {
  timers.headersArrived();
  const cap = maxBodyBytes(response.headers, deps.limits);
  const declared = Number(response.headers["content-length"] ?? Number.NaN);
  if (declared > cap) {
    response.destroy();
    timers.clear();
    return { kind: "failed", reason: "too-large" } as const;
  }
  return {
    kind: "response",
    url,
    status: response.statusCode ?? 502,
    headers: response.headers,
    body: cappedBody(response, cap, timers),
    discard: () => {
      response.destroy();
      timers.clear();
    },
  } as const;
}

/**
 * Fetches `rawPath` from the upstream origin. Never throws for what the
 * upstream does: every outcome is a typed result for the route to act on.
 */
export async function fetchUpstream(
  request: UpstreamRequest,
  overrides: Partial<UpstreamDeps> = {},
): Promise<UpstreamResult> {
  const deps = { ...DEFAULT_DEPS, ...overrides };
  const origin = parseUpstreamOrigin(request.upstreamOrigin, deps.localOrigin);
  let url = origin && upstreamUrl(request.rawPath, origin.origin);
  if (!origin) return { kind: "failed", reason: "blocked" };
  if (!url) return { kind: "failed", reason: "invalid-path" };
  let method = request.method.toUpperCase();
  if (!ALLOWED_METHODS.has(method)) return { kind: "failed", reason: "invalid-method" };
  if ((request.body?.length ?? 0) > deps.limits.requestBodyBytes) {
    return { kind: "failed", reason: "too-large" };
  }
  const timers = deadlines(deps.limits, request.signal);
  const hops = Math.min(Math.max(request.maxRedirects, 0), MAX_REDIRECTS);
  for (let hop = 0; ; hop += 1) {
    const refused = blockedReason(url, deps.localOrigin);
    if (refused) {
      timers.clear();
      return { kind: "failed", reason: refused };
    }
    let response: IncomingMessage;
    try {
      const body = hop === 0 ? (request.body ?? null) : null;
      response = await send({ url, method, body }, request, deps, timers.signal);
    } catch (error) {
      timers.clear();
      return { kind: "failed", reason: failure(error, timers) };
    }
    const next = redirectTarget(response, url);
    if (next && !isUpstreamUrl(next, origin.origin)) {
      response.destroy();
      timers.clear();
      return { kind: "left-site", destination: next.href };
    }
    const nextMethod = next ? redirectMethod(response.statusCode ?? 0, method) : method;
    const replayable = nextMethod === "GET" || nextMethod === "HEAD";
    if (!next || hop >= hops || !replayable) return settle(response, url, deps, timers);
    response.destroy();
    next.hash = "";
    method = nextMethod;
    url = next;
  }
}
