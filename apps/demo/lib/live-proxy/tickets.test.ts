import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addEntries,
  addProject,
  createLink,
  folderWorld,
  linkProject,
  replaceLink,
  type FolderWorld,
  type Linked,
} from "@/test/folder-link-fixture";
import { migratedPglite } from "@/test/pglite";
import { memberSeat, TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { isTicketLabel } from "./host-routing";
import {
  ENDED_TICKET_GRACE_MS,
  forgetCheckedTickets,
  insertTicket,
  newTicketLabel,
  purgeEndedTickets,
  resolveTicket,
  TICKET_RECHECK_MS,
  TICKET_TTL_MS,
  ticketHash,
  type TicketHolder,
} from "./tickets";

const APP = "https://squintreview.app";
const SITE = "https://acme.example";

let world: FolderWorld;
let linked: Linked;
let now: number;

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  forgetCheckedTickets();
  world = await folderWorld(await migratedPglite(), "acme");
  await addProject(world, "p1");
  linked = await linkProject(world, "p1");
  await world.db.query("UPDATE workspaces SET live_proxy_enabled = true");
  now = Date.now();
});

const member = (): TicketHolder => ({ kind: "member", userId: world.owner.userId });
const guest = (folderLinkId: string | null = null): TicketHolder => ({
  kind: "guest",
  shareId: linked.shareId,
  folderLinkId,
});

async function mint(holder: TicketHolder, at = now) {
  const { label, expiresAt } = await insertTicket(world.db, {
    workspaceId: world.owner.workspaceId,
    projectId: "p1",
    holder,
    upstreamOrigin: SITE,
    appOrigin: APP,
    now: at,
  });
  return { label, hash: ticketHash(label), expiresAt };
}

/** The ticket's state, checked fresh (past any earlier check). */
async function fresh(hash: string, at = now) {
  forgetCheckedTickets();
  return resolveTicket(world.db, hash, at);
}

const sql = (text: string, params: unknown[] = []) => world.db.query(text, params);

describe("labels", () => {
  it("are t and 26 base32 characters, from 128 random bits, never twice", () => {
    const labels = new Set(Array.from({ length: 2000 }, newTicketLabel));
    expect(labels.size).toBe(2000);
    for (const label of labels) expect(isTicketLabel(label), label).toBe(true);
  });

  it("are stored only as their SHA-256", async () => {
    const { label } = await mint(member());
    const { rows } = await sql("SELECT * FROM live_tickets");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      label_hash: createHash("sha256").update(label).digest("hex"),
      upstream_origin: SITE,
      app_origin: APP,
    });
    expect(JSON.stringify(rows)).not.toContain(label);
  });
});

