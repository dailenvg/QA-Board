import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeSender,
  notifyDatabases,
  notifyTestDeps,
  sends,
  untriedSend,
} from "@/test/notify-fixture";
import {
  ageMemberThrottle,
  assign,
  memberOutbox,
  teamComment,
  teamReply,
  teamWorld,
  type TeamWorld,
} from "@/test/team-notify-fixture";
import { NOW, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { changeComment } from "../workspace/comments";
import { removeMember } from "../workspace/members/remove-member";
import { changeReply } from "../workspace/replies";
import { deliver } from "./deliver";
import { flushDueMembers, flushMember } from "./flush-member";
import { NOTIFY_KEEP_MS, pruneNotifications } from "./prune-notifications";
import { runNotify } from "./run-notify";
import { recipientsFor, saveGuestActivity, saveTeamActivity } from "./settings";
import { unsubscribe } from "./unsubscribe";
import { unsubscribeToken, verifyUnsubscribeToken } from "./unsubscribe-token";

/**
 * Mention and assignment emails (064, D31-D36): only what's new queues, in
 * the write's transaction; a flush claims a member's rows, leaves out what
 * no longer stands, and freezes one `team` send, at most one per member
 * every 5 minutes, under the team cap.
 */

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

const flush = (w: TeamWorld, userId: string, teamCap?: number) =>
  flushMember(w.db, w.workspaceId, userId, notifyTestDeps(undefined, 40, teamCap));

const queued = async (w: TeamWorld, { pendingOnly = false } = {}) =>
  (await memberOutbox(w.db, w.workspaceId))
    .filter((row) => !pendingOnly || !row.claimed)
    .map((row) => ({
      to: row.user_id === w.ben ? "ben" : row.user_id === w.cy ? "cy" : "ana",
      kind: row.kind,
      item: row.reply_id ?? row.comment_id,
    }));

/**
 * Marks every queued row claimed, as a flush does: past the unique index on unclaimed rows, a
 * repeat would queue again, so what's queued next is only what the write itself queued.
 */
const claimAll = (w: TeamWorld) =>
  w.db.query("UPDATE member_notifications SET claimed_at = now() WHERE workspace_id = $1", [
    w.workspaceId,
  ]);

describe.each(notifyDatabases)("mention and assignment emails (%s)", (_name, open) => {
  async function world(): Promise<TeamWorld> {
    const { db, close } = await open();
    closers.push(close);
    return teamWorld(db);
  }

  describe("queuing", () => {
    it("queues each member a comment mentions, never its author", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben, w.cy, w.ana] });
      expect(await queued(w)).toEqual([
        { to: "ben", kind: "mention", item: "c1" },
        { to: "cy", kind: "mention", item: "c1" },
      ]);
    });

    it("queues only the mentions an edit adds", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben] });
      await claimAll(w);
      const patch = { body: "Hi @Ben Ito and @Cy Lee", mentions: [w.key(w.ben), w.key(w.cy)] };
      await changeComment(
        w.db,
        w.workspaceId,
        w.projectId,
        "c1",
        patch,
        NOW,
        { userId: w.ana },
        true,
      );
      // Ben's mention was already emailed (claimed): the edit keeps it, and queues only Cy.
      expect(await queued(w, { pendingOnly: true })).toEqual([
        { to: "cy", kind: "mention", item: "c1" },
      ]);
    });

    it("queues a reply's new mentions, and an edit's added ones", async () => {
      const w = await world();
      await teamComment(w, "c1");
      await teamReply(w, "c1", "r1", { by: w.ben, mentioning: [w.cy, w.ben] });
      const target = { projectId: w.projectId, commentId: "c1", id: "r1" };
      const patch = { body: "@Cy Lee @Ana Ruiz", mentions: [w.key(w.cy), w.key(w.ana)] };
      await changeReply(w.db, w.workspaceId, target, patch, NOW, { userId: w.ben }, true);
      expect(await queued(w)).toEqual([
        { to: "cy", kind: "mention", item: "r1" },
        { to: "ana", kind: "mention", item: "r1" },
      ]);
    });

    it("queues a mention in a team-only comment (D24)", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben], teamOnly: true });
      expect(await queued(w)).toEqual([{ to: "ben", kind: "mention", item: "c1" }]);
    });

    it("queues nothing for an Undo bringing a comment or a reply back", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben], restore: true, createdAt: NOW - 5000 });
      await teamReply(w, "c1", "r1", { mentioning: [w.cy], restore: true });
      expect(await queued(w)).toEqual([]);
      const { rows } = await w.db.query("SELECT 1 FROM comment_mentions");
      expect(rows, "the mentions themselves are written").toHaveLength(2);
    });

    it("queues an assignment to someone else, but not unassigning, a self-assign or no change", async () => {
      const w = await world();
      await teamComment(w, "c1");
      await assign(w, "c1", w.ana);
      await assign(w, "c1", null);
      await assign(w, "c1", w.ben, w.cy);
      expect(await queued(w)).toEqual([{ to: "ben", kind: "assigned", item: "c1" }]);
      // Ben's email already went (claimed): assigning him again changes nothing and queues nothing.
      await claimAll(w);
      await assign(w, "c1", w.ben, w.ana);
      await assign(w, "c1", w.cy, w.ana, false);
      expect(await queued(w, { pendingOnly: true })).toEqual([]);
    });

    it("absorbs a repeat before the flush", async () => {
      const w = await world();
      await teamComment(w, "c1");
      await assign(w, "c1", w.ben);
      await assign(w, "c1", w.cy);
      await assign(w, "c1", w.ben);
      expect(await queued(w)).toEqual([
        { to: "ben", kind: "assigned", item: "c1" },
        { to: "cy", kind: "assigned", item: "c1" },
      ]);
    });

    it("queues nothing while emails are off (notify false)", async () => {
      const w = await world();
      await teamComment(w, "c1");
      const patch = { body: "@Ben Ito", mentions: [w.key(w.ben)] };
      await changeComment(
        w.db,
        w.workspaceId,
        w.projectId,
        "c1",
        patch,
        NOW,
        { userId: w.ana },
        false,
      );
      expect(await queued(w)).toEqual([]);
    });

    it("drops a member's queued rows when they're removed", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben, w.cy] });
      const owner = { userId: w.ana, workspaceId: w.workspaceId };
      expect(await removeMember(w.db, owner, w.ben, NOW)).toEqual({ ok: true });
      expect((await queued(w)).map((row) => row.to)).toEqual(["cy"]);
    });
  });

  describe("flushing", () => {
    it("sends the first at once, then holds the next for 5 minutes, per member", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben, w.cy] });
      const first = await flush(w, w.ben);
      expect(first).toEqual(expect.any(String));
      await teamComment(w, "c2", { mentioning: [w.ben] });
      expect(await flush(w, w.ben)).toBeNull();
      expect(await flush(w, w.cy), "Cy has their own throttle").toEqual(expect.any(String));
      await ageMemberThrottle(w.db, w, w.ben, 4);
      expect(await flush(w, w.ben)).toBeNull();
      await ageMemberThrottle(w.db, w, w.ben, 2);
      const second = await flush(w, w.ben);
      const rows = await sends(w.db, w.workspaceId);
      expect(rows.map((row) => row.id)).toEqual([first, expect.any(String), second]);
      const email = rows[2]?.emails[0];
      expect(email?.subject).toBe(`Ana Ruiz mentioned you in Project ${w.projectId}`);
      expect(email?.to).toMatch(/^ben-team-\d+@acme\.test$/);
      expect((await memberOutbox(w.db, w.workspaceId)).every((row) => row.claimed)).toBe(true);
    });

    it("freezes one team send with no project, its own unsubscribe link and headers", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben] });
      await assign(w, "c1", w.ben, w.cy);
      const id = await flush(w, w.ben);
      const { rows } = await w.db.query<{ kind: string; project_id: string | null }>(
        "SELECT kind, project_id FROM notify_sends WHERE id = $1",
        [id],
      );
      expect(rows).toEqual([{ kind: "team", project_id: null }]);
      const [send] = await sends(w.db, w.workspaceId);
      const email = send?.emails[0];
      expect(send?.email_count).toBe(1);
      expect(email?.userId).toBe(w.ben);
      expect(email?.subject).toBe(`1 mention and 1 assignment in Project ${w.projectId}`);
      expect(email?.from).toMatch(/ via Squint" <hello@squint\.test>$/);
      const header = email?.headers?.["List-Unsubscribe"] ?? "";
      const token = decodeURIComponent(/[?&]t=([^>&]+)/.exec(header)?.[1] ?? "");
      expect(verifyUnsubscribeToken(token, TEST_AUTH_SECRET)).toEqual({
        userId: w.ben,
        workspaceId: w.workspaceId,
        kind: "team_activity",
      });
      expect(email?.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      expect(await memberOutbox(w.db, w.workspaceId)).toEqual([
        expect.objectContaining({ claimed: true, send_id: id }),
        expect.objectContaining({ claimed: true, send_id: id }),
      ]);
    });

    it("leaves out a mention edited out and a comment reassigned, and still claims them", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben] });
      await teamComment(w, "c2");
      await assign(w, "c2", w.ben);
      await teamComment(w, "c3", { mentioning: [w.ben], body: "Still here" });
      const patch = { body: "Never mind", mentions: [] };
      await changeComment(
        w.db,
        w.workspaceId,
        w.projectId,
        "c1",
        patch,
        NOW,
        { userId: w.ana },
        true,
      );
      await assign(w, "c2", w.cy);
      await flush(w, w.ben);
      const email = (await sends(w.db, w.workspaceId))[0]?.emails[0];
      expect(email?.subject).toBe(`Ana Ruiz mentioned you in Project ${w.projectId}`);
      expect(email?.text).toContain("Still here");
      expect(email?.text).not.toContain("Never mind");
      const ben = (await memberOutbox(w.db, w.workspaceId)).filter((row) => row.user_id === w.ben);
      expect(ben.every((row) => row.claimed)).toBe(true);
    });

    it("leaves out a reply deleted since, and a comment deleted since", async () => {
      const w = await world();
      await teamComment(w, "c1");
      await teamReply(w, "c1", "r1", { mentioning: [w.ben] });
      await teamComment(w, "c2", { mentioning: [w.ben] });
      await w.db.query("DELETE FROM comment_replies WHERE id = 'r1'");
      await w.db.query("DELETE FROM comments WHERE id = 'c2'");
      expect(await flush(w, w.ben)).toBeNull();
      expect(await sends(w.db, w.workspaceId)).toEqual([]);
    });

    it.each([
      ["trashed", "deleted_at = now()"],
      ["archived", "archived_at = now()"],
    ])(
      "a project %s before the flush: its items are claimed, and no email goes",
      async (_state, change) => {
        const w = await world();
        await teamComment(w, "c1", { mentioning: [w.ben] });
        await w.db.query(`UPDATE projects SET ${change} WHERE id = $1`, [w.projectId]);
        expect(await flush(w, w.ben)).toBeNull();
        expect(await sends(w.db, w.workspaceId)).toEqual([]);
        expect(await memberOutbox(w.db, w.workspaceId)).toEqual([
          expect.objectContaining({ claimed: true, send_id: null }),
        ]);
      },
    );

    it("claims with no send for a member set to Off, an account leaving, or a closed workspace", async () => {
      const w = await world();
      await w.db.transaction((tx) =>
        saveTeamActivity(tx, { userId: w.ben, workspaceId: w.workspaceId }, "off"),
      );
      await w.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [w.cy]);
      await teamComment(w, "c1", { mentioning: [w.ben, w.cy] });
      expect(await flush(w, w.ben)).toBeNull();
      expect(await flush(w, w.cy)).toBeNull();
      await w.db.query("UPDATE users SET deleted_at = NULL WHERE id = $1", [w.cy]);
      await w.db.query("UPDATE workspaces SET suspended_at = now() WHERE id = $1", [w.workspaceId]);
      await teamComment(w, "c2", { mentioning: [w.cy] });
      expect(await flush(w, w.cy)).toBeNull();
      expect(await sends(w.db, w.workspaceId)).toEqual([]);
      expect((await memberOutbox(w.db, w.workspaceId)).every((row) => row.claimed)).toBe(true);
    });

    it("gets the email to a member whose client activity is Off: the two settings are apart", async () => {
      const w = await world();
      await w.db.transaction((tx) =>
        saveGuestActivity(tx, { userId: w.ben, workspaceId: w.workspaceId }, "off"),
      );
      await teamComment(w, "c1", { mentioning: [w.ben] });
      expect(await flush(w, w.ben)).toEqual(expect.any(String));
    });

    it("holds a send over the team cap until 00:00 UTC, never dropped", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben, w.cy] });
      const sender = fakeSender();
      const deps = notifyTestDeps(sender, 40, 1);
      const benSend = await flushMember(w.db, w.workspaceId, w.ben, deps);
      expect(await deliver(w.db, benSend ?? "", deps)).toBe("sent");
      await flushMember(w.db, w.workspaceId, w.cy, deps);
      const rows = await sends(w.db, w.workspaceId);
      expect(rows.map((row) => row.state)).toEqual(["sent", "held"]);
      expect(rows[1]?.due_in).toBeGreaterThan(0);
    });

    it("the notify cron flushes due members beside projects, and delivers", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben] });
      await assign(w, "c1", w.cy);
      const sender = fakeSender();
      const report = await runNotify(w.db, notifyTestDeps(sender));
      expect(report.members).toEqual({ flushed: 2, sends: 2, failed: 0 });
      expect(report.delivered.sent).toBe(2);
      expect(sender.sent.map((sent) => sent.emails[0]?.subject).sort()).toEqual([
        `Ana Ruiz assigned you a comment in Project ${w.projectId}`,
        `Ana Ruiz mentioned you in Project ${w.projectId}`,
      ]);
    });

    it("flushDueMembers skips a throttled member and keeps to one workspace when asked", async () => {
      const w = await world();
      const other = await teamWorld(w.db);
      await teamComment(w, "c1", { mentioning: [w.ben] });
      await flush(w, w.ben);
      await teamComment(w, "c2", { mentioning: [w.ben, w.cy] });
      await teamComment(other, "c1", { mentioning: [other.ben] });
      const window = { limit: 50, deadline: Date.now() + 9e3, workspaceId: w.workspaceId };
      const report = await flushDueMembers(w.db, notifyTestDeps(), window);
      expect(report).toMatchObject({ members: 1, failed: 0 });
      expect(await sends(w.db, other.workspaceId)).toEqual([]);
    });

    it("the daily cleanup deletes team outbox rows past 8 days", async () => {
      const w = await world();
      await teamComment(w, "c1", { mentioning: [w.ben, w.cy] });
      await w.db.query(
        "UPDATE member_notifications SET created_at = now() - interval '9 days' WHERE user_id = $1",
        [w.ben],
      );
      expect(await pruneNotifications(w.db, Date.now())).toBeGreaterThanOrEqual(1);
      expect((await queued(w)).map((row) => row.to)).toEqual(["cy"]);
      expect(NOTIFY_KEEP_MS).toBe(8 * 24 * 60 * 60 * 1000);
    });
  });

  describe("the setting", () => {
    const setting = async (db: Database, w: TeamWorld, userId: string) => {
      const { rows } = await db.query<{ guest: string | null; team: string | null; span: unknown }>(
        `SELECT guest_activity AS guest, team_activity AS team, digest_sent_through AS span
         FROM member_notification_settings WHERE user_id = $1 AND workspace_id = $2`,
        [userId, w.workspaceId],
      );
      return rows[0];
    };

    it("saveTeamActivity on a new row leaves client activity null, the role's default", async () => {
      const w = await world();
      const ben = { userId: w.ben, workspaceId: w.workspaceId };
      expect(await w.db.transaction((tx) => saveTeamActivity(tx, ben, "off"))).toBe(true);
      expect(await setting(w.db, w, w.ben)).toEqual({ guest: null, team: "off", span: null });
      // Client activity still follows the role: Ana gets it as the owner, and not once a member.
      const ana = { userId: w.ana, workspaceId: w.workspaceId };
      await w.db.transaction((tx) => saveTeamActivity(tx, ana, "off"));
      const asTheyCome = await recipientsFor(w.db, w.workspaceId, "immediate");
      expect(asTheyCome.map((recipient) => recipient.userId)).toEqual([w.ana]);
      await w.db.query("UPDATE memberships SET role = 'member' WHERE user_id = $1", [w.ana]);
      expect(await recipientsFor(w.db, w.workspaceId, "immediate")).toEqual([]);
    });

    it("switching client activity from that null to daily starts the digest span", async () => {
      const w = await world();
      const ben = { userId: w.ben, workspaceId: w.workspaceId };
      await w.db.transaction((tx) => saveTeamActivity(tx, ben, "off"));
      await w.db.transaction((tx) => saveGuestActivity(tx, ben, "daily"));
      const saved = await setting(w.db, w, w.ben);
      expect(saved).toMatchObject({ guest: "daily", team: "off" });
      expect(saved?.span).not.toBeNull();
    });

    it("saveGuestActivity on a new row leaves the team setting null, the role's default", async () => {
      const w = await world();
      const ben = { userId: w.ben, workspaceId: w.workspaceId };
      await w.db.transaction((tx) => saveGuestActivity(tx, ben, "immediate"));
      expect(await setting(w.db, w, w.ben)).toMatchObject({ guest: "immediate", team: null });
    });

    it("team Off drops only team sends, and leaves batches and digests", async () => {
      const w = await world();
      await w.db.transaction((tx) =>
        saveGuestActivity(tx, { userId: w.ben, workspaceId: w.workspaceId }, "immediate"),
      );
      await teamComment(w, "c1", { mentioning: [w.ben] });
      const teamId = await flush(w, w.ben);
      const batch = await untriedSend(w.db, "batch", w.workspaceId, [w.ana, w.ben]);
      const digest = await untriedSend(w.db, "digest", w.workspaceId, [w.ben]);
      await w.db.transaction((tx) =>
        saveTeamActivity(tx, { userId: w.ben, workspaceId: w.workspaceId }, "off"),
      );
      const states = new Map((await sends(w.db, w.workspaceId)).map((row) => [row.id, row]));
      expect(states.get(teamId ?? "")?.state).toBe("cancelled");
      expect(states.get(batch)?.emails.map((email) => email.userId)).toEqual([w.ana, w.ben]);
      expect(states.get(digest)?.state).toBe("pending");
    });

    it("answers false for someone no longer a member, and saves nothing", async () => {
      const w = await world();
      await w.db.query("DELETE FROM memberships WHERE user_id = $1", [w.ben]);
      const ben = { userId: w.ben, workspaceId: w.workspaceId };
      expect(await w.db.transaction((tx) => saveTeamActivity(tx, ben, "off"))).toBe(false);
      expect(await setting(w.db, w, w.ben)).toBeUndefined();
    });
  });
  describe("unsubscribing by kind (D35)", () => {
    const choices = async (w: TeamWorld, userId: string) => {
      const { rows } = await w.db.query<{ guest: string | null; team: string | null }>(
        `SELECT guest_activity AS guest, team_activity AS team FROM member_notification_settings
         WHERE user_id = $1 AND workspace_id = $2`,
        [userId, w.workspaceId],
      );
      return rows[0];
    };

    /** Ben on As they come for both, in an untried batch and an untried team send. */
    async function queuedForBen() {
      const w = await world();
      const ben = { userId: w.ben, workspaceId: w.workspaceId };
      await w.db.transaction((tx) => saveGuestActivity(tx, ben, "immediate"));
      const batch = await untriedSend(w.db, "batch", w.workspaceId, [w.ben]);
      const team = await untriedSend(w.db, "team", w.workspaceId, [w.ben]);
      const state = async () =>
        new Map((await sends(w.db, w.workspaceId)).map((row) => [row.id, row.state]));
      return { w, ben, batch, team, state };
    }

    it("a team token turns off only team emails, and prunes only team sends", async () => {
      const { w, ben, batch, team, state } = await queuedForBen();
      const token = unsubscribeToken({ ...ben, kind: "team_activity" }, TEST_AUTH_SECRET);
      expect(await unsubscribe(w.db, token, TEST_AUTH_SECRET)).toEqual({
        workspaceName: expect.any(String) as unknown,
        kind: "team_activity",
      });
      expect(await choices(w, w.ben)).toEqual({ guest: "immediate", team: "off" });
      const states = await state();
      expect(states.get(team)).toBe("cancelled");
      expect(states.get(batch)).toBe("pending");
    });

    it("a client activity token never turns team emails off", async () => {
      const { w, ben, batch, team, state } = await queuedForBen();
      const token = unsubscribeToken(ben, TEST_AUTH_SECRET);
      expect(await unsubscribe(w.db, token, TEST_AUTH_SECRET)).toMatchObject({
        kind: "guest_activity",
      });
      expect(await choices(w, w.ben)).toEqual({ guest: "off", team: null });
      const states = await state();
      expect(states.get(batch)).toBe("cancelled");
      expect(states.get(team)).toBe("pending");
    });
  });
});
