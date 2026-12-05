import { describeError } from "../auth/http";
import type { Database } from "../db/database";
import type { BatchOutcome, OutgoingEmail } from "../email/resend";
import type { Queryable } from "../share/migrate";
import { CAP_LOCK, emailsToday, NEXT_UTC_MIDNIGHT } from "./daily-cap";
import type { FrozenEmail } from "./flush";
import type { NotifyDeps } from "./notify-deps";
import { capFor, capKinds, type NotifyKind } from "./send-kinds";

/**
 * Delivering a frozen send (plan §4.3 step 4, D40). A lease, on the
 * database's clock, comes first: 2 minutes, counted as an attempt since it
 * may reach Resend even if the function then dies. The send goes with its
 * frozen emails under its own id as the idempotency key, so a retry is the
 * same bytes under the same key, and Resend answers it with the first
 * request's result. A send is never released back to its outbox rows: once
 * tried, it's retried only within Resend's 24-hour key window (23 hours
 * here), then abandoned with a log.
 */

/** States a send can still go from. */
const OPEN = "state IN ('pending', 'unknown', 'held')";

/** A tried send older than this is never sent again: Resend's key window is 24 hours. */
const KEY_WINDOW = "23 hours";

/** A held send (cap or quota) older than this is abandoned. */
const HELD_LIMIT = "7 days";

/** The send, when it's due now and its key window hasn't closed if it was ever tried. */
const DUE_SEND = `SELECT kind, email_count, attempts > 0 AND created_at <= now() - interval '${KEY_WINDOW}' AS expired
  FROM notify_sends WHERE id = $1 AND ${OPEN} AND next_attempt_at <= now() FOR UPDATE`;

/**
 * The lease (Rev 3): the database's clock, and every lease an attempt. A
 * held send leaves `held` as it's leased, so the cap's count (`emailsToday`:
 * pending or unknown, leased) sees it while it's out; its outcome then sets
 * its state, held again on a quota.
 */
const LEASE = `UPDATE notify_sends
  SET next_attempt_at = now() + interval '2 minutes', attempts = attempts + 1,
    state = CASE WHEN state = 'held' THEN 'pending' ELSE state END
  WHERE id = $1 AND ${OPEN} AND next_attempt_at <= now()
    AND (attempts = 0 OR created_at > now() - interval '${KEY_WINDOW}')
  RETURNING emails`;

/** What one delivery came to. */
export type Delivery = "sent" | "retry" | "held" | "unknown" | "failed" | "abandoned" | "skipped";

type Leased =
  { kind: "leased"; emails: FrozenEmail[] } | { kind: "skipped" | "held" | "abandoned" };

/** How a send's row changes after an outcome: its SQL assignments, what it counts as, and its log. */
interface Step {
  set: string;
  delivery: Delivery;
  log?: { level: "warn" | "error"; text: string };
}

const GIVE_BACK = "attempts = GREATEST(attempts - 1, 0)";

/** 1, 2, 5, then 10 minutes after each unanswered try, by the attempts so far. */
const BACKOFF = `make_interval(mins => CASE attempts WHEN 1 THEN 1 WHEN 2 THEN 2 WHEN 3 THEN 5 ELSE 10 END)`;

/** Possibly sent: keep the claim and the key, and retry while the key window is open. */
const UNANSWERED: Step = {
  set: `state = CASE WHEN created_at <= now() - interval '${KEY_WINDOW}' THEN 'abandoned' ELSE 'unknown' END,
    next_attempt_at = now() + ${BACKOFF}`,
  delivery: "unknown",
  log: { level: "warn", text: "unanswered, to retry under the same key" },
};

/** Resend's refusals that never reach anyone and won't change on a retry. */
const FAILED: Step = {
  set: "state = 'failed'",
  delivery: "failed",
  log: { level: "error", text: "failed" },
};

/** The send policy table (D40), by Resend's error name; any other refusal fails. */
const REFUSALS: Readonly<Record<string, Step>> = {
  rate_limit_exceeded: {
    set: `state = 'pending', ${GIVE_BACK}, next_attempt_at = now() + interval '1 minute'`,
    delivery: "retry",
  },
  daily_quota_exceeded: {
    set: `state = 'held', ${GIVE_BACK}, next_attempt_at = ${NEXT_UTC_MIDNIGHT}`,
    delivery: "held",
    log: { level: "warn", text: "held until 00:00 UTC" },
  },
  monthly_quota_exceeded: {
    set: `state = 'held', ${GIVE_BACK}, next_attempt_at = now() + interval '24 hours'`,
    delivery: "held",
    log: { level: "error", text: "held for 24 hours" },
  },
  concurrent_idempotent_requests: {
    set: "state = 'unknown', next_attempt_at = now() + interval '1 minute'",
    delivery: "unknown",
  },
  invalid_idempotent_request: {
    set: "state = 'abandoned'",
    delivery: "abandoned",
    log: { level: "error", text: "abandoned, never sent under another key" },
  },
  application_error: UNANSWERED,
  internal_server_error: UNANSWERED,
};

function stepFor(outcome: BatchOutcome): { step: Step; error: string | null } {
  if (outcome.kind === "sent") {
    return { step: { set: "state = 'sent', sent_at = now()", delivery: "sent" }, error: null };
  }
  if (outcome.kind === "unanswered") return { step: UNANSWERED, error: outcome.reason };
  return { step: REFUSALS[outcome.name] ?? FAILED, error: outcome.name };
}

