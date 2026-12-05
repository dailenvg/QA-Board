import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ageThrottle,
  guestComment,
  guestReply,
  guestSignOff,
  memberWith,
  notifyDatabases,
  notifyTestDeps,
  notifyWorld,
  outbox,
  sends,
  setChoice,
  type NotifyWorld,
} from "@/test/notify-fixture";
import { NOW, PNG, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { emailsToday } from "./daily-cap";
import { CLIENT_KINDS } from "./send-kinds";
import { flushDue, flushProject, sendSize } from "./flush";
import { dailyEmailCap } from "./notify-enabled";
import { verifyUnsubscribeToken } from "./unsubscribe-token";

/**
 * Claiming outbox rows into frozen sends: the first at once, then one batch
 * per project every 5 minutes, a sign-off at once; recipients and the daily
 * cap resolved at the claim; the email rendered from the link's rows.
 */

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const flush = (world: NotifyWorld, cap?: number) =>
  flushProject(world.db, world.workspaceId, world.projectId, notifyTestDeps(undefined, cap));

/** Seconds from the database's now() to the next 00:00 UTC. */
async function toMidnight(db: Database): Promise<number> {
  const { rows } = await db.query<{ seconds: number }>(
    `SELECT extract(epoch FROM (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
       + interval '1 day' - now())::float8 AS seconds`,
  );
  return rows[0]?.seconds ?? 0;
}

describe("sendSize", () => {
  it("is Resend's 100 or the daily cap, whichever is smaller, and at least 1", () => {
    expect(sendSize(40)).toBe(40);
    expect(sendSize(3)).toBe(3);
    expect(sendSize(500)).toBe(100);
    expect(sendSize(0)).toBe(1);
    // NOTIFY_DAILY_EMAIL_CAP set to 0 or nonsense reads as the default, 40.
    expect(sendSize(dailyEmailCap({ NOTIFY_DAILY_EMAIL_CAP: "0" }))).toBe(40);
    expect(sendSize(dailyEmailCap({ NOTIFY_DAILY_EMAIL_CAP: "lots" }))).toBe(40);
  });
});

describe.each(notifyDatabases)("flushing a project's outbox (%s)", (_name, open) => {
  async function world() {
    const { db, close } = await open();
    closers.push(close);
    return notifyWorld(db);
  }

  it("sends the first comment at once, then holds the next for 5 minutes from that claim", async () => {
    const w = await world();
    await guestComment(w, "c1");
    const [first] = await flush(w);
    expect(first).toBeDefined();
    expect(await outbox(w.db, w.workspaceId)).toEqual([
      { kind: "comment", item_id: "c1", claimed: true, send_id: first },
    ]);
    await guestComment(w, "c2");
    expect(await flush(w)).toEqual([]);
    expect((await outbox(w.db, w.workspaceId))[1]).toMatchObject({ item_id: "c2", claimed: false });
    await ageThrottle(w.db, w, 4);
    expect(await flush(w)).toEqual([]);
    await ageThrottle(w.db, w, 2);
    const [second] = await flush(w);
    const rows = await sends(w.db, w.workspaceId);
    expect(rows.map((row) => row.id)).toEqual([first, second]);
    expect(rows[1]?.emails[0]?.subject).toBe("Cleo commented on Project " + w.projectId);
  });

  it("sends a sign-off at once, inside the throttle, carrying what was waiting", async () => {
    const w = await world();
    await guestComment(w, "c1");
    await flush(w);
    await guestComment(w, "c2", { body: "Footer overlaps" });
    await guestSignOff(w, "All done.");
    const made = await flush(w);
    expect(made).toHaveLength(1);
    const email = (await sends(w.db, w.workspaceId))[1]?.emails[0];
    expect(email?.subject).toBe(`Cleo finished reviewing Project ${w.projectId}`);
    expect(email?.text).toContain("Also new");
    expect(email?.text).toContain("Footer overlaps");
    expect((await outbox(w.db, w.workspaceId)).every((row) => row.claimed)).toBe(true);
  });

  it("claims and throttles even when nobody gets the email", async () => {
    const w = await world();
    await setChoice(w.db, w.owner.userId, w.workspaceId, "off");
    await guestComment(w, "c1");
    expect(await flush(w)).toEqual([]);
    expect(await outbox(w.db, w.workspaceId)).toEqual([
      { kind: "comment", item_id: "c1", claimed: true, send_id: null },
    ]);
    const { rows } = await w.db.query("SELECT 1 FROM notify_throttle WHERE project_id = $1", [
      w.projectId,
    ]);
    expect(rows).toHaveLength(1);
  });

  it("skips an item deleted since it was posted", async () => {
    const w = await world();
    await guestComment(w, "c1", { body: "Gone soon" });
    await guestComment(w, "c2", { body: "Still here" });
    await w.services.store.deleteComments(w.shareId, ["c1"]);
    await flush(w);
    const [email] = (await sends(w.db, w.workspaceId))[0]?.emails ?? [];
    expect(email?.subject).toBe(`Cleo commented on Project ${w.projectId}`);
    expect(email?.text).toContain("Still here");
    expect(email?.text).not.toContain("Gone soon");
  });

  it("makes no send when every item was deleted", async () => {
    const w = await world();
    await guestComment(w, "c1");
    await w.services.store.deleteComments(w.shareId, ["c1"]);
    expect(await flush(w)).toEqual([]);
    expect((await outbox(w.db, w.workspaceId))[0]?.claimed).toBe(true);
  });

  it("numbers comments as clients do: by data.createdAt, not by when they became visible", async () => {
    const w = await world();
    const owner = { id: "t1", x: 1, y: 1, body: "Ours", author: "Ana", status: "active" as const };
    await w.services.store.upsertComment(
      w.shareId,
      { ...owner, createdAt: NOW + 10, updatedAt: NOW + 10, snapshotId: "snap-1" },
      "owner",
    );
    // c-early is posted first but confirmed (its crop stored) after c-late is visible.
    const { store } = w.services;
    const claim = { claim: randomUUID(), cropKey: `crop:c-early:${randomUUID()}` };
    const early = {
      id: "c-early",
      x: 1,
      y: 1,
      body: "Early",
      author: "Cleo",
      status: "active" as const,
      createdAt: NOW + 100,
      updatedAt: NOW + 100,
      snapshotId: "snap-1",
      crop: { rect: { x: 0, y: 0, width: 10, height: 10 } },
    };
    await store.insertComment(w.shareId, early, "client", claim);
    await guestComment(w, "c-late", { body: "Late" }, { at: NOW + 200 });
    await store.confirmComment(w.shareId, "c-early", claim.claim);
    await flush(w);
    const text = (await sends(w.db, w.workspaceId))[0]?.emails[0]?.text ?? "";
    expect(text).toContain("Comment 3 · Desktop\nCleo\nLate");
    expect(text).toContain("Comment 2 · Desktop\nCleo\nEarly");
    expect(text.indexOf("Late")).toBeLessThan(text.indexOf("Early"));
  });

  it("renders a reply under its comment's number, with its screenshot", async () => {
    const w = await world();
    const rect = { rect: { x: 0, y: 0, width: 10, height: 10 } };
    await guestComment(w, "c1", { crop: rect, priority: "must" }, { crop: PNG });
    await flush(w);
    await guestReply(w, "r1", "c1");
    await ageThrottle(w.db, w, 6);
    await flush(w);
    const email = (await sends(w.db, w.workspaceId))[1]?.emails[0];
    expect(email?.subject).toBe(`Dev replied on Project ${w.projectId}`);
    expect(email?.text).toContain("Reply to comment 1\n> Comment c1\nDev\nReply r1");
    expect(email?.html).toContain('alt="Screenshot at comment 1"');
    expect(email?.html).toContain("https://squint.test/api/notify/crops/");
    expect(email?.html).toContain(`https://squint.test/p/${w.projectId}?comment=c1`);
  });

  it("freezes one email per recipient, from the workspace's sender, with its account", async () => {
    const w = await world();
    const bo = await memberWith(w.db, w.workspaceId, "bo@acme.test", "immediate");
    await memberWith(w.db, w.workspaceId, "cy@acme.test", null);
    await guestComment(w, "c1");
    await flush(w);
    const [send] = await sends(w.db, w.workspaceId);
    expect(send).toMatchObject({ state: "pending", attempts: 0, email_count: 2 });
    expect(send?.emails.map((email) => [email.userId, email.to])).toEqual([
      [w.owner.userId, expect.stringMatching(/^owner-/)],
      [bo, "bo@acme.test"],
    ]);
    expect(send?.emails[0]?.from).toMatch(/^".+ via Squint" <hello@squint\.test>$/);
  });

  it("gives each frozen email its recipient's own unsubscribe link and List-Unsubscribe headers", async () => {
    const w = await world();
    const bo = await memberWith(w.db, w.workspaceId, "bo@acme.test", "immediate");
    await guestComment(w, "c1");
    await flush(w);
    const [send] = await sends(w.db, w.workspaceId);
    const emails = send?.emails ?? [];
    expect(emails).toHaveLength(2);
    const tokens = emails.map((email) => {
      const header = email.headers?.["List-Unsubscribe"] ?? "";
      const match = /^<https:\/\/squint\.test\/api\/notify\/unsubscribe\?t=([^>]+)>$/.exec(header);
      expect(email.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      const token = decodeURIComponent(match?.[1] ?? "");
      const page = `https://squint.test/notifications/unsubscribe?t=${encodeURIComponent(token)}`;
      expect(email.text).toContain(`Unsubscribe: ${page}`);
      expect(email.html).toContain(`<a href="${page}"`);
      return verifyUnsubscribeToken(token, TEST_AUTH_SECRET);
    });
    expect(tokens).toEqual([
      { userId: w.owner.userId, workspaceId: w.workspaceId, kind: "guest_activity" },
      { userId: bo, workspaceId: w.workspaceId, kind: "guest_activity" },
    ]);
    expect(emails[0]?.html).not.toBe(emails[1]?.html);
    expect(emails[0]?.subject).toBe(emails[1]?.subject);
  });

  it("splits more than 100 recipients over several sends of at most 100", async () => {
    const w = await world();
    for (let index = 0; index < 120; index += 1) {
      await memberWith(w.db, w.workspaceId, `m${index}@acme.test`, "immediate");
    }
    await guestComment(w, "c1");
    const made = await flush(w, 1000);
    expect(made).toHaveLength(2);
    const rows = await sends(w.db, w.workspaceId);
    expect(rows.map((row) => row.email_count).sort((a, b) => a - b)).toEqual([21, 100]);
    expect(new Set(rows.flatMap((row) => row.emails.map((email) => email.to))).size).toBe(121);
    expect(new Set(made).size).toBe(2);
  });

  it("holds a send that would pass the daily cap until 00:00 UTC, dropping nothing", async () => {
    const w = await world();
    await memberWith(w.db, w.workspaceId, "bo@acme.test", "immediate");
    // One email already went today: a send of 2 would pass a cap of 2.
    await w.db.query(
      `INSERT INTO notify_sends (id, kind, workspace_id, emails, email_count, state, sent_at)
       VALUES ($1, 'batch', $2, '[]', 1, 'sent', now())`,
      [randomUUID(), w.workspaceId],
    );
    await guestComment(w, "c1");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await flush(w, 2);
    const send = (await sends(w.db, w.workspaceId)).at(-1);
    expect(send).toMatchObject({ state: "held", email_count: 2 });
    expect(Math.abs((send?.due_in ?? 0) - (await toMidnight(w.db)))).toBeLessThan(5);
  });

  it("counts a UTC calendar day of sends, digests included, for the cap", async () => {
    const w = await world();
    const insert = (kind: string, count: number, sentAt: string) =>
      w.db.query(
        `INSERT INTO notify_sends (id, kind, workspace_id, emails, email_count, state, sent_at)
         VALUES ($1, $2, $3, '[]', $4, 'sent', ${sentAt})`,
        [randomUUID(), kind, w.workspaceId, count],
      );
    const today = "(date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')";
    await insert("digest", 30, `${today} + interval '1 second'`);
    await insert("batch", 9, today);
    await insert("batch", 100, `${today} - interval '1 second'`);
    expect(await emailsToday(w.db, CLIENT_KINDS)).toBe(39);
    await guestComment(w, "c1");
    await flush(w, 40);
    expect((await sends(w.db, w.workspaceId)).at(-1)?.state).toBe("pending");
    await insert("digest", 1, "now()");
    await guestComment(w, "c2");
    await ageThrottle(w.db, w, 6);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await flush(w, 40);
    expect((await sends(w.db, w.workspaceId)).at(-1)?.state).toBe("held");
  });

  it("names a website comment from before snapshots Live page, and one whose snapshot went", async () => {
    const w = await world();
    await guestComment(w, "c-live", { snapshotId: undefined, body: "On the live site" });
    const gone = {
      id: "c-gone",
      x: 1,
      y: 1,
      body: "Its snapshot went",
      author: "Cleo",
      status: "active" as const,
      createdAt: NOW + 2000,
      updatedAt: NOW + 2000,
      snapshotId: "snap-deleted",
    };
    await w.services.store.insertComment(w.shareId, gone, "client");
    await flush(w);
    const text = (await sends(w.db, w.workspaceId))[0]?.emails[0]?.text ?? "";
    expect(text).toContain("Comment 1 · Live page\nCleo\nOn the live site");
    expect(text).toContain("Comment 2 · Snapshot unavailable\nCleo\nIts snapshot went");
  });

  it("flushDue takes the projects waiting longest first", async () => {
    const w = await world();
    const older = await notifyWorld(w.db);
    await guestComment(w, "c1");
    await guestComment(older, "c1");
    await w.db.query(
      "UPDATE guest_notifications SET created_at = now() - interval '1 hour' WHERE workspace_id = $1",
      [older.workspaceId],
    );
    const deadline = Date.now() + 10_000;
    const due = await flushDue(w.db, notifyTestDeps(), { limit: 1, deadline });
    expect(due.projects).toBe(1);
    expect((await outbox(w.db, older.workspaceId))[0]?.claimed).toBe(true);
    expect((await outbox(w.db, w.workspaceId))[0]?.claimed).toBe(false);
  });

  it("flushDue takes only projects that are due", async () => {
    const w = await world();
    await guestComment(w, "c1");
    await flush(w);
    await guestComment(w, "c2");
    const deadline = Date.now() + 10_000;
    expect(await flushDue(w.db, notifyTestDeps(), { limit: 50, deadline })).toEqual({
      projects: 0,
      sends: [],
      failed: 0,
    });
    await ageThrottle(w.db, w, 6);
    const due = await flushDue(w.db, notifyTestDeps(), { limit: 50, deadline });
    expect(due).toMatchObject({ projects: 1, failed: 0 });
    expect(due.sends).toHaveLength(1);
  });
});
