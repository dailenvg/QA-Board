import { createHmac } from "node:crypto";
import { audit } from "../account/audit";
import { authOrigin } from "../auth/auth-url";
import { describeError } from "../auth/http";
import type { Database } from "../db/database";
import { workspaceFromHeader } from "../email/from-header";
import { emailConfigured, type EmailEnv } from "../email/resend";
import { brandColor, brandIconPath, toClientBrand } from "../share/brand";
import type { AnyInviteDetails, InviteDetails } from "../share/invite-copy";
import type { InviteBrand, SendInvites } from "../share/invite-email";
import { claimInviteSends } from "../share/invite-limits";
import type { Queryable } from "../share/migrate";
import { closure } from "../share/review-state";
import { effectiveDeadline } from "../share/review-window";
import { serverKey } from "../share/server-key";
import { authSecretKey, openSecret } from "./sealed-secrets";
import { linkSecretContext } from "./share-links";

/**
 * Emailing a review link's invitation from the Share window. No invitee list
 * is kept: the audit log records each send with keyed HMACs of its addresses,
 * and the link's `invited_count` (038) is recounted from there, so the window
 * can say "Sent to N people" without Squint holding an address.
 */

const INVITEE_INFO = "squint/share-invitee/v1";

/** How an invitee is recorded: an HMAC keyed from `AUTH_SECRET`; throws without it (fails closed). */
export function inviteeKey(address: string, secret: string | undefined = process.env.AUTH_SECRET) {
  return createHmac("sha256", serverKey(INVITEE_INFO, secret))
    .update(address, "utf8")
    .digest("hex");
}

/**
 * A deployment (Vercel) that can't email: invites answer `email-off` there
 * rather than say they went. Local development and tests skip the email and
 * go on, as every Squint email does without Resend settings.
 */
export function emailOff(env: EmailEnv = process.env): boolean {
  return Boolean(env.VERCEL) && !emailConfigured(env);
}

/** On a Vercel preview, invitations only go to the workspace's own members. */
export function membersOnly(env: EmailEnv = process.env): boolean {
  return env.VERCEL_ENV === "preview" || env.NEXT_PUBLIC_VERCEL_ENV === "preview";
}

/** What an invitation needs of the workspace sending it: its name, sender name and look. */
export interface InviteWorkspace {
  company: string;
  from_email_name: string | null;
  brand_color: string | null;
  logo_key: string | null;
}

interface TargetRow extends InviteWorkspace {
  share_id: string;
  token_sealed: string;
  created_at: string | number;
  review_window_hours: number | null;
  review_ends_at: string | number | null;
  comments_paused_at: string | number | null;
  /** Whether a client has finished the review and nobody has reopened it (059). */
  signed_off: boolean;
  password_set_at: Date | null;
  client_name: string | null;
  project_name: string;
  archived_at: Date | null;
}

/** A live project's link, as an invitation needs it; null without one. */
async function inviteTarget(db: Queryable, workspaceId: string, projectId: string) {
  const { rows } = await db.query<TargetRow>(
    `SELECT link.share_id, link.token_sealed, share.created_at, share.review_window_hours,
       share.review_ends_at, share.comments_paused_at, share.password_set_at, share.client_name, share.project->>'name' AS project_name,
       EXISTS (SELECT 1 FROM review_signoffs AS signoff
               WHERE signoff.share_id = share.id AND signoff.reopened_at IS NULL) AS signed_off,
       project.archived_at, workspace.name AS company, workspace.from_email_name,
       workspace.brand_color, logo.key AS logo_key
     FROM project_share_links AS link
     JOIN projects AS project
       ON project.workspace_id = link.workspace_id AND project.id = link.project_id
     JOIN squint_shares AS share ON share.id = link.share_id
     JOIN workspaces AS workspace ON workspace.id = link.workspace_id
     LEFT JOIN workspace_blobs AS logo
       ON logo.workspace_id = workspace.id AND logo.key = workspace.logo_blob_key
       AND logo.project_id IS NULL
     WHERE link.workspace_id = $1 AND link.project_id = $2 AND project.deleted_at IS NULL`,
    [workspaceId, projectId],
  );
  return rows[0] ?? null;
}

/** Which of `addresses` (normalized) aren't the sign-in email of a member of the workspace. */
export async function nonMembers(
  db: Queryable,
  workspaceId: string,
  addresses: readonly string[],
): Promise<string[]> {
  const { rows } = await db.query<{ email: string }>(
    `SELECT lower(users.email) AS email FROM memberships
     JOIN users ON users.id = memberships.user_id
     WHERE memberships.workspace_id = $1 AND lower(users.email) = ANY($2::text[])`,
    [workspaceId, [...addresses]],
  );
  const members = new Set(rows.map((row) => row.email));
  return addresses.filter((address) => !members.has(address));
}

/**
 * Records a send (the audit entry, addresses as HMACs only) and recounts how
 * many different people the link's invitations have reached. Answers the count.
 */
async function recordInvites(
  db: Database,
  actor: { userId: string; workspaceId: string },
  target: { projectId: string; shareId: string },
  recipients: readonly string[],
  now: number,
): Promise<number> {
  return db.transaction(async (tx) => {
    await audit(
      tx,
      {
        actorUserId: actor.userId,
        workspaceId: actor.workspaceId,
        action: "share.invites_sent",
        target: { type: "project", id: target.projectId },
        fields: ["invites"],
        meta: { shareId: target.shareId, recipients },
      },
      now,
    );
    const { rows } = await tx.query<{ invited_count: number }>(
      `UPDATE squint_shares SET invited_count = (
         SELECT count(DISTINCT recipient)::int
         FROM audit_log, jsonb_array_elements_text(audit_log.meta->'recipients') AS recipient
         WHERE audit_log.workspace_id = $1 AND audit_log.action = 'share.invites_sent'
           AND audit_log.meta->>'shareId' = $2
       )
       WHERE id = $2 RETURNING invited_count`,
      [actor.workspaceId, target.shareId],
    );
    return Number(rows[0]?.invited_count ?? 0);
  });
}

