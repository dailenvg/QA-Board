import type { IncomingHttpHeaders } from "node:http";
import { authOrigin } from "../auth/auth-url";
import { describeError } from "../auth/http";
import { database } from "../db/database";
import { liveDomain, type LiveEnv } from "../live/live-config";
import type { Queryable } from "../share/migrate";
import { readBytes } from "../share/http";
import { ticketLabelOf, ticketOrigin } from "./host-routing";
import {
  interstitialResponse,
  linkableDestination,
  type InterstitialKind,
  type InterstitialOptions,
} from "./interstitial";
import { liveUpstreamDeps } from "./mint";
import { isNavigation } from "./navigation";
import { liveHeadMarkup, overlayAssetResponse } from "./overlay-asset";
import { isSquintPath } from "./page-config";
import { proxyRetryAfter } from "./rate-limit";
import { upstreamRequestHeaders } from "./request-headers";
import { liveSecurityHeaders, proxyResponseHeaders } from "./response-headers";
import { refuseServiceWorker } from "./service-worker";
import { ticketAccess } from "./ticket-access";
import { resolveTicket, ticketHash, type LiveTicket, type TicketState } from "./tickets";
import {
  bodyKind,
  decodableEncoding,
  decompressed,
  rewrittenBody,
  type BodyKind,
} from "./transform-body";
import {
  fetchUpstream,
  UPSTREAM_LIMITS,
  UPSTREAM_METHODS,
  UpstreamBodyError,
  type UpstreamDeps,
  type UpstreamFailure,
  type UpstreamResult,
} from "./upstream";

/**
 * The live proxy (§2, §4): one ticket host's request, answered from the
 * project's site. Only a request whose Host is exactly a ticket host of the
 * live domain gets past the first line; then the ticket is checked
 * (`resolveTicket`), and the request goes upstream with the browser's
 * headers filtered (never its `Cookie` or `Authorization`), its body capped,
 * and no redirect followed (the browser follows them on the ticket host).
 * HTML and CSS come back rewritten, everything else as it was; upstream
 * cookies and framing headers never reach the browser. The project's site
 * access, when it applies, goes along to its own https origin only
 * (`ticketAccess`, `fetchUpstream`'s `access`). `/__squint/` is
 * Squint's own: the overlay's script, and a 404 for anything else there.
 * Nothing here logs a ticket's host or label.
 */

export interface ServeOptions {
  env?: LiveEnv;
  now?: number;
  /** Tests only: the database (null for none) and where upstream connections go. */
  db?: Queryable | null;
  upstream?: Partial<UpstreamDeps>;
}

/** Statuses whose responses carry no body. */
const NO_BODY = new Set([101, 204, 205, 304]);

/** Each failed fetch: the page a navigation gets, and the status anything else does. */
const FAILURES: Record<
  Exclude<UpstreamFailure, "invalid-method">,
  { page: InterstitialKind; status: number }
> = {
  "invalid-path": { page: "blocked", status: 404 },
  blocked: { page: "blocked", status: 403 },
  unreachable: { page: "blocked", status: 502 },
  timeout: { page: "timeout", status: 504 },
  "too-large": { page: "too-large", status: 502 },
};

/** A response with no body: the ticket host's headers when its app is known, and no caching. */
function plain(status: number, appOrigin: string | null, extra: Record<string, string> = {}) {
  const headers = appOrigin
    ? liveSecurityHeaders(appOrigin)
    : new Headers({
        "referrer-policy": "no-referrer",
        "x-robots-tag": "noindex, nofollow",
        "x-content-type-options": "nosniff",
      });
  headers.set("cache-control", "no-store");
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return new Response(null, { status, headers });
}

/** The ticket's state, and the database it was read from (null for none). */
async function lookUp(
  hash: string,
  now: number,
  given: Queryable | null | undefined,
): Promise<{ state: TicketState; db: Queryable | null } | "failed"> {
  try {
    const db = given === undefined ? await database() : given;
    return { state: db ? await resolveTicket(db, hash, now) : null, db };
  } catch (error) {
    console.error(`squint live: ticket check failed (${describeError(error)})`);
    return "failed";
  }
}

