import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as DatabaseModule from "@/lib/db/database";
import {
  guestComment,
  letTimePass,
  notifyTestDeps,
  notifyWorld,
  sends,
  setChoice,
} from "@/test/notify-fixture";
import { memberSeat, twoWorkspaces, type Seat } from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import type { Database } from "../db/database";
import { claimDigest } from "./digest";
import { flushProject } from "./flush";

/**
 * `/api/w/<id>/notifications`: a member's own client activity emails, and
 * nobody else's. `PUT` takes Off, As they come and the daily digest. `GET`
 * says why this copy never sends, when it doesn't.
 */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

let db: Database;
let a: Seat;
let b: Seat;

const SENDING = { VERCEL_ENV: "production", RESEND_API_KEY: "re_x", EMAIL_FROM: "a@b.test" };

/** One auth URL throughout, so the session cookie keeps its name whatever VERCEL_ENV says. */
function useEnv(env: Record<string, string>) {
  const pinned = { NOTIFY_LOCAL_SEND: "", AUTH_URL: "https://squint.test", ...env };
  for (const [name, value] of Object.entries(pinned)) {
    vi.stubEnv(name, value);
  }
}

beforeEach(async () => {
  // First: the auth URL names the session cookie the fixtures write.
  useEnv(SENDING);
  ({ db, a, b } = await twoWorkspaces());
  holder.db = db;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const path = (workspaceId: string) => `/api/w/${workspaceId}/notifications`;

const put = (seat: Seat, guestActivity: unknown, workspaceId = seat.workspaceId) =>
  call("PUT", path(workspaceId), { cookie: seat.cookie, body: { guestActivity } });

async function stored(seat: Seat): Promise<string | null> {
  const { rows } = await db.query<{ guest_activity: string }>(
    `SELECT guest_activity FROM member_notification_settings
     WHERE user_id = $1 AND workspace_id = $2`,
    [seat.userId, seat.workspaceId],
  );
  return rows[0]?.guest_activity ?? null;
}

describe("a member's own client activity emails", () => {
  it("GET: the owner's default, the workspace, the address, and that it sends here", async () => {
    const response = await call("GET", path(a.workspaceId), { cookie: a.cookie });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      workspaceId: a.workspaceId,
      workspaceName: expect.any(String) as unknown,
      email: expect.stringMatching(/^owner-/) as unknown,
      guestActivity: "immediate",
      teamActivity: "immediate",
      notSending: null,
    });
  });

  it("GET: a member starts on Off, and sees what they saved", async () => {
    const member = await memberSeat(db, a.workspaceId);
    const read = async () =>
      (await (await call("GET", path(a.workspaceId), { cookie: member.cookie })).json()) as {
        guestActivity: string;
        email: string;
      };
    expect(await read()).toMatchObject({
      guestActivity: "off",
      email: expect.stringMatching(/^member-/) as unknown,
    });
    await setChoice(db, member.userId, a.workspaceId, "immediate");
    expect((await read()).guestActivity).toBe("immediate");
  });

  it.each([
    ["a preview", { ...SENDING, VERCEL_ENV: "preview" }, "site"],
    ["development", { ...SENDING, VERCEL_ENV: "development" }, "site"],
    ["local without the opt-in", { ...SENDING, VERCEL_ENV: "" }, "site"],
    [
      "a preview without Resend",
      { VERCEL_ENV: "preview", RESEND_API_KEY: "", EMAIL_FROM: "" },
      "site",
    ],
    ["production without Resend", { ...SENDING, RESEND_API_KEY: "" }, "email"],
    ["production with the off switch", { ...SENDING, NOTIFY_EMAILS: "off" }, null],
  ])("GET on %s: notSending is %s", async (_where, env, expected) => {
    useEnv(env);
    const response = await call("GET", path(a.workspaceId), { cookie: a.cookie });
    expect(((await response.json()) as { notSending: unknown }).notSending).toBe(expected);
  });

  it("PUT off, immediate and daily save the session's own choice and answer it", async () => {
    const off = await put(a, "off");
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ guestActivity: "off" });
    expect(await stored(a)).toBe("off");
    expect((await put(a, "immediate")).status).toBe(200);
    expect(await stored(a)).toBe("immediate");
    const daily = await put(a, "daily");
    expect(daily.status).toBe(200);
    expect(await daily.json()).toMatchObject({ guestActivity: "daily" });
    expect(await stored(a)).toBe("daily");
  });

  it("PUT daily drops the member from untried batches, in the same request", async () => {
    const w = await notifyWorld(db);
    await guestComment(w, "c1");
    await flushProject(db, w.workspaceId, w.projectId, notifyTestDeps());
    const owner = { userId: w.owner.userId, workspaceId: w.workspaceId, cookie: w.owner.cookie };
    expect((await put(owner, "daily")).status).toBe(200);
    expect((await sends(db, w.workspaceId))[0]?.state).toBe("cancelled");
  });

  it("PUT daily over a saved choice starts the digest's span at the switch (D48)", async () => {
    const w = await notifyWorld(db);
    const owner = { userId: w.owner.userId, workspaceId: w.workspaceId, cookie: w.owner.cookie };
    await setChoice(db, owner.userId, w.workspaceId, "immediate");
    const member = await memberSeat(db, w.workspaceId);
    await setChoice(db, member.userId, w.workspaceId, "off");
    await db.query(
      `UPDATE member_notification_settings SET digest_sent_through = now() - interval '10 days'
       WHERE user_id = $1`,
      [member.userId],
    );
    await guestComment(w, "c1");
    await db.query("UPDATE guest_notifications SET created_at = now() - interval '1 day'");
    for (const seat of [owner, member]) {
      expect((await put(seat, "daily")).status).toBe(200);
      const { rows } = await db.query<{ recent: boolean | null }>(
        `SELECT digest_sent_through > now() - interval '1 minute' AS recent
         FROM member_notification_settings WHERE user_id = $1`,
        [seat.userId],
      );
      expect(rows[0]?.recent).toBe(true);
    }
    await guestComment(w, "c2");
    await letTimePass(db);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const claimed = await claimDigest(db, member, tomorrow, notifyTestDeps());
    expect(claimed.kind).toBe("send");
    const text = (await sends(db, w.workspaceId)).at(-1)?.emails[0]?.text;
    expect(text).toContain("Comment c2");
    expect(text).not.toContain("Comment c1");
  });

  it("PUT refuses anything else, saving nothing", async () => {
    for (const value of ["weekly", "Daily", null, 1]) {
      const response = await put(a, value);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid", field: "guestActivity" });
    }
    expect(await stored(a)).toBeNull();
  });

  it("never reaches another workspace's membership: 404, nothing saved", async () => {
    expect((await call("GET", path(b.workspaceId), { cookie: a.cookie })).status).toBe(404);
    expect((await put(a, "off", b.workspaceId)).status).toBe(404);
    expect(await stored(b)).toBeNull();
  });

  it("changes only the session's own setting, never another member's", async () => {
    const member = await memberSeat(db, a.workspaceId);
    await setChoice(db, member.userId, a.workspaceId, "immediate");
    expect((await put(a, "off")).status).toBe(200);
    expect(await stored(member)).toBe("immediate");
    // The body can't name anyone else: an extra field is ignored.
    const response = await call("PUT", path(a.workspaceId), {
      cookie: member.cookie,
      body: { guestActivity: "off", userId: a.userId },
    });
    expect(response.status).toBe(200);
    expect(await stored(member)).toBe("off");
    expect(await stored(a)).toBe("off");
  });

  it("PUT off drops the member from untried sends, in the same request", async () => {
    const w = await notifyWorld(db);
    await guestComment(w, "c1");
    await flushProject(db, w.workspaceId, w.projectId, notifyTestDeps());
    const owner = { userId: w.owner.userId, workspaceId: w.workspaceId, cookie: w.owner.cookie };
    expect((await put(owner, "off")).status).toBe(200);
    expect((await sends(db, w.workspaceId))[0]?.state).toBe("cancelled");
  });
});
