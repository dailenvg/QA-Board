import { beforeEach, describe, expect, it, vi } from "vitest";
import { liveEnv, liveWorld, setSiteUrl, type LiveWorld } from "@/test/live-site-fixture";
import { TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { applySiteAccess, siteAccessTarget } from "../workspace/site-access";
import { forgetTicketAccess, ticketAccess } from "./ticket-access";
import { TICKET_RECHECK_MS, type LiveTicket } from "./tickets";

const SITE = "http://127.0.0.1:4555";
const env = liveEnv({ origin: SITE }, { PROJECT_AUTH_KEY: Buffer.alloc(32, 6).toString("base64") });
const now = Date.now();

let world: LiveWorld;
let ticket: LiveTicket;

async function save(value: string) {
  const target = await siteAccessTarget(world.db, world.owner.workspaceId, "p1", env);
  if (typeof target === "string") throw new Error(target);
  const actor = { userId: world.owner.userId, workspaceId: world.owner.workspaceId };
  await applySiteAccess(world.db, actor, target, { header: { set: { name: "X-T", value } } }, now);
}

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  forgetTicketAccess();
  world = await liveWorld(`${SITE}/`);
  ticket = {
    workspaceId: world.owner.workspaceId,
    projectId: "p1",
    guest: false,
    upstreamOrigin: SITE,
    appOrigin: "http://127.0.0.1:3100",
    expiresAt: now + 60_000,
  };
});

describe("ticketAccess", () => {
  it("reads a ticket's site access once per recheck, by ticket", async () => {
    expect(await ticketAccess(world.db, "h1", ticket, now, env)).toBeNull();
    await save("one");
    // Within the recheck the ticket keeps what it read; a new ticket reads what's saved now.
    expect(await ticketAccess(world.db, "h1", ticket, now + 1_000, env)).toBeNull();
    expect(await ticketAccess(world.db, "h2", ticket, now + 1_000, env)).toEqual({ "x-t": "one" });
    expect(await ticketAccess(world.db, "h1", ticket, now + TICKET_RECHECK_MS, env)).toEqual({
      "x-t": "one",
    });
  });

  it("forgets one project's tickets when asked, and keeps the rest", async () => {
    expect(await ticketAccess(world.db, "h5", ticket, now, env)).toBeNull();
    const other = { ...ticket, projectId: "p2" };
    expect(await ticketAccess(world.db, "h6", other, now, env)).toBeNull();
    await save("one");
    forgetTicketAccess("p2");
    expect(await ticketAccess(world.db, "h5", ticket, now + 1_000, env)).toBeNull();
    forgetTicketAccess("p1");
    expect(await ticketAccess(world.db, "h5", ticket, now + 1_000, env)).toEqual({ "x-t": "one" });
  });

  it("gives nothing for a project moved to another site, and again once it's back", async () => {
    await save("one");
    const moved = { ...ticket, upstreamOrigin: "https://other-site.example" };
    await setSiteUrl(world, "https://other-site.example/");
    expect(await ticketAccess(world.db, "h7", moved, now, env)).toBeNull();
    await setSiteUrl(world, `${SITE}/`);
    expect(await ticketAccess(world.db, "h8", ticket, now, env)).toEqual({ "x-t": "one" });
  });

  it("gives nothing for an http upstream, or without the key", async () => {
    await save("one");
    const http = { ...ticket, upstreamOrigin: "http://example.test" };
    expect(await ticketAccess(world.db, "h3", http, now, env)).toBeNull();
    expect(
      await ticketAccess(world.db, "h4", ticket, now, { ...env, PROJECT_AUTH_KEY: "" }),
    ).toBeNull();
  });
});
