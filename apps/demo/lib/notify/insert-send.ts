import { randomUUID } from "node:crypto";
import type { Queryable } from "../share/migrate";
import { NEXT_UTC_MIDNIGHT } from "./daily-cap";
import type { FrozenEmail } from "./flush";
import type { NotifyKind } from "./send-kinds";

/** A send about to be frozen: a project's batch, one member's daily digest, or their team email. */
export interface NewSend {
  kind: NotifyKind;
  workspaceId: string;
  /** A batch's project; null for a digest or a team email, which cover the workspace. */
  projectId: string | null;
  /** Each rendered for its recipient (`recipientEmail`). */
  emails: readonly FrozenEmail[];
}

/**
 * Inserts `send` frozen under a new id (its idempotency key): `pending`, or
 * `held` until the next 00:00 UTC when the caller found it would pass the
 * daily cap (logged), never dropped. Answers its id.
 */
export async function insertSend(tx: Queryable, send: NewSend, held: boolean): Promise<string> {
  const id = randomUUID();
  if (held) console.warn("squint notify: send held until 00:00 UTC (daily cap)");
  await tx.query(
    `INSERT INTO notify_sends
       (id, kind, workspace_id, project_id, emails, email_count, state, next_attempt_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7,
       CASE WHEN $7 = 'held' THEN ${NEXT_UTC_MIDNIGHT} ELSE now() END)`,
    [
      id,
      send.kind,
      send.workspaceId,
      send.projectId,
      JSON.stringify(send.emails),
      send.emails.length,
      held ? "held" : "pending",
    ],
  );
  return id;
}
