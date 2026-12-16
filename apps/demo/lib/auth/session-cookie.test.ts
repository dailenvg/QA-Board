import { NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSessionCookie,
  cookieValues,
  expirePlainSessionCookie,
  HOST_SESSION_COOKIE,
  PLAIN_SESSION_COOKIE,
  sessionCookieName,
  sessionCookieOptions,
  sessionTokenOf,
  setSessionCookie,
} from "./session-cookie";

const HTTPS_APP = "https://squintreview.app";
const LOCAL = new URL("http://localhost:3000/");
const PROD = new URL(`${HTTPS_APP}/`);

function setCookieOf(response: NextResponse): string[] {
  return response.headers.getSetCookie();
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sessionCookieName", () => {
  it("is __Host-squint_session over https and squint_session over plain http", () => {
    expect(sessionCookieName({ AUTH_URL: HTTPS_APP })).toBe("__Host-squint_session");
    expect(sessionCookieName({ BETTER_AUTH_URL: "https://squint.example" })).toBe(
      HOST_SESSION_COOKIE,
    );
    expect(sessionCookieName({ VERCEL_ENV: "production" })).toBe(HOST_SESSION_COOKIE);
    expect(sessionCookieName({ VERCEL_URL: "squint-abc.vercel.app" })).toBe(HOST_SESSION_COOKIE);
    expect(sessionCookieName({})).toBe(PLAIN_SESSION_COOKIE);
    expect(sessionCookieName({ AUTH_URL: "http://127.0.0.1:3100" })).toBe("squint_session");
  });

  it("falls back to the prefixed name when the auth URL can't be read", () => {
    expect(sessionCookieName({ AUTH_URL: "not a url" })).toBe(HOST_SESSION_COOKIE);
  });
});

describe("sessionCookieOptions", () => {
  it("over https: Secure, Path=/, no Domain, Lax, httpOnly, Priority=High", () => {
    const options = sessionCookieOptions(PROD, { AUTH_URL: HTTPS_APP });
    expect(options).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      priority: "high",
      maxAge: 30 * 24 * 60 * 60,
    });
    expect(options).not.toHaveProperty("domain");
  });

  it("keeps Secure with the prefixed name even on a local request", () => {
    expect(sessionCookieOptions(LOCAL, { AUTH_URL: HTTPS_APP }).secure).toBe(true);
  });

  it("drops Secure only for plain http on this machine with the plain name", () => {
    expect(sessionCookieOptions(LOCAL, {}).secure).toBe(false);
    expect(sessionCookieOptions(new URL("http://squint.example/"), {}).secure).toBe(true);
  });
});

describe("the session cookie over https", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_URL", HTTPS_APP);
  });

  it("is set as __Host-squint_session; Path=/; Secure; HttpOnly; SameSite=Lax; Priority=High", () => {
    const response = NextResponse.json({});
    setSessionCookie(response, "abc.def", PROD);
    const [cookie] = setCookieOf(response);
    expect(cookie).toMatch(/^__Host-squint_session=abc\.def;/);
    expect(cookie).toMatch(/; Path=\/(;|$)/);
    expect(cookie).toMatch(/; Secure(;|$)/);
    expect(cookie).toMatch(/; HttpOnly(;|$)/i);
    expect(cookie).toMatch(/; SameSite=lax(;|$)/i);
    expect(cookie).toMatch(/; Priority=high(;|$)/i);
    expect(cookie).not.toMatch(/Domain=/i);
    expect(cookie).not.toMatch(/SameSite=None/i);
  });

  it("is cleared under the same name and attributes", () => {
    const response = NextResponse.json({});
    clearSessionCookie(response, PROD);
    const [cookie] = setCookieOf(response);
    expect(cookie).toMatch(/^__Host-squint_session=;/);
    expect(cookie).toMatch(/Max-Age=0/);
    expect(cookie).toMatch(/; Path=\/(;|$)/);
    expect(cookie).toMatch(/; Secure(;|$)/);
  });

  it("is read only under its new name", () => {
    expect(sessionTokenOf("__Host-squint_session=abc")).toBe("abc");
    expect(sessionTokenOf("squint_session=abc")).toBeNull();
    expect(sessionTokenOf("squint_session=old; __Host-squint_session=new")).toBe("new");
  });

  it("expires a cookie under the old name, never copying its value", () => {
    const response = NextResponse.next();
    expirePlainSessionCookie(response, "squint_session=planted; theme=dark", PROD);
    const cookies = setCookieOf(response);
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^squint_session=;/);
    expect(cookies[0]).toMatch(/Max-Age=0/);
    expect(cookies[0]).toMatch(/; Path=\/(;|$)/);
    expect(cookies[0]).toMatch(/; Secure(;|$)/);
    expect(cookies.join("\n")).not.toContain("planted");
  });

  it("leaves responses alone when there's no old cookie", () => {
    const response = NextResponse.next();
    expirePlainSessionCookie(response, "__Host-squint_session=abc", PROD);
    expect(setCookieOf(response)).toEqual([]);
  });
});

