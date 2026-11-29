import type { Database } from "../db/database";
import type { Queryable } from "../share/migrate";
import { saveGuestActivity } from "./settings";
import { verifyUnsubscribeToken, type UnsubscribeTarget } from "./unsubscribe-token";

/**
 * Unsubscribing from an email's link (D32): no session, the signed token is
 * the proof. A valid token whose workspace still exists works the same
 * whether or not its membership does (it ends with nothing queued for them
 * either way), so the link never tells anyone who is still a member. A token
 * whose workspace is gone is treated as a link that doesn't work: there's
 * nothing left to name or to stop.
 */

/** What a link's page names: the workspace whose emails stop. */
export interface UnsubscribeLink {
  workspaceName: string;
}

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
  return name === null ? null : { workspaceName: name };
}

/**
 * Turns `token`'s client activity emails Off, in one transaction with taking
 * the person out of the workspace's untried sends (D44). Idempotent: a second
 * press changes nothing and answers the same. Null for a link that doesn't work.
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
    await saveGuestActivity(tx, target, "off");
    return { workspaceName: name };
  });
}
