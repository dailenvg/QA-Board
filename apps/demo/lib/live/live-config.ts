import { authOrigin } from "../auth/auth-url";
import { LEGACY_SITE_HOSTS, PRODUCTION_SITE_URL, siteUrl } from "../site-url";

/**
 * What live websites need from the environment: the live domain the proxied
 * sites are served from, and the key that seals each project's site access.
 * Server code only.
 */

/**
 * Reads SQUINT_LIVE_DOMAIN, PROJECT_AUTH_KEY, SQUINT_CAPTURE_URL, VERCEL_ENV,
 * and what `authOrigin` and `siteUrl` read.
 */
export type LiveEnv = Readonly<Record<string, string | undefined>>;

/** The domain live sites are served from, as `t<ticket>.<host>`. */
export interface LiveDomain {
  /** `https:`; `http:` only for `localhost:<port>` off Vercel production. */
  protocol: "https:" | "http:";
  /** Lower case: `live.squintreview.com`, or `localhost:3100` with its port. */
  host: string;
}

/** A DNS name's longest form, less room for a ticket's label (up to 63) and its dot in front. */
const MAX_DOMAIN_LENGTH = 253 - 64;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const LOCALHOST_WITH_PORT = /^localhost:(\d{1,5})$/;

/** A public DNS name: two labels or more, each valid, and a last one that isn't a number. */
function isDomainName(host: string): boolean {
  if (host.length > MAX_DOMAIN_LENGTH) return false;
  const labels = host.split(".");
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return false;
  return /[a-z]/.test(labels.at(-1) ?? "");
}

/** `localhost:<port>`, for the e2e suite and local development: never on Vercel production. */
function localDomain(value: string, env: LiveEnv): LiveDomain | null {
  const port = Number(LOCALHOST_WITH_PORT.exec(value)?.[1]);
  if (!port || port > 65_535 || env.VERCEL_ENV === "production") return null;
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

/**
 * Whether `live` is one of the app's old hosts (`LEGACY_SITE_HOSTS`, which
 * still serve some of its URLs) or a parent of one. Their subdomains, such as
 * `live.squintreview.com`, are apart from them and fine.
 */
function coversLegacyHost(live: string): boolean {
  return LEGACY_SITE_HOSTS.some((legacy) => legacy === live || legacy.endsWith(`.${live}`));
}

/**
 * Whether `live` shares cookies with the app: the same host, a parent of it
 * (cookies the live pages set for it would reach the app), or a subdomain of
 * it (the app's own domain cookies would reach the live pages). Ports don't
 * keep cookies apart, so only host names are compared.
 */
function overlapsApp(live: string, env: LiveEnv): boolean {
  return appHosts(env).some(
    (app) => app === live || app.endsWith(`.${live}`) || live.endsWith(`.${app}`),
  );
}

/**
 * The live domain (`SQUINT_LIVE_DOMAIN`), or null when live websites can't be
 * turned on here. A host name only (no scheme, path or port), served over
 * https: one of two labels or more, such as `live.squintreview.com`; or
 * `localhost:<port>` over http, off Vercel production only (the same gate as
 * `CLICKUP_API_URL`). Refused when it's the app's own host, a parent of it, or
 * a subdomain of it (`overlapsApp`): it must be apart from the app's domain.
 * Also refused: one of the app's old hosts or a parent of one
 * (`coversLegacyHost`), and an obvious public suffix (`isPublicSuffix`).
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
  if (isPublicSuffix(host) || coversLegacyHost(host)) return null;
  return overlapsApp(host, env) ? null : domain;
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
