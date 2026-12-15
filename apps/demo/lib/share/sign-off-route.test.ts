import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as signOffRoute from "@/app/api/s/[token]/sign-off/route";
import * as viewRoute from "@/app/api/s/[token]/route";
import type * as DatabaseModule from "@/lib/db/database";
import type * as ShareServerModule from "@/lib/share/server";
import { STATE } from "@/test/share-fixture";
import {
  addFolder,
  NOW,
  TEST_AUTH_SECRET,
  twoWorkspaces,
  URL_PROJECT,
  type Seat,
} from "@/test/workspace-fixture";
import { call } from "@/test/workspace-routes";
import type { Database } from "../db/database";
import { createProject } from "../workspace/projects";
import { inlineBackend } from "./blob-backend";
import { createPostgresStore } from "./postgres-store";
import { createShare, type CreatedShare } from "./service";
import type { ClientView } from "./types";

/** A guest finishing the review, through the route, on a workspace's link in Postgres. */

const holder = vi.hoisted(() => ({ db: null as Database | null }));

vi.mock("@/lib/db/database", async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  database: () => (holder.db ? Promise.resolve(holder.db) : null),
}));

vi.mock("@/lib/share/server", async (importOriginal) => ({
  ...(await importOriginal<typeof ShareServerModule>()),
  shareServices: () =>
    Promise.resolve({ store: createPostgresStore(holder.db as Database), blobs: inlineBackend }),
}));

let db: Database;
let a: Seat;
let address = 0;

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  ({ db, a } = await twoWorkspaces());
  holder.db = db;
  await addFolder(db, a.workspaceId);
});

/** A share made now, linked to a new project of A's unless `anonymous`. */
async function share({ anonymous = false } = {}): Promise<CreatedShare> {
  const services = { store: createPostgresStore(db), blobs: inlineBackend };
  const created = await createShare(services, STATE, Date.now());
  if (anonymous) return created;
  const projectId = `p-${created.shareId.slice(0, 8)}`;
  await createProject(db, a.workspaceId, URL_PROJECT(projectId), NOW);
  const proof = { shareId: created.shareId, token: created.token, ownerKey: created.ownerKey };
  const path = `/api/w/${a.workspaceId}/projects/${projectId}/share-link`;
  expect((await call("PUT", path, { cookie: a.cookie, body: proof })).status).toBe(200);
  return created;
}

interface FinishInit {
  body?: unknown;
  from?: string;
  origin?: string;
}

/** A guest's Finish on `token`, from an address of its own unless `from` names one. */
function finish(token: string, { body, from, origin }: FinishInit = {}) {
  address += 1;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    host: "localhost",
    "x-forwarded-for": from ?? `203.0.113.${address % 250}`,
  };
  headers.origin = origin ?? "http://localhost";
  const sent = body ?? { id: randomUUID(), name: "Ana", note: "All good." };
  return signOffRoute.POST(
    new Request(`http://localhost/api/s/${token}/sign-off`, {
      method: "POST",
      headers,
      body: JSON.stringify(sent),
    }),
    { params: Promise.resolve({ token }) },
  );
}

async function view(token: string): Promise<ClientView> {
  const response = await viewRoute.GET(
    new Request(`http://localhost/api/s/${token}`, {
      headers: { "x-forwarded-for": "198.51.100.7" },
    }),
    { params: Promise.resolve({ token }) },
  );
  return (await response.json()) as ClientView;
}

describe("POST /api/s/:token/sign-off", () => {
  it("answers 201 with the sign-off, then 200 to a retry of the same press", async () => {
    const { token } = await share();
    const id = randomUUID();
    const before = Date.now();
    const first = await finish(token, { body: { id, name: " Ana ", note: "All good." } });
    expect(first.status).toBe(201);
    const signed = (await first.json()) as Record<string, unknown>;
    expect(signed).toEqual({
      name: "Ana",
      at: expect.any(Number) as number,
      note: "All good.",
      commentCount: 0,
      openCount: 0,
    });
    expect(signed.at).toBeGreaterThanOrEqual(before);
    const retry = await finish(token, { body: { id, name: "Ana", note: "All good." } });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(signed);
    expect((await view(token)).signOff).toEqual(signed);
  });

  it("answers 409 signed-off with the open sign-off to a new press", async () => {
    const { token } = await share();
    await finish(token, { body: { id: randomUUID(), name: "Ana" } });
    const again = await finish(token, { body: { id: randomUUID(), name: "Ben", note: "" } });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({
      error: "signed-off",
      signOff: { name: "Ana", at: expect.any(Number) as number, commentCount: 0, openCount: 0 },
    });
  });

  it("answers 404 on an anonymous link", async () => {
    const { token } = await share({ anonymous: true });
    const response = await finish(token);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not-found" });
  });

  it("refuses a missing or bad id, an empty or long name, and a long note (400)", async () => {
    const { token } = await share();
    const bodies = [
      { name: "Ana" },
      { id: "not-a-uuid", name: "Ana" },
      { id: randomUUID(), name: "   " },
      { id: randomUUID(), name: "a".repeat(81) },
      { id: randomUUID(), name: "Ana", note: "n".repeat(1001) },
    ];
    for (const body of bodies) expect((await finish(token, { body })).status).toBe(400);
    expect((await view(token)).signOff).toBeNull();
  });

  it("refuses another site (403 cross-site)", async () => {
    const { token } = await share();
    const response = await finish(token, { origin: "https://evil.example" });
    expect(response.status).toBe(403);
    expect((await view(token)).signOff).toBeNull();
  });

  it("answers 429 to the 6th Finish from one address in a minute", async () => {
    const { token } = await share();
    const from = "192.0.2.77";
    const statuses: number[] = [];
    for (let index = 0; index < 6; index += 1)
      statuses.push((await finish(token, { from })).status);
    expect(statuses).toEqual([201, 409, 409, 409, 409, 429]);
  });
});
