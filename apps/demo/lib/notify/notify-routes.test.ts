import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as cronRoute from "@/app/api/cron/notify/route";
import * as cropRoute from "@/app/api/notify/crops/[token]/route";
import * as replyRoute from "@/app/api/s/[token]/comments/[commentId]/replies/route";
import * as commentRoute from "@/app/api/s/[token]/comments/route";
import * as signOffRoute from "@/app/api/s/[token]/sign-off/route";
import type * as DatabaseModule from "@/lib/db/database";
import type * as ResendModule from "@/lib/email/resend";
import type * as ShareServerModule from "@/lib/share/server";
import type * as NextServer from "next/server";
import {
  fakeSender,
  NOTIFY_ENV,
  notifyWorld,
  outbox,
  type NotifyWorld,
} from "@/test/notify-fixture";
import { guestReacts } from "@/test/guest-reactions-fixture";
import { migratedPglite } from "@/test/pglite";
import { PNG, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { inlineBackend } from "../share/blob-backend";
import { createPostgresStore } from "../share/postgres-store";
import { CROP_URL_TTL_MS, cropToken } from "./crop-url";

/**
 * The pipeline through its routes: the guest's three writes, the notify cron
 * and the crop image. Resend is a fake (`holder.sender`) and `fetch` refuses
 * everything, so nothing can leave the machine.
 */

const holder = vi.hoisted(() => ({
  db: null as Database | null,
  /** Each `database()` call. */
  reads: 0,
  tasks: [] as Array<() => Promise<void>>,
  sender: null as ReturnType<typeof fakeSender> | null,
}));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => {
    holder.reads += 1;
    return holder.db ? Promise.resolve(holder.db) : null;
  },
}));

vi.mock("@/lib/share/server", async (importOriginal) => ({
  ...(await importOriginal<typeof ShareServerModule>()),
  // Enqueues by `notifyEnabled` on the stubbed env, as the app's store does.
  shareServices: () =>
    Promise.resolve({ store: createPostgresStore(holder.db as Database), blobs: inlineBackend }),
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

const CRON_SECRET = "cron-secret-for-tests";
const BASE = {
  ...NOTIFY_ENV,
  CRON_SECRET,
  RESEND_API_KEY: "re_test_not_real",
  NOTIFY_LOCAL_SEND: "",
};
const ON = { ...BASE, NOTIFY_EMAILS: "", VERCEL_ENV: "production" };

function useEnv(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
}

let address = 0;
const nextAddress = () => `203.0.113.${(address += 1) % 250}`;

beforeEach(async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("no network in tests")));
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  holder.db = await migratedPglite();
  holder.reads = 0;
  holder.tasks = [];
  holder.sender = fakeSender();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const world = () => notifyWorld(holder.db as Database, { at: Date.now() });

function postComment(w: NotifyWorld, id: string, crop: Uint8Array | null = null) {
  const form = new FormData();
  const comment = {
    id,
    x: 1,
    y: 1,
    body: `Comment ${id}`,
    author: "Cleo",
    snapshotId: "snap-1",
    ...(crop ? { crop: { rect: { x: 0, y: 0, width: 10, height: 10 } } } : {}),
  };
  form.set("comment", JSON.stringify(comment));
  if (crop) form.set("crop", new Blob([new Uint8Array(crop)], { type: "image/png" }));
  return commentRoute.POST(
    new Request(`http://localhost/api/s/${w.token}/comments`, {
      method: "POST",
      headers: { host: "localhost", origin: "http://localhost", "x-forwarded-for": nextAddress() },
      body: form,
    }),
    { params: Promise.resolve({ token: w.token }) },
  );
}

function postJson(path: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost",
      origin: "http://localhost",
      "x-forwarded-for": nextAddress(),
    },
    body: JSON.stringify(body),
  });
}

function postReply(w: NotifyWorld, id: string, commentId: string) {
  return replyRoute.POST(
    postJson(`/api/s/${w.token}/comments/${commentId}/replies`, {
      id,
      body: `Reply ${id}`,
      author: "Dev",
    }),
    { params: Promise.resolve({ token: w.token, commentId }) },
  );
}

function postSignOff(w: NotifyWorld, id = randomUUID()) {
  return signOffRoute.POST(
    postJson(`/api/s/${w.token}/sign-off`, { id, name: "Cleo", note: "Done." }),
    { params: Promise.resolve({ token: w.token }) },
  );
}

function cron(authorization = `Bearer ${CRON_SECRET}`, from = nextAddress()) {
  return cronRoute.GET(
    new Request("http://localhost/api/cron/notify", {
      headers: { authorization, "x-forwarded-for": from },
    }),
  );
}

async function guestWrites(w: NotifyWorld) {
  expect((await postComment(w, "c1")).status).toBe(201);
  expect((await postReply(w, "r1", "c1")).status).toBe(201);
  expect((await postSignOff(w)).status).toBe(201);
}

describe("while notifications are off", () => {
  it.each([
    ["NOTIFY_EMAILS=off, in production", { ...ON, NOTIFY_EMAILS: "off" }],
    ["on a preview", { ...ON, VERCEL_ENV: "preview" }],
    ["in development", { ...ON, VERCEL_ENV: "development" }],
    ["locally without NOTIFY_LOCAL_SEND", { ...ON, VERCEL_ENV: "" }],
    ["without Resend", { ...ON, RESEND_API_KEY: "" }],
  ])(
    "%s: posts go in, no outbox rows, nothing after the response, and the cron reads nothing",
    async (_why, env) => {
      useEnv(env);
      const w = await world();
      await guestWrites(w);
      expect(await outbox(w.db, w.workspaceId)).toEqual([]);
      expect(holder.tasks).toEqual([]);
      holder.reads = 0;
      const response = await cron();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ skipped: true });
      expect(holder.reads).toBe(0);
      expect(holder.sender?.sent).toEqual([]);
    },
  );
});

