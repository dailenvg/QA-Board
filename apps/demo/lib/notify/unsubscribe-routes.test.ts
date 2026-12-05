import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as unsubscribeRoute from "@/app/api/notify/unsubscribe/route";
import type * as DatabaseModule from "@/lib/db/database";
import {
  guestComment,
  memberWith,
  notifyTestDeps,
  notifyWorld,
  sends,
} from "@/test/notify-fixture";
import { migratedPglite } from "@/test/pglite";
import { seat, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { flushProject } from "./flush";
import type * as UnsubscribeModule from "./unsubscribe";
import { unsubscribeToken } from "./unsubscribe-token";

/**
 * `/api/notify/unsubscribe` through its route: the RFC 8058 one-click and
 * the page's button both turn the emails Off, idempotently; a GET only goes
 * on to the page. No session anywhere: the signed token is the proof.
 */

const holder = vi.hoisted(() => ({
  db: null as Database | null,
  /** Every database read or write the routes start, awaited or not. */
  reads: 0,
  /** Each call of `unsubscribe`, the only way the routes write. */
  unsubscribes: 0,
}));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => {
    holder.reads += 1;
    return holder.db ? Promise.resolve(holder.db) : null;
  },
}));

vi.mock("./unsubscribe", async (importOriginal) => {
  const actual = await importOriginal<typeof UnsubscribeModule>();
  return {
    ...actual,
    unsubscribe: (...args: Parameters<typeof actual.unsubscribe>) => {
      holder.unsubscribes += 1;
      return actual.unsubscribe(...args);
    },
  };
});

let address = 0;
const nextAddress = () => `198.51.100.${(address += 1) % 250}`;

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  holder.db = await migratedPglite();
  holder.reads = 0;
  holder.unsubscribes = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const db = () => holder.db as Database;

/** A member of a fresh workspace (Bo, opted in), and their token. */
async function member() {
  const owner = await seat(db(), `unsub-${(address += 1)}`);
  const userId = await memberWith(db(), owner.workspaceId, `bo-${address}@acme.test`, "immediate");
  const token = unsubscribeToken({ userId, workspaceId: owner.workspaceId }, TEST_AUTH_SECRET);
  return { userId, workspaceId: owner.workspaceId, token };
}

async function choice(userId: string, workspaceId: string): Promise<string | null> {
  const { rows } = await db().query<{ guest_activity: string }>(
    `SELECT guest_activity FROM member_notification_settings
     WHERE user_id = $1 AND workspace_id = $2`,
    [userId, workspaceId],
  );
  return rows[0]?.guest_activity ?? null;
}

const url = (token: string) =>
  `http://localhost/api/notify/unsubscribe?t=${encodeURIComponent(token)}`;

/** A mail provider's one-click, as RFC 8058 has it: no cookie, no Origin, the form body. */
function oneClick(token: string, body = "List-Unsubscribe=One-Click", from = nextAddress()) {
  return unsubscribeRoute.POST(
    new Request(url(token), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": from },
      body,
    }),
  );
}

/** The page's button. */
function pressButton(token: string, origin = "http://localhost") {
  return unsubscribeRoute.POST(
    new Request("http://localhost/api/notify/unsubscribe", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost",
        origin,
        "x-forwarded-for": nextAddress(),
      },
      body: JSON.stringify({ token }),
    }),
  );
}

function open(token: string | null, from = nextAddress()) {
  const target = token === null ? "http://localhost/api/notify/unsubscribe" : url(token);
  return unsubscribeRoute.GET(new Request(target, { headers: { "x-forwarded-for": from } }));
}

