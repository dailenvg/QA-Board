import { afterEach, describe, expect, it, vi } from "vitest";
import {
  anotherProject,
  fakeSender,
  guestComment,
  guestReaction,
  guestReply,
  guestSignOff,
  letTimePass,
  makeDue,
  memberWith,
  notifyDatabases,
  notifyTestDeps,
  notifyWorld,
  sends,
  type NotifyWorld,
} from "@/test/notify-fixture";
import type { Database } from "../db/database";
import type { Queryable } from "../share/migrate";
import { emailsToday } from "./daily-cap";
import { CLIENT_KINDS } from "./send-kinds";
import { deliver } from "./deliver";
import { revokeShare } from "../share/service";
import { claimDigest, dueDigests, runDigest } from "./digest";
import { digestCutoff } from "./digest-cutoff";
import { flushProject } from "./flush";
import { runNotify } from "./run-notify";
import { ROLE_DEFAULT, saveGuestActivity, type MemberRef } from "./settings";

/**
 * The daily digest's claim and send: due after the most recent 7:00 New
 * York time, its span from the last claim (a day back at first, the switch
 * to it after one), grouped by project, never empty, counted against the
 * daily cap, and delivered (or retried by the notify cron) under one key.
 */

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

/** A cutoff far past the database's now: whoever is on the digest is due. */
const TOMORROW = () => new Date(Date.now() + 24 * 60 * 60 * 1000);

it("no role starts on the daily digest, so every daily member has a settings row", () => {
  expect(Object.values(ROLE_DEFAULT)).not.toContain("daily");
});

