import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BatchOutcome, KeyedBatchSender } from "@/lib/email/resend";
import {
  ageThrottle,
  fakeSender,
  guestComment,
  makeDue,
  memberWith,
  notifyDatabases,
  notifyTestDeps,
  notifyWorld,
  outbox,
  sends,
  setChoice,
  type NotifyWorld,
} from "@/test/notify-fixture";
import { emailsToday } from "./daily-cap";
import { CLIENT_KINDS, TEAM_KINDS } from "./send-kinds";
import { deliver, deliverDue } from "./deliver";
import { flushProject } from "./flush";

/**
 * The send policy (D40) with a fake Resend: every outcome's next state, the
 * lease counted as an attempt and taken back when Resend didn't process the
 * request, never a new key or new bytes for a send that may have gone, the
 * 23-hour key window, and the daily cap checked again at delivery.
 */

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

const refused = (name: string): BatchOutcome => ({ kind: "refused", name });

describe.each(notifyDatabases)("delivering a frozen send (%s)", (_name, open) => {
  /** A world with one comment flushed into one pending send. */
  async function frozen(): Promise<{ w: NotifyWorld; id: string }> {
    const { db, close } = await open();
    closers.push(close);
    const w = await notifyWorld(db);
    await guestComment(w, "c1");
    const [id] = await flushProject(db, w.workspaceId, w.projectId, notifyTestDeps());
    if (!id) throw new Error("nothing frozen");
    return { w, id };
  }

  const only = async (w: NotifyWorld) => (await sends(w.db, w.workspaceId))[0];

  it("sends the frozen emails under the send's id, with their headers, without the recipients' accounts", async () => {
    const { w, id } = await frozen();
    const send = fakeSender();
    expect(await deliver(w.db, id, notifyTestDeps(send))).toBe("sent");
    expect(send.sent).toHaveLength(1);
    expect(send.sent[0]?.key).toBe(id);
    expect(send.sent[0]?.emails[0]).not.toHaveProperty("userId");
    expect(send.sent[0]?.emails[0]?.to).toMatch(/^owner-/);
    expect(send.sent[0]?.emails[0]?.headers).toEqual({
      "List-Unsubscribe": expect.stringMatching(
        /^<https:\/\/squint\.test\/api\/notify\/unsubscribe\?t=/,
      ) as unknown,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(await only(w)).toMatchObject({ state: "sent", attempts: 1, last_error: null });
    expect(await deliver(w.db, id, notifyTestDeps(send))).toBe("skipped");
    expect(send.sent).toHaveLength(1);
  });

  it("429: back to pending in a minute, the lease's attempt taken back", async () => {
    const { w, id } = await frozen();
    expect(
      await deliver(w.db, id, notifyTestDeps(fakeSender(refused("rate_limit_exceeded")))),
    ).toBe("retry");
    const send = await only(w);
    expect(send).toMatchObject({
      state: "pending",
      attempts: 0,
      last_error: "rate_limit_exceeded",
    });
    expect(send?.due_in).toBeGreaterThan(55);
    expect(send?.due_in).toBeLessThan(65);
  });

  it.each([
    ["daily_quota_exceeded", "midnight"],
    ["monthly_quota_exceeded", 24 * 60 * 60],
  ])("%s: held, attempts unchanged, nothing dropped", async (name, wait) => {
    const { w, id } = await frozen();
    const before = (await only(w))?.emails;
    expect(await deliver(w.db, id, notifyTestDeps(fakeSender(refused(name))))).toBe("held");
    const send = await only(w);
    expect(send).toMatchObject({ state: "held", attempts: 0, last_error: name, emails: before });
    if (typeof wait === "number") expect(Math.abs((send?.due_in ?? 0) - wait)).toBeLessThan(10);
    else expect(send?.due_in).toBeLessThanOrEqual(24 * 60 * 60);
  });

  it("monthly quota held past 7 days is abandoned, never dropped silently", async () => {
    const { w, id } = await frozen();
    await deliver(w.db, id, notifyTestDeps(fakeSender(refused("monthly_quota_exceeded"))));
    await w.db.query("UPDATE notify_sends SET created_at = now() - interval '8 days'");
    const report = await deliverDue(w.db, notifyTestDeps(), {
      limit: 50,
      deadline: Date.now() + 9e3,
    });
    expect(report.expired).toBe(1);
    expect(await only(w)).toMatchObject({ state: "abandoned" });
  });

  it("concurrent_idempotent_requests: unknown, then the same key next time", async () => {
    const { w, id } = await frozen();
    const send = fakeSender(refused("concurrent_idempotent_requests"));
    expect(await deliver(w.db, id, notifyTestDeps(send))).toBe("unknown");
    expect(await only(w)).toMatchObject({ state: "unknown", attempts: 1 });
    await makeDue(w.db, id);
    expect(await deliver(w.db, id, notifyTestDeps(send))).toBe("sent");
    expect(send.sent.map((sent) => sent.key)).toEqual([id, id]);
    expect(send.sent[1]?.emails).toEqual(send.sent[0]?.emails);
  });

  it("invalid_idempotent_request: abandoned, never sent under another key", async () => {
    const { w, id } = await frozen();
    const send = fakeSender(refused("invalid_idempotent_request"));
    expect(await deliver(w.db, id, notifyTestDeps(send))).toBe("abandoned");
    await makeDue(w.db, id);
    await deliverDue(w.db, notifyTestDeps(send), { limit: 50, deadline: Date.now() + 9e3 });
    expect(send.sent).toHaveLength(1);
    expect(await only(w)).toMatchObject({ state: "abandoned" });
    expect(await flushProject(w.db, w.workspaceId, w.projectId, notifyTestDeps())).toEqual([]);
  });

  it.each<[string, BatchOutcome]>([
    ["a timeout", { kind: "unanswered", reason: "timeout" }],
    ["a throw", { kind: "unanswered", reason: "thrown" }],
    ["application_error", refused("application_error")],
    ["internal_server_error", refused("internal_server_error")],
  ])("%s: unknown, the same key and bytes next time, never released", async (_what, outcome) => {
    const { w, id } = await frozen();
    const send = fakeSender(outcome);
    expect(await deliver(w.db, id, notifyTestDeps(send))).toBe("unknown");
    const after = await only(w);
    expect(after).toMatchObject({ state: "unknown", attempts: 1 });
    expect(after?.due_in).toBeGreaterThan(55);
    expect(after?.due_in).toBeLessThan(65);
    // Its outbox rows stay claimed by it: a later flush can't re-send them under a new key.
    expect(await outbox(w.db, w.workspaceId)).toEqual([
      { kind: "comment", item_id: "c1", claimed: true, send_id: id },
    ]);
    await ageThrottle(w.db, w, 10);
    expect(await flushProject(w.db, w.workspaceId, w.projectId, notifyTestDeps())).toEqual([]);
    await makeDue(w.db, id);
    expect(await deliver(w.db, id, notifyTestDeps(send))).toBe("sent");
    expect(send.sent.map((sent) => sent.key)).toEqual([id, id]);
    expect(send.sent[1]?.emails).toEqual(send.sent[0]?.emails);
  });

  it("backs off 1, 2, 5, then 10 minutes between unanswered tries", async () => {
    const { w, id } = await frozen();
    const timeout: BatchOutcome = { kind: "unanswered", reason: "timeout" };
    const send = fakeSender(timeout, timeout, timeout, timeout, timeout);
    const waits: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await makeDue(w.db, id);
      await deliver(w.db, id, notifyTestDeps(send));
      waits.push(Math.round(((await only(w))?.due_in ?? 0) / 60));
    }
    expect(waits).toEqual([1, 2, 5, 10, 10]);
  });

  it("re-sends only the frozen emails to the frozen recipients, whatever changed since", async () => {
    const { w, id } = await frozen();
    const send = fakeSender({ kind: "unanswered", reason: "timeout" });
    await deliver(w.db, id, notifyTestDeps(send));
    await setChoice(w.db, w.owner.userId, w.workspaceId, "off");
    await memberWith(w.db, w.workspaceId, "late@acme.test", "immediate");
    await w.db.query(
      `UPDATE squint_share_comments SET data = data || '{"body":"Edited"}' WHERE id = 'c1'`,
    );
    await makeDue(w.db, id);
    await deliver(w.db, id, notifyTestDeps(send));
    expect(send.sent[1]).toEqual(send.sent[0]);
    expect(send.sent[1]?.emails.map((email) => email.to)).toEqual([
      expect.stringMatching(/^owner-/),
    ]);
  });

  it.each([
    "validation_error",
    "invalid_from_address",
    "missing_required_field",
    "invalid_api_key",
    "restricted_api_key",
    "security_error",
  ])("%s: failed, logged by name only", async (name) => {
    const { w, id } = await frozen();
    expect(await deliver(w.db, id, notifyTestDeps(fakeSender(refused(name))))).toBe("failed");
    expect(await only(w)).toMatchObject({ state: "failed", attempts: 1, last_error: name });
    expect(console.error).toHaveBeenCalledWith(`squint notify: send failed (${name})`);
  });

  it("abandons a tried send past 23 hours instead of sending it", async () => {
    const { w, id } = await frozen();
    await deliver(w.db, id, notifyTestDeps(fakeSender({ kind: "unanswered", reason: "thrown" })));
    await w.db.query("UPDATE notify_sends SET created_at = now() - interval '23 hours 1 minute'");
    await makeDue(w.db, id);
    const send = fakeSender();
    expect(await deliver(w.db, id, notifyTestDeps(send))).toBe("abandoned");
    expect(send.sent).toEqual([]);
  });

  it("abandons a leased send whose function died (attempts 1, never answered) past 23 hours", async () => {
    const { w, id } = await frozen();
    // What a lease leaves when nothing comes back: one attempt, due again in 2 minutes.
    await w.db.query(
      `UPDATE notify_sends SET attempts = 1, next_attempt_at = now() + interval '2 minutes',
         created_at = now() - interval '23 hours 30 minutes' WHERE id = $1`,
      [id],
    );
    const send = fakeSender();
    const report = await deliverDue(w.db, notifyTestDeps(send), {
      limit: 50,
      deadline: Date.now() + 9e3,
    });
    expect(report.expired).toBe(1);
    expect(await only(w)).toMatchObject({ state: "abandoned", attempts: 1 });
    expect(send.sent).toEqual([]);
  });

  it("still sends a never-tried send whatever its age (under the held limit)", async () => {
    const { w, id } = await frozen();
    await w.db.query(
      "UPDATE notify_sends SET created_at = now() - interval '3 days' WHERE id = $1",
      [id],
    );
    expect(await deliver(w.db, id, notifyTestDeps())).toBe("sent");
  });

  it("checks the cap again at delivery: two sends claimed under it, the second held", async () => {
    const { w, id } = await frozen();
    await guestComment(w, "c2");
    await ageThrottle(w.db, w, 6);
    const [second] = await flushProject(
      w.db,
      w.workspaceId,
      w.projectId,
      notifyTestDeps(undefined, 1),
    );
    expect((await sends(w.db, w.workspaceId)).map((row) => row.state)).toEqual([
      "pending",
      "pending",
    ]);
    const send = fakeSender();
    expect(await deliver(w.db, id, notifyTestDeps(send, 1))).toBe("sent");
    expect(await deliver(w.db, second ?? "", notifyTestDeps(send, 1))).toBe("held");
    expect(send.sent).toHaveLength(1);
    const held = (await sends(w.db, w.workspaceId))[1];
    expect(held).toMatchObject({ state: "held", attempts: 0 });
    expect(held?.due_in).toBeGreaterThan(0);
  });

  it("splits at the cap: 4 recipients under a cap of 3 make 3 + 1, the 1 held once the 3 went", async () => {
    const { db, close } = await open();
    closers.push(close);
    const w = await notifyWorld(db);
    for (const name of ["bo", "cy", "di"]) {
      await memberWith(db, w.workspaceId, `${name}@acme.test`, "immediate");
    }
    await guestComment(w, "c1");
    const deps = notifyTestDeps(fakeSender(), 3);
    const made = await flushProject(db, w.workspaceId, w.projectId, deps);
    expect(made).toHaveLength(2);
    const claimed = await sends(db, w.workspaceId);
    const shape = claimed.map((row) => [row.email_count, row.state]);
    expect(shape.sort()).toEqual([
      [1, "pending"],
      [3, "pending"],
    ]);
    const big = claimed.find((row) => row.email_count === 3)?.id ?? "";
    const small = claimed.find((row) => row.email_count === 1)?.id ?? "";
    expect(await deliver(db, big, deps)).toBe("sent");
    expect(await deliver(db, small, deps)).toBe("held");
    const held = (await sends(db, w.workspaceId)).find((row) => row.id === small);
    expect(held).toMatchObject({ state: "held", attempts: 0, email_count: 1 });
    expect(held?.due_in).toBeGreaterThan(0);
    expect(held?.due_in).toBeLessThanOrEqual(24 * 60 * 60);
  });

  /** A send held (cap or quota) and due now, of `count` emails to made-up addresses. */
  async function heldSend(
    w: NotifyWorld,
    count: number,
    kind: "batch" | "team" = "batch",
  ): Promise<string> {
    const id = randomUUID();
    const emails = Array.from({ length: count }, (_, index) => ({
      userId: w.owner.userId,
      to: `held-${index}@acme.test`,
      subject: "Held",
      text: "Held",
      html: "<p>Held</p>",
    }));
    await w.db.query(
      `INSERT INTO notify_sends
         (id, kind, workspace_id, project_id, emails, email_count, state, next_attempt_at)
       VALUES ($1, $6, $2, $3, $4::jsonb, $5, 'held', now() - interval '1 second')`,
      [
        id,
        w.workspaceId,
        kind === "team" ? null : w.projectId,
        JSON.stringify(emails),
        count,
        kind,
      ],
    );
    return id;
  }

  /** A sender whose answer waits until `answer` is called, as a slow Resend would. */
  function slowSender() {
    let answer: (outcome: BatchOutcome) => void = () => undefined;
    const pending = new Promise<BatchOutcome>((resolve) => {
      answer = resolve;
    });
    let called: () => void = () => undefined;
    const reached = new Promise<void>((resolve) => {
      called = resolve;
    });
    const send = () => {
      called();
      return pending;
    };
    return { send, answer: (outcome: BatchOutcome) => answer(outcome), reached };
  }

  it("counts a held send toward the cap while its lease is out", async () => {
    const { db, close } = await open();
    closers.push(close);
    const w = await notifyWorld(db);
    const id = await heldSend(w, 30);
    expect(await emailsToday(db, CLIENT_KINDS)).toBe(0);
    const slow = slowSender();
    const delivering = deliver(db, id, { send: slow.send, cap: 40, teamCap: 20 });
    await slow.reached;
    expect(await emailsToday(db, CLIENT_KINDS)).toBe(30);
    slow.answer({ kind: "sent" });
    expect(await delivering).toBe("sent");
    expect(await emailsToday(db, CLIENT_KINDS)).toBe(30);
  });

  it("holds the second of two held sends of 30 under a cap of 40 while the first's lease is out", async () => {
    const { db, close } = await open();
    closers.push(close);
    const w = await notifyWorld(db);
    const first = await heldSend(w, 30);
    const second = await heldSend(w, 30);
    const slow = slowSender();
    const delivering = deliver(db, first, { send: slow.send, cap: 40, teamCap: 20 });
    await slow.reached;
    const send = fakeSender();
    expect(await deliver(db, second, { send, cap: 40, teamCap: 20 })).toBe("held");
    expect(send.sent).toEqual([]);
    slow.answer({ kind: "sent" });
    expect(await delivering).toBe("sent");
    const states = (await sends(db, w.workspaceId)).map((row) => [row.id, row.state]);
    expect(states).toEqual(
      expect.arrayContaining([
        [first, "sent"],
        [second, "held"],
      ]),
    );
  });

  it("holds a team send over the team cap, and never lets it hold a client send", async () => {
    const { db, close } = await open();
    closers.push(close);
    const w = await notifyWorld(db);
    const caps = (send: KeyedBatchSender) => ({ send, cap: 40, teamCap: 20 });
    const send = fakeSender();
    expect(await deliver(db, await heldSend(w, 20, "team"), caps(send))).toBe("sent");
    expect(await deliver(db, await heldSend(w, 1, "team"), caps(send))).toBe("held");
    expect(await emailsToday(db, TEAM_KINDS)).toBe(20);
    expect(await emailsToday(db, CLIENT_KINDS)).toBe(0);
    expect(await deliver(db, await heldSend(w, 40, "batch"), caps(send))).toBe("sent");
    expect(send.sent.map((sent) => sent.emails.length)).toEqual([20, 40]);
  });

  it("never counts client sends against the team cap", async () => {
    const { db, close } = await open();
    closers.push(close);
    const w = await notifyWorld(db);
    const send = fakeSender();
    const caps = { send, cap: 40, teamCap: 1 };
    expect(await deliver(db, await heldSend(w, 40, "batch"), caps)).toBe("sent");
    expect(await deliver(db, await heldSend(w, 1, "batch"), caps)).toBe("held");
    expect(await deliver(db, await heldSend(w, 1, "team"), caps)).toBe("sent");
    expect(await emailsToday(db, TEAM_KINDS)).toBe(1);
  });

  it("puts a leased held send back to held on a quota refusal", async () => {
    const { db, close } = await open();
    closers.push(close);
    const w = await notifyWorld(db);
    const id = await heldSend(w, 1);
    const send = fakeSender(refused("daily_quota_exceeded"));
    expect(await deliver(db, id, { send, cap: 40, teamCap: 20 })).toBe("held");
    expect((await sends(db, w.workspaceId))[0]).toMatchObject({ state: "held", attempts: 0 });
  });

  it("deliverDue sends what's due, oldest first, and leaves what isn't", async () => {
    const { w, id } = await frozen();
    await w.db.query("UPDATE notify_sends SET next_attempt_at = now() + interval '1 minute'");
    const send = fakeSender();
    const window = { limit: 50, deadline: Date.now() + 9e3 };
    expect((await deliverDue(w.db, notifyTestDeps(send), window)).sent).toBe(0);
    await makeDue(w.db, id);
    expect((await deliverDue(w.db, notifyTestDeps(send), window)).sent).toBe(1);
  });
});