describe("unsubscribing from client activity emails", () => {
  it("an RFC 8058 one-click post sets Off, and again changes nothing", async () => {
    const bo = await member();
    const first = await oneClick(bo.token);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true });
    expect(await choice(bo.userId, bo.workspaceId)).toBe("off");
    const again = await oneClick(bo.token);
    expect(again.status).toBe(200);
    expect(await choice(bo.userId, bo.workspaceId)).toBe("off");
  });

  it("takes a one-click in multipart form too", async () => {
    const bo = await member();
    const form = new FormData();
    form.set("List-Unsubscribe", "One-Click");
    const response = await unsubscribeRoute.POST(
      new Request(url(bo.token), {
        method: "POST",
        headers: { "x-forwarded-for": nextAddress() },
        body: form,
      }),
    );
    expect(response.status).toBe(200);
    expect(await choice(bo.userId, bo.workspaceId)).toBe("off");
  });

  it("refuses a form post without the one-click body, changing nothing", async () => {
    const bo = await member();
    for (const body of ["", "List-Unsubscribe=Yes", "unsubscribe=1"]) {
      expect((await oneClick(bo.token, body)).status).toBe(400);
    }
    expect(await choice(bo.userId, bo.workspaceId)).toBe("immediate");
  });

  it("the page's button sets Off and answers the workspace's name, idempotently", async () => {
    const bo = await member();
    const pressed = await pressButton(bo.token);
    expect(pressed.status).toBe(200);
    expect(await pressed.json()).toEqual({
      workspaceName: expect.stringMatching(/^unsub-/) as unknown,
      kind: "guest_activity",
    });
    expect(await choice(bo.userId, bo.workspaceId)).toBe("off");
    expect((await pressButton(bo.token)).status).toBe(200);
  });

  it("the button's JSON only comes from this site", async () => {
    const bo = await member();
    expect((await pressButton(bo.token, "https://evil.test")).status).toBe(403);
    expect(await choice(bo.userId, bo.workspaceId)).toBe("immediate");
  });

  it("refuses other body types", async () => {
    const bo = await member();
    const response = await unsubscribeRoute.POST(
      new Request(url(bo.token), {
        method: "POST",
        headers: { "content-type": "text/plain", "x-forwarded-for": nextAddress() },
        body: "List-Unsubscribe=One-Click",
      }),
    );
    expect(response.status).toBe(415);
  });

  it("404s a token that doesn't verify, from either caller", async () => {
    const bo = await member();
    const tampered = `${bo.token.slice(0, -2)}${bo.token.endsWith("AA") ? "BB" : "AA"}`;
    for (const token of [tampered, "", "nonsense"]) {
      expect((await oneClick(token)).status).toBe(404);
    }
    expect((await pressButton(tampered)).status).toBe(404);
    expect(await choice(bo.userId, bo.workspaceId)).toBe("immediate");
  });

  it("a membership that has ended answers as one that hasn't; a workspace that's gone doesn't work", async () => {
    const bo = await member();
    await db().query("DELETE FROM memberships WHERE user_id = $1 AND workspace_id = $2", [
      bo.userId,
      bo.workspaceId,
    ]);
    const ended = await pressButton(bo.token);
    expect(ended.status).toBe(200);
    expect(await ended.json()).toEqual({
      workspaceName: expect.stringMatching(/^unsub-/) as unknown,
      kind: "guest_activity",
    });
    await db().query("DELETE FROM workspaces WHERE id = $1", [bo.workspaceId]);
    expect((await pressButton(bo.token)).status).toBe(404);
  });

  it("drops the person from the workspace's untried sends", async () => {
    const w = await notifyWorld(db());
    const bo = await memberWith(db(), w.workspaceId, "bo@sends.test", "immediate");
    await guestComment(w, "c1");
    await flushProject(db(), w.workspaceId, w.projectId, notifyTestDeps());
    const token = unsubscribeToken({ userId: bo, workspaceId: w.workspaceId }, TEST_AUTH_SECRET);
    expect((await oneClick(token)).status).toBe(200);
    const [send] = await sends(db(), w.workspaceId);
    expect(send?.emails.map((email) => email.userId)).toEqual([w.owner.userId]);
  });

  it("a GET only goes on to the page (303), changing nothing, not even later", async () => {
    const bo = await member();
    holder.reads = 0;
    const response = open(bo.token);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `/notifications/unsubscribe?t=${encodeURIComponent(bo.token)}`,
    );
    const bare = open(null);
    expect(bare.headers.get("location")).toBe("/notifications/unsubscribe");
    // A write left un-awaited would have started by now: let queued work run first.
    await new Promise((done) => setTimeout(done, 50));
    expect(holder.unsubscribes).toBe(0);
    expect(holder.reads).toBe(0);
    expect(await choice(bo.userId, bo.workspaceId)).toBe("immediate");
  });

  it("the spy sees a POST's unsubscribe, so the GET test above can trust its zero", async () => {
    const bo = await member();
    expect((await oneClick(bo.token)).status).toBe(200);
    expect(holder.unsubscribes).toBe(1);
  });

  it("limits calls per address, posts and opens alike", async () => {
    const from = "192.0.2.77";
    const statuses: number[] = [];
    for (let call = 0; call < 30; call += 1) statuses.push(open("x", from).status);
    for (let call = 0; call < 30; call += 1)
      statuses.push((await oneClick("x", undefined, from)).status);
    statuses.push((await oneClick("x", undefined, from)).status);
    expect(statuses.slice(0, 30).every((status) => status === 303)).toBe(true);
    expect(statuses.slice(30, 60).every((status) => status === 404)).toBe(true);
    expect(statuses[60]).toBe(429);
  });
});
