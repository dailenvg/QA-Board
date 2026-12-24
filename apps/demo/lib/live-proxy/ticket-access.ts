import type { LiveEnv } from "../live/live-config";
import type { Queryable } from "../share/migrate";
import { usableSiteAccess } from "../workspace/site-access";
import { siteAccessHeaders } from "./site-access-headers";
import { TICKET_RECHECK_MS, type LiveTicket } from "./tickets";

/**
 * The site access a valid ticket's requests carry upstream (D36, D37), read
 * at most once per `TICKET_RECHECK_MS` per ticket on this instance, as the
 * ticket itself is. A save makes the viewer mint a new ticket, so it applies
 * at once there, and the instance that saved it forgets the project's
 * (`forgetTicketAccess`); other instances' open sessions pick it up within
 * the recheck. Kept in this instance's memory only, by label hash, and never
 * logged.
 */

/** Most tickets one server instance keeps the access of; the oldest go first. */
const MAX_CACHED = 1000;

interface Cached {
  projectId: string;
  headers: Record<string, string> | null;
  at: number;
}

const cached = new Map<string, Cached>();

function remember(hash: string, entry: Cached): void {
  cached.delete(hash);
  cached.set(hash, entry);
  if (cached.size > MAX_CACHED) {
    const oldest = cached.keys().next().value;
    if (oldest !== undefined) cached.delete(oldest);
  }
}

/**
 * Forgets what this instance keeps of a project's tickets' access, after its
 * site access was saved or removed here, so the next request reads it again.
 * Without a project, every ticket's (tests).
 */
export function forgetTicketAccess(projectId?: string): void {
  if (projectId === undefined) {
    cached.clear();
    return;
  }
  for (const [hash, entry] of cached) if (entry.projectId === projectId) cached.delete(hash);
}

/**
 * The headers site access adds for a valid ticket's requests, or null for
 * none. Only for its project's own https origin (`usableSiteAccess`); the
 * ticket being valid already means live websites are on for the workspace.
 */
export async function ticketAccess(
  db: Queryable,
  hash: string,
  ticket: LiveTicket,
  now: number,
  env: LiveEnv = process.env,
): Promise<Record<string, string> | null> {
  const recent = cached.get(hash);
  if (recent && now - recent.at < TICKET_RECHECK_MS) return recent.headers;
  const access = await usableSiteAccess(
    db,
    { projectId: ticket.projectId, siteUrl: ticket.upstreamOrigin, liveOn: true },
    env,
  );
  const headers = access && siteAccessHeaders(access);
  remember(hash, { projectId: ticket.projectId, headers, at: now });
  return headers;
}
