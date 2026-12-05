import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, PASSWORD } from "@/test/accounts-fixture";
import {
  fakeSender,
  guestComment,
  memberWith,
  notifyDatabases,
  notifyTestDeps,
  notifyWorld,
  sends,
  untriedSend,
  type NotifyWorld,
} from "@/test/notify-fixture";
import { TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { restoreAccount, scheduleAccountDeletion } from "../account/account-deletion";
import { hashPassword } from "../auth/password";
import type { Database } from "../db/database";
import type { Queryable } from "../share/migrate";
import { removeMember } from "../workspace/members/remove-member";
import { emailsToday } from "./daily-cap";
import { CLIENT_KINDS } from "./send-kinds";
import { deliver } from "./deliver";
import { dropFromUntriedSends } from "./drop-recipient";
import { flushProject } from "./flush";
import { saveGuestActivity } from "./settings";
import { unsubscribe } from "./unsubscribe";
import { unsubscribeToken } from "./unsubscribe-token";

/**
 * D44: unsubscribing, choosing Off (or the daily digest), being removed and
 * deleting the account each take the person out of sends frozen but never
 * tried, by the account in each email. Tried sends keep every byte; other
 * recipients and other workspaces are untouched; a send left with nobody is
 * cancelled and never delivered.
 */

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

/** The row exactly as stored, every column. */
async function rowText(db: Queryable, id: string): Promise<string> {
  const { rows } = await db.query<{ row: string }>(
    "SELECT row_to_json(send)::text AS row FROM notify_sends AS send WHERE id = $1",
    [id],
  );
  return rows[0]?.row ?? "";
}

/** Each frozen email exactly as stored, by its recipient's account. */
async function emailTexts(db: Queryable, id: string): Promise<Map<string, string>> {
  const { rows } = await db.query<{ user_id: string; email: string }>(
    `SELECT email->>'userId' AS user_id, email::text AS email
     FROM notify_sends, jsonb_array_elements(emails) AS email WHERE id = $1`,
    [id],
  );
  return new Map(rows.map((row) => [row.user_id, row.email]));
}

interface Frozen {
  w: NotifyWorld;
  bo: string;
  cy: string;
  id: string;
}

describe.each(notifyDatabases)("taking someone out of untried sends (%s)", (_name, open) => {
  async function db(): Promise<Database> {
    const opened = await open();
    closers.push(opened.close);
    return opened.db;
  }

  /** The owner, Bo and Cy on As they come, and one comment frozen into one send to all three. */
  async function frozen(database?: Database): Promise<Frozen> {
    const w = await notifyWorld(database ?? (await db()));
    const bo = await memberWith(w.db, w.workspaceId, `bo-${w.workspaceId}@acme.test`, "immediate");
    const cy = await memberWith(w.db, w.workspaceId, `cy-${w.workspaceId}@acme.test`, "immediate");
    await guestComment(w, "c1");
    const [id] = await flushProject(w.db, w.workspaceId, w.projectId, notifyTestDeps());
    if (!id) throw new Error("nothing frozen");
    return { w, bo, cy, id };
  }

  async function expectDropped({ w, bo, id }: Frozen, before: Map<string, string>) {
    const [send] = await sends(w.db, w.workspaceId);
    expect(send).toMatchObject({ state: "pending", attempts: 0, email_count: 2 });
    expect(send?.emails.map((email) => email.userId)).not.toContain(bo);
    const after = await emailTexts(w.db, id);
    // The others' emails are byte for byte what was frozen.
    for (const [userId, text] of after) expect(text).toBe(before.get(userId));
    expect(after.size).toBe(2);
  }

  it("an unsubscribe drops them", async () => {
    const f = await frozen();
    const before = await emailTexts(f.w.db, f.id);
    const token = unsubscribeToken(
      { userId: f.bo, workspaceId: f.w.workspaceId },
      TEST_AUTH_SECRET,
    );
    expect(await unsubscribe(f.w.db, token, TEST_AUTH_SECRET)).toEqual({
      workspaceName: expect.any(String) as unknown,
      kind: "guest_activity",
    });
    await expectDropped(f, before);
  });

  it("choosing Off drops them", async () => {
    const f = await frozen();
    const before = await emailTexts(f.w.db, f.id);
    const member = { userId: f.bo, workspaceId: f.w.workspaceId };
    expect(await f.w.db.transaction((tx) => saveGuestActivity(tx, member, "off"))).toBe(true);
    await expectDropped(f, before);
  });

  it("switching from As they come to the daily digest drops them from batches", async () => {
    const f = await frozen();
    const before = await emailTexts(f.w.db, f.id);
    const member = { userId: f.bo, workspaceId: f.w.workspaceId };
    await f.w.db.transaction((tx) => saveGuestActivity(tx, member, "daily"));
    await expectDropped(f, before);
  });

  it("choosing As they come drops nobody", async () => {
    const f = await frozen();
    const before = await rowText(f.w.db, f.id);
    const member = { userId: f.bo, workspaceId: f.w.workspaceId };
    await f.w.db.transaction((tx) => saveGuestActivity(tx, member, "immediate"));
    expect(await rowText(f.w.db, f.id)).toBe(before);
  });

  it("removing them from the workspace drops them", async () => {
    const f = await frozen();
    const before = await emailTexts(f.w.db, f.id);
    const owner = { userId: f.w.owner.userId, workspaceId: f.w.workspaceId };
    expect(await removeMember(f.w.db, owner, f.bo, NOW)).toEqual({ ok: true });
    await expectDropped(f, before);
  });

  it("deleting their account drops them from every workspace's sends, and restoring it doesn't add them back", async () => {
    const database = await db();
    const f = await frozen(database);
    const other = await notifyWorld(database);
    await database.query(
      "INSERT INTO memberships (user_id, workspace_id, role) VALUES ($1, $2, 'member')",
      [f.bo, other.workspaceId],
    );
    await saveGuestActivity(
      database,
      { userId: f.bo, workspaceId: other.workspaceId },
      "immediate",
    );
    await guestComment(other, "c1");
    const [otherId = ""] = await flushProject(
      database,
      other.workspaceId,
      other.projectId,
      notifyTestDeps(),
    );
    const before = await emailTexts(database, f.id);
    const { rows } = await database.query<{ email: string }>(
      "UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING email",
      [f.bo, await hashPassword(PASSWORD)],
    );
    const email = rows[0]?.email ?? "";
    const user = { id: f.bo, email, name: null, role: "company" as const };
    const deleted = await scheduleAccountDeletion(
      database,
      user,
      { confirmText: email, currentPassword: PASSWORD, ip: "203.0.113.7" },
      NOW,
    );
    expect(deleted).toMatchObject({ ok: true });
    await expectDropped(f, before);
    const [otherSend] = await sends(database, other.workspaceId);
    expect(otherSend?.emails.map((frozenEmail) => frozenEmail.userId)).toEqual([
      other.owner.userId,
    ]);
    expect(otherSend?.email_count).toBe(1);
    await restoreAccount(database, f.bo, NOW + 1000);
    expect((await emailTexts(database, f.id)).has(f.bo)).toBe(false);
    expect((await emailTexts(database, otherId)).has(f.bo)).toBe(false);
  });

  it("a send left with nobody is cancelled, keeps its last email, and is never delivered", async () => {
    const w = await notifyWorld(await db());
    await guestComment(w, "c1");
    const [id = ""] = await flushProject(w.db, w.workspaceId, w.projectId, notifyTestDeps());
    const member = { userId: w.owner.userId, workspaceId: w.workspaceId };
    const report = await w.db.transaction((tx) => saveGuestActivity(tx, member, "off"));
    expect(report).toBe(true);
    const [send] = await sends(w.db, w.workspaceId);
    expect(send).toMatchObject({ state: "cancelled", attempts: 0, email_count: 1 });
    expect(send?.emails).toHaveLength(1);
    const sender = fakeSender();
    expect(await deliver(w.db, id, notifyTestDeps(sender))).toBe("skipped");
    expect(sender.sent).toEqual([]);
  });

  it("a cancelled send never counts against the daily cap", async () => {
    const database = await db();
    const cancelled = await notifyWorld(database);
    await guestComment(cancelled, "c1");
    const [cancelledId = ""] = await flushProject(
      database,
      cancelled.workspaceId,
      cancelled.projectId,
      notifyTestDeps(),
    );
    const member = { userId: cancelled.owner.userId, workspaceId: cancelled.workspaceId };
    await database.transaction((tx) => saveGuestActivity(tx, member, "off"));
    // Even dressed as a lease in progress or a send from today, a cancelled one isn't counted.
    await database.query(
      `UPDATE notify_sends SET next_attempt_at = now() + interval '2 minutes', sent_at = now()
       WHERE id = $1`,
      [cancelledId],
    );
    expect((await sends(database, cancelled.workspaceId))[0]?.state).toBe("cancelled");
    expect(await emailsToday(database, CLIENT_KINDS)).toBe(0);
    const other = await notifyWorld(database);
    await guestComment(other, "c1");
    const [otherId = ""] = await flushProject(
      database,
      other.workspaceId,
      other.projectId,
      notifyTestDeps(undefined, 1),
    );
    const sender = fakeSender();
    expect(await deliver(database, otherId, notifyTestDeps(sender, 1))).toBe("sent");
    expect(sender.sent).toHaveLength(1);
  });

  it("a held send is untried too; a tried one (leased, or unanswered) keeps every byte", async () => {
    const database = await db();
    const held = await frozen(database);
    await database.query("UPDATE notify_sends SET state = 'held' WHERE id = $1", [held.id]);
    const leased = await frozen(database);
    // A lease in progress: counted as an attempt, still pending.
    await database.query(
      `UPDATE notify_sends SET attempts = 1, next_attempt_at = now() + interval '2 minutes'
       WHERE id = $1`,
      [leased.id],
    );
    const unanswered = await frozen(database);
    const outcome = { kind: "unanswered", reason: "timeout" } as const;
    expect(await deliver(database, unanswered.id, notifyTestDeps(fakeSender(outcome)))).toBe(
      "unknown",
    );
    const tried = [leased, unanswered];
    const before = await Promise.all(tried.map((f) => rowText(database, f.id)));
    for (const f of [held, ...tried]) {
      await database.transaction((tx) =>
        saveGuestActivity(tx, { userId: f.bo, workspaceId: f.w.workspaceId }, "off"),
      );
    }
    const [heldSend] = await sends(database, held.w.workspaceId);
    expect(heldSend).toMatchObject({ state: "held", email_count: 2 });
    expect(await Promise.all(tried.map((f) => rowText(database, f.id)))).toEqual(before);
  });

  describe("by kind (B2): client and team emails are pruned apart", () => {
    /** Bo in one untried send of each kind, beside the owner. */
    async function everyKind() {
      const w = await notifyWorld(await db());
      const bo = await memberWith(w.db, w.workspaceId, `bo-${w.workspaceId}@acme.test`, null);
      const both = [w.owner.userId, bo];
      const ids = {
        batch: await untriedSend(w.db, "batch", w.workspaceId, both),
        digest: await untriedSend(w.db, "digest", w.workspaceId, both),
        team: await untriedSend(w.db, "team", w.workspaceId, both),
      };
      const texts = async () => ({
        batch: await rowText(w.db, ids.batch),
        digest: await rowText(w.db, ids.digest),
        team: await rowText(w.db, ids.team),
      });
      return { w, bo, member: { userId: bo, workspaceId: w.workspaceId }, ids, texts };
    }

    const holds = async (db: Queryable, id: string, userId: string) =>
      (await emailTexts(db, id)).has(userId);

    it("client activity Off leaves queued team sends untried and intact", async () => {
      const k = await everyKind();
      const before = await k.texts();
      await k.w.db.transaction((tx) => saveGuestActivity(tx, k.member, "off"));
      expect(await holds(k.w.db, k.ids.batch, k.bo)).toBe(false);
      expect(await holds(k.w.db, k.ids.digest, k.bo)).toBe(false);
      expect((await k.texts()).team).toBe(before.team);
    });

    it("a client one-click unsubscribe leaves queued team sends untried and intact", async () => {
      const k = await everyKind();
      const before = await k.texts();
      const token = unsubscribeToken(k.member, TEST_AUTH_SECRET);
      expect(await unsubscribe(k.w.db, token, TEST_AUTH_SECRET)).not.toBeNull();
      expect(await holds(k.w.db, k.ids.batch, k.bo)).toBe(false);
      expect(await holds(k.w.db, k.ids.digest, k.bo)).toBe(false);
      expect((await k.texts()).team).toBe(before.team);
    });

    it("switching client activity to daily drops only batches", async () => {
      const k = await everyKind();
      const before = await k.texts();
      await k.w.db.transaction((tx) => saveGuestActivity(tx, k.member, "daily"));
      expect(await holds(k.w.db, k.ids.batch, k.bo)).toBe(false);
      const after = await k.texts();
      expect(after.digest).toBe(before.digest);
      expect(after.team).toBe(before.team);
    });

    it("removal still drops every kind", async () => {
      const k = await everyKind();
      const owner = { userId: k.w.owner.userId, workspaceId: k.w.workspaceId };
      expect(await removeMember(k.w.db, owner, k.bo, NOW)).toEqual({ ok: true });
      for (const id of Object.values(k.ids)) expect(await holds(k.w.db, id, k.bo)).toBe(false);
    });
  });

  it("leaves other workspaces' sends alone when the scope names one", async () => {
    const database = await db();
    const a = await frozen(database);
    const b = await notifyWorld(database);
    await database.query(
      "INSERT INTO memberships (user_id, workspace_id, role) VALUES ($1, $2, 'member')",
      [a.bo, b.workspaceId],
    );
    await saveGuestActivity(database, { userId: a.bo, workspaceId: b.workspaceId }, "immediate");
    await guestComment(b, "c1");
    const [bId = ""] = await flushProject(database, b.workspaceId, b.projectId, notifyTestDeps());
    const before = await rowText(database, bId);
    const report = await database.transaction((tx) =>
      dropFromUntriedSends(tx, { userId: a.bo, workspaceId: a.w.workspaceId }),
    );
    expect(report).toEqual({ edited: 1, cancelled: 0 });
    expect(await rowText(database, bId)).toBe(before);
  });
});
