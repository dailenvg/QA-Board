import { createHash, randomBytes } from "node:crypto";
import { openWorkspace } from "../auth/memberships";
import { entryJoins } from "../share/folder-entries";
import type { Queryable } from "../share/migrate";
import { SHARE_ANSWERS } from "../share/share-sql";

/**
 * Live websites' tickets (§4.2, D4, 070): the throwaway host a viewing session
 * is served on, `t<label>.<live domain>`. Holding the host is the capability,
 * so only the label's SHA-256 is stored, and the ticket is checked again on
 * every proxied request, at most 30 seconds stale. It ends when its 8 hours
 * are up, live websites are turned off for the workspace, the workspace closes
 * (archived, suspended or being deleted), the project is trashed or archived
 * or its site changes, the member is gone, or the link (or the folder link it
 * was opened through) stops answering or gets a password after the ticket was
 * made.
 */

/** How long a ticket lasts (D4). */
export const TICKET_TTL_MS = 8 * 60 * 60 * 1000;
/** How long a ticket's check is trusted before the database is asked again (D4, D43). */
export const TICKET_RECHECK_MS = 30_000;
/** How long an ended ticket is kept, so its host still answers with the expired page (U15). */
export const ENDED_TICKET_GRACE_MS = 24 * 60 * 60 * 1000;
/** Most tickets one server instance keeps checked; the oldest go first. */
const MAX_CACHED = 1000;

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** 128 random bits as `t` and 26 lower-case base32 characters (a DNS label, `isTicketLabel`). */
export function newTicketLabel(): string {
  const bytes = randomBytes(16);
  let bits = 0;
  let value = 0;
  let label = "t";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      label += BASE32.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  return label + BASE32.charAt((value << (5 - bits)) & 31);
}

/** What the database keeps of a label (hex SHA-256). */
export function ticketHash(label: string): string {
  return createHash("sha256").update(label, "utf8").digest("hex");
}

/** Who a ticket is for: a member, or a guest of the project's review link. */
export type TicketHolder =
  | { kind: "member"; userId: string }
  | { kind: "guest"; shareId: string; folderLinkId: string | null };

export interface NewTicket {
  workspaceId: string;
  projectId: string;
  holder: TicketHolder;
  /** The project's site, as `URL.origin` writes it. */
  upstreamOrigin: string;
  /** `authOrigin()`'s origin, never a request's. */
  appOrigin: string;
  now: number;
}

