import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TEST_AUTH_SECRET } from "@/test/workspace-fixture";
import { serverKey } from "../share/server-key";
import { CROP_URL_TTL_MS, cropPath, cropToken, verifyCropToken } from "./crop-url";

const NOW = Date.UTC(2026, 10, 29, 12);
const TARGET = { shareId: "share_1", commentId: "c-1" };

describe("crop URLs", () => {
  it("signs a share's comment and verifies it back", () => {
    const token = cropToken(TARGET, NOW, TEST_AUTH_SECRET);
    expect(verifyCropToken(token, NOW, TEST_AUTH_SECRET)).toEqual(TARGET);
    expect(cropPath(TARGET, NOW, TEST_AUTH_SECRET)).toBe(`/api/notify/crops/${token}`);
  });

  it("works for 30 days, then stops", () => {
    const token = cropToken(TARGET, NOW, TEST_AUTH_SECRET);
    expect(verifyCropToken(token, NOW + CROP_URL_TTL_MS - 1000, TEST_AUTH_SECRET)).toEqual(TARGET);
    expect(verifyCropToken(token, NOW + CROP_URL_TTL_MS, TEST_AUTH_SECRET)).toBeNull();
  });

  it("refuses a changed payload, a changed signature and another secret", () => {
    const token = cropToken(TARGET, NOW, TEST_AUTH_SECRET);
    const [payload, sig] = token.split(".") as [string, string];
    const other = cropToken({ ...TARGET, commentId: "c-2" }, NOW, TEST_AUTH_SECRET);
    const otherPayload = other.split(".")[0] ?? "";
    expect(verifyCropToken(`${otherPayload}.${sig}`, NOW, TEST_AUTH_SECRET)).toBeNull();
    const flipped = `${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`;
    expect(verifyCropToken(`${payload}.${flipped}`, NOW, TEST_AUTH_SECRET)).toBeNull();
    expect(verifyCropToken(token, NOW, "another-secret-0123456789abcdef")).toBeNull();
  });

  it("refuses anything not shaped like a token", () => {
    for (const token of ["", "abc", "a.b", `${"a".repeat(600)}.${"b".repeat(43)}`, "x.y.z"]) {
      expect(verifyCropToken(token, NOW, TEST_AUTH_SECRET)).toBeNull();
    }
  });

  it("refuses a signed payload whose ids aren't ids", () => {
    const payload = Buffer.from(JSON.stringify({ s: "../x", c: "c-1", e: 9e9 })).toString(
      "base64url",
    );
    const sig = createHmac("sha256", serverKey("squint/notify-crop/v1", TEST_AUTH_SECRET))
      .update(payload)
      .digest("base64url");
    expect(verifyCropToken(`${payload}.${sig}`, NOW, TEST_AUTH_SECRET)).toBeNull();
  });
});
