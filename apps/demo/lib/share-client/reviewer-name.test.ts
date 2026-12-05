import { afterEach, describe, expect, it, vi } from "vitest";
import { SHARE_LIMITS } from "../share/limits";
import {
  capName,
  LEGACY_NAME_KEY,
  linkNameMemory,
  nameCookie,
  nameScope,
  REVIEWER_NAME_COOKIE,
  reviewerNameOf,
} from "./reviewer-name";

const A = "a".repeat(43);
const B = "b".repeat(43);
/** Two projects on folder link F, and one on folder link G (4b-4 D16). */
const F = "f".repeat(43);
const G = "g".repeat(43);
const F1 = `${F}.${"1".repeat(22)}`;
const F2 = `${F}.${"2".repeat(22)}`;
const G1 = `${G}.${"1".repeat(22)}`;

/** RFC 6265 path-match: the cookie's path is the request's, or a directory of it. */
function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  return (
    requestPath.startsWith(cookiePath) &&
    (cookiePath.endsWith("/") || requestPath[cookiePath.length] === "/")
  );
}

/**
 * A browser on `path`: `document.cookie` keeps cookies by name and path and
 * shows only those whose path matches the page, as browsers do.
 */
function browserAt(path: string) {
  const jar = new Map<string, { name: string; value: string; path: string }>();
  const storage = new Map<string, string>();
  const location = { pathname: path, protocol: "https:" };
  vi.stubGlobal("location", location);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  });
  vi.stubGlobal("document", {
    get cookie() {
      return [...jar.values()]
        .filter((cookie) => pathMatches(location.pathname, cookie.path))
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ");
    },
    set cookie(line: string) {
      const [pair = "", ...attributes] = line.split("; ");
      const [name = "", ...value] = pair.split("=");
      const path = attributes.find((part) => part.startsWith("Path="))?.slice(5) ?? "/";
      jar.set(`${name} ${path}`, { name, value: value.join("="), path });
    },
  });
  return {
    storage,
    visit: (next: string) => void (location.pathname = next),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("the name cookie", () => {
  it("is scoped to the link for 90 days, Lax, and Secure on https", () => {
    expect(nameCookie(A, "Cleo", true)).toBe(
      `${REVIEWER_NAME_COOKIE}=Cleo; Path=/s/${A}; Max-Age=7776000; SameSite=Lax; Secure`,
    );
    expect(nameCookie(A, "Cleo", false)).not.toContain("Secure");
  });

  it("names no token: the path alone tells links apart", () => {
    expect(nameCookie(A, "Cleo", true).split(";")[0]).not.toContain(A);
  });

  it("encodes the name, so it can't add attributes or other cookies", () => {
    const cookie = nameCookie(A, "Cleo; Path=/; Max-Age=0, x=1", true);
    expect(cookie.split("; ")).toHaveLength(5);
    expect(reviewerNameOf(cookie.split("; ")[0] ?? "")).toBe("Cleo; Path=/; Max-Age=0, x=1");
  });

  it("is read back from a Cookie header among others", () => {
    const value = nameCookie(A, "Zoë  Ng", true).split("; ")[0];
    expect(reviewerNameOf(`squint_session=x; ${value}; theme=dark`)).toBe("Zoë Ng");
  });

  it("reads as no name when missing, blank or malformed", () => {
    expect(reviewerNameOf(null)).toBeNull();
    expect(reviewerNameOf("theme=dark")).toBeNull();
    expect(reviewerNameOf(`${REVIEWER_NAME_COOKIE}=%20%20`)).toBeNull();
    expect(reviewerNameOf(`${REVIEWER_NAME_COOKIE}=%E0%A4%A`)).toBeNull();
  });

  it("caps the name at the share's author length, written or read", () => {
    const long = "x".repeat(SHARE_LIMITS.author + 40);
    const written = nameCookie(A, long, true).split("; ")[0] ?? "";
    expect(reviewerNameOf(written)).toHaveLength(SHARE_LIMITS.author);
    expect(reviewerNameOf(`${REVIEWER_NAME_COOKIE}=${long}`)).toHaveLength(SHARE_LIMITS.author);
  });

  it("never cuts a character in half at the cap", () => {
    const name = `${"x".repeat(SHARE_LIMITS.author - 1)}😀`;
    expect(capName(name)).toBe("x".repeat(SHARE_LIMITS.author - 1));
    expect(() => nameCookie(A, name, true)).not.toThrow();
  });
});

describe("a link's name memory", () => {
  it("keeps each link's name apart", () => {
    const browser = browserAt(`/s/${A}`);
    linkNameMemory(A).save("Cleo");
    expect(reviewerNameOf(document.cookie)).toBe("Cleo");

    browser.visit(`/s/${B}`);
    expect(reviewerNameOf(document.cookie)).toBeNull();
    linkNameMemory(B).save("Ana");
    expect(reviewerNameOf(document.cookie)).toBe("Ana");

    browser.visit(`/s/${A}`);
    expect(reviewerNameOf(document.cookie)).toBe("Cleo");
    // A token that only starts with another's doesn't see its name.
    browser.visit(`/s/${A}x`);
    expect(reviewerNameOf(document.cookie)).toBeNull();
  });

  it("moves the old name for every link to the first link opened, then deletes it", () => {
    const browser = browserAt(`/s/${A}`);
    browser.storage.set(LEGACY_NAME_KEY, " Cleo ");
    expect(linkNameMemory(A).carryOver()).toBe("Cleo");
    expect(reviewerNameOf(document.cookie)).toBe("Cleo");
    expect(browser.storage.has(LEGACY_NAME_KEY)).toBe(false);

    browser.visit(`/s/${B}`);
    expect(linkNameMemory(B).carryOver()).toBeNull();
    expect(reviewerNameOf(document.cookie)).toBeNull();
  });

  it("leaves the old name alone on a link that already has one", () => {
    const browser = browserAt(`/s/${A}`);
    linkNameMemory(A).save("Ana");
    browser.storage.set(LEGACY_NAME_KEY, "Cleo");
    expect(linkNameMemory(A).carryOver()).toBeNull();
    expect(reviewerNameOf(document.cookie)).toBe("Ana");
    expect(browser.storage.get(LEGACY_NAME_KEY)).toBe("Cleo");
  });

  it("carries nothing over when there's no old name", () => {
    browserAt(`/s/${A}`);
    expect(linkNameMemory(A).carryOver()).toBeNull();
    expect(document.cookie).toBe("");
  });
});

describe("a folder link's name memory (D20)", () => {
  it("is one name for every project on the folder link, apart from other links", () => {
    const browser = browserAt(`/s/${F1}`);
    linkNameMemory(F1).save("Cleo");
    expect(reviewerNameOf(document.cookie, F1)).toBe("Cleo");
    browser.visit(`/s/${F2}`);
    expect(reviewerNameOf(document.cookie, F2)).toBe("Cleo");
    browser.visit(`/s/${G1}`);
    expect(reviewerNameOf(document.cookie, G1)).toBeNull();
    // A review link's own name is never the folder link's, nor the reverse.
    browser.visit(`/s/${A}`);
    expect(reviewerNameOf(document.cookie, A)).toBeNull();
    linkNameMemory(A).save("Ana");
    browser.visit(`/s/${F2}`);
    expect(reviewerNameOf(document.cookie, F2)).toBe("Cleo");
  });

  it("names no token in its cookie, and keeps it where every project on the link is", () => {
    const scope = nameScope(F1);
    expect(scope.path).toBe("/s");
    expect(scope.cookie).toMatch(/^squint_reviewer_name_[a-z0-9]+$/);
    expect(scope.cookie).not.toContain(F.slice(0, 8));
    expect(nameScope(F2)).toEqual(scope);
    expect(nameScope(G1).cookie).not.toBe(scope.cookie);
    expect(nameScope(A)).toEqual({ cookie: REVIEWER_NAME_COOKIE, path: `/s/${A}` });
    expect(nameCookie(F1, "Cleo", true)).toBe(
      `${scope.cookie}=Cleo; Path=/s; Max-Age=7776000; SameSite=Lax; Secure`,
    );
  });
});
