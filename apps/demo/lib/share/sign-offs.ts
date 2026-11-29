import { audit } from "../account/audit";
import { enqueueSignOff } from "../notify/outbox";
import type { Queryable } from "./migrate";
import type { SignOff, SignOffInput, SignOffOutcome } from "./types";

/**
 * Client sign-offs in Postgres (059): the rows behind `ShareStore.signOff`,
 * and the open one of a link. A link's open sign-off is the row with its
 * `share_id` and no `reopened_at`; the partial unique index allows one.
 */

/** A `review_signoffs` row as these reads select it (`SIGN_OFF_FIELDS`). */
interface SignOffRow {
  id: string;
  signer_name: string;
  note: string | null;
  comment_count: number | string;
  open_count: number | string;
  signed_at: Date | string;
}

const SIGN_OFF_FIELDS = "id, signer_name, note, comment_count, open_count, signed_at";

export function toSignOff(row: SignOffRow): SignOff {
  return {
    id: row.id,
    name: row.signer_name,
    at: new Date(row.signed_at).getTime(),
    note: row.note,
    commentCount: Number(row.comment_count),
    openCount: Number(row.open_count),
  };
}

/** The link's open sign-off, or null while it has none. */
export async function openSignOff(db: Queryable, shareId: string): Promise<SignOff | null> {
  const { rows } = await db.query<SignOffRow>(
    `SELECT ${SIGN_OFF_FIELDS} FROM review_signoffs WHERE share_id = $1 AND reopened_at IS NULL`,
    [shareId],
  );
  return rows[0] ? toSignOff(rows[0]) : null;
}

/**
 * The sign-off, with the link's visible client comments counted in the same
 * statement: any status, and those still active as open. Pending comments
 * (a crop still uploading), the team's and replies don't count. Nothing when
 * the id is taken or the link already has an open sign-off.
 */
const INSERT_SIGN_OFF = `INSERT INTO review_signoffs
    (id, workspace_id, project_id, share_id, signer_name, note, comment_count, open_count, signed_at)
  SELECT $1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::text,
    count(*), count(*) FILTER (WHERE data->>'status' = 'active'), $7::timestamptz
  FROM squint_share_comments WHERE share_id = $4 AND origin = 'client' AND NOT pending
  ON CONFLICT DO NOTHING
  RETURNING ${SIGN_OFF_FIELDS}`;

const MISSING = { kind: "missing" } as const;

async function taken(tx: Queryable, shareId: string): Promise<SignOffOutcome> {
  return { kind: "taken", signOff: await openSignOff(tx, shareId) };
}

/**
 * `ShareStore.signOff` inside its transaction `tx`. Locks the project's row
 * (`FOR KEY SHARE`), then the share's (`FOR NO KEY UPDATE`): the order
 * attaching a share and purging a project take them in, so neither can wait
 * on the other in a circle. The share's lock is the one a guest's write
 * under `withReviewLock` (`FOR SHARE`) and a Pause, Extend or Reopen (`FOR
 * NO KEY UPDATE`) take, so a write either commits first, and is counted, or
 * waits and then reads this sign-off. The guests' posts never take the
 * share's advisory lock, and neither does this. With `notify`, the
 * sign-off's outbox row for client activity emails goes in this transaction.
 */
export async function signOffLink(
  tx: Queryable,
  shareId: string,
  input: SignOffInput,
  now: number,
  notify = false,
): Promise<SignOffOutcome> {
  const { rows: shares } = await tx.query<{
    workspace_id: string | null;
    project_id: string | null;
  }>("SELECT workspace_id, project_id FROM squint_shares WHERE id = $1", [shareId]);
  const workspaceId = shares[0]?.workspace_id;
  const projectId = shares[0]?.project_id;
  if (!workspaceId || !projectId) return MISSING;
  await tx.query("SELECT 1 FROM projects WHERE workspace_id = $1 AND id = $2 FOR KEY SHARE", [
    workspaceId,
    projectId,
  ]);
  const { rows: locked } = await tx.query(
    "SELECT 1 FROM squint_shares WHERE id = $1 FOR NO KEY UPDATE",
    [shareId],
  );
  if (locked.length === 0) return MISSING;
  const { rows: used } = await tx.query<SignOffRow & { share_id: string | null; open: boolean }>(
    `SELECT ${SIGN_OFF_FIELDS}, share_id, reopened_at IS NULL AS open
     FROM review_signoffs WHERE id = $1`,
    [input.id],
  );
  const reused = used[0];
  if (reused) {
    // A retry of the same press: only this link's sign-off, while it's still open (D38).
    const same = reused.share_id === shareId && reused.open;
    return same ? { kind: "same", signOff: toSignOff(reused) } : taken(tx, shareId);
  }
  const { rows: added } = await tx.query<SignOffRow>(INSERT_SIGN_OFF, [
    input.id,
    workspaceId,
    projectId,
    shareId,
    input.name,
    input.note,
    new Date(now),
  ]);
  if (!added[0]) return taken(tx, shareId);
  await audit(
    tx,
    {
      actorUserId: null,
      workspaceId,
      action: "share.signed_off",
      target: { type: "project", id: projectId },
      fields: ["signOff"],
    },
    now,
  );
  const item = { workspaceId, projectId, shareId, signOffId: input.id };
  await enqueueSignOff(tx, item, notify);
  return { kind: "added", signOff: toSignOff(added[0]) };
}
