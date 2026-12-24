import { authOrigin } from "../auth/auth-url";
import { openWorkspace } from "../auth/memberships";
import { liveDomain, liveLocalUpstream, type LiveDomain, type LiveEnv } from "../live/live-config";
import type { GuestLiveReason, LiveReason } from "../live/live-outcome";
import type { SiteAccess, SiteAccessCheck } from "../live/site-access-schema";
import type { Queryable } from "../share/migrate";
import { usableSiteAccess } from "../workspace/site-access";
import { ticketOrigin } from "./host-routing";
import { siteAccessHeaders } from "./site-access-headers";
import { insertTicket, type TicketHolder } from "./tickets";
import {
  fetchUpstream,
  MAX_REDIRECTS,
  parseUpstreamOrigin,
  UPSTREAM_LIMITS,
  type UpstreamDeps,
  type UpstreamFailure,
} from "./upstream";

/**
 * Minting a ticket for a website project's live site (D4, D6, M9): only
 * through the routes' own guards (`withMember`, `asClient`), and only after
 * checking that the site answers, so the viewer learns why it can't show
 * live before it tries. One ticket per viewing session: nothing about the
 * breakpoint or mode is in it (D32).
 */

/** Why a member's mint is refused (W7), and all a guest learns (D41): lib/live/live-outcome.ts. */
export type { GuestLiveReason, LiveReason } from "../live/live-outcome";

export type MintResult =
  | { kind: "minted"; src: string; expiresAt: number }
  | { kind: "refused"; reason: LiveReason }
  /** The project isn't a live one of the workspace (or the link's). */
  | { kind: "not-found" };

/** Who is asking, and for which project. */
export type MintFor =
  | { kind: "member"; userId: string; workspaceId: string; projectId: string }
  | { kind: "guest"; shareId: string; folderLinkId: string | null };

/** The site check: well under the mint's own time (≤6 s), redirects followed as a browser would. */
export const PROBE_MS = 6000;

const PROBE_LIMITS = { ...UPSTREAM_LIMITS, headersMs: PROBE_MS, totalMs: PROBE_MS };

const PROBE_FAILURES: Record<UpstreamFailure, LiveReason> = {
  "invalid-path": "unavailable",
  "invalid-method": "unavailable",
  blocked: "private-host",
  unreachable: "unreachable",
  timeout: "timeout",
  "too-large": "too-large",
};

/** The reasons worth a retry, for guests (D39): the rest collapse to `unavailable`. */
const TRANSIENT: ReadonlySet<LiveReason> = new Set(["timeout", "unreachable"]);

export function guestReason(reason: LiveReason): GuestLiveReason {
  return TRANSIENT.has(reason) ? "retry" : "unavailable";
}

/**
 * What the upstream request may reach here: production's guard alone, or, for
 * Playwright, also the e2e stub's one origin (`liveLocalUpstream`).
 */
export function liveUpstreamDeps(env: LiveEnv = process.env): Partial<UpstreamDeps> {
  const localOrigin = liveLocalUpstream(env);
  return localOrigin ? { localOrigin } : {};
}

interface Target {
  workspaceId: string;
  projectId: string;
  source: { kind?: string; url?: string };
  liveOn: boolean;
  archived: boolean;
}

/** The project and its workspace's flag, in an open workspace, the project not trashed. */
const TARGET = `SELECT project.workspace_id AS "workspaceId", project.id AS "projectId",
    project.source, workspace.live_proxy_enabled AS "liveOn",
    project.archived_at IS NOT NULL AS archived
  FROM projects AS project JOIN workspaces AS workspace ON workspace.id = project.workspace_id
  WHERE project.deleted_at IS NULL AND ${openWorkspace("workspace")}`;

async function loadTarget(db: Queryable, mintFor: MintFor): Promise<Target | null> {
  const { rows } =
    mintFor.kind === "member"
      ? await db.query<Target>(`${TARGET} AND project.workspace_id = $1 AND project.id = $2`, [
          mintFor.workspaceId,
          mintFor.projectId,
        ])
      : await db.query<Target>(
          `${TARGET} AND EXISTS (SELECT 1 FROM squint_shares AS share WHERE share.id = $1
             AND share.workspace_id = project.workspace_id AND share.project_id = project.id)`,
          [mintFor.shareId],
        );
  return rows[0] ?? null;
}

