import { z } from "zod";

/**
 * Site access (D36, M8): what a member saves so Squint can get past a
 * website project's login, per kind. The rules here are the dialog's and the
 * route's alike, so what the dialog lets through the server takes. Client-safe.
 */

export const SITE_ACCESS_KINDS = ["vercel", "basic", "header"] as const;

export type SiteAccessKind = (typeof SITE_ACCESS_KINDS)[number];

export const SITE_ACCESS_LIMITS = {
  /** A Vercel protection bypass secret is exactly this long. */
  bypassSecret: 32,
  username: 256,
  password: 256,
  headerName: 256,
  headerValue: 2048,
} as const;

/** What each kind holds once it's set. */
export interface SiteAccessValues {
  vercel: { secret: string };
  basic: { username: string; password: string };
  header: { name: string; value: string };
}

/** Saved site access, opened: the kinds that are set. */
export type SiteAccess = { [Kind in SiteAccessKind]?: SiteAccessValues[Kind] };

const BYPASS_SECRET = /^[A-Za-z0-9]{32}$/;
/** An RFC 7230 token: what a header's name may be. */
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
/**
 * What an HTTP header's value may hold as Node sends it: tab, visible ASCII,
 * space, and Latin-1's upper half. Never CR, LF or another control.
 */
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;

/**
 * Header names Squint keeps for itself or that would change how the request
 * travels rather than who's asking: the target and body framing, cookies (the
 * proxy never sends one, D10), the hops and the address the request came from
 * (never sent, like the browser's, `request-headers.ts`), the Origin and
 * Referer the proxy rewrites, the browser's own fetch metadata, the encodings
 * the proxy can decode, and Vercel's bypass headers, which the Vercel
 * protection section owns.
 */
const DENIED_NAMES: ReadonlySet<string> = new Set([
  "host",
  "cookie",
  "cookie2",
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "upgrade",
  "expect",
  "forwarded",
  "via",
  "x-real-ip",
  "origin",
  "referer",
  "accept-encoding",
  "x-vercel-protection-bypass",
  "x-vercel-set-bypass-cookie",
]);
const DENIED_PREFIXES = ["content-", "transfer-", "x-forwarded-", "proxy-", "sec-"];

/** Why a custom header's name can't be used, or null when it can. */
export type HeaderNameProblem = "missing" | "invalid" | "denied" | "authorization";

/**
 * Whether `name` (as typed, trimmed) can be a custom header's: a token, not
 * one Squint keeps (`DENIED_NAMES`), and not Authorization while a username
 * and password are set, which use it.
 */
export function headerNameProblem(name: string, basicSet: boolean): HeaderNameProblem | null {
  const trimmed = name.trim();
  if (!trimmed) return "missing";
  if (trimmed.length > SITE_ACCESS_LIMITS.headerName || !TOKEN.test(trimmed)) return "invalid";
  const lower = trimmed.toLowerCase();
  if (DENIED_NAMES.has(lower) || DENIED_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return "denied";
  }
  return basicSet && lower === "authorization" ? "authorization" : null;
}

/** Whether a header named `name` would carry what a username and password do. */
export function isAuthorizationHeader(name: string): boolean {
  return name.trim().toLowerCase() === "authorization";
}

export type BypassSecretProblem = "missing" | "invalid";

export function bypassSecretProblem(secret: string): BypassSecretProblem | null {
  const trimmed = secret.trim();
  if (!trimmed) return "missing";
  return BYPASS_SECRET.test(trimmed) ? null : "invalid";
}

export type TextProblem = "missing" | "too-long";

/** An entered username, password or header value: there, and no longer than `max`. */
export function textProblem(value: string, max: number): TextProblem | null {
  if (!value) return "missing";
  return value.length > max ? "too-long" : null;
}

/** Whether a header value can be sent as it is: no line breaks or other controls. */
export function isSendableHeaderValue(value: string): boolean {
  return HEADER_VALUE.test(value);
}

const vercelSet = z
  .object({ secret: z.string().trim().regex(BYPASS_SECRET) })
  .strict() satisfies z.ZodType<SiteAccessValues["vercel"]>;

const basicSet = z
  .object({
    username: z.string().min(1).max(SITE_ACCESS_LIMITS.username),
    password: z.string().min(1).max(SITE_ACCESS_LIMITS.password),
  })
  .strict() satisfies z.ZodType<SiteAccessValues["basic"]>;

const headerSet = z
  .object({
    name: z.string().trim().max(SITE_ACCESS_LIMITS.headerName).regex(TOKEN),
    value: z.string().min(1).max(SITE_ACCESS_LIMITS.headerValue).regex(HEADER_VALUE),
  })
  .strict() satisfies z.ZodType<SiteAccessValues["header"]>;

/** Each kind's value, as saved and as sealed rows must open to. */
export const SITE_ACCESS_VALUE_SCHEMAS = {
  vercel: vercelSet,
  basic: basicSet,
  header: headerSet,
} as const;

/** One kind's change: set it to a new value, or clear it. A kind left out is kept. */
function changeOf<T extends z.ZodType>(set: T) {
  return z.union([z.object({ set }).strict(), z.object({ clear: z.literal(true) }).strict()]);
}

/**
 * `PUT` site access (D36): per kind, `{ set }` or `{ clear: true }`; a kind
 * left out keeps what's saved. At least one kind. Which header names are
 * Squint's own, and Authorization beside a username and password, are
 * checked against what's saved too (`site-access.ts`).
 */
export const siteAccessPutSchema = z
  .object({
    vercel: changeOf(vercelSet).optional(),
    basic: changeOf(basicSet).optional(),
    header: changeOf(headerSet).optional(),
  })
  .strict()
  .refine((change) => SITE_ACCESS_KINDS.some((kind) => change[kind] !== undefined), {
    message: "Change at least one kind",
  });

export type SiteAccessChange = z.infer<typeof siteAccessPutSchema>;

/** A saved kind as the API describes it: when and by whom, never its value (D36). */
export interface SiteAccessEntry {
  kind: SiteAccessKind;
  /** Epoch ms. */
  updatedAt: number;
  /** Who saved it; null when their account is gone or has no name. */
  updatedBy: string | null;
  /** It still opens under the key: false after `PROJECT_AUTH_KEY` changed ("Needs re-entering"). */
  readable: boolean;
  /** A readable custom header's name, as saved. */
  headerName?: string;
}

/** What the check after a save found (W50): the site loads, still asks for a login, or couldn't be checked. */
export type SiteAccessCheck = "loads" | "login" | "unknown";

/**
 * The origin site access is offered for and sent to (D20, F6): a project
 * address over https only. `localOrigin` is the e2e stub's (the server's
 * `liveLocalUpstream`, null everywhere but Playwright), which counts as https.
 * Null for http and anything that isn't an address.
 */
export function siteAccessOriginOf(url: string, localOrigin: string | null = null): string | null {
  try {
    const { origin, protocol } = new URL(url);
    return protocol === "https:" || (localOrigin !== null && origin === localOrigin)
      ? origin
      : null;
  } catch {
    return null;
  }
}
