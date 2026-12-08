import { describe, expect, it } from "vitest";
import { REVIEWER_NAME_MAX_AGE } from "../share-client/reviewer-name";
import {
  newReactorValue,
  presentedReactor,
  reactorCookieName,
  reactorCookieOptions,
  reactorKey,
  reactorKeyOf,
} from "./reactor-cookie";

const SECRET = "reactor-cookie-test-secret";
const VALUE = "A".repeat(43);

/** A `Cookie` header holding `value` under the share's reactor cookie. */
const header = (shareId: string, value: string) =>
  `squint_reviewer_name=Cleo; ${reactorCookieName(shareId, SECRET)}=${value}`;

describe("the reactor cookie", () => {
  it("is named per share, 22 characters after its prefix, giving away neither id nor secret", () => {
    const name = reactorCookieName("share-1", SECRET);
    expect(name).toMatch(/^squint_reactor_[A-Za-z0-9_-]{22}$/);
    expect(name).not.toContain("share-1");
    expect(reactorCookieName("share-1", SECRET)).toBe(name);
    expect(reactorCookieName("share-2", SECRET)).not.toBe(name);
    expect(reactorCookieName("share-1", "another-secret")).not.toBe(name);
  });

  it("holds 32 random bytes as 43 base64url characters, new every time", () => {
    const value = newReactorValue();
    expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(value, "base64url")).toHaveLength(32);
    expect(newReactorValue()).not.toBe(value);
  });

  it("is stored as `g` and 22 characters of its SHA-256, never as itself", () => {
    const key = reactorKey(VALUE);
    expect(key).toMatch(/^g[A-Za-z0-9_-]{22}$/);
    expect(key).not.toContain(VALUE.slice(0, 10));
    expect(reactorKey(VALUE)).toBe(key);
    expect(reactorKey("B".repeat(43))).not.toBe(key);
  });

  it("is read only from its own share's name", () => {
    expect(presentedReactor(header("share-1", VALUE), "share-1", SECRET)).toBe(VALUE);
    expect(presentedReactor(header("share-1", VALUE), "share-2", SECRET)).toBeNull();
    expect(presentedReactor(null, "share-1", SECRET)).toBeNull();
  });

  it.each([
    ["42 characters", "A".repeat(42)],
    ["44 characters", "A".repeat(44)],
    ["a character outside base64url", `${"A".repeat(42)}+`],
    ["padding", `${"A".repeat(42)}=`],
    ["nothing", ""],
  ])("ignores a value of %s, as no cookie at all", (_case, value) => {
    expect(presentedReactor(header("share-1", value), "share-1", SECRET)).toBeNull();
    expect(reactorKeyOf(header("share-1", value), "share-1", SECRET)).toBeNull();
  });

  it("takes the first right value when a request carries several", () => {
    const name = reactorCookieName("share-1", SECRET);
    const cookies = `${name}=short; ${name}=${VALUE}`;
    expect(presentedReactor(cookies, "share-1", SECRET)).toBe(VALUE);
  });

  it("reads a view's key without throwing, even with no secret to name it by", () => {
    expect(reactorKeyOf(header("share-1", VALUE), "share-1", SECRET)).toBe(reactorKey(VALUE));
    expect(reactorKeyOf(header("share-1", VALUE), "share-1", "")).toBeNull();
    expect(() => presentedReactor(header("share-1", VALUE), "share-1", "")).toThrow();
  });

  it("is HttpOnly and SameSite=Lax for the whole site, 90 days, Secure but on local http", () => {
    const options = reactorCookieOptions(new URL("https://squint.example/api/s/t"));
    expect(options).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: REVIEWER_NAME_MAX_AGE,
    });
    expect(REVIEWER_NAME_MAX_AGE).toBe(90 * 24 * 60 * 60);
    expect(reactorCookieOptions(new URL("http://localhost:3000/")).secure).toBe(false);
  });
});