describe("in production", () => {
  beforeEach(() => {
    useEnv(ON);
  });

  it("flushes and delivers the first email after the response", async () => {
    const w = await world();
    expect((await postComment(w, "c1")).status).toBe(201);
    expect(holder.tasks).toHaveLength(1);
    for (const task of holder.tasks.splice(0)) await task();
    expect(holder.sender?.sent).toHaveLength(1);
    expect(holder.sender?.sent[0]?.emails[0]?.subject).toBe(
      `Cleo commented on Project ${w.projectId}`,
    );
  });

  it("a lost send: each row commits with its post, and the cron sends them when after() never runs", async () => {
    const w = await world();
    await guestWrites(w);
    holder.tasks = [];
    const rows = await outbox(w.db, w.workspaceId);
    expect(rows.map((row) => [row.kind, row.claimed])).toEqual([
      ["comment", false],
      ["reply", false],
      ["sign-off", false],
    ]);
    const response = await cron();
    expect(await response.json()).toMatchObject({ flushed: 1, sends: 1, delivered: { sent: 1 } });
    const [sent] = holder.sender?.sent ?? [];
    expect(sent?.emails[0]?.subject).toBe(`Cleo finished reviewing Project ${w.projectId}`);
    expect(sent?.emails[0]?.text).toContain("Comment c1");
    expect(sent?.emails[0]?.text).toContain("Reply r1");
    const claimed = await outbox(w.db, w.workspaceId);
    expect(claimed.every((row) => row.claimed && row.send_id === sent?.key)).toBe(true);
  });

  it("a guest's reaction is no outbox row and no send: the digest is the only place it's told", async () => {
    const w = await world();
    expect((await postComment(w, "c1")).status).toBe(201);
    for (const task of holder.tasks.splice(0)) await task();
    const queued = await outbox(w.db, w.workspaceId);
    const sent = holder.sender?.sent.length;
    const reacted = await guestReacts(
      "PUT",
      w.token,
      { commentId: "c1" },
      { body: { name: "Ana" } },
    );
    expect(reacted.status).toBe(200);
    expect(holder.tasks).toEqual([]);
    expect(await outbox(w.db, w.workspaceId)).toEqual(queued);
    expect(await (await cron()).json()).toMatchObject({ flushed: 0, sends: 0 });
    expect(holder.sender?.sent).toHaveLength(sent ?? -1);
  });

  it("doesn't flush after a refused write, nor after a retried Finish", async () => {
    const w = await world();
    expect((await postReply(w, "r1", "missing")).status).toBe(404);
    expect(holder.tasks).toEqual([]);
    const press = randomUUID();
    expect((await postSignOff(w, press)).status).toBe(201);
    expect((await postSignOff(w, press)).status).toBe(200);
    expect(holder.tasks).toHaveLength(1);
  });

  it("serves an email's screenshot by its signed URL, and nothing once it's wrong, old or gone", async () => {
    const w = await world();
    expect((await postComment(w, "c1", PNG)).status).toBe(201);
    const get = (token: string) =>
      cropRoute.GET(
        new Request(`http://localhost/api/notify/crops/${token}`, {
          headers: { "x-forwarded-for": nextAddress() },
        }),
        { params: Promise.resolve({ token }) },
      );
    const target = { shareId: w.shareId, commentId: "c1" };
    const valid = cropToken(target, Date.now(), TEST_AUTH_SECRET);
    const served = await get(valid);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG);
    const old = cropToken(target, Date.now() - CROP_URL_TTL_MS - 1000, TEST_AUTH_SECRET);
    expect((await get(old)).status).toBe(404);
    // The signature's first character: all six of its bits count, unlike the last one's.
    const [payload, sig] = valid.split(".") as [string, string];
    const forged = `${payload}.${sig.startsWith("A") ? "B" : "A"}${sig.slice(1)}`;
    expect((await get(forged)).status).toBe(404);
    expect(
      (await get(cropToken({ ...target, commentId: "c2" }, Date.now(), TEST_AUTH_SECRET))).status,
    ).toBe(404);
    await w.services.store.deleteComments(w.shareId, ["c1"]);
    expect((await get(valid)).status).toBe(404);
  });
});

describe("the notify cron's guards", () => {
  it("refuses without CRON_SECRET (503) and with a wrong one (401), reading nothing", async () => {
    useEnv({ ...ON, CRON_SECRET: "" });
    expect((await cron()).status).toBe(503);
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    expect((await cron("Bearer wrong")).status).toBe(401);
    expect((await cron("")).status).toBe(401);
    expect(holder.reads).toBe(0);
  });

  it("limits calls per address", async () => {
    useEnv(BASE);
    const from = "198.51.100.200";
    const statuses = [];
    for (let call = 0; call < 31; call += 1) statuses.push((await cron(undefined, from)).status);
    expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it("limits screenshot reads per address", async () => {
    useEnv(BASE);
    const statuses = [];
    for (let call = 0; call < 241; call += 1) {
      const response = await cropRoute.GET(
        new Request("http://localhost/api/notify/crops/x.y", {
          headers: { "x-forwarded-for": "198.51.100.201" },
        }),
        { params: Promise.resolve({ token: "x.y" }) },
      );
      statuses.push(response.status);
    }
    expect(statuses[239]).toBe(404);
    expect(statuses[240]).toBe(429);
  });
});