/** The project's site as an http(s) URL; null for a page project or anything unreadable. */
function siteUrl(source: Target["source"]): URL | null {
  if (source.kind !== "url" || typeof source.url !== "string") return null;
  try {
    const url = new URL(source.url);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** The browser's own words for the site check, so the site answers it as it would the page. */
function probeHeaders(incoming: Headers): Record<string, string> {
  const headers: Record<string, string> = {
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  };
  for (const name of ["user-agent", "accept-language"]) {
    const value = incoming.get(name);
    if (value !== null) headers[name] = value;
  }
  return headers;
}

/**
 * Why the site can't show live, or null when it answered (any status but
 * 401). With site access, it goes along to the site's own origin only
 * (`fetchUpstream`'s `access`).
 */
async function probe(
  url: URL,
  incoming: Headers,
  deps: Partial<UpstreamDeps>,
  access: Readonly<Record<string, string>> | null,
): Promise<LiveReason | null> {
  const result = await fetchUpstream(
    {
      upstreamOrigin: url.origin,
      rawPath: `${url.pathname}${url.search}`,
      method: "GET",
      headers: probeHeaders(incoming),
      maxRedirects: MAX_REDIRECTS,
      access,
    },
    { limits: PROBE_LIMITS, ...deps },
  );
  if (result.kind === "failed") return PROBE_FAILURES[result.reason];
  if (result.kind === "left-site") return "left-site";
  result.discard();
  return result.status === 401 ? "protected" : null;
}

/** Where the frame opens: the ticket host, at the project's own path. */
function ticketSrc(domain: LiveDomain, label: string, url: URL): string {
  return `${ticketOrigin(label, domain)}${url.pathname}${url.search}${url.hash}`;
}

function holderOf(mintFor: MintFor): TicketHolder {
  return mintFor.kind === "member"
    ? { kind: "member", userId: mintFor.userId }
    : { kind: "guest", shareId: mintFor.shareId, folderLinkId: mintFor.folderLinkId };
}

export interface MintOptions {
  /** The mint request's headers: the site check speaks with its user agent and languages. */
  headers: Headers;
  now: number;
  env?: LiveEnv;
  /** Tests only: where the site check's connections go. */
  upstream?: Partial<UpstreamDeps>;
}

/**
 * A ticket for `mintFor`'s project, or why there's none. In order: the flag
 * (`off`), a live domain and a website project with a site (`unavailable`),
 * an address the proxy may reach (`private-host`), then the site check
 * (`probe`), with the project's site access when it applies
 * (`usableSiteAccess`). `app_origin` is `authOrigin()`'s, never the request's.
 */
export async function mintTicket(
  db: Queryable,
  mintFor: MintFor,
  { headers, now, env = process.env, upstream = {} }: MintOptions,
): Promise<MintResult> {
  const target = await loadTarget(db, mintFor);
  if (!target) return { kind: "not-found" };
  if (!target.liveOn) return { kind: "refused", reason: "off" };
  const domain = liveDomain(env);
  const url = siteUrl(target.source);
  if (!domain || !url || target.archived) return { kind: "refused", reason: "unavailable" };
  const deps = { ...liveUpstreamDeps(env), ...upstream };
  if (!parseUpstreamOrigin(url.origin, deps.localOrigin ?? null)) {
    return { kind: "refused", reason: "private-host" };
  }
  const access = await usableSiteAccess(
    db,
    { projectId: target.projectId, siteUrl: url.href, liveOn: target.liveOn },
    env,
  );
  const refused = await probe(url, headers, deps, access && siteAccessHeaders(access));
  if (refused) return { kind: "refused", reason: refused };
  const { label, expiresAt } = await insertTicket(db, {
    workspaceId: target.workspaceId,
    projectId: target.projectId,
    holder: holderOf(mintFor),
    upstreamOrigin: url.origin,
    appOrigin: authOrigin(env).origin,
    now,
  });
  return { kind: "minted", src: ticketSrc(domain, label, url), expiresAt };
}

export interface CheckOptions {
  /** The save's request headers: the check speaks with its user agent and languages, as the mint does. */
  headers: Headers;
  env?: LiveEnv;
  /** Tests only: where the check's connections go. */
  upstream?: Partial<UpstreamDeps>;
}

/**
 * The check after site access is saved (D36, W50): the mint's own site check
 * with the access as it now stands. `loads` when the site answers, `login`
 * when it still asks for one (401), `unknown` for anything else: it couldn't
 * be reached in time, it's on an address the proxy can't reach, or it sent
 * Squint elsewhere. Never throws.
 */
export async function checkSiteAccess(
  siteUrl: string,
  access: SiteAccess | null,
  { headers, env = process.env, upstream = {} }: CheckOptions,
): Promise<SiteAccessCheck> {
  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    return "unknown";
  }
  const deps = { ...liveUpstreamDeps(env), ...upstream };
  if (!parseUpstreamOrigin(url.origin, deps.localOrigin ?? null)) return "unknown";
  try {
    const reason = await probe(url, headers, deps, access && siteAccessHeaders(access));
    return reason === null ? "loads" : reason === "protected" ? "login" : "unknown";
  } catch {
    return "unknown";
  }
}
