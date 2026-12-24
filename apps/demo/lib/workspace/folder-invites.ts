import { audit } from "../account/audit";
import type { Database } from "../db/database";
import { entryCount } from "../share/folder-entries";
import type { FolderInviteDetails } from "../share/invite-copy";
import type { Queryable } from "../share/migrate";
import { folderLinkSecretContext } from "./folder-links";
import { authSecretKey, openSecret } from "./sealed-secrets";
import {
  deliverInvites,
  type DeliveryRefusal,
  type InviteDeps,
  type InviteWorkspace,
} from "./share-invites";

/**
 * Emailing a folder link's invitation (4b-4 PR 8, D10) from Share folder: the project link's
 * steps (`deliverInvites`: members only on a preview, the same rate limits, one email each), with
 * the folder's words, and no invitee list either. The audit log records each send with keyed
 * HMACs of its addresses, and the link's `invited_count` (065) is recounted from there.
 */

interface FolderTargetRow extends InviteWorkspace {
  link_id: string;
  token_sealed: string;
  client_name: string | null;
  password_set_at: Date | null;
  folder_name: string;
  /** The projects on the link now, by the entry rule: what its guests see, not the folder's. */
  entries: number | string;
}

/** The folder's guest link, as an invitation needs it; null without one. */
async function folderInviteTarget(db: Queryable, workspaceId: string, folderId: string) {
  const { rows } = await db.query<FolderTargetRow>(
    `SELECT link.id AS link_id, link.token_sealed, link.client_name, link.password_set_at,
       folder.name AS folder_name, ${entryCount("link.id")} AS entries,
       workspace.name AS company, workspace.from_email_name, workspace.brand_color,
       logo.key AS logo_key
     FROM folder_share_links AS link
     JOIN folders AS folder ON folder.workspace_id = link.workspace_id AND folder.id = link.folder_id
     JOIN workspaces AS workspace ON workspace.id = link.workspace_id
     LEFT JOIN workspace_blobs AS logo
       ON logo.workspace_id = workspace.id AND logo.key = workspace.logo_blob_key
       AND logo.project_id IS NULL
     WHERE link.workspace_id = $1 AND link.folder_id = $2`,
    [workspaceId, folderId],
  );
  return rows[0] ?? null;
}

/**
 * Records a send (the audit entry, targeting the folder, addresses as HMACs only) and recounts
 * how many different people this link's invitations have reached: a new link starts again at 0.
 * Answers the count, 0 when the link was revoked meanwhile. Locks: the audit insert, then the
 * link's row (an UPDATE, FOR NO KEY UPDATE, so an Add or Remove holding it FOR KEY SHARE never
 * waits on it, nor it on them).
 */
async function recordFolderInvites(
  db: Database,
  actor: { userId: string; workspaceId: string },
  target: { folderId: string; linkId: string },
  recipients: readonly string[],
  now: number,
): Promise<number> {
  return db.transaction(async (tx) => {
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId: actor.workspaceId,
        action: "folder_share.invites_sent",
        target: { type: "folder", id: target.folderId },
        fields: ["invites"],
        meta: { linkId: target.linkId, recipients },
      },
      now,
    );
    const { rows } = await tx.query<{ invited_count: number }>(
      `UPDATE folder_share_links SET invited_count = (
         SELECT count(DISTINCT recipient)::int
         FROM audit_log, jsonb_array_elements_text(audit_log.meta->'recipients') AS recipient
         WHERE audit_log.workspace_id = $1 AND audit_log.action = 'folder_share.invites_sent'
           AND audit_log.meta->>'linkId' = $2
       )
       WHERE workspace_id = $1 AND id = $2 RETURNING invited_count`,
      [actor.workspaceId, target.linkId],
    );
    return Number(rows[0]?.invited_count ?? 0);
  });
}

export type FolderInviteOutcome =
  | { ok: true; sent: number; invitedCount: number }
  | { ok: false; reason: "not-found" | "empty" }
  | DeliveryRefusal;

/**
 * Emails the folder's guest link to `addresses` (already normalized, valid and deduped): the
 * link must exist (`not-found`, as a project's without a link) and have a project on it
 * (`empty`, before anything is claimed, keyed, recorded or sent); then `deliverInvites`, and
 * finally the record. No project's closure, pause or sign-off refuses it, since the folder has
 * no window of its own (D6): the dialog only notes when no project on it takes comments. Never
 * the password, only whether the folder link has one.
 */
export async function sendFolderInvites(
  db: Database,
  actor: { userId: string; workspaceId: string },
  folderId: string,
  addresses: readonly string[],
  now: number,
  deps: InviteDeps,
): Promise<FolderInviteOutcome> {
  const { workspaceId } = actor;
  const target = await folderInviteTarget(db, workspaceId, folderId);
  if (!target) return { ok: false, reason: "not-found" };
  if (Number(target.entries) === 0) return { ok: false, reason: "empty" };
  const delivered = await deliverInvites(
    db,
    actor,
    addresses,
    now,
    {
      workspace: target,
      openToken: (secret) =>
        openSecret(
          target.token_sealed,
          folderLinkSecretContext(workspaceId, folderId),
          authSecretKey(secret),
        ),
      details: (link): FolderInviteDetails => ({
        company: target.company,
        folder: target.folder_name,
        projects: Number(target.entries),
        client: target.client_name,
        link,
        hasPassword: target.password_set_at !== null,
      }),
    },
    deps,
  );
  if (!delivered.ok) return delivered;
  const linkTarget = { folderId, linkId: target.link_id };
  const invitedCount = await recordFolderInvites(db, actor, linkTarget, delivered.recipients, now);
  return { ok: true, sent: addresses.length, invitedCount };
}
