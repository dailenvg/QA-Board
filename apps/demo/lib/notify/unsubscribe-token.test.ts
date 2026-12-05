import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { serverKey } from "../share/server-key";
import { unsubscribeToken, verifyUnsubscribeToken } from "./unsubscribe-token";

const TARGET = {
  userId: "6f1c2a4e-3b7d-4c8e-9f0a-1b2c3d4e5f60",
  workspaceId: "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d",
};

/** What a client activity token verifies back to. */
const GUEST = { ...TARGET, kind: "guest_activity" };

/** A token over any payload, signed as the real ones are. */
function signed(payload: unknown, secret = TEST_AUTH_SECRET): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", serverKey("squint/notify-unsubscribe/v1", secret))
    .update(body)
    .digest("base64url");
  return `${body}.${sig}`;
}

describe("unsubscribe tokens", () => {
  it("signs a member's workspace and verifies it back, with no expiry", () => {
    const token = unsubscribeToken(TARGET, TEST_AUTH_SECRET);
    expect(verifyUnsubscribeToken(token, TEST_AUTH_SECRET)).toEqual(GUEST);
    const payload: unknown = JSON.parse(
      Buffer.from(token.split(".")[0] ?? "", "base64url").toString(),
    );
    expect(payload).toEqual({ u: TARGET.userId, w: TARGET.workspaceId, k: "guest_activity", v: 1 });
  });

  it("refuses a changed payload, a changed signature and another secret", () => {
    const token = unsubscribeToken(TARGET, TEST_AUTH_SECRET);
    const [, sig] = token.split(".") as [string, string];
    const other = unsubscribeToken(
      { ...TARGET, userId: "11111111-2222-4333-8444-555555555555" },
      TEST_AUTH_SECRET,
    );
    expect(verifyUnsubscribeToken(`${other.split(".")[0]}.${sig}`, TEST_AUTH_SECRET)).toBeNull();
    // The first character's six bits are all signature: changing it always changes the bytes.
    const flipped = `${sig.startsWith("A") ? "B" : "A"}${sig.slice(1)}`;
    expect(
      verifyUnsubscribeToken(`${token.split(".")[0]}.${flipped}`, TEST_AUTH_SECRET),
    ).toBeNull();
    expect(verifyUnsubscribeToken(token, "another-secret-entirely")).toBeNull();
  });

  it("refuses a signature spelled any way but the one it was written", () => {
    const token = unsubscribeToken(TARGET, TEST_AUTH_SECRET);
    const [payload, sig] = token.split(".") as [string, string];
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const last = alphabet.indexOf(sig.at(-1) ?? "");
    // 43 characters carry 256 bits: the last one's two low bits are unused, so these decode the same.
    const spellings = [1, 2, 3].map((low) => `${sig.slice(0, -1)}${alphabet[last | low]}`);
    for (const spelling of spellings) {
      expect(Buffer.from(spelling, "base64url")).toEqual(Buffer.from(sig, "base64url"));
      expect(verifyUnsubscribeToken(`${payload}.${spelling}`, TEST_AUTH_SECRET)).toBeNull();
    }
  });

  it("refuses a well-signed token of another kind or version, or with ids that aren't UUIDs", () => {
    const base = { u: TARGET.userId, w: TARGET.workspaceId, k: "guest_activity", v: 1 };
    expect(verifyUnsubscribeToken(signed(base), TEST_AUTH_SECRET)).toEqual(GUEST);
    expect(verifyUnsubscribeToken(signed({ ...base, k: "digest" }), TEST_AUTH_SECRET)).toBeNull();
    expect(verifyUnsubscribeToken(signed({ ...base, v: 2 }), TEST_AUTH_SECRET)).toBeNull();
    expect(verifyUnsubscribeToken(signed({ ...base, u: "x" }), TEST_AUTH_SECRET)).toBeNull();
    expect(verifyUnsubscribeToken(signed([1, 2]), TEST_AUTH_SECRET)).toBeNull();
  });

  it("signs a team token apart: its kind is in the signed payload, so one never reads as the other", () => {
    const team = unsubscribeToken({ ...TARGET, kind: "team_activity" }, TEST_AUTH_SECRET);
    const guest = unsubscribeToken(TARGET, TEST_AUTH_SECRET);
    expect(team).not.toBe(guest);
    expect(verifyUnsubscribeToken(team, TEST_AUTH_SECRET)).toEqual({
      ...TARGET,
      kind: "team_activity",
    });
    // The guest token's signature over the team payload, and the reverse, never verify.
    const [teamPayload, teamSig] = team.split(".") as [string, string];
    const [guestPayload, guestSig] = guest.split(".") as [string, string];
    expect(verifyUnsubscribeToken(`${teamPayload}.${guestSig}`, TEST_AUTH_SECRET)).toBeNull();
    expect(verifyUnsubscribeToken(`${guestPayload}.${teamSig}`, TEST_AUTH_SECRET)).toBeNull();
  });

  it("refuses anything not shaped like a token", () => {
    for (const token of ["", "abc", "a.b", `${"a".repeat(300)}.${"b".repeat(43)}`, "a..b"]) {
      expect(verifyUnsubscribeToken(token, TEST_AUTH_SECRET)).toBeNull();
    }
  });

  it("can't be made or checked without AUTH_SECRET", () => {
    expect(() => unsubscribeToken(TARGET, "")).toThrow();
    expect(() => verifyUnsubscribeToken(unsubscribeToken(TARGET, TEST_AUTH_SECRET), "")).toThrow();
  });
});
