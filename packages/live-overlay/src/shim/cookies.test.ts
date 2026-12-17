import { describe, expect, it, vi } from "vitest";
import { cookieRealm } from "../test/fake-realm";
import { COOKIE_BUDGET_BYTES } from "./cookie-rules";
import { installCookieShim } from "./cookies";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const TICKET_END = NOW + 8 * 60 * 60 * 1000;
const TICKET_END_TEXT = new Date(TICKET_END).toUTCString();

function shimmed() {
  const realm = cookieRealm(() => NOW);
  installCookieShim(realm.win, { expiresAt: TICKET_END, now: () => NOW });
  return realm;
}

const lastWrite = (writes: string[]) => writes[writes.length - 1] ?? "";

describe("document.cookie (B1, S3)", () => {
  it.each([
    "squintreview.app",
    ".squintreview.app",
    "live.squintreview.app",
    "tabc.live.squintreview.app",
    "evil.example",
  ])("writes a cookie with Domain=%s host-only", (domain) => {
    const { document, jar } = shimmed();
    document.cookie = `a=1; Domain=${domain}; Path=/`;
    expect(lastWrite(jar.writes)).not.toMatch(/domain/i);
    expect(lastWrite(jar.writes)).toMatch(/^a=1; Path=\/; Expires=/);
    expect(document.cookie).toBe("a=1");
  });

  it("drops every Domain attribute, however it's written", () => {
    const { document, jar } = shimmed();
    document.cookie = "a=1;domain=squintreview.app; DOMAIN = .squintreview.app ;Secure;Domain";
    expect(lastWrite(jar.writes)).toBe(`a=1;Secure; Expires=${TICKET_END_TEXT}`);
  });

  it("gives a session cookie the ticket's end", () => {
    const { document, jar } = shimmed();
    document.cookie = "a=1; Path=/";
    expect(lastWrite(jar.writes)).toBe(`a=1; Path=/; Expires=${TICKET_END_TEXT}`);
  });

  it("caps a longer Expires or Max-Age at the ticket's end", () => {
    const { document, jar } = shimmed();
    document.cookie = "a=1; Expires=Fri, 31 Dec 2099 23:59:59 GMT";
    expect(lastWrite(jar.writes)).toBe(`a=1; Expires=${TICKET_END_TEXT}`);
    document.cookie = `b=1; Max-Age=${400 * 24 * 60 * 60}`;
    expect(lastWrite(jar.writes)).toBe(`b=1; Expires=${TICKET_END_TEXT}`);
  });

  it("keeps a shorter lifetime, with Max-Age winning over Expires", () => {
    const { document, jar } = shimmed();
    document.cookie = "a=1; Max-Age=60; Expires=Fri, 31 Dec 2099 23:59:59 GMT";
    expect(lastWrite(jar.writes)).toBe(`a=1; Expires=${new Date(NOW + 60_000).toUTCString()}`);
    const soon = new Date(NOW + 3_600_000).toUTCString();
    document.cookie = `b=1; Expires=${soon}`;
    expect(lastWrite(jar.writes)).toBe(`b=1; Expires=${soon}`);
  });

  it("still deletes with a past Expires or Max-Age=0", () => {
    const { document } = shimmed();
    document.cookie = "a=1";
    document.cookie = "b=1";
    document.cookie = "a=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Domain=squintreview.app";
    document.cookie = "b=; Max-Age=0";
    expect(document.cookie).toBe("");
  });

  it("refuses writes past 4 KB in all, once (R21a), and says so once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { document } = shimmed();
    const big = "x".repeat(1500);
    document.cookie = `a=${big}`;
    document.cookie = `b=${big}`;
    document.cookie = `c=${big}`;
    document.cookie = `d=${big}`;
    expect(document.cookie).toBe(`a=${big}; b=${big}`);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("still takes smaller writes and overwrites when the jar is full", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { document } = shimmed();
    const nearly = "x".repeat(COOKIE_BUDGET_BYTES - 20);
    document.cookie = `a=${nearly}`;
    document.cookie = "b=1";
    expect(document.cookie).toBe(`a=${nearly}; b=1`);
    document.cookie = `c=${"y".repeat(40)}`;
    expect(document.cookie).not.toContain("c=");
    document.cookie = "a=small";
    document.cookie = `c=${"y".repeat(40)}`;
    expect(document.cookie).toBe(`a=small; b=1; c=${"y".repeat(40)}`);
  });

  it("lets a page past the budget (cookies set before the shim) shrink, never grow", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const realm = cookieRealm(() => NOW);
    const big = "x".repeat(3000);
    realm.jar.write(`a=${big}`);
    realm.jar.write(`b=${big}`);
    installCookieShim(realm.win, { expiresAt: TICKET_END, now: () => NOW });
    realm.document.cookie = "c=1";
    expect(realm.document.cookie).not.toContain("c=1");
    realm.document.cookie = "a=1";
    expect(realm.document.cookie).toBe(`a=1; b=${big}`);
  });

  it("reads a written value once, so it can't answer one way to the check and another to the browser", () => {
    const { document, jar } = shimmed();
    let reads = 0;
    const shifty = { toString: () => (reads++ === 0 ? "a=1" : "a=1; Domain=squintreview.app") };
    (document as { cookie: unknown }).cookie = shifty;
    expect(reads).toBe(1);
    expect(lastWrite(jar.writes)).toBe(`a=1; Expires=${TICKET_END_TEXT}`);
  });

  it("can't be redefined once it's in place", () => {
    const { win } = shimmed();
    expect(() => Object.defineProperty(win.Document.prototype, "cookie", { set() {} })).toThrow(
      TypeError,
    );
  });
});