describe("resolveTicket", () => {
  it("opens a member's ticket for 8 hours, then ends it", async () => {
    const { hash, expiresAt } = await mint(member());
    expect(expiresAt).toBe(now + TICKET_TTL_MS);
    expect(await fresh(hash)).toEqual({
      kind: "valid",
      ticket: {
        workspaceId: world.owner.workspaceId,
        projectId: "p1",
        guest: false,
        upstreamOrigin: SITE,
        appOrigin: APP,
        expiresAt,
      },
    });
    expect(await fresh(hash, expiresAt - 1)).toMatchObject({ kind: "valid" });
    expect(await fresh(hash, expiresAt)).toMatchObject({ kind: "ended" });
  });

  it("knows no ticket by any other hash, or by the label itself", async () => {
    const { label } = await mint(member());
    expect(await fresh(ticketHash(newTicketLabel()))).toBeNull();
    expect(await fresh(label)).toBeNull();
  });

  it("ends a valid ticket at its expiry even while its check is trusted", async () => {
    const { hash, expiresAt } = await mint(member(), now - TICKET_TTL_MS + 1000);
    expect(await resolveTicket(world.db, hash, now)).toMatchObject({ kind: "valid" });
    expect(await resolveTicket(world.db, hash, expiresAt)).toMatchObject({ kind: "ended" });
  });

  it.each([
    ["live websites turned off", "UPDATE workspaces SET live_proxy_enabled = false"],
    ["the workspace suspended", "UPDATE workspaces SET suspended_at = now()"],
    ["the workspace archived", "UPDATE workspaces SET archived_at = now()"],
    [
      "the workspace being deleted",
      "UPDATE workspaces SET delete_after = now() + interval '30 days'",
    ],
    [
      "the project archived",
      "UPDATE projects SET archived_at = now(), delete_after = now() + interval '30 days'",
    ],
    ["the project trashed", "UPDATE projects SET deleted_at = now()"],
    [
      "the project's site changed",
      `UPDATE projects SET source = '{"kind":"url","url":"https://other.example/"}'`,
    ],
    ["the project turned into pages", `UPDATE projects SET source = '{"kind":"pages"}'`],
  ])("ends member and guest tickets when %s", async (_cause, change) => {
    const tickets = [await mint(member()), await mint(guest())];
    for (const { hash } of tickets) expect(await fresh(hash)).toMatchObject({ kind: "valid" });
    await sql(change);
    for (const { hash } of tickets) expect(await fresh(hash)).toMatchObject({ kind: "ended" });
  });

  it("keeps a ticket when the project's site keeps its origin", async () => {
    const { hash } = await mint(member());
    await sql(`UPDATE projects SET source = '{"kind":"url","url":"https://acme.example/new"}'`);
    expect(await fresh(hash)).toMatchObject({ kind: "valid" });
  });

  it("ends a member's ticket when they leave the workspace or delete their account", async () => {
    const other = await memberSeat(world.db, world.owner.workspaceId);
    const owner = await mint(member());
    const leaving = await mint({ kind: "member", userId: other.userId });
    await sql("DELETE FROM memberships WHERE user_id = $1", [other.userId]);
    expect(await fresh(leaving.hash)).toMatchObject({ kind: "ended" });
    expect(await fresh(owner.hash)).toMatchObject({ kind: "valid" });
    await sql("UPDATE users SET deleted_at = now() WHERE id = $1", [world.owner.userId]);
    expect(await fresh(owner.hash)).toMatchObject({ kind: "ended" });
  });

  it("marks a guest's ticket as a guest's", async () => {
    const { hash } = await mint(guest());
    expect(await fresh(hash)).toMatchObject({ kind: "valid", ticket: { guest: true } });
  });

  it("ends a guest's ticket when the link gets a password after it, not before", async () => {
    await sql("UPDATE squint_shares SET password_hash = 'x', password_set_at = $1", [
      new Date(now - 1000),
    ]);
    const before = await mint(guest());
    expect(await fresh(before.hash)).toMatchObject({ kind: "valid" });
    await sql("UPDATE squint_shares SET password_set_at = $1", [new Date(now + 1000)]);
    expect(await fresh(before.hash)).toMatchObject({ kind: "ended" });
  });

  it("ends a guest's ticket when the link expires", async () => {
    const { hash } = await mint(guest());
    await sql("UPDATE squint_shares SET expires_at = $1", [now - 1]);
    expect(await fresh(hash)).toMatchObject({ kind: "ended" });
  });

  it("drops a guest's ticket with its link when the link is revoked or replaced", async () => {
    const { hash } = await mint(guest());
    await replaceLink(world, "p1", linked);
    expect(await fresh(hash)).toBeNull();
  });

  it("ends a folder guest's ticket when the project leaves the folder link or it gets a password", async () => {
    const link = await createLink(world);
    await addEntries(world, [{ projectId: "p1", shareId: linked.shareId }]);
    const { hash } = await mint(guest(link.id));
    expect(await fresh(hash)).toMatchObject({ kind: "valid" });

    await sql("UPDATE folder_share_links SET password_hash = 'x', password_set_at = $1", [
      new Date(now + 1000),
    ]);
    expect(await fresh(hash)).toMatchObject({ kind: "ended" });
    await sql("UPDATE folder_share_links SET password_hash = NULL, password_set_at = NULL");
    expect(await fresh(hash)).toMatchObject({ kind: "valid" });

    await sql("UPDATE projects SET folder_id = 'f2'");
    expect(await fresh(hash)).toMatchObject({ kind: "ended" });
    await sql("UPDATE projects SET folder_id = 'f1'");
    await sql("DELETE FROM folder_share_entries");
    expect(await fresh(hash)).toMatchObject({ kind: "ended" });
    await sql("DELETE FROM folder_share_links");
    expect(await fresh(hash)).toBeNull();
  });

  it("trusts a valid check for 30 seconds, so turning live off ends it within that", async () => {
    const { hash } = await mint(member());
    expect(await resolveTicket(world.db, hash, now)).toMatchObject({ kind: "valid" });
    await sql("UPDATE workspaces SET live_proxy_enabled = false");
    const trusted = now + TICKET_RECHECK_MS - 1;
    expect(await resolveTicket(world.db, hash, trusted)).toMatchObject({ kind: "valid" });
    const rechecked = now + TICKET_RECHECK_MS;
    expect(await resolveTicket(world.db, hash, rechecked)).toMatchObject({ kind: "ended" });
    await sql("UPDATE workspaces SET live_proxy_enabled = true");
    expect(await resolveTicket(world.db, hash, rechecked + 1)).toMatchObject({ kind: "valid" });
  });

  it("asks the database once while the check is trusted", async () => {
    const { hash } = await mint(member());
    const query = vi.spyOn(world.db, "query");
    for (let step = 0; step < 5; step += 1) {
      await resolveTicket(world.db, hash, now + step * 1000);
    }
    expect(query).toHaveBeenCalledOnce();
  });

  it("never trusts an ended ticket's check: it's asked about each time", async () => {
    const { hash } = await mint(member());
    await sql("UPDATE workspaces SET live_proxy_enabled = false");
    expect(await resolveTicket(world.db, hash, now)).toMatchObject({ kind: "ended" });
    await sql("UPDATE workspaces SET live_proxy_enabled = true");
    expect(await resolveTicket(world.db, hash, now + 1)).toMatchObject({ kind: "valid" });
  });
});

describe("purgeEndedTickets", () => {
  it("deletes tickets a day past their end and keeps the rest", async () => {
    const old = await mint(member(), now - TICKET_TTL_MS - ENDED_TICKET_GRACE_MS - 1000);
    const recent = await mint(member(), now - TICKET_TTL_MS - 1000);
    const open = await mint(member());
    expect(await purgeEndedTickets(world.db, now)).toBe(1);
    expect(await fresh(old.hash)).toBeNull();
    expect(await fresh(recent.hash)).toMatchObject({ kind: "ended" });
    expect(await fresh(open.hash)).toMatchObject({ kind: "valid" });
    expect(await purgeEndedTickets(world.db, now)).toBe(0);
  });
});
