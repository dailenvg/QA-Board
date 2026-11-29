import { after } from "next/server";
import { describeError } from "../auth/http";
import { database } from "../db/database";
import type { EmailEnv } from "../email/resend";
import { deliver } from "./deliver";
import { flushProject } from "./flush";
import { notifyDeps, type NotifyDeps } from "./notify-deps";
import { notifyEnabled } from "./notify-enabled";

/**
 * The first email of a burst, sent after a guest's comment, reply or
 * sign-off has answered (`after`): its outbox row committed with the post,
 * so a flush lost here (a frozen or killed function) only waits for the
 * notify cron.
 */

/** Flushes the share's project and delivers what that froze; failures are logged by kind. */
export async function flushShare(shareId: string, deps: NotifyDeps): Promise<void> {
  try {
    const pending = database();
    if (!pending) return;
    const db = await pending;
    const { rows } = await db.query<{ workspace_id: string; project_id: string }>(
      `SELECT workspace_id, project_id FROM squint_shares
       WHERE id = $1 AND workspace_id IS NOT NULL AND project_id IS NOT NULL`,
      [shareId],
    );
    const linked = rows[0];
    if (!linked) return;
    const sends = await flushProject(db, linked.workspace_id, linked.project_id, deps);
    for (const id of sends) await deliver(db, id, deps);
  } catch (error) {
    console.error(
      `squint notify: the flush after a client's post failed (${describeError(error)})`,
    );
  }
}

/**
 * After a guest's write to share `shareId` succeeds: flushes its project
 * once the response is out. Nothing at all, not even a query, while
 * `notifyEnabled` is false.
 */
export function notifyAfterGuestWrite(shareId: string, env: EmailEnv = process.env): void {
  if (!notifyEnabled(env)) return;
  after(() => flushShare(shareId, notifyDeps(env)));
}