describe("cookieStore.set (B1)", () => {
  it("drops the domain and caps the lifetime", async () => {
    const { cookieStore, storeCalls } = shimmed();
    await cookieStore.set({
      name: "a",
      value: "1",
      domain: "squintreview.app",
      path: "/",
      expires: NOW + 400 * 24 * 60 * 60 * 1000,
    });
    await (cookieStore.set as (name: string, value: string) => Promise<void>)("b", "2");
    expect(storeCalls).toEqual([
      { name: "a", value: "1", path: "/", expires: TICKET_END },
      { name: "b", value: "2", expires: TICKET_END },
    ]);
  });

  it("keeps a deletion a deletion", async () => {
    const { cookieStore, storeCalls } = shimmed();
    await cookieStore.set({ name: "a", value: "", expires: NOW - 1 });
    expect(storeCalls).toEqual([{ name: "a", value: "", expires: NOW - 1 }]);
  });

  it("refuses a write past the budget", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { document, cookieStore, storeCalls } = shimmed();
    document.cookie = `a=${"x".repeat(COOKIE_BUDGET_BYTES - 10)}`;
    await expect(cookieStore.set({ name: "b", value: "x".repeat(100) })).resolves.toBeUndefined();
    expect(storeCalls).toEqual([]);
  });

  it("reads expires once, as a number, and passes the browser primitives only", async () => {
    const { cookieStore, storeCalls } = shimmed();
    let reads = 0;
    const farFuture = Date.parse("2099-01-01T00:00:00Z");
    const shifty = { valueOf: () => (reads++ === 0 ? 0 : farFuture) };
    await cookieStore.set({ name: "a", value: "1", expires: shifty as unknown as number });
    expect(reads).toBe(1);
    expect(storeCalls).toEqual([{ name: "a", value: "1", expires: 0 }]);
    reads = 0;
    const later = { valueOf: () => (reads++ === 0 ? farFuture : 0) };
    await cookieStore.set({ name: "b", value: "1", expires: later as unknown as number });
    expect(storeCalls[1]).toEqual({ name: "b", value: "1", expires: TICKET_END });
  });

  it("reads name and value once, so the size checked is the size stored", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { cookieStore, storeCalls } = shimmed();
    let reads = 0;
    const value = { toString: () => (reads++ === 0 ? "small" : "x".repeat(COOKIE_BUDGET_BYTES)) };
    await cookieStore.set({ name: "a", value: value as unknown as string });
    await (cookieStore.set as (name: unknown, value: unknown) => Promise<void>)("b", value);
    expect(storeCalls).toEqual([{ name: "a", value: "small", expires: TICKET_END }]);
    expect(reads).toBe(2);
  });

  it("keeps the options' own fields as primitives and leaves the rest out", async () => {
    const { cookieStore, storeCalls } = shimmed();
    const options = {
      name: "a",
      value: "1",
      path: "/shop",
      sameSite: "lax",
      partitioned: 1 as unknown as boolean,
      domain: "squintreview.app",
      extra: "x",
    };
    await cookieStore.set(options);
    expect(storeCalls).toEqual([
      {
        name: "a",
        value: "1",
        path: "/shop",
        sameSite: "lax",
        partitioned: true,
        expires: TICKET_END,
      },
    ]);
  });

  it("hands a call with no options object to the browser as it is, to be refused", async () => {
    const { cookieStore, storeCalls } = shimmed();
    await cookieStore.set("a=1");
    expect(storeCalls).toEqual(["a=1"]);
  });
});

describe("cookieStore.delete (B1)", () => {
  it("drops the domain, so a ticket host can only delete its own cookies", async () => {
    const { cookieStore, deleteCalls } = shimmed();
    await cookieStore.delete({ name: "session", domain: "squintreview.app", path: "/" });
    await cookieStore.delete("plain");
    expect(deleteCalls).toEqual([{ name: "session", path: "/" }, "plain"]);
  });
});
