import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as unsubscribeRoute from "@/app/api/notify/unsubscribe/route";
import type * as DatabaseModule from "@/lib/db/database";
import type * as ResendModule from "@/lib/email/resend";
import type * as NextServer from "next/server";
import { fakeSender, NOTIFY_ENV } from "@/test/notify-fixture";
import { migratedPglite } from "@/test/pglite";
import { memberOutbox } from "@/test/team-notify-fixture";
import {
  addFolder,
  memberSeat,
  NOW,
  seat,
  TEST_AUTH_SECRET,
  URL_PROJECT,
  type Seat,
} from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import type { Database } from "../db/database";
import { personKey } from "../workspace/members/person-key";
import { createProject } from "../workspace/projects";
import { unsubscribeToken } from "./unsubscribe-token";

/**
 * Mention and assignment emails through the routes: a member's write queues
 * in its transaction and flushes after the response (`after`), an Undo's
 * `restore` queues nothing, the setting saves through the notifications
 * route, and a team unsubscribe link answers as its kind. Resend is a fake
 * and `fetch` refuses everything, so nothing can leave the machine.
 */

const holder = vi.hoisted(() => ({
  db: null as Database | null,
  tasks: [] as Array<() => Promise<void>>,
  sender: null as ReturnType<typeof fakeSender> | null,
}));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

vi.mock("@/lib/email/resend", async (importOriginal) => ({
  ...(await importOriginal<typeof ResendModule>()),
  resendKeyedBatchSender: () => holder.sender,
}));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof NextServer>()),
  after: (task: () => Promise<void>) => {
    holder.tasks.push(task);
  },
}));

/** Production with Resend set up: emails on. */
const ON = { ...NOTIFY_ENV, RESEND_API_KEY: "re_test_not_real", VERCEL_ENV: "production" };

let db: Database;
let ana: Seat;
let ben: Seat;

beforeEach(async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("no network in tests")));
  for (const [name, value] of Object.entries(ON)) vi.stubEnv(name, value);
  db = await migratedPglite();
  holder.db = db;
  holder.tasks = [];
  holder.sender = fakeSender();
  ana = await seat(db, "acme");
  await db.query("UPDATE users SET name = 'Ana Ruiz' WHERE id = $1", [ana.userId]);
  ben = await memberSeat(db, ana.workspaceId, undefined, "Ben Ito");
  await addFolder(db, ana.workspaceId);
  await createProject(db, ana.workspaceId, URL_PROJECT("p1"), NOW);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const key = (who: Seat) => personKey(ana.workspaceId, who.userId);
const commentsPath = (rest = "") => `/api/w/${ana.workspaceId}/projects/p1/comments${rest}`;

const postComment = (id: string, extra: Record<string, unknown> = {}) =>
  call("POST", commentsPath(), {
    cookie: ana.cookie,
    body: { id, x: 1, y: 1, body: "Over to @Ben Ito", author: "Ana", ...extra },
  });

async function runAfterTasks() {
  for (const task of holder.tasks.splice(0)) await task();
}

describe("a member's write", () => {
  it("a comment mentioning Ben queues his email and sends it after the response", async () => {
    expect((await postComment("c1", { mentions: [key(ben)] })).status).toBe(201);
    expect(await memberOutbox(db, ana.workspaceId)).toEqual([
      expect.objectContaining({ user_id: ben.userId, kind: "mention", claimed: false }),
    ]);
    expect(holder.tasks).toHaveLength(1);
    await runAfterTasks();
    expect(holder.sender?.sent.map((sent) => sent.emails[0]?.subject)).toEqual([
      "Ana Ruiz mentioned you in Project p1",
    ]);
    expect(holder.sender?.sent[0]?.emails[0]).not.toHaveProperty("userId");
  });

  it("an Undo bringing a comment back (restore) queues nothing and flushes nothing", async () => {
    const restored = await postComment("c1", { mentions: [key(ben)], restore: true });
    expect(restored.status).toBe(201);
    expect(await memberOutbox(db, ana.workspaceId)).toEqual([]);
    expect(holder.tasks).toEqual([]);
  });

  it("assigning Ben queues his email; an Undo's restore of an assignee doesn't", async () => {
    expect((await postComment("c1")).status).toBe(201);
    const patch = (body: unknown) =>
      call("PATCH", commentsPath("/c1"), { cookie: ana.cookie, body });
    expect((await patch({ assignee: key(ben), restore: true })).status).toBe(200);
    expect(await memberOutbox(db, ana.workspaceId)).toEqual([]);
    expect((await patch({ assignee: null })).status).toBe(200);
    expect((await patch({ assignee: key(ben) })).status).toBe(200);
    expect(await memberOutbox(db, ana.workspaceId)).toEqual([
      expect.objectContaining({ user_id: ben.userId, kind: "assigned" }),
    ]);
    await runAfterTasks();
    expect(holder.sender?.sent).toHaveLength(1);
    expect((await patch({ restore: true })).status).toBe(400);
  });

  it("while emails are off (a preview), queues nothing and schedules nothing", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await postComment("c1", { mentions: [key(ben)] })).status).toBe(201);
    expect(await memberOutbox(db, ana.workspaceId)).toEqual([]);
    expect(holder.tasks).toEqual([]);
  });
});

describe("the setting and its unsubscribe link", () => {
  const put = (who: Seat, body: unknown) =>
    call("PUT", `/api/w/${who.workspaceId}/notifications`, { cookie: who.cookie, body });

  it("PUT { teamActivity } saves only that setting, and refuses a digest", async () => {
    const saved = await put(ben, { teamActivity: "off" });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ guestActivity: "off", teamActivity: "off" });
    const { rows } = await db.query<{ guest: string | null; team: string }>(
      "SELECT guest_activity AS guest, team_activity AS team FROM member_notification_settings",
    );
    expect(rows).toEqual([{ guest: null, team: "off" }]);
    const refused = await put(ben, { teamActivity: "daily" });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "invalid", field: "teamActivity" });
    expect((await put(ben, {})).status).toBe(400);
  });

  it("the page's button with a team link answers the workspace and the kind", async () => {
    const token = unsubscribeToken(
      { userId: ben.userId, workspaceId: ben.workspaceId, kind: "team_activity" },
      TEST_AUTH_SECRET,
    );
    const pressed = await unsubscribeRoute.POST(
      new Request("http://localhost/api/notify/unsubscribe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost",
          origin: "http://localhost",
        },
        body: JSON.stringify({ token }),
      }),
    );
    expect(pressed.status).toBe(200);
    expect(await pressed.json()).toEqual({ workspaceName: "acme", kind: "team_activity" });
    const { rows } = await db.query<{ team: string }>(
      "SELECT team_activity AS team FROM member_notification_settings WHERE user_id = $1",
      [ben.userId],
    );
    expect(rows).toEqual([{ team: "off" }]);
  });
});
