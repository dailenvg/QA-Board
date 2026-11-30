import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as digestRoute from "@/app/api/cron/digest/route";
import type * as DatabaseModule from "@/lib/db/database";
import type * as ResendModule from "@/lib/email/resend";
import {
  fakeSender,
  guestComment,
  letTimePass,
  memberWith,
  NOTIFY_ENV,
  notifyWorld,
} from "@/test/notify-fixture";
import { migratedPglite } from "@/test/pglite";
import type { Database } from "../db/database";

/**
 * The daily digest's cron route: per-IP limit, bearer secret, skipped while
 * client activity emails are off, counts only in its answer. Resend is a
 * fake (`holder.sender`) and `fetch` refuses everything.
 */

const holder = vi.hoisted(() => ({
  db: null as Database | null,
  /** Each `database()` call. */
  reads: 0,
  sender: null as ReturnType<typeof fakeSender> | null,
}));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => {
    holder.reads += 1;
    return holder.db ? Promise.resolve(holder.db) : null;
  },
}));

vi.mock("@/lib/email/resend", async (importOriginal) => ({
  ...(await importOriginal<typeof ResendModule>()),
  resendKeyedBatchSender: () => holder.sender,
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

function digest(authorization = `Bearer ${CRON_SECRET}`, from = nextAddress()) {
  return digestRoute.GET(
    new Request("http://localhost/api/cron/digest", {
      headers: { authorization, "x-forwarded-for": from },
    }),
  );
}

beforeEach(async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("no network in tests")));
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  holder.db = await migratedPglite();
  holder.reads = 0;
  holder.sender = fakeSender();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the digest cron", () => {
  it.each([
    ["NOTIFY_EMAILS=off, in production", { ...ON, NOTIFY_EMAILS: "off" }],
    ["on a preview", { ...ON, VERCEL_ENV: "preview" }],
    ["without Resend", { ...ON, RESEND_API_KEY: "" }],
  ])("%s: answers skipped and reads nothing", async (_why, env) => {
    useEnv(env);
    const response = await digest();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ skipped: true });
    expect(holder.reads).toBe(0);
  });

  it("in production: sends each due member's digest once, answering counts only", async () => {
    useEnv(ON);
    const w = await notifyWorld(holder.db as Database);
    await memberWith(w.db, w.workspaceId, "bo@acme.test", "daily");
    await guestComment(w, "c1");
    await letTimePass(w.db);
    const response = await digest();
    expect(response.status).toBe(200);
    const report = (await response.json()) as Record<string, unknown>;
    expect(report).toMatchObject({ due: 1, digests: 1, empty: 0, failed: 0, left: 0 });
    expect(JSON.stringify(report)).not.toMatch(/@|[0-9a-f]{8}-[0-9a-f]{4}/);
    expect(holder.sender?.sent).toHaveLength(1);
    expect(holder.sender?.sent[0]?.emails[0]?.to).toBe("bo@acme.test");
    expect(await (await digest()).json()).toMatchObject({ due: 0, digests: 0 });
    expect(holder.sender?.sent).toHaveLength(1);
  });

  it("answers 500 storage when the database fails", async () => {
    useEnv(ON);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = holder.db as Database;
    holder.db = { ...broken, query: () => Promise.reject(new Error("down")) };
    const response = await digest();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "storage" });
  });

  it("refuses without CRON_SECRET (503) and with a wrong one (401), reading nothing", async () => {
    useEnv({ ...ON, CRON_SECRET: "" });
    expect((await digest()).status).toBe(503);
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    expect((await digest("Bearer wrong")).status).toBe(401);
    expect((await digest("")).status).toBe(401);
    expect(holder.reads).toBe(0);
  });

  it("limits calls per address", async () => {
    useEnv(BASE);
    const from = "198.51.100.210";
    const statuses = [];
    for (let call = 0; call < 31; call += 1) statuses.push((await digest(undefined, from)).status);
    expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
  });
});
