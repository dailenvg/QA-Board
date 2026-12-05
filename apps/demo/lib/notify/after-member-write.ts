import { after } from "next/server";
import { describeError } from "../auth/http";
import { database } from "../db/database";
import type { EmailEnv } from "../email/resend";
import { deliver } from "./deliver";
import { flushDueMembers } from "./flush-member";
import { notifyDeps, type NotifyDeps } from "./notify-deps";
import { notifyEnabled } from "./notify-enabled";

/**
 * The first mention or assignment email of a burst, sent after the member's
 * write has answered (`after`): its outbox rows committed with the write, so
 * a flush lost here (a frozen or killed function) only waits for the notify
 * cron.
 */

/** Most members one write's flush reaches: a comment mentions at most 20 (`MENTION_CAP`). */
const AFTER_WRITE_LIMIT = 20;

/** How long the flush after a write may start new work. */
const AFTER_WRITE_BUDGET_MS = 10_000;

/**
 * Flushes the workspace's members whose rows are due (those the write just
 * queued among them) and delivers what that froze; failures are logged by kind.
 */
export async function flushWorkspaceMembers(workspaceId: string, deps: NotifyDeps): Promise<void> {
  try {
    const pending = database();
    if (!pending) return;
    const db = await pending;
    const window = {
      limit: AFTER_WRITE_LIMIT,
      deadline: Date.now() + AFTER_WRITE_BUDGET_MS,
      workspaceId,
    };
    const { sends } = await flushDueMembers(db, deps, window);
    for (const id of sends) await deliver(db, id, deps);
  } catch (error) {
    console.error(
      `squint notify: the flush after a member's write failed (${describeError(error)})`,
    );
  }
}

/**
 * After a member's write that may have queued mention or assignment emails
 * in `workspaceId`: flushes them once the response is out. Nothing at all,
 * not even a query, while `notifyEnabled` is false.
 */
export function notifyAfterMemberWrite(workspaceId: string, env: EmailEnv = process.env): void {
  if (!notifyEnabled(env)) return;
  after(() => flushWorkspaceMembers(workspaceId, notifyDeps(env)));
}