/** The ticket's site access headers (`ticketAccess`), null for none; "failed" when they can't be read. */
async function accessOf(
  db: Queryable | null,
  hash: string,
  ticket: LiveTicket,
  now: number,
  env: LiveEnv,
): Promise<Record<string, string> | null | "failed"> {
  if (!db) return null;
  try {
    return await ticketAccess(db, hash, ticket, now, env);
  } catch (error) {
    console.error(`squint live: site access read failed (${describeError(error)})`);
    return "failed";
  }
}

/** What one proxied request carries through the pipeline. */
interface Exchange {
  request: Request;
  method: string;
  ticket: LiveTicket;
  ticketOrigin: string;
  /** For interstitials: the ticket's app origin, whether it's a guest's, the live domain. */
  page: InterstitialOptions;
  navigation: boolean;
  deps: Partial<UpstreamDeps>;
  /** Site access for the upstream origin (`ticketAccess`), never sent anywhere else. */
  access: Readonly<Record<string, string>> | null;
}

/**
 * Answers one request on a ticket host. `routeLabel` is the label the host
 * rewrite put in the path; it must be the Host's own, so a path that walks
 * out of its prefix can't name another ticket.
 */
export async function serveLive(
  request: Request,
  routeLabel: string,
  options: ServeOptions = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now();
  const domain = liveDomain(env);
  const label = domain && ticketLabelOf(request.headers.get("host") ?? "", domain);
  if (!domain || !label || label !== routeLabel) return plain(404, null);
  const worker = refuseServiceWorker(request.headers);
  if (worker) return worker;
  const hash = ticketHash(label);
  const retryAfter = proxyRetryAfter(request.headers, hash, now);
  if (retryAfter !== null) return plain(429, null, { "retry-after": String(retryAfter) });
  const looked = await lookUp(hash, now, options.db);
  if (looked === "failed") return plain(503, null);
  const { state, db } = looked;
  if (!state) return unknownTicket(request, env, domain.host);
  const { ticket } = state;
  const page = { appOrigin: ticket.appOrigin, guest: ticket.guest, liveDomain: domain.host };
  if (state.kind === "ended") return interstitialResponse("session-expired", page);
  const url = new URL(request.url);
  if (isSquintPath(url.pathname)) {
    const method = request.method.toUpperCase();
    return (
      overlayAssetResponse(url.pathname, method, ticket.appOrigin) ?? plain(404, ticket.appOrigin)
    );
  }
  const access = await accessOf(db, hash, ticket, now, env);
  if (access === "failed") return plain(503, ticket.appOrigin);
  return proxy(`${url.pathname}${url.search}`, {
    request,
    method: request.method.toUpperCase(),
    ticket,
    ticketOrigin: ticketOrigin(label, domain),
    page,
    navigation: isNavigation(request.headers),
    deps: { ...liveUpstreamDeps(env), ...options.upstream },
    access,
  });
}

/**
 * A ticket-shaped host no ticket has: never made, or gone with its project,
 * member or link (070's cascades). Anything but a page gets a bare 404. A page
 * gets the expired page (still a 404), framed only by the app's own origin
 * (`authOrigin`, as every ticket's `app_origin` is), so the viewer hears it
 * ended and mints a new one quietly (D27) instead of showing an empty frame.
 * Who the ticket was for isn't known, so its reason is the collapsed one
 * (`retry`, D41), which the viewer reads the same way.
 */
function unknownTicket(request: Request, env: LiveEnv, liveDomainHost: string): Response {
  if (!isNavigation(request.headers)) return plain(404, null);
  let appOrigin: string;
  try {
    appOrigin = authOrigin(env).origin;
  } catch {
    return plain(404, null);
  }
  const page = { appOrigin, guest: true, liveDomain: liveDomainHost };
  return interstitialResponse("session-expired", page, 404);
}

/** The request upstream, built from the browser's raw path (never decoded route params). */
async function proxy(rawPath: string, exchange: Exchange): Promise<Response> {
  const { request, method, ticket } = exchange;
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await readBytes(request, UPSTREAM_LIMITS.requestBodyBytes) : null;
  if (hasBody && body === null) return failed("too-large", exchange, 413);
  const result = await fetchUpstream(
    {
      upstreamOrigin: ticket.upstreamOrigin,
      rawPath,
      method,
      headers: upstreamRequestHeaders(request.headers, {
        ticketOrigin: exchange.ticketOrigin,
        upstreamOrigin: ticket.upstreamOrigin,
      }),
      body,
      maxRedirects: 0,
      signal: request.signal,
      access: exchange.access,
    },
    exchange.deps,
  );
  if (result.kind === "failed") return failed(result.reason, exchange);
  if (result.kind === "left-site") return leftSite(result.destination, exchange);
  return respond(result, exchange);
}

