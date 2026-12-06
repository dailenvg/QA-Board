import { prepareInvitees } from "@/lib/share/invite-addresses";
import { inviteEmailSender } from "@/lib/share/invite-email";
import { json } from "@/lib/share/http";
import { sendFolderInvites, type FolderInviteOutcome } from "@/lib/workspace/folder-invites";
import { notFound, param, readBody } from "@/lib/workspace/http";
import { idSchema, shareInvitesSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string; folderId: string };

/** How each refusal answers, as the project link's invites route answers it. */
function refused(outcome: Exclude<FolderInviteOutcome, { ok: true }>): Response {
  switch (outcome.reason) {
    case "not-found":
      return notFound();
    case "empty":
      return json({ error: outcome.reason }, 409);
    case "members-only":
      return json({ error: outcome.reason, addresses: outcome.addresses }, 403);
    case "rate-limited":
      return Response.json(
        { error: outcome.reason, retryAfterSeconds: outcome.retryAfterSeconds },
        {
          status: 429,
          headers: {
            "cache-control": "no-store",
            "retry-after": String(outcome.retryAfterSeconds),
          },
        },
      );
    case "email-off":
      return json({ error: outcome.reason }, 503);
    case "send-failed":
      return json({ error: outcome.reason }, 502);
  }
}

/**
 * `POST { addresses }`: emails the folder's guest link to up to 10 addresses (trimmed,
 * lowercased, deduped), one email each, from the workspace's sender, naming the folder and how
 * many projects are on its link (4b-4 PR 8). Answers `{ sent, invitedCount }`: how many went,
 * and how many different people this link's invitations have reached. 400 `invalid-addresses`
 * (with `addresses`) when any entry isn't an address; 404 for a folder without a link (revoked,
 * or never made), or not in this workspace; 409 `empty` while no project is on the link
 * (nothing claimed, recorded or sent); 403 `members-only` (with `addresses`) on a preview,
 * for anyone outside the workspace; 429 `rate-limited` with `Retry-After`, counted with the
 * project links' invitations (30 per workspace and 20 per member an hour); 503 `email-off` on a
 * deployment without Resend settings (nothing sent or counted); 502 `send-failed`. No project's
 * closure refuses it (D6). Keeps no list of who was invited: the audit log holds HMACs of the
 * addresses only.
 */
export const POST = withMember<Params>(
  async (request, { db, user, workspaceId, now }, params) => {
    const folderId = param(idSchema, params.folderId);
    if (!folderId) return notFound();
    const body = await readBody(request, shareInvitesSchema);
    if (!body.ok) return body.response;
    const { addresses, invalid } = prepareInvitees(body.value.addresses);
    if (invalid.length || addresses.length === 0) {
      return json({ error: "invalid-addresses", addresses: invalid }, 400);
    }
    const actor = { userId: user.id, workspaceId };
    const outcome = await sendFolderInvites(db, actor, folderId, addresses, now, {
      send: inviteEmailSender(),
    });
    return outcome.ok
      ? json({ sent: outcome.sent, invitedCount: outcome.invitedCount })
      : refused(outcome);
  },
  { permission: "links.manage" },
);
