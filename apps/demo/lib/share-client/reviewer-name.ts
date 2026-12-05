import { splitFolderToken } from "../share/folder-token";
import { SHARE_LIMITS } from "../share/limits";

/**
 * A reviewer's name, remembered for one review link. The cookie is scoped to
 * the link's path, so each link asks once and no link sees another's name.
 * The projects of one folder link share one name (4b-4 D20): their cookie is
 * named for the folder link and kept where they all are (`nameScope`). It's
 * readable by the page (not HttpOnly) and never vouches for anyone: the
 * server only reads it to render the page with the name already filled in.
 */
export const REVIEWER_NAME_COOKIE = "squint_reviewer_name";

/** 90 days, in seconds. */
export const REVIEWER_NAME_MAX_AGE = 90 * 24 * 60 * 60;

/** Where names were kept before: one for every link in this browser. Moved to a link once, then deleted. */
export const LEGACY_NAME_KEY = "squint:reviewer-name";

/** Remembers a reviewer's name for one link, in this browser. */
export interface ReviewerNameMemory {
  save: (name: string) => void;
  /**
   * The name kept for every link before names were kept per link, if this
   * link has none yet: it's saved for this link and the old key is deleted,
   * so only the first link opened afterwards gets it.
   */
  carryOver: () => string | null;
}

/**
 * Trimmed, single-spaced and cut to the share's author length (as the
 * composer does), never ending in half of a character outside the BMP.
 */
export function capName(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, SHARE_LIMITS.author)
    .replace(/[\uD800-\uDBFF]$/, "");
}

/** The review link's path, which scopes its name cookie. */
export function reviewLinkPath(token: string): string {
  return `/s/${encodeURIComponent(token)}`;
}

/**
 * A short key for a folder token, the same on the server and in the browser (cyrb53, base 36):
 * it tells folder links' name cookies apart without the token itself in a cookie's name.
 */
function folderKey(folderToken: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < folderToken.length; index += 1) {
    const code = folderToken.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Where a link's name is kept: its cookie's name and the path it's sent on. */
export interface NameScope {
  cookie: string;
  path: string;
}

/**
 * A review link's name is kept at its own path; a project opened from a folder link shares the
 * folder link's (D20), under a name of its own on `/s`, the one path every project on it is under.
 */
export function nameScope(token: string): NameScope {
  const composite = splitFolderToken(token);
  if (!composite) return { cookie: REVIEWER_NAME_COOKIE, path: reviewLinkPath(token) };
  return { cookie: `${REVIEWER_NAME_COOKIE}_${folderKey(composite.folderToken)}`, path: "/s" };
}

/** The `document.cookie` assignment that remembers `name` for the link. */
export function nameCookie(token: string, name: string, secure: boolean): string {
  const scope = nameScope(token);
  const parts = [
    `${scope.cookie}=${encodeURIComponent(capName(name))}`,
    `Path=${scope.path}`,
    `Max-Age=${REVIEWER_NAME_MAX_AGE}`,
    "SameSite=Lax",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

/**
 * The name in a `Cookie` header or `document.cookie` for the link `token` (a review link's
 * without one), or null when there's none (or it's unreadable).
 */
export function reviewerNameOf(cookies: string | null, token?: string): string | null {
  const name = token ? nameScope(token).cookie : REVIEWER_NAME_COOKIE;
  for (const pair of cookies?.split(";") ?? []) {
    const [key, ...value] = pair.trim().split("=");
    if (key !== name) continue;
    try {
      return capName(decodeURIComponent(value.join("="))) || null;
    } catch {
      return null;
    }
  }
  return null;
}

/** The browser's memory for the link `token`: its path-scoped cookie. */
export function linkNameMemory(token: string): ReviewerNameMemory {
  const write = (name: string) => {
    document.cookie = nameCookie(token, name, location.protocol === "https:");
  };
  return {
    save(name) {
      try {
        write(name);
      } catch {
        // Cookies blocked: not remembered, so the name is asked again next visit.
      }
    },
    carryOver() {
      try {
        if (reviewerNameOf(document.cookie, token)) return null;
        const name = capName(localStorage.getItem(LEGACY_NAME_KEY) ?? "");
        if (!name) return null;
        write(name);
        localStorage.removeItem(LEGACY_NAME_KEY);
        return name;
      } catch {
        // Storage or cookies blocked: the old name stays where it was.
        return null;
      }
    },
  };
}