describe.each(notifyDatabases)("the daily digest (%s)", (_name, open) => {
  async function world() {
    const { db, close } = await open();
    closers.push(close);
    return notifyWorld(db);
  }

  /** A member on the digest, switched to it through the settings (their span starts now). */
  async function switchedToDaily(w: NotifyWorld, name: string) {
    const userId = await memberWith(
      w.db,
      w.workspaceId,
      `${name}-${w.workspaceId}@acme.test`,
      null,
    );
    const member = { userId, workspaceId: w.workspaceId };
    await w.db.transaction((tx) => saveGuestActivity(tx, member, "daily"));
    return member;
  }

  /** A member on the digest with no claim on record (their first span is a day). */
  async function dailyNoClaim(w: NotifyWorld, name: string) {
    const userId = await memberWith(
      w.db,
      w.workspaceId,
      `${name}-${w.workspaceId}@acme.test`,
      "daily",
    );
    return { userId, workspaceId: w.workspaceId };
  }

  /** A claim a few minutes on, so what came just now is past the settle lag and in its span. */
  async function claim(w: NotifyWorld, member: MemberRef, cap = 40) {
    await letTimePass(w.db);
    return claimDigest(w.db, member, TOMORROW(), notifyTestDeps(undefined, cap));
  }

  async function sentThrough(db: Queryable, userId: string): Promise<string | null> {
    const { rows } = await db.query<{ at: string | null }>(
      "SELECT digest_sent_through::text AS at FROM member_notification_settings WHERE user_id = $1",
      [userId],
    );
    return rows[0]?.at ?? null;
  }

  async function digestEmails(db: Database, workspaceId: string) {
    const { rows } = await db.query<{ id: string }>(
      "SELECT id FROM notify_sends WHERE workspace_id = $1 AND kind = 'digest'",
      [workspaceId],
    );
    const ids = new Set(rows.map((row) => row.id));
    return (await sends(db, workspaceId)).filter((send) => ids.has(send.id));
  }

  /** Moves an outbox row's time back by `hours`, as if it had come that long ago. */
  async function ageItem(db: Queryable, itemId: string, hours: number) {
    await db.query(
      `UPDATE guest_notifications SET created_at = now() - make_interval(hours => $2)
       WHERE item_id = $1`,
      [itemId, hours],
    );
  }

  it("a run twice sends one digest per member, to them alone, under their own unsubscribe", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    const di = await dailyNoClaim(w, "di");
    await guestComment(w, "c1", { body: "Logo is blurry" });
    await letTimePass(w.db);
    const send = fakeSender();
    const first = await runDigest(w.db, notifyTestDeps(send));
    expect(first).toMatchObject({ due: 2, digests: 2, empty: 0, failed: 0, left: 0 });
    expect(first.delivered.sent).toBe(2);
    const second = await runDigest(w.db, notifyTestDeps(send));
    expect(second).toMatchObject({ due: 0, digests: 0 });
    expect(send.sent).toHaveLength(2);
    const byUser = (await digestEmails(w.db, w.workspaceId)).map((row) => row.emails[0]);
    expect(byUser.map((email) => email?.userId).sort()).toEqual([bo.userId, di.userId].sort());
    for (const email of byUser) {
      expect(email?.subject).toBe(`Daily digest: client activity on Project ${w.projectId}`);
      expect(email?.text).toContain("Logo is blurry");
      expect(email?.text).toContain("as a daily digest.");
      expect(email?.headers?.["List-Unsubscribe"]).toMatch(
        /^<https:\/\/squint\.test\/api\/notify\/unsubscribe\?t=/,
      );
    }
    expect(byUser[0]?.headers?.["List-Unsubscribe"]).not.toBe(
      byUser[1]?.headers?.["List-Unsubscribe"],
    );
  });

  it("a first digest with nothing on record covers the last 24 hours", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    await guestComment(w, "c1", { body: "Two days old" });
    await guestComment(w, "c2", { body: "From yesterday" });
    await ageItem(w.db, "c1", 25);
    await ageItem(w.db, "c2", 23);
    expect(await claim(w, bo)).toMatchObject({ kind: "send" });
    const [digest] = await digestEmails(w.db, w.workspaceId);
    expect(digest?.emails[0]?.text).toContain("From yesterday");
    expect(digest?.emails[0]?.text).not.toContain("Two days old");
  });

  it("switching to the digest starts its span then, so earlier items never repeat (D48)", async () => {
    const w = await world();
    await guestComment(w, "c1", { body: "Came as it came" });
    const bo = await switchedToDaily(w, "bo");
    const switched = await sentThrough(w.db, bo.userId);
    expect(switched).not.toBeNull();
    await guestComment(w, "c2", { body: "After the switch" });
    // Daily to daily changes nothing.
    await w.db.transaction((tx) => saveGuestActivity(tx, bo, "daily"));
    expect(await sentThrough(w.db, bo.userId)).toBe(switched);
    expect(await claim(w, bo)).toMatchObject({ kind: "send" });
    const text = (await digestEmails(w.db, w.workspaceId))[0]?.emails[0]?.text;
    expect(text).toContain("After the switch");
    expect(text).not.toContain("Came as it came");
  });

  it("an item from the 2 minutes before a claim goes in the next digest only", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    await guestComment(w, "c1", { body: "An hour old" });
    await ageItem(w.db, "c1", 1);
    await guestComment(w, "c2", { body: "Just posted" });
    const deps = notifyTestDeps();
    expect(await claimDigest(w.db, bo, TOMORROW(), deps)).toMatchObject({ kind: "send" });
    await letTimePass(w.db);
    expect(await claimDigest(w.db, bo, TOMORROW(), deps)).toMatchObject({ kind: "send" });
    const texts = (await digestEmails(w.db, w.workspaceId)).map((row) => row.emails[0]?.text);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("An hour old");
    expect(texts[0]).not.toContain("Just posted");
    expect(texts[1]).toContain("Just posted");
    expect(texts[1]).not.toContain("An hour old");
  });

  it("the next digest covers the span since the last one", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    await guestComment(w, "c1", { body: "Day one" });
    await claim(w, bo);
    await guestComment(w, "c2", { body: "Day two" });
    await claim(w, bo);
    const texts = (await digestEmails(w.db, w.workspaceId)).map((row) => row.emails[0]?.text);
    expect(texts).toHaveLength(2);
    expect(texts[1]).toContain("Day two");
    expect(texts[1]).not.toContain("Day one");
  });

  it("is due from 07:00 New York time, not at 06:59", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    await guestComment(w, "c1");
    await letTimePass(w.db);
    // Yesterday's digest, claimed at 07:00:05 New York time: its span ended SETTLE before that.
    await w.db.query(
      "UPDATE member_notification_settings SET digest_sent_through = $2 WHERE user_id = $1",
      [bo.userId, new Date("2026-07-14T10:58:05Z")],
    );
    const before = digestCutoff(new Date("2026-07-15T10:59:00Z"));
    const at = digestCutoff(new Date("2026-07-15T11:00:00Z"));
    expect(await dueDigests(w.db, before, 10)).toEqual([]);
    expect(await claimDigest(w.db, bo, before, notifyTestDeps())).toEqual({ kind: "skipped" });
    expect(await dueDigests(w.db, at, 10)).toEqual([bo]);
    expect(await claimDigest(w.db, bo, at, notifyTestDeps())).toMatchObject({ kind: "send" });
  });

  it("a claim just after 7:00 isn't due again that morning, though its span ends before 7:00", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    await guestComment(w, "c1");
    await letTimePass(w.db);
    // Claimed 30 s after the cutoff, so the span's end is 1.5 minutes before it.
    const { rows } = await w.db.query<{ cutoff: number }>(
      "SELECT (extract(epoch FROM now() - interval '30 seconds') * 1000)::float8 AS cutoff",
    );
    const cutoff = new Date(Number(rows[0]?.cutoff));
    expect(await claimDigest(w.db, bo, cutoff, notifyTestDeps())).toMatchObject({ kind: "send" });
    const { rows: ends } = await w.db.query<{ before: boolean }>(
      "SELECT digest_sent_through < $2 AS before FROM member_notification_settings WHERE user_id = $1",
      [bo.userId, cutoff],
    );
    expect(ends[0]?.before).toBe(true);
    // The summer 8 am firing (an hour on, the same cutoff) and a duplicate call find nobody due.
    expect(await dueDigests(w.db, cutoff, 10)).toEqual([]);
    expect(await claimDigest(w.db, bo, cutoff, notifyTestDeps())).toEqual({ kind: "skipped" });
    expect(await digestEmails(w.db, w.workspaceId)).toHaveLength(1);
  });

  it("the cutoff agrees with the database's own New York time zone, across a year", async () => {
    const w = await world();
    const instants = Array.from(
      { length: 24 * 366 },
      (_, hour) => Date.UTC(2026, 0, 1) + hour * 60 * 60 * 1000 + 59 * 60 * 1000,
    ).filter((_, index) => index % 5 === 0 || index % 24 === 11 || index % 24 === 12);
    const { rows } = await w.db.query<{ at: number; cutoff: number }>(
      `SELECT (extract(epoch FROM at) * 1000)::float8 AS at,
         (extract(epoch FROM (date_trunc('day', (at AT TIME ZONE 'America/New_York') - interval '7 hours')
           + interval '7 hours') AT TIME ZONE 'America/New_York') * 1000)::float8 AS cutoff
       FROM unnest($1::timestamptz[]) AS at`,
      [instants.map((instant) => new Date(instant).toISOString())],
    );
    expect(rows.map((row) => Number(row.at))).toEqual(instants);
    for (const row of rows) {
      const at = new Date(Number(row.at));
      expect(digestCutoff(at).getTime(), at.toISOString()).toBe(Number(row.cutoff));
    }
  });

  it("groups by project, latest activity first, with each project's counts", async () => {
    const w = await world();
    const p2 = await anotherProject(w, 2);
    const bo = await dailyNoClaim(w, "bo");
    await guestComment(p2, "a1", { body: "On the second project" });
    await guestComment(w, "c1", { body: "On the first project" });
    await guestReply(w, "r1", "c1");
    await guestSignOff(w, null);
    await claim(w, bo);
    const email = (await digestEmails(w.db, w.workspaceId))[0]?.emails[0];
    expect(email?.subject).toBe("Daily digest: client activity on 2 projects");
    const text = email?.text ?? "";
    expect(text).toContain(
      `Project ${w.projectId}: https://squint.test/p/${w.projectId}\n1 new comment · 1 reply · Cleo finished the review`,
    );
    expect(text).toContain(
      `Project ${p2.projectId}: https://squint.test/p/${p2.projectId}\n1 new comment`,
    );
    expect(text.indexOf(w.projectId)).toBeLessThan(text.indexOf(p2.projectId));
    expect(email?.html).toContain("2 comments, 1 reply and 1 sign-off in the last day.");
  });

  it("lists 10 projects and 3 items in each, then says how many more", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    const others: NotifyWorld[] = [];
    for (let n = 2; n <= 11; n += 1) others.push(await anotherProject(w, n));
    for (const other of others) await guestComment(other, `x${other.projectId}`);
    for (const id of ["c1", "c2", "c3", "c4", "c5"]) await guestComment(w, id);
    await claim(w, bo);
    const text = (await digestEmails(w.db, w.workspaceId))[0]?.emails[0]?.text ?? "";
    expect(text).toContain(`And 2 more comments: https://squint.test/p/${w.projectId}`);
    expect(text).toContain("And 1 more project: https://squint.test/");
    expect(text.match(/^Project .*: https:\/\/squint\.test\/p\//gm)).toHaveLength(10);
  });

  it("never sends an empty digest: the claim moves on, no send is made", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    expect(await claim(w, bo)).toEqual({ kind: "empty" });
    expect(await sentThrough(w.db, bo.userId)).not.toBeNull();
    expect(await sends(w.db, w.workspaceId)).toEqual([]);
    const report = await runDigest(w.db, notifyTestDeps());
    expect(report).toMatchObject({ due: 0, digests: 0 });
  });

  it("skips items deleted since, and sends nothing when every one is gone", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    const di = await dailyNoClaim(w, "di");
    await guestComment(w, "c1", { body: "Gone soon" });
    await guestComment(w, "c2", { body: "Still here" });
    await w.services.store.deleteComments(w.shareId, ["c1"]);
    await claim(w, bo);
    const text = (await digestEmails(w.db, w.workspaceId))[0]?.emails[0]?.text;
    expect(text).toContain("Still here");
    expect(text).not.toContain("Gone soon");
    await w.services.store.deleteComments(w.shareId, ["c2"]);
    expect(await claim(w, di)).toEqual({ kind: "empty" });
  });

  it("counts against the daily cap with batches, and is held over it, never dropped", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    const di = await dailyNoClaim(w, "di");
    await guestComment(w, "c1");
    const first = await claim(w, bo, 1);
    if (first.kind !== "send") throw new Error("no digest");
    expect(await deliver(w.db, first.id, notifyTestDeps(fakeSender(), 1))).toBe("sent");
    expect(await emailsToday(w.db, CLIENT_KINDS)).toBe(1);
    const second = await claim(w, di, 1);
    if (second.kind !== "send") throw new Error("no digest");
    const held = (await sends(w.db, w.workspaceId)).find((row) => row.id === second.id);
    expect(held).toMatchObject({ state: "held", email_count: 1 });
    expect(held?.due_in).toBeGreaterThan(0);
    // The digest counts toward the batches' cap too: the owner's batch waits.
    const [batch] = await flushProject(
      w.db,
      w.workspaceId,
      w.projectId,
      notifyTestDeps(undefined, 1),
    );
    expect((await sends(w.db, w.workspaceId)).find((row) => row.id === batch)?.state).toBe("held");
  });

  it("a digest that fails after its claim goes with the notify cron, under the same key and bytes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const w = await world();
    await dailyNoClaim(w, "bo");
    await guestComment(w, "c1");
    await letTimePass(w.db);
    const failing = fakeSender({ kind: "unanswered", reason: "timeout" });
    const report = await runDigest(w.db, notifyTestDeps(failing));
    expect(report.delivered.unknown).toBe(1);
    const [digest] = await digestEmails(w.db, w.workspaceId);
    expect(digest?.state).toBe("unknown");
    await makeDue(w.db, digest?.id ?? "");
    const later = fakeSender();
    await runNotify(w.db, notifyTestDeps(later));
    // The cron also sends the owner's batch; the digest goes once, as it was frozen.
    const retried = later.sent.filter((sent) => sent.key === digest?.id);
    expect(retried).toHaveLength(1);
    expect(retried[0]?.key).toBe(failing.sent[0]?.key);
    expect(retried[0]?.emails).toEqual(failing.sent[0]?.emails);
    expect((await digestEmails(w.db, w.workspaceId))[0]?.state).toBe("sent");
    // The day isn't claimed again.
    expect(await runDigest(w.db, notifyTestDeps(later))).toMatchObject({ due: 0 });
  });

  it("switching to the digest keeps queued digests and drops the batches (D44)", async () => {
    const w = await world();
    const bo = await switchedToDaily(w, "bo");
    await guestComment(w, "c1");
    const digest = await claim(w, bo);
    if (digest.kind !== "send") throw new Error("no digest");
    await w.db.transaction((tx) => saveGuestActivity(tx, bo, "immediate"));
    await guestComment(w, "c2");
    const [batch] = await flushProject(w.db, w.workspaceId, w.projectId, notifyTestDeps());
    await w.db.transaction((tx) => saveGuestActivity(tx, bo, "daily"));
    const rows = await sends(w.db, w.workspaceId);
    const row = (id: string | undefined) => rows.find((send) => send.id === id);
    const users = (id: string | undefined) => row(id)?.emails.map((email) => email.userId);
    // A cancelled send keeps its emails, so its state and count say whether it still goes.
    expect(row(digest.id)).toMatchObject({ state: "pending", attempts: 0, email_count: 1 });
    expect(users(digest.id)).toEqual([bo.userId]);
    expect(row(batch)).toMatchObject({ state: "pending", email_count: 1 });
    expect(users(batch)).toEqual([w.owner.userId]);
  });

  it("Off before the run leaves the member out; Off after the claim takes them out of the send", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    const di = await dailyNoClaim(w, "di");
    await guestComment(w, "c1");
    await w.db.transaction((tx) => saveGuestActivity(tx, bo, "off"));
    expect(await claim(w, bo)).toEqual({ kind: "skipped" });
    const digest = await claim(w, di);
    if (digest.kind !== "send") throw new Error("no digest");
    await w.db.transaction((tx) => saveGuestActivity(tx, di, "off"));
    expect((await sends(w.db, w.workspaceId)).find((row) => row.id === digest.id)?.state).toBe(
      "cancelled",
    );
    expect(await dueDigests(w.db, TOMORROW(), 10)).toEqual([]);
  });

  it("leaves out deleted accounts and closed workspaces", async () => {
    const w = await world();
    const bo = await dailyNoClaim(w, "bo");
    await guestComment(w, "c1");
    await w.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [bo.userId]);
    expect(await dueDigests(w.db, TOMORROW(), 10)).toEqual([]);
    expect(await claim(w, bo)).toEqual({ kind: "skipped" });
    await w.db.query("UPDATE users SET deleted_at = NULL WHERE id = $1", [bo.userId]);
    await w.db.query("UPDATE workspaces SET archived_at = now() WHERE id = $1", [w.workspaceId]);
    expect(await dueDigests(w.db, TOMORROW(), 10)).toEqual([]);
    expect(await claim(w, bo)).toEqual({ kind: "skipped" });
    expect(await sentThrough(w.db, bo.userId)).toBeNull();
  });

  describe("guests' reactions (D29, D30)", () => {
    it("a span with only reactions sends one digest, once", async () => {
      const w = await world();
      const bo = await dailyNoClaim(w, "bo");
      await guestComment(w, "c1", { body: "Make the hero bigger\nand bolder" });
      await w.db.query("DELETE FROM guest_notifications");
      await guestReaction(w, "c1", "love", { key: "a" });
      await guestReaction(w, "c1", "love", { key: "b" });
      await guestReaction(w, "c1", "hmm", { key: "c" });
      const report = await runDigest(w.db, notifyTestDeps());
      expect(report).toMatchObject({ due: 1, digests: 1, empty: 0, failed: 0 });
      expect(await runDigest(w.db, notifyTestDeps())).toMatchObject({ due: 0, digests: 0 });
      const [digest] = await digestEmails(w.db, w.workspaceId);
      const email = digest?.emails[0];
      expect(digest?.emails.map((each) => each.userId)).toEqual([bo.userId]);
      expect(email?.subject).toBe(`Daily digest: client activity on Project ${w.projectId}`);
      expect(email?.text).toContain(`\n3 reactions\n`);
      expect(email?.text).toContain("Love it ×2 · Hmm ×1 on “Make the hero bigger”");
      expect(email?.html).toContain("3 reactions in the last day.");
    });

    it("one line per comment and per reply, beside the day's items in the project's block", async () => {
      const w = await world();
      const bo = await dailyNoClaim(w, "bo");
      await guestComment(w, "c1", { body: "Hero copy" });
      await guestReply(w, "r1", "c1");
      await guestReaction(w, "c1", "agree", { key: "a" });
      await guestReaction(w, "c1", "agree", { key: "a", replyId: "r1" });
      await claim(w, bo);
      const text = (await digestEmails(w.db, w.workspaceId))[0]?.emails[0]?.text ?? "";
      expect(text).toContain("1 new comment · 1 reply · 2 reactions\n");
      expect(text).toContain("Agree ×1 on “Hero copy”\nAgree ×1 on a reply to “Hero copy”");
      expect(text.match(/^Project .*: https:/gm)).toHaveLength(1);
    });

    it("another project with only reactions is its own block, after the projects with items", async () => {
      const w = await world();
      const p2 = await anotherProject(w, 2);
      const bo = await dailyNoClaim(w, "bo");
      await guestComment(p2, "a1", { body: "Quiet one" });
      await w.db.query("DELETE FROM guest_notifications");
      await guestReaction(p2, "a1");
      await guestComment(w, "c1", { body: "Busy one" });
      await claim(w, bo);
      const text = (await digestEmails(w.db, w.workspaceId))[0]?.emails[0]?.text ?? "";
      expect(text).toContain(
        `Project ${p2.projectId}: https://squint.test/p/${p2.projectId}\n1 reaction\n`,
      );
      expect(text.indexOf(w.projectId)).toBeLessThan(text.indexOf(p2.projectId));
    });

    it("leaves out a reaction taken back, and sends nothing when that was all", async () => {
      const w = await world();
      const bo = await dailyNoClaim(w, "bo");
      await guestComment(w, "c1", { body: "Hero copy" });
      await w.db.query("DELETE FROM guest_notifications");
      await guestReaction(w, "c1", "love", { key: "a" });
      await guestReaction(w, "c1", "wow", { key: "a" });
      await guestReaction(w, "c1", "love", { key: "a", on: false });
      await claim(w, bo);
      const text = (await digestEmails(w.db, w.workspaceId))[0]?.emails[0]?.text ?? "";
      expect(text).toContain("Wow ×1 on “Hero copy”");
      expect(text).not.toContain("Love it");
      await guestReaction(w, "c1", "wow", { key: "a", on: false });
      expect(await claim(w, bo)).toEqual({ kind: "empty" });
    });

    it("leaves out a revoked link's reactions, and those of a project in the trash", async () => {
      const w = await world();
      const p2 = await anotherProject(w, 2);
      const bo = await dailyNoClaim(w, "bo");
      await guestComment(w, "c1");
      await guestComment(p2, "a1");
      await w.db.query("DELETE FROM guest_notifications");
      await guestReaction(w, "c1");
      await guestReaction(p2, "a1");
      await revokeShare(w.services, w.share);
      await w.db.query("UPDATE projects SET deleted_at = now() WHERE id = $1", [p2.projectId]);
      expect(await claim(w, bo)).toEqual({ kind: "empty" });
      expect(await sends(w.db, w.workspaceId)).toEqual([]);
    });

    it("gives nothing to members who get client activity as it comes, nor to those with it off", async () => {
      const w = await world();
      const immediate = await memberWith(
        w.db,
        w.workspaceId,
        `im-${w.workspaceId}@acme.test`,
        "immediate",
      );
      await memberWith(w.db, w.workspaceId, `off-${w.workspaceId}@acme.test`, "off");
      await guestComment(w, "c1");
      await w.db.query("DELETE FROM guest_notifications");
      await guestReaction(w, "c1");
      expect(await dueDigests(w.db, TOMORROW(), 10)).toEqual([]);
      expect(await runDigest(w.db, notifyTestDeps())).toMatchObject({ due: 0, digests: 0 });
      expect(
        await claimDigest(
          w.db,
          { userId: immediate, workspaceId: w.workspaceId },
          TOMORROW(),
          notifyTestDeps(),
        ),
      ).toEqual({ kind: "skipped" });
      const send = fakeSender();
      await runNotify(w.db, notifyTestDeps(send));
      expect(send.sent).toEqual([]);
      expect(await sends(w.db, w.workspaceId)).toEqual([]);
    });

    it("a guest's rename the next day doesn't put yesterday's reaction in today's digest", async () => {
      const w = await world();
      const bo = await dailyNoClaim(w, "bo");
      await guestComment(w, "c1", { body: "Hero copy" });
      await w.db.query("DELETE FROM guest_notifications");
      await guestReaction(w, "c1", "love", { key: "a", name: "Cleo" });
      const row = () =>
        w.db.query<{ at: string; seq: string }>(
          "SELECT reacted_at::text AS at, seq::text AS seq FROM squint_share_reactions WHERE share_id = $1",
          [w.shareId],
        );
      const before = (await row()).rows[0];
      expect(await claim(w, bo)).toMatchObject({ kind: "send" });
      await guestReaction(w, "c1", "love", { key: "a", name: "Cleo Park" });
      const after = (await row()).rows[0];
      expect(after?.at).toBe(before?.at);
      expect(Number(after?.seq)).toBeGreaterThan(Number(before?.seq));
      expect(await claim(w, bo)).toEqual({ kind: "empty" });
    });

    it("never says anything of members' reactions (D30)", async () => {
      const w = await world();
      const bo = await dailyNoClaim(w, "bo");
      await guestComment(w, "c1", { body: "Hero copy" });
      await w.db.query("DELETE FROM guest_notifications");
      await w.db.query(
        `INSERT INTO comments (project_id, id, x, y, body, author_name, origin)
         VALUES ($1, 'c1', 1, 1, 'Hero copy', 'Cleo', 'client')`,
        [w.projectId],
      );
      await w.db.query(
        `INSERT INTO comment_reactions (project_id, comment_id, reaction, origin, actor_key,
           actor_user_id, actor_name, created_at)
         VALUES ($1, 'c1', 'love', 'team', $2::uuid::text, $2::uuid, 'Ana', now() - interval '5 minutes')`,
        [w.projectId, w.owner.userId],
      );
      const { rows } = await w.db.query("SELECT 1 FROM comment_reactions WHERE project_id = $1", [
        w.projectId,
      ]);
      expect(rows).toHaveLength(1);
      expect(await claim(w, bo)).toEqual({ kind: "empty" });
    });
  });
});
