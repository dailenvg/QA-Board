import { afterEach, describe, expect, it } from "vitest";
import { memberWith, notifyDatabases, setChoice } from "@/test/notify-fixture";
import { seat } from "@/test/workspace-fixture";
import type { Database } from "../db/database";
import { recipientsFor } from "./settings";

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

describe.each(notifyDatabases)("who gets client activity emails (%s)", (_name, open) => {
  async function world() {
    const { db, close } = await open();
    closers.push(close);
    const owner = await seat(db, "acme");
    return { db, owner, workspaceId: owner.workspaceId };
  }

  const emails = async (db: Database, workspaceId: string, choice: "immediate" | "daily") =>
    (await recipientsFor(db, workspaceId, choice)).map((recipient) => recipient.email);

  it("the owner by default, and members only once they opt in", async () => {
    const { db, owner, workspaceId } = await world();
    await memberWith(db, workspaceId, "bo@acme.test", null);
    await memberWith(db, workspaceId, "cy@acme.test", "immediate");
    await memberWith(db, workspaceId, "di@acme.test", "daily");
    await memberWith(db, workspaceId, "ed@acme.test", "off");
    expect(await recipientsFor(db, workspaceId, "immediate")).toEqual([
      { userId: owner.userId, email: expect.stringMatching(/^owner-/) as unknown },
      { userId: expect.any(String) as unknown, email: "cy@acme.test" },
    ]);
    expect(await emails(db, workspaceId, "daily")).toEqual(["di@acme.test"]);
  });

  it("not an owner who turned it off", async () => {
    const { db, owner, workspaceId } = await world();
    await setChoice(db, owner.userId, workspaceId, "off");
    expect(await emails(db, workspaceId, "immediate")).toEqual([]);
  });

  it("not a removed member, and not another workspace's", async () => {
    const { db, workspaceId } = await world();
    const bo = await memberWith(db, workspaceId, "bo@acme.test", "immediate");
    const other = await seat(db, "bravo");
    await memberWith(db, other.workspaceId, "zed@bravo.test", "immediate");
    await db.query("DELETE FROM memberships WHERE user_id = $1", [bo]);
    expect(await emails(db, workspaceId, "immediate")).toHaveLength(1);
  });

  it("not a deleted account", async () => {
    const { db, owner, workspaceId } = await world();
    await memberWith(db, workspaceId, "bo@acme.test", "immediate");
    await db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [owner.userId]);
    expect(await emails(db, workspaceId, "immediate")).toEqual(["bo@acme.test"]);
  });

  it.each([
    ["suspended", "suspended_at = now()"],
    ["archived", "archived_at = now()"],
    ["waiting to be deleted", "delete_after = now() + interval '30 days'"],
  ])("nobody while the workspace is %s", async (_state, change) => {
    const { db, workspaceId } = await world();
    await memberWith(db, workspaceId, "bo@acme.test", "immediate");
    await db.query(`UPDATE workspaces SET ${change} WHERE id = $1`, [workspaceId]);
    expect(await emails(db, workspaceId, "immediate")).toEqual([]);
  });
});