/** Why an invitation didn't go, after its link's own checks. */
export type DeliveryRefusal =
  | { ok: false; reason: "email-off" | "send-failed" }
  | { ok: false; reason: "members-only"; addresses: string[] }
  | { ok: false; reason: "rate-limited"; retryAfterSeconds: number };

export type InviteOutcome =
  | { ok: true; sent: number; invitedCount: number }
  | {
      ok: false;
      reason: "not-found" | "link-closed" | "review-closed" | "comments-paused" | "signed-off";
    }
  | DeliveryRefusal;

export interface InviteDeps {
  send: SendInvites;
  env?: EmailEnv;
  secret?: string;
}

/** One invitation, once its link has passed its own checks: who sends it, and its words. */
export interface InviteLetter {
  workspace: InviteWorkspace;
  /** Opens the link's sealed token; throws without `AUTH_SECRET` (fails closed). */
  openToken: (secret: string | undefined) => string;
  /** The invitation's words, for the guest link `link`. */
  details: (link: string) => AnyInviteDetails;
}

/**
 * The steps every invitation takes once its link has passed its own checks, project or folder
 * link alike, in order: `email-off` on a deployment that can't email; on a preview, every
 * address must be a member's (`members-only`, listing the others); then the addresses' HMACs
 * and the link's token (no `AUTH_SECRET`: it throws, nothing sent), the rate limits shared by
 * every invitation (`rate-limited`, `invite-limits.ts`), and the send itself (`send-failed`:
 * Resend refused, logged without addresses). Answers the recipients' HMACs, for the record.
 */
export async function deliverInvites(
  db: Database,
  actor: { userId: string; workspaceId: string },
  addresses: readonly string[],
  now: number,
  letter: InviteLetter,
  { send, env = process.env, secret = env.AUTH_SECRET }: InviteDeps,
): Promise<{ ok: true; recipients: string[] } | DeliveryRefusal> {
  if (emailOff(env)) return { ok: false, reason: "email-off" };
  if (membersOnly(env)) {
    const outside = await nonMembers(db, actor.workspaceId, addresses);
    if (outside.length) return { ok: false, reason: "members-only", addresses: outside };
  }
  const recipients = addresses.map((address) => inviteeKey(address, secret));
  const token = letter.openToken(secret);
  const claim = await claimInviteSends(db, actor, addresses.length, now);
  if (!claim.ok)
    return { ok: false, reason: "rate-limited", retryAfterSeconds: claim.retryAfterSeconds };
  const { workspace } = letter;
  const details = letter.details(new URL(`/s/${token}`, authOrigin(env)).toString());
  // The email's icon is the link's own (`/api/s/<token>/brand/icon`), as previews show it.
  const color = brandColor(workspace.brand_color);
  const shown = toClientBrand({
    custom: true,
    name: workspace.company,
    color,
    logoKey: workspace.logo_key,
  });
  const brand: InviteBrand = {
    iconUrl: new URL(brandIconPath(token, shown), authOrigin(env)).toString(),
    color,
  };
  const from = workspaceFromHeader(
    { fromEmailName: workspace.from_email_name, workspaceName: workspace.company },
    env.EMAIL_FROM,
  );
  try {
    await send({ to: addresses, from, details, brand });
  } catch (error) {
    console.error(`squint share: invites not sent (${describeError(error)})`);
    return { ok: false, reason: "send-failed" };
  }
  return { ok: true, recipients };
}

/**
 * Emails the invitation of a live project's review link to `addresses`
 * (already normalized, valid and deduped). In order: the link must exist
 * (`not-found`), open (`link-closed`: its project archived) and take comments
 * (`closure`: `review-closed` once its window, Extend included, is over,
 * `comments-paused` while the team has paused them, and `signed-off` once a
 * client has finished the review); then `deliverInvites`, and finally the
 * record. Never the password, only whether there is one.
 */
export async function sendInvites(
  db: Database,
  actor: { userId: string; workspaceId: string },
  projectId: string,
  addresses: readonly string[],
  now: number,
  deps: InviteDeps,
): Promise<InviteOutcome> {
  const { workspaceId } = actor;
  const target = await inviteTarget(db, workspaceId, projectId);
  if (!target) return { ok: false, reason: "not-found" };
  if (target.archived_at !== null) return { ok: false, reason: "link-closed" };
  const reviewEndsAt = effectiveDeadline(
    Number(target.created_at),
    target.review_window_hours,
    target.review_ends_at === null ? null : Number(target.review_ends_at),
  );
  const commentsPaused = target.comments_paused_at !== null;
  const state = closure({ reviewEndsAt, commentsPaused, signedOff: target.signed_off }, now);
  if (state === "closed") return { ok: false, reason: "review-closed" };
  if (state === "comments-paused") return { ok: false, reason: "comments-paused" };
  if (state === "signed-off") return { ok: false, reason: "signed-off" };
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
          linkSecretContext(workspaceId, projectId, "token"),
          authSecretKey(secret),
        ),
      details: (link): InviteDetails => ({
        company: target.company,
        project: target.project_name,
        client: target.client_name,
        link,
        reviewEndsAt,
        hasPassword: target.password_set_at !== null,
      }),
    },
    deps,
  );
  if (!delivered.ok) return delivered;
  const shareTarget = { projectId, shareId: target.share_id };
  const invitedCount = await recordInvites(db, actor, shareTarget, delivered.recipients, now);
  return { ok: true, sent: addresses.length, invitedCount };
}