/** Stores a new ticket; its label (the only time it exists outside the browser) and its end. */
export async function insertTicket(
  db: Queryable,
  ticket: NewTicket,
): Promise<{ label: string; expiresAt: number }> {
  const label = newTicketLabel();
  const expiresAt = ticket.now + TICKET_TTL_MS;
  const { holder } = ticket;
  await db.query(
    `INSERT INTO live_tickets (label_hash, project_id, workspace_id, user_id, share_id,
       folder_link_id, upstream_origin, app_origin, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      ticketHash(label),
      ticket.projectId,
      ticket.workspaceId,
      holder.kind === "member" ? holder.userId : null,
      holder.kind === "guest" ? holder.shareId : null,
      holder.kind === "guest" ? holder.folderLinkId : null,
      ticket.upstreamOrigin,
      ticket.appOrigin,
      new Date(ticket.now),
      new Date(expiresAt),
    ],
  );
  return { label, expiresAt };
}

/** What the proxy needs of a ticket. */
export interface LiveTicket {
  workspaceId: string;
  projectId: string;
  /** A guest's ticket: what its pages tell the app is collapsed (D41). */
  guest: boolean;
  upstreamOrigin: string;
  appOrigin: string;
  expiresAt: number;
}

/**
 * A ticket that still opens its site (`valid`), or one that no longer does,
 * expired or revoked (`ended`: its host answers with the expired page, and the
 * app mints again, D27). Null for a label no ticket has.
 */
export type TicketState = { kind: "valid" | "ended"; ticket: LiveTicket } | null;

/** The member is still the workspace's, with an account that isn't deleted. */
const MEMBER_HOLDS = `ticket.user_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM memberships AS m JOIN users AS u ON u.id = m.user_id
  WHERE m.user_id = ticket.user_id AND m.workspace_id = ticket.workspace_id
    AND u.deleted_at IS NULL
)`;

/**
 * The review link still answers guests as the project's link (not revoked,
 * replaced or expired, its project and workspace open: `SHARE_ANSWERS`) with
 * no password set since the ticket was made; and the folder link it was
 * opened through, if any, still lists the project (`entryJoins`), with no
 * password set since either.
 */
const GUEST_HOLDS = `ticket.share_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM squint_shares
  JOIN project_share_links AS share_link ON share_link.share_id = squint_shares.id
  WHERE squint_shares.id = ticket.share_id
    AND squint_shares.workspace_id = ticket.workspace_id
    AND squint_shares.project_id = ticket.project_id
    AND (squint_shares.expires_at IS NULL OR squint_shares.expires_at > $2)
    AND (squint_shares.password_set_at IS NULL OR squint_shares.password_set_at <= ticket.created_at)
    AND ${SHARE_ANSWERS}
) AND (ticket.folder_link_id IS NULL OR EXISTS (
  SELECT 1 FROM folder_share_links AS link ${entryJoins("link")}
  WHERE link.id = ticket.folder_link_id AND entry.share_id = ticket.share_id
    AND (link.password_set_at IS NULL OR link.password_set_at <= ticket.created_at)
    AND ${SHARE_ANSWERS}
))`;

const READ_TICKET = `SELECT ticket.workspace_id, ticket.project_id, ticket.share_id,
    ticket.upstream_origin, ticket.app_origin, ticket.expires_at,
    project.source->>'url' AS project_url,
    (workspace.live_proxy_enabled AND ${openWorkspace("workspace")}
      AND project.deleted_at IS NULL AND project.archived_at IS NULL
      AND ((${MEMBER_HOLDS}) OR (${GUEST_HOLDS}))) AS holds
  FROM live_tickets AS ticket
  JOIN workspaces AS workspace ON workspace.id = ticket.workspace_id
  JOIN projects AS project
    ON project.workspace_id = ticket.workspace_id AND project.id = ticket.project_id
  WHERE ticket.label_hash = $1`;

interface TicketRow {
  workspace_id: string;
  project_id: string;
  share_id: string | null;
  upstream_origin: string;
  app_origin: string;
  expires_at: Date | string;
  project_url: string | null;
  holds: boolean;
}

/** Whether the project's site is still the one the ticket was made for. */
function sameSite(projectUrl: string | null, upstreamOrigin: string): boolean {
  try {
    return projectUrl !== null && new URL(projectUrl).origin === upstreamOrigin;
  } catch {
    return false;
  }
}

function toTicket(row: TicketRow): LiveTicket {
  return {
    workspaceId: row.workspace_id,
    projectId: row.project_id,
    guest: row.share_id !== null,
    upstreamOrigin: row.upstream_origin,
    appOrigin: row.app_origin,
    expiresAt: new Date(row.expires_at).getTime(),
  };
}

/** Tickets checked recently on this instance, by label hash, with when they were. */
const checked = new Map<string, { ticket: LiveTicket; at: number }>();

function remember(hash: string, ticket: LiveTicket, now: number): void {
  checked.delete(hash);
  checked.set(hash, { ticket, at: now });
  if (checked.size > MAX_CACHED) {
    const oldest = checked.keys().next().value;
    if (oldest !== undefined) checked.delete(oldest);
  }
}

/** Forgets every check (tests, and nothing else). */
export function forgetCheckedTickets(): void {
  checked.clear();
}

function stateAt(ticket: LiveTicket, now: number): TicketState {
  return { kind: now < ticket.expiresAt ? "valid" : "ended", ticket };
}

/**
 * The ticket whose label hashes to `hash`, checked at `now` (`TicketState`).
 * A valid one is trusted for `TICKET_RECHECK_MS` on this instance; its expiry
 * is checked on every call all the same.
 */
export async function resolveTicket(
  db: Queryable,
  hash: string,
  now: number,
): Promise<TicketState> {
  const recent = checked.get(hash);
  if (recent && now - recent.at < TICKET_RECHECK_MS) return stateAt(recent.ticket, now);
  const { rows } = await db.query<TicketRow>(READ_TICKET, [hash, now]);
  const row = rows[0];
  if (!row) {
    checked.delete(hash);
    return null;
  }
  const ticket = toTicket(row);
  if (row.holds && sameSite(row.project_url, row.upstream_origin)) {
    remember(hash, ticket, now);
    return stateAt(ticket, now);
  }
  checked.delete(hash);
  return { kind: "ended", ticket };
}

/** Deletes tickets that ended more than `ENDED_TICKET_GRACE_MS` ago; how many. */
export async function purgeEndedTickets(db: Queryable, now: number): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    `WITH gone AS (DELETE FROM live_tickets WHERE expires_at < $1 RETURNING 1)
     SELECT count(*)::int AS count FROM gone`,
    [new Date(now - ENDED_TICKET_GRACE_MS)],
  );
  return rows[0]?.count ?? 0;
}
