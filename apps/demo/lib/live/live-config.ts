import { authOrigin } from "../auth/auth-url";
import { PRODUCTION_SITE_URL, siteUrl, WEBSITE_DOMAIN } from "../site-url";
import { isPunycodeLabel } from "./punycode";

/**
 * What live websites need from the environment: the live domain the proxied
 * sites are served from, and the key that seals each project's site access.
 * Server code only.
 */

/**
 * Reads SQUINT_LIVE_DOMAIN, PROJECT_AUTH_KEY, SQUINT_CAPTURE_URL, VERCEL_ENV,
 * VERCEL, SQUINT_LIVE_ALLOW_LOCAL, and what `authOrigin` and `siteUrl` read.
 */
export type LiveEnv = Readonly<Record<string, string | undefined>>;

/** The domain live sites are served from, as `t<ticket>.<host>`. */
export interface LiveDomain {
  /** `https:`; `http:` only for `localhost:<port>` (or a subdomain of it) off Vercel production. */
  protocol: "https:" | "http:";
  /** Lower case: `live.squintreview.app`, or `live.localhost:3100` with its port. */
  host: string;
}

/** A DNS name's longest form, less room for a ticket's label (up to 63) and its dot in front. */
const MAX_DOMAIN_LENGTH = 253 - 64;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** `localhost:<port>`, or a subdomain of it such as `live.localhost:3100`. */
const LOCALHOST_WITH_PORT = /^(?:.+\.)?localhost:(\d{1,5})$/;

/**
 * A label of lower case letters, digits and inner hyphens, and an `xn--` one
 * valid punycode by our own check: the URL parser's check for it differs
 * between Node versions, and which host serves live websites mustn't.
 */
function isValidLabel(label: string): boolean {
  return LABEL.test(label) && (!label.startsWith("xn--") || isPunycodeLabel(label));
}

/** Every label valid, and the whole short enough for a ticket's label in front. */
function hasValidLabels(host: string): boolean {
  return host.length <= MAX_DOMAIN_LENGTH && host.split(".").every(isValidLabel);
}

/**
 * Whether a ticket host under `host` (with its port, if any) comes back from
 * the URL parser exactly as written, so it's what a browser sends as Host. That
 * refuses what the parser reads as an IPv4 address (`1.0x7f`), IDNA remapping,
 * a port with a leading zero and the scheme's default port.
 */
function roundTrips(protocol: LiveDomain["protocol"], host: string): boolean {
  try {
    return new URL(`${protocol}//t0.${host}`).host === `t0.${host}`;
  } catch {
    return false;
  }
}

/**
 * A public DNS name: two labels or more, each valid, a last one that starts
 * with a letter and isn't `localhost` (which only `localDomain` takes), and
 * one the URL parser leaves as it is.
 */
function isDomainName(host: string): boolean {
  const last = host.split(".").at(-1) ?? "";
  return (
    host.includes(".") &&
    hasValidLabels(host) &&
    /^[a-z]/.test(last) &&
    last !== "localhost" &&
    roundTrips("https:", host)
  );
}

/**
 * `localhost:<port>` or a subdomain of it (`live.localhost:3100`), for the e2e
 * suite and local development: never on Vercel production.
 */
function localDomain(value: string, env: LiveEnv): LiveDomain | null {
  const port = Number(LOCALHOST_WITH_PORT.exec(value)?.[1]);
  if (!port || port > 65_535 || env.VERCEL_ENV === "production") return null;
  const hostname = value.slice(0, value.lastIndexOf(":"));
  if (!hasValidLabels(hostname) || !roundTrips("http:", value)) return null;
  return { protocol: "http:", host: value };
}

/** The hosts the app itself answers on: its auth origin, its site URL and the production domain. */
function appHosts(env: LiveEnv): string[] {
  const hosts = [new URL(PRODUCTION_SITE_URL).hostname];
  for (const origin of [() => authOrigin(env), () => siteUrl(env)]) {
    try {
      hosts.push(origin().hostname);
    } catch {
      // A malformed AUTH_URL breaks auth on its own; it can't be compared with.
    }
  }
  return hosts;
}

/**
 * Suffixes under which anyone can get a host, so no live domain can sit there:
 * a guard against obvious mistakes, not a Public Suffix List implementation.
 * Matched against a value's last two labels: `x.vercel.app` is refused.
 */
const SHARED_HOSTING_SUFFIXES = new Set([
  "vercel.app",
  "vercel.dev",
  "now.sh",
  "netlify.app",
  "pages.dev",
  "workers.dev",
  "github.io",
  "herokuapp.com",
  "web.app",
  "firebaseapp.com",
  "fly.dev",
  "onrender.com",
  "azurewebsites.net",
  "cloudfront.net",
  "appspot.com",
]);

/**
 * Country suffixes of two labels that are public, so a value can't be one of
 * them itself (`live.example.co.uk` is fine). The same kind of guard: a short
 * list of common ones, not the Public Suffix List.
 */
const TWO_LABEL_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "com.br",
  "com.cn",
  "co.in",
  "co.za",
  "com.mx",
]);

