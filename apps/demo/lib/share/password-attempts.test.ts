import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migratedPglite } from "@/test/pglite";
import { freshSchema, TEST_DATABASE_URL } from "@/test/postgres";
import type { Database } from "../db/database";
import { migrate } from "./migrate";
import {
  addressKey,
  claimPasswordAttempt,
  MAX_FAILURES_PER_ADDRESS,
  MAX_FAILURES_PER_LINK,
  PASSWORD_WINDOW_MS,
  prunePasswordAttempts,
  releasePasswordClaim,
  type PasswordAttemptKey,
} from "./password-attempts";

const SECRET = "test-auth-secret-0123456789abcdef";
const NOW = Date.UTC(2026, 10, 12, 9);
const MINUTE = 60_000;

/** Shares `s0`…`s{count-1}` (rows only, enough for the attempts' foreign key). */
async function addShares(db: Database, count: number) {
  for (let index = 0; index < count; index += 1) {
    await db.query(
      `INSERT INTO squint_shares (id, token_hash, owner_key_hash, project, created_at, updated_at,
         expires_at)
       VALUES ($1, $1 || '-token', $1 || '-owner', '{}'::jsonb, 1, 1, 1)`,
      [`s${index}`],
    );
  }
}

/** Folder links `l0`…`l{count-1}`, each on a folder of its own (rows only, for the foreign key). */
async function addFolderLinks(db: Database, count: number) {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO workspaces (slug, name) VALUES ('acme', 'Acme') RETURNING id",
  );
  const workspaceId = rows[0]?.id;
  for (let index = 0; index < count; index += 1) {
    await db.query("INSERT INTO folders (workspace_id, id, name) VALUES ($1, $2, $2)", [
      workspaceId,
      `f${index}`,
    ]);
    await db.query(
      `INSERT INTO folder_share_links (id, workspace_id, folder_id, token_hash, token_sealed)
       VALUES ($1, $2, $3, $1 || '-hash', 'sealed')`,
      [`l${index}`, workspaceId, `f${index}`],
    );
  }
}

const key = (share: number, ip = "198.51.100.7"): PasswordAttemptKey => ({
  shareId: `s${share}`,
  ipHash: addressKey(ip, SECRET),
});

const folderKey = (link: number, ip = "198.51.100.7"): PasswordAttemptKey => ({
  folderLinkId: `l${link}`,
  ipHash: addressKey(ip, SECRET),
});

/** Claims `count` attempts at `at`, each left as a failure. */
async function fail(db: Database, attempt: PasswordAttemptKey, count: number, at = NOW) {
  for (let index = 0; index < count; index += 1) {
    expect(await claimPasswordAttempt(db, attempt, at)).toMatchObject({ ok: true });
  }
}

