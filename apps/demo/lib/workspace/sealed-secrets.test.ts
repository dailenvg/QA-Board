import { describe, expect, it } from "vitest";
import { authSecretKey, openSecret, sealSecret, siteAccessKey } from "./sealed-secrets";

const SECRET = "test-auth-secret-0123456789abcdef";
const AUTH = authSecretKey(SECRET);
const PROJECT_KEY = new Uint8Array(32).fill(7);

/**
 * Sealed before keys had a source (`sealSecret(plain, context, secret)`, salt "squint" and info
 * "squint/sealed-secrets/v1"), with SECRET and the context "share-link:w1:p1:token".
 */
const SEALED_BEFORE = "v1.kWSILtIIqiRDQmpu.KnNkJdRW2gIfi_suPzCEuqc.oy1OOgxpthh7EQyue3b4JQ";

describe("sealed secrets", () => {
  it("round-trips, with a fresh IV every time", () => {
    const first = sealSecret("token-value", "ctx", AUTH);
    const second = sealSecret("token-value", "ctx", AUTH);
    expect(first).not.toBe(second);
    expect(first).not.toContain("token-value");
    expect(openSecret(first, "ctx", AUTH)).toBe("token-value");
  });

  it("opens what the code before key sources sealed, byte for byte", () => {
    expect(openSecret(SEALED_BEFORE, "share-link:w1:p1:token", AUTH)).toBe("token-from-before");
  });

  it("reads AUTH_SECRET when no secret is passed", () => {
    const before = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = SECRET;
    try {
      expect(openSecret(SEALED_BEFORE, "share-link:w1:p1:token")).toBe("token-from-before");
      expect(openSecret(SEALED_BEFORE, "share-link:w1:p1:token", authSecretKey())).toBe(
        "token-from-before",
      );
    } finally {
      if (before === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = before;
    }
  });

  it("opens only for the same context and key, and refuses tampering", () => {
    const sealed = sealSecret("token-value", "share-link:a:p1:token", AUTH);
    expect(() => openSecret(sealed, "share-link:b:p1:token", AUTH)).toThrow(/did not open/);
    expect(() => openSecret(sealed, "share-link:a:p1:token", authSecretKey(`${SECRET}x`))).toThrow(
      /did not open/,
    );
    const [version, iv, data, tag] = sealed.split(".");
    const flipped = `${data?.[0] === "A" ? "B" : "A"}${data?.slice(1)}`;
    expect(() =>
      openSecret([version, iv, flipped, tag].join("."), "share-link:a:p1:token", AUTH),
    ).toThrow();
    expect(() =>
      openSecret([version, iv, data, tag?.slice(0, 8)].join("."), "share-link:a:p1:token", AUTH),
    ).toThrow(/format/);
  });

  it("needs AUTH_SECRET", () => {
    expect(() => sealSecret("x", "ctx", authSecretKey(""))).toThrow(/AUTH_SECRET/);
    expect(() => openSecret("v1.a.b.c", "ctx", authSecretKey(" "))).toThrow(/AUTH_SECRET/);
  });

  describe("site access keys", () => {
    const key = siteAccessKey(PROJECT_KEY);

    it("round-trip under PROJECT_AUTH_KEY", () => {
      const sealed = sealSecret('{"a":1}', "project-site-access:p1:basic", key);
      expect(openSecret(sealed, "project-site-access:p1:basic", key)).toBe('{"a":1}');
    });

    it("never open with AUTH_SECRET's key, nor the other way round, even from the same bytes", () => {
      const bytes = Buffer.from(PROJECT_KEY).toString("latin1");
      const sealed = sealSecret("x", "ctx", key);
      expect(() => openSecret(sealed, "ctx", authSecretKey(bytes))).toThrow(/did not open/);
      const theirs = sealSecret("x", "ctx", authSecretKey(SECRET));
      expect(() => openSecret(theirs, "ctx", key)).toThrow(/did not open/);
    });

    it("refuse to seal or open without a usable key", () => {
      expect(() => sealSecret("x", "ctx", siteAccessKey(null))).toThrow(/PROJECT_AUTH_KEY/);
      expect(() => openSecret("v1.a.b.c", "ctx", siteAccessKey(new Uint8Array()))).toThrow(
        /PROJECT_AUTH_KEY/,
      );
    });

    it("don't open under another key once it's rotated", () => {
      const sealed = sealSecret("x", "ctx", key);
      const rotated = siteAccessKey(new Uint8Array(32).fill(8));
      expect(() => openSecret(sealed, "ctx", rotated)).toThrow(/did not open/);
    });
  });
});