/** Whether `live` is an obvious public suffix, or sits under a shared hosting one. */
function isPublicSuffix(live: string): boolean {
  const lastTwo = live.split(".").slice(-2).join(".");
  return SHARED_HOSTING_SUFFIXES.has(lastTwo) || TWO_LABEL_PUBLIC_SUFFIXES.has(live);
}

/** Whether `live` is `host` or a subdomain of it. */
function isWithin(live: string, host: string): boolean {
  return live === host || live.endsWith(`.${host}`);
}

/** Whether `live` is the website's (`WEBSITE_DOMAIN`) or any subdomain of it. */
function isWebsiteHost(live: string): boolean {
  return isWithin(live, WEBSITE_DOMAIN);
}

/**
 * Whether `live` is taken by one of the app's hosts: the host itself, a parent
 * of it (cookies the live pages set for the parent would reach the app), or its
 * `www.` (the app's own) or anything under that. Ports don't keep hosts apart,
 * so only host names are compared. Any other subdomain of the app's host, such
 * as `live.squintreview.app`, is set aside for live websites and fine.
 */
function takenByApp(live: string, env: LiveEnv): boolean {
  return appHosts(env).some((app) => isWithin(app, live) || isWithin(live, `www.${app}`));
}

/**
 * The live domain (`SQUINT_LIVE_DOMAIN`), or null when live websites can't be
 * turned on here. A host name only (no scheme, path or port), served over
 * https: one of two labels or more, such as `live.squintreview.app`, a
 * subdomain of the app's host set aside for live websites; or
 * `localhost:<port>` or a subdomain of it (`live.localhost:3100`) over http,
 * off Vercel production only (the same gate as `CLICKUP_API_URL`). Refused
 * when the app's hosts take it (`takenByApp`: one of them, a parent of one, or
 * `www.` of one), when it's the website's (`isWebsiteHost`: squintreview.com
 * and every subdomain), and when it's an obvious public suffix
 * (`isPublicSuffix`).
 */
export function liveDomain(env: LiveEnv = process.env): LiveDomain | null {
  const value = env.SQUINT_LIVE_DOMAIN?.trim().toLowerCase();
  if (!value) return null;
  const domain = LOCALHOST_WITH_PORT.test(value)
    ? localDomain(value, env)
    : isDomainName(value)
      ? ({ protocol: "https:", host: value } as const)
      : null;
  if (!domain) return null;
  const host = domain.host.split(":", 1)[0] ?? "";
  if (isPublicSuffix(host) || isWebsiteHost(host)) return null;
  return takenByApp(host, env) ? null : domain;
}

/** The one form the e2e stub's origin may take: loopback IPv4, a port, nothing else. */
const LOCAL_UPSTREAM = /^http:\/\/127\.0\.0\.1:(\d{4,5})$/;

/**
 * Playwright only: the one upstream origin the live proxy may reach on this machine
 * (`SQUINT_LIVE_ALLOW_LOCAL`, the e2e stub at `http://127.0.0.1:<port>`), past the guard that
 * keeps it off loopback addresses and ports other than 80 and 443. Null on Vercel, in every
 * environment (`VERCEL` and `VERCEL_ENV` are set there, for builds and functions alike), unless
 * the live domain itself is a local one over http (`liveDomain`, which Vercel production
 * refuses), and for any value but exactly that form: it never opens another address or port.
 */
export function liveLocalUpstream(env: LiveEnv = process.env): string | null {
  if (env.VERCEL || env.VERCEL_ENV || liveDomain(env)?.protocol !== "http:") return null;
  const value = env.SQUINT_LIVE_ALLOW_LOCAL?.trim() ?? "";
  const port = Number(LOCAL_UPSTREAM.exec(value)?.[1]);
  return port >= 1024 && port <= 65_535 ? value : null;
}

/** A base64 key that decodes to exactly 32 bytes, padded or not. */
const KEY_SHAPE = /^[A-Za-z0-9+/]{43}=?$/;

/**
 * The key that seals each project's site access (`PROJECT_AUTH_KEY`): 32
 * random bytes, base64 (`openssl rand -base64 32`). Null when it's unset or
 * isn't exactly that, so site access stays off rather than run on a weak key.
 */
export function projectAuthKey(env: LiveEnv = process.env): Uint8Array | null {
  const value = env.PROJECT_AUTH_KEY?.trim();
  if (!value || !KEY_SHAPE.test(value)) return null;
  const bytes = Buffer.from(value, "base64");
  // Only the canonical encoding: a last character with stray low bits isn't the key it looks like.
  if (bytes.length !== 32 || bytes.toString("base64") !== value.padEnd(44, "=")) return null;
  return new Uint8Array(bytes);
}

/**
 * Whether site access can be offered (D37): live websites are on for the
 * workspace (`flag`) and the key is usable. Whether the project is https is
 * the project's own check.
 */
export function siteAccessAvailable(env: LiveEnv, flag: boolean): boolean {
  return flag && projectAuthKey(env) !== null;
}

/**
 * Whether a snapshot capture here would use site access (D38): only a capture
 * this server runs itself. One sent to the capture service
 * (`SQUINT_CAPTURE_URL`, as `captureWithin` reads it) never gets it.
 */
export function captureUsesSiteAccess(env: LiveEnv = process.env): boolean {
  return !env.SQUINT_CAPTURE_URL;
}