async function rowCount(db: Database, table = "squint_share_password_attempts"): Promise<number> {
  const { rows } = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${table}`);
  return rows[0]?.count ?? 0;
}

const FOLDER_TABLE = "folder_share_password_attempts";

describe("review link password limits", () => {
  let db: Database;

  beforeEach(async () => {
    db = await migratedPglite();
    await addShares(db, 8);
  });

  it("are 5 per link and address, and 30 per address, in 15 minutes", () => {
    expect(MAX_FAILURES_PER_LINK).toBe(5);
    expect(MAX_FAILURES_PER_ADDRESS).toBe(30);
    expect(PASSWORD_WINDOW_MS).toBe(15 * MINUTE);
  });

  it("refuses a 6th try on a link from one address until its oldest failure ages out", async () => {
    await fail(db, key(0), 4, NOW);
    await fail(db, key(0), 1, NOW + 5 * MINUTE);
    const refused = await claimPasswordAttempt(db, key(0), NOW + 6 * MINUTE);
    expect(refused).toEqual({ ok: false, retryAfterSeconds: 9 * 60 });
    // Refusals aren't recorded, so waiting works.
    expect(await rowCount(db)).toBe(5);
    expect(await claimPasswordAttempt(db, key(0), NOW + 15 * MINUTE - 1)).toMatchObject({
      ok: false,
      retryAfterSeconds: 1,
    });
    expect(await claimPasswordAttempt(db, key(0), NOW + 15 * MINUTE)).toMatchObject({ ok: true });
  });

  it("keeps other addresses on that link, and that address on other links, going", async () => {
    await fail(db, key(0), MAX_FAILURES_PER_LINK);
    expect(await claimPasswordAttempt(db, key(0), NOW)).toMatchObject({ ok: false });
    expect(await claimPasswordAttempt(db, key(0, "203.0.113.9"), NOW)).toMatchObject({ ok: true });
    expect(await claimPasswordAttempt(db, key(1), NOW)).toMatchObject({ ok: true });
  });

  it("counts an IPv6 /64 as one address: a 6th try from a 6th address in it is refused", async () => {
    for (let host = 1; host <= MAX_FAILURES_PER_LINK; host += 1) {
      await fail(db, key(0, `2001:db8:5:6::${host.toString(16)}`), 1);
    }
    expect(await claimPasswordAttempt(db, key(0, "2001:db8:5:6:a:b:c:d"), NOW)).toEqual({
      ok: false,
      retryAfterSeconds: 15 * 60,
    });
    expect(await claimPasswordAttempt(db, key(0, "2001:db8:5:7::1"), NOW)).toMatchObject({
      ok: true,
    });
  });

  it("keys an address as its IPv4 or its IPv6 /64", () => {
    expect(addressKey("::ffff:198.51.100.7", SECRET)).toBe(addressKey("198.51.100.7", SECRET));
    expect(addressKey("2001:db8::1", SECRET)).toBe(addressKey("2001:DB8:0:0:ffff::2", SECRET));
    expect(addressKey("2001:db8::1", SECRET)).not.toBe(addressKey("2001:db8:0:1::1", SECRET));
    expect(addressKey("not an address", SECRET)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses an address after 30 failures across links, and on every link", async () => {
    for (let share = 0; share < 6; share += 1) await fail(db, key(share), 5);
    expect(await claimPasswordAttempt(db, key(6), NOW + MINUTE)).toEqual({
      ok: false,
      retryAfterSeconds: 14 * 60,
    });
    expect(await claimPasswordAttempt(db, key(7, "203.0.113.9"), NOW + MINUTE)).toMatchObject({
      ok: true,
    });
    expect(await claimPasswordAttempt(db, key(6), NOW + 15 * MINUTE)).toMatchObject({ ok: true });
  });

  it("starts a link over for the address that got it right, and prunes rows a day old", async () => {
    await fail(db, key(1), 2, NOW - 25 * 60 * MINUTE);
    await fail(db, key(2), 3, NOW);
    await fail(db, key(0), 4, NOW);
    const right = await claimPasswordAttempt(db, key(0), NOW);
    if (!right.ok) throw new Error("refused");
    await releasePasswordClaim(db, key(0), right.attemptId, NOW);
    // Only link 2's failures are left: link 0's went with the right password, link 1's were old.
    const { rows } = await db.query<{ share_id: string }>(
      "SELECT share_id FROM squint_share_password_attempts",
    );
    expect(rows.map((row) => row.share_id)).toEqual(["s2", "s2", "s2"]);
    await fail(db, key(0), MAX_FAILURES_PER_LINK);
  });

  it("prunes rows a day old for the daily cleanup, with no right password needed", async () => {
    await fail(db, key(0), 2, NOW - 24 * 60 * MINUTE - 1);
    await fail(db, key(1), 1, NOW - 24 * 60 * MINUTE);
    await fail(db, key(2), 3, NOW);
    expect(await prunePasswordAttempts(db, NOW)).toBe(2);
    const { rows } = await db.query<{ share_id: string }>(
      "SELECT share_id FROM squint_share_password_attempts ORDER BY share_id",
    );
    expect(rows.map((row) => row.share_id)).toEqual(["s1", "s2", "s2", "s2"]);
    expect(await prunePasswordAttempts(db, NOW)).toBe(0);
  });

  it("stores an address only as an HMAC keyed from AUTH_SECRET", async () => {
    await fail(db, key(0, "198.51.100.7"), 1);
    const { rows } = await db.query<{ ip_hash: string }>(
      "SELECT ip_hash FROM squint_share_password_attempts",
    );
    expect(rows[0]?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain("198.51.100.7");
    expect(addressKey("198.51.100.7", "another-secret-0123456789abcdef")).not.toBe(
      rows[0]?.ip_hash,
    );
  });
});

describe("folder link password limits", () => {
  let db: Database;

  beforeEach(async () => {
    db = await migratedPglite();
    await addShares(db, 8);
    await addFolderLinks(db, 8);
  });

  it("refuses a 6th try on a folder link from one address, in the folder links' own table", async () => {
    await fail(db, folderKey(0), MAX_FAILURES_PER_LINK);
    expect(await claimPasswordAttempt(db, folderKey(0), NOW + MINUTE)).toEqual({
      ok: false,
      retryAfterSeconds: 14 * 60,
    });
    expect(await rowCount(db, FOLDER_TABLE)).toBe(MAX_FAILURES_PER_LINK);
    expect(await rowCount(db)).toBe(0);
    // A folder link's tries are its own: the same address's next folder link and review link go.
    expect(await claimPasswordAttempt(db, folderKey(1), NOW + MINUTE)).toMatchObject({ ok: true });
    expect(await claimPasswordAttempt(db, key(0), NOW + MINUTE)).toMatchObject({ ok: true });
    expect(await claimPasswordAttempt(db, folderKey(0), NOW + 15 * MINUTE)).toMatchObject({
      ok: true,
    });
  });

  it("counts 25 review link and 5 folder link failures as the address's 30: the next at either waits", async () => {
    for (let share = 0; share < 5; share += 1) await fail(db, key(share), 5);
    await fail(db, folderKey(0), 5);
    for (const next of [key(5), folderKey(1)]) {
      expect(await claimPasswordAttempt(db, next, NOW + MINUTE)).toEqual({
        ok: false,
        retryAfterSeconds: 14 * 60,
      });
    }
    expect(await claimPasswordAttempt(db, folderKey(1, "203.0.113.9"), NOW)).toMatchObject({
      ok: true,
    });
  });

  it("counts 25 folder link and 5 review link failures as the address's 30: the next at either waits", async () => {
    for (let link = 0; link < 5; link += 1) await fail(db, folderKey(link), 5);
    await fail(db, key(0), 5);
    for (const next of [key(1), folderKey(5)]) {
      expect(await claimPasswordAttempt(db, next, NOW + MINUTE)).toEqual({
        ok: false,
        retryAfterSeconds: 14 * 60,
      });
    }
  });

  it("starts only that folder link over for the address that got it right", async () => {
    await fail(db, folderKey(0), 4);
    await fail(db, folderKey(1), 2);
    await fail(db, key(0), 3);
    const right = await claimPasswordAttempt(db, folderKey(0), NOW);
    if (!right.ok) throw new Error("refused");
    await releasePasswordClaim(db, folderKey(0), right.attemptId, NOW);
    const { rows } = await db.query<{ link_id: string }>(
      `SELECT link_id FROM ${FOLDER_TABLE} ORDER BY link_id`,
    );
    expect(rows.map((row) => row.link_id)).toEqual(["l1", "l1"]);
    expect(await rowCount(db)).toBe(3);
  });

  it("prunes both kinds of tries a day old for the daily cleanup", async () => {
    await fail(db, key(0), 2, NOW - 25 * 60 * MINUTE);
    await fail(db, folderKey(0), 3, NOW - 25 * 60 * MINUTE);
    await fail(db, folderKey(1), 1, NOW);
    expect(await prunePasswordAttempts(db, NOW)).toBe(5);
    expect(await rowCount(db)).toBe(0);
    expect(await rowCount(db, FOLDER_TABLE)).toBe(1);
  });
});

/**
 * Under real concurrency (PGlite runs one transaction at a time), in a schema
 * of its own in TEST_DATABASE_URL; skipped without it.
 */
describe.skipIf(!TEST_DATABASE_URL)("review link password limits in parallel", () => {
  let fresh: Awaited<ReturnType<typeof freshSchema>>;

  beforeAll(async () => {
    fresh = await freshSchema(TEST_DATABASE_URL as string, 12);
    await migrate(fresh.db);
    await addShares(fresh.db, 8);
    await addFolderLinks(fresh.db, 8);
  });

  afterAll(async () => {
    await fresh.close();
  });

  const allowed = (claims: Array<{ ok: boolean }>) => claims.filter((claim) => claim.ok).length;

  it("lets exactly 5 of 20 parallel guesses on one link from one address through", async () => {
    const claims = await Promise.all(
      Array.from({ length: 20 }, () => claimPasswordAttempt(fresh.db, key(0, "race-a"), NOW)),
    );
    expect(allowed(claims)).toBe(MAX_FAILURES_PER_LINK);
  });

  it("lets exactly 30 of 60 parallel guesses across 8 links from one address through", async () => {
    // 8 links would take 40 between them: the address's 30 is the limit that holds.
    const claims = await Promise.all(
      Array.from({ length: 60 }, (_, index) =>
        claimPasswordAttempt(fresh.db, key(index % 8, "race-b"), NOW),
      ),
    );
    expect(allowed(claims)).toBe(MAX_FAILURES_PER_ADDRESS);
  });

  it("lets exactly 30 of 60 parallel guesses across review and folder links from one address through", async () => {
    const claims = await Promise.all(
      Array.from({ length: 60 }, (_, index) =>
        claimPasswordAttempt(
          fresh.db,
          index % 2 ? key(index % 8, "race-c") : folderKey(index % 8, "race-c"),
          NOW,
        ),
      ),
    );
    expect(allowed(claims)).toBe(MAX_FAILURES_PER_ADDRESS);
  });
});