/**
 * A fetch that failed: a page for a navigation, a bare status for anything
 * else. A method the proxy doesn't send is never a navigation (pages only
 * navigate with GET and POST), so it's always a 405.
 */
function failed(reason: UpstreamFailure, exchange: Exchange, status?: number): Response {
  const { appOrigin } = exchange.page;
  if (reason === "invalid-method") {
    return plain(405, appOrigin, { allow: UPSTREAM_METHODS.join(", ") });
  }
  const failure = FAILURES[reason];
  return exchange.navigation
    ? interstitialResponse(failure.page, exchange.page)
    : plain(status ?? failure.status, appOrigin);
}

/**
 * A redirect off the site. A navigation gets the left-site page, with a
 * link out (D35). Anything else (an image moved to a CDN, a script) gets the
 * redirect itself, as the site sent it: the browser loads it straight from
 * there, as it does every other third party (D11), and the page can already
 * load that address itself. Never to a Squint host or anything but http(s):
 * those get a 502.
 */
function leftSite(destination: string, exchange: Exchange): Response {
  const page = { ...exchange.page, destination };
  if (exchange.navigation) return interstitialResponse("left-site", page);
  const location = linkableDestination(page);
  if (!location) return plain(502, page.appOrigin);
  return plain(302, page.appOrigin, { location });
}

function header(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value.join(", ") : value;
}

/** How big a rewritten body may grow once decompressed. */
const DECODED_CAP: Record<BodyKind, number> = {
  html: UPSTREAM_LIMITS.htmlBytes,
  css: UPSTREAM_LIMITS.otherBytes,
};

/**
 * The site's answer. HTML (XHTML and untyped bodies too) and CSS are
 * rewritten and sent as UTF-8; a page the proxy can't decode isn't sent at
 * all, since only a rewritten page is sure to keep the ticket out of its
 * Referer (B2). Everything else streams through as it came.
 */
function respond(
  result: Extract<UpstreamResult, { kind: "response" }>,
  exchange: Exchange,
): Response {
  const { ticket } = exchange;
  const contentType = header(result.headers, "content-type");
  const kind = bodyKind(contentType, result.status);
  const encoding = kind && decodableEncoding(header(result.headers, "content-encoding"));
  if (kind === "html" && !encoding) {
    result.discard();
    return failed("blocked", exchange, 502);
  }
  const transformed = kind !== null && encoding !== null;
  const headers = proxyResponseHeaders(result.headers, {
    appOrigin: ticket.appOrigin,
    upstreamOrigin: ticket.upstreamOrigin,
    upstreamUrl: result.url,
    transformed,
  });
  if (transformed && kind === "html") headers.set("content-type", "text/html; charset=utf-8");
  const status = result.status >= 200 && result.status <= 599 ? result.status : 502;
  if (exchange.method === "HEAD" || NO_BODY.has(status)) {
    result.discard();
    return new Response(null, { status, headers });
  }
  const body =
    transformed && kind && encoding
      ? rewrittenBody(decompressed(result.body, encoding, DECODED_CAP[kind]), {
          kind,
          contentType,
          upstreamOrigin: ticket.upstreamOrigin,
          pageUrl: result.url.href,
          headMarkup: liveHeadMarkup({
            appOrigin: ticket.appOrigin,
            expiresAt: ticket.expiresAt,
            upstreamOrigin: ticket.upstreamOrigin,
          }),
        })
      : result.body;
  return new Response(streamOf(body, result.discard), { status, headers });
}

/** Why a body stopped, for the log: its kind only. */
function bodyFailure(error: unknown): string {
  return error instanceof UpstreamBodyError ? error.reason : describeError(error);
}

/**
 * Bytes as a web stream, read as the browser takes them. A body that fails
 * partway (past its cap, its deadline, a broken connection) ends the
 * response with an error: its headers are already out.
 */
function streamOf(chunks: AsyncIterable<Uint8Array>, discard: () => void) {
  const iterator = chunks[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        console.warn(`squint live: a body stopped (${bodyFailure(error)})`);
        discard();
        controller.error(error);
      }
    },
    async cancel() {
      discard();
      await iterator.return?.(undefined).catch(() => undefined);
    },
  });
}
