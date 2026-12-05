import type { Database } from "../db/database";
import { deliverDue, type DeliveryReport } from "./deliver";
import { flushDue } from "./flush";
import { flushDueMembers } from "./flush-member";
import type { NotifyDeps } from "./notify-deps";

/**
 * One run of the notify cron (`/api/cron/notify`, every 5 minutes): batches
 * that came due, then members' mention and assignment emails that came due,
 * then sends to deliver or retry. No session-level lock: two runs at once
 * take turns per project and per member (the flushes' advisory locks) and
 * per send (the lease), and share the work.
 */

/** The run stops starting new work after this; the rest of its 60 seconds is headroom. */
export const NOTIFY_BUDGET_MS = 45_000;

/** Most projects flushed, most members flushed, and most sends delivered, in one run. */
export const NOTIFY_RUN_LIMIT = 50;

export interface NotifyReport {
  /** Projects whose waiting rows were claimed, and the sends that made. */
  flushed: number;
  sends: number;
  delivered: DeliveryReport;
  /** Flushes that failed (logged); their rows wait for the next run. */
  flushFailed: number;
  /** Members whose waiting team rows were claimed, the sends that made, and those that failed. */
  members: { flushed: number; sends: number; failed: number };
}

export async function runNotify(
  db: Database,
  deps: NotifyDeps,
  start: number = Date.now(),
): Promise<NotifyReport> {
  const window = { limit: NOTIFY_RUN_LIMIT, deadline: start + NOTIFY_BUDGET_MS };
  const flushed = await flushDue(db, deps, window);
  const members = await flushDueMembers(db, deps, window);
  const delivered = await deliverDue(db, deps, window);
  return {
    flushed: flushed.projects,
    sends: flushed.sends.length,
    delivered,
    flushFailed: flushed.failed,
    members: { flushed: members.members, sends: members.sends.length, failed: members.failed },
  };
}