describe("the session cookie over plain http", () => {
  it("keeps the plain name, and never expires it as the old one", () => {
    vi.stubEnv("AUTH_URL", "http://localhost:3000");
    const response = NextResponse.next();
    setSessionCookie(response, "abc", LOCAL);
    expirePlainSessionCookie(response, "squint_session=abc", LOCAL);
    const cookies = setCookieOf(response);
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^squint_session=abc;/);
    expect(cookies[0]).not.toMatch(/; Secure/);
    expect(sessionTokenOf("squint_session=abc")).toBe("abc");
    expect(sessionTokenOf("__Host-squint_session=abc")).toBeNull();
  });
});

describe("cookieValues", () => {
  it("matches the name exactly and case-sensitively", () => {
    const name = HOST_SESSION_COOKIE;
    expect(cookieValues("a=1; __Host-squint_session=x; b=2", name)).toEqual(["x"]);
    for (const header of [
      "__host-squint_session=x",
      "__HOST-squint_session=x",
      "__Host-Squint_Session=x",
      "__Host-squint_sessionx=x",
      "x__Host-squint_session=x",
      "__Secure-squint_session=x",
    ]) {
      expect(cookieValues(header, name)).toEqual([]);
    }
  });

  it("never reads a nameless cookie as the session", () => {
    expect(cookieValues("=__Host-squint_session=x", HOST_SESSION_COOKIE)).toEqual([]);
    expect(cookieValues("__Host-squint_session", HOST_SESSION_COOKIE)).toEqual([]);
    expect(cookieValues("a=1; =__Host-squint_session=x", HOST_SESSION_COOKIE)).toEqual([]);
  });

  it("trims ASCII space and tab only, never other Unicode whitespace", () => {
    expect(cookieValues(" \t__Host-squint_session=x \t", HOST_SESSION_COOKIE)).toEqual(["x"]);
    for (const prefix of [" ", "﻿", " ", "　", "​", "\n", "\v", "\f"]) {
      expect(cookieValues(`${prefix}__Host-squint_session=x`, HOST_SESSION_COOKIE)).toEqual([]);
      expect(cookieValues(`a=1; ${prefix}__Host-squint_session=x`, HOST_SESSION_COOKIE)).toEqual(
        [],
      );
    }
  });

  it("keeps every value in order, an `=` inside one included", () => {
    expect(cookieValues("n=a; n=b=c", "n")).toEqual(["a", "b=c"]);
    expect(cookieValues(null, "n")).toEqual([]);
  });
});

describe("sessionTokenOf with duplicates", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_URL", HTTPS_APP);
  });

  it("reads no session from two different values, in either order", () => {
    expect(sessionTokenOf("__Host-squint_session=a; __Host-squint_session=b")).toBeNull();
    expect(sessionTokenOf("__Host-squint_session=b; __Host-squint_session=a")).toBeNull();
  });

  it("reads the value when every copy agrees", () => {
    expect(sessionTokenOf("__Host-squint_session=a; __Host-squint_session=a")).toBe("a");
  });

  it("decodes the value, as Next reads cookies, and ignores an empty one", () => {
    expect(sessionTokenOf("__Host-squint_session=abc.d%2Be%2Ff%3D")).toBe("abc.d+e/f=");
    expect(sessionTokenOf("__Host-squint_session=100%")).toBe("100%");
    expect(sessionTokenOf("__Host-squint_session=")).toBeNull();
  });
});
