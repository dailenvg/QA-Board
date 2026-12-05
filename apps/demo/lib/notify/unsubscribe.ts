import type { Database } from "../db/database";
import type { Queryable } from "../share/migrate";
import { saveGuestActivity, saveTeamActivity, type MemberRef } from "./settings";
import {
  verifyUnsubscribeToken,
  type UnsubscribeKind,
  type UnsubscribeTarget,
} from "./unsubscribe-token";

/**
 * Unsubscribing from an email's link (D32): no session, the signed token is
 * the proof. A valid token whose workspace still exists works the same
 * whether or not its membership does (it ends with nothing queued for them
 * either way), so the link never tells anyone who is still a member. A token
 * whose workspace is gone is treated as a link that doesn't work: there's
 * nothing left to name or to stop. Each kind of email has its own token
 * (D35): one turns off only its own setting, and prunes only its own sends.
 */

/** What a link's page names: the workspace whose emails stop, and which emails. */
export interface UnsubscribeLink {
  workspaceName: string;
  kind: UnsubscribeKind;
}

/** Turns one setting Off, in the caller's transaction, by the token's kind. */
const TURN_OFF: Readonly<
  Record<UnsubscribeKind, (tx: Queryable, member: MemberRef) => Promise<boolean>>
> = {
  guest_activity: (tx, member) => saveGuestActivity(tx, member, "off"),
  team_activity: (tx, member) => saveTeamActivity(tx, member, "off"),
};

async function workspaceName(db: Queryable, target: UnsubscribeTarget): Promise<string | null> {
  const { rows } = await db.query<{ name: string }>("SELECT name FROM workspaces WHERE id = $1", [
    target.workspaceId,
  ]);
  return rows[0]?.name ?? null;
}

/** What `token`'s page shows, or null for a link that doesn't work. Reads only. */
export async function readUnsubscribeLink(
  db: Queryable,
  token: string,
  secret: string | undefined = process.env.AUTH_SECRET,
): Promise<UnsubscribeLink | null> {
  const target = verifyUnsubscribeToken(token, secret);
  if (!target) return null;
  const name = await workspaceName(db, target);
  return name === null ? null : { workspaceName: name, kind: target.kind };
}

/**
 * Turns `token`'s emails Off (its kind's setting only), in one transaction
 * with taking the person out of the workspace's untried sends of that kind
 * (D44, B2). Idempotent: a second press changes nothing and answers the
 * same. Null for a link that doesn't work.
 */
export async function unsubscribe(
  db: Database,
  token: string,
  secret: string | undefined = process.env.AUTH_SECRET,
): Promise<UnsubscribeLink | null> {
  const target = verifyUnsubscribeToken(token, secret);
  if (!target) return null;
  return db.transaction(async (tx) => {
    const name = await workspaceName(tx, target);
    if (name === null) return null;
    const member = { userId: target.userId, workspaceId: target.workspaceId };
    await TURN_OFF[target.kind](tx, member);
    return { workspaceName: name, kind: target.kind };
  });
}