function log(step: Step, error: string | null) {
  if (!step.log) return;
  const line = `squint notify: send ${step.log.text} (${error ?? "sent"})`;
  if (step.log.level === "error") console.error(line);
  else console.warn(line);
}

/**
 * Leases the send under `CAP_LOCK`: nothing when it isn't due; abandoned
 * when it was tried and its key window has closed; held until 00:00 UTC
 * when it would pass today's cap for its kind (`capFor`, checked again here,
 * since sends claimed under it may have gone since); else leased, answering
 * its frozen emails.
 */
function lease(
  db: Database,
  id: string,
  caps: Pick<NotifyDeps, "cap" | "teamCap">,
): Promise<Leased> {
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [CAP_LOCK]);
    const { rows } = await tx.query<{ kind: NotifyKind; email_count: number; expired: boolean }>(
      DUE_SEND,
      [id],
    );
    const send = rows[0];
    if (!send) return { kind: "skipped" };
    if (send.expired) {
      await settle(tx, id, { set: "state = 'abandoned'", delivery: "abandoned" }, "expired");
      console.error("squint notify: send abandoned, its key window closed (expired)");
      return { kind: "abandoned" };
    }
    const used = await emailsToday(tx, capKinds(send.kind), id);
    if (used + send.email_count > capFor(send.kind, caps)) {
      await settle(
        tx,
        id,
        { set: `state = 'held', next_attempt_at = ${NEXT_UTC_MIDNIGHT}`, delivery: "held" },
        null,
      );
      console.warn("squint notify: send held until 00:00 UTC (daily cap)");
      return { kind: "held" };
    }
    const { rows: leased } = await tx.query<{ emails: FrozenEmail[] }>(LEASE, [id]);
    return leased[0] ? { kind: "leased", emails: leased[0].emails } : { kind: "skipped" };
  });
}

/** Applies `step` to the send while it can still go; answers the state it's in now. */
async function settle(db: Queryable, id: string, step: Step, error: string | null) {
  const { rows } = await db.query<{ state: string }>(
    `UPDATE notify_sends SET ${step.set}, last_error = $2 WHERE id = $1 AND ${OPEN} RETURNING state`,
    [id, error],
  );
  return rows[0]?.state ?? null;
}

/** A frozen email as Resend gets it: without the recipient's account id. */
function outgoing({ userId: _userId, ...email }: FrozenEmail): OutgoingEmail {
  return email;
}

/**
 * Delivers send `id` once: leases it, sends its frozen emails under its key,
 * and moves it on by the outcome (`REFUSALS`). Never throws for Resend's
 * sake: its answer, or the lack of one, is a state.
 */
export async function deliver(
  db: Database,
  id: string,
  deps: Pick<NotifyDeps, "send" | "cap" | "teamCap">,
): Promise<Delivery> {
  const leased = await lease(db, id, deps);
  if (leased.kind !== "leased") return leased.kind;
  const outcome = await deps.send(leased.emails.map(outgoing), { idempotencyKey: id });
  const { step, error } = stepFor(outcome);
  const state = await settle(db, id, step, error);
  if (state === "abandoned" && step === UNANSWERED) {
    console.error(`squint notify: send abandoned, its key window closed (${error ?? ""})`);
    return "abandoned";
  }
  log(step, error);
  return step.delivery;
}

/** Tried sends past their key window, and sends held past `HELD_LIMIT`, abandoned. */
async function abandonExpired(db: Queryable): Promise<number> {
  const { rows } = await db.query(
    `UPDATE notify_sends SET state = 'abandoned', last_error = COALESCE(last_error, 'expired')
     WHERE ${OPEN} AND (
       (attempts > 0 AND created_at <= now() - interval '${KEY_WINDOW}')
       OR (state = 'held' AND created_at <= now() - interval '${HELD_LIMIT}'))
     RETURNING id`,
  );
  if (rows.length) console.error(`squint notify: ${rows.length} sends abandoned (expired)`);
  return rows.length;
}

/** What `deliverDue` did, by outcome, and how many it abandoned as expired first. */
export type DeliveryReport = Record<Delivery, number> & { expired: number; failedToRun: number };

/**
 * Abandons expired sends, then delivers up to `limit` due ones (pending,
 * unknown or held, `next_attempt_at` passed), oldest first, until `deadline`
 * (epoch ms). Two runs at once share the work: the lease lets one through.
 */
export async function deliverDue(
  db: Database,
  deps: Pick<NotifyDeps, "send" | "cap" | "teamCap">,
  { limit, deadline }: { limit: number; deadline: number },
): Promise<DeliveryReport> {
  const report: DeliveryReport = {
    sent: 0,
    retry: 0,
    held: 0,
    unknown: 0,
    failed: 0,
    abandoned: 0,
    skipped: 0,
    expired: await abandonExpired(db),
    failedToRun: 0,
  };
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM notify_sends WHERE ${OPEN} AND next_attempt_at <= now()
     ORDER BY next_attempt_at LIMIT $1`,
    [limit],
  );
  for (const { id } of rows) {
    if (Date.now() >= deadline) break;
    try {
      report[await deliver(db, id, deps)] += 1;
    } catch (error) {
      report.failedToRun += 1;
      console.error(`squint notify: a delivery failed (${describeError(error)})`);
    }
  }
  return report;
}
