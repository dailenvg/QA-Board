import type { LiveDomain } from "../live/live-config";

/**
 * Which host a request is for: the app's, a live website's ticket host
 * (`t<label>.<live domain>`), or some other name on the live domain (its apex,
 * `www.`, a malformed label), which answers 404 and never reaches the app's
 * pages (B4, D5). Middleware, next.config's host rewrites and the proxy route
 * all decide with these. No Node imports: middleware reads it.
 */

/** A ticket's host label: `t` and 26 base32 characters (128 random bits), lower case only. */
export const TICKET_LABEL_PATTERN = "t[a-z2-7]{26}";

const TICKET_LABEL = new RegExp(`^${TICKET_LABEL_PATTERN}$`);

export function isTicketLabel(value: string): boolean {
  return TICKET_LABEL.test(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A `host[:port]` value's host name, lower case, without a trailing dot. */
function hostnameOf(host: string): string {
  const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
  return (name ?? "").toLowerCase().replace(/\.$/, "");
}

/**
 * Whether a Host header names the live domain or any name under it, in any
 * case, on any port, with or without a trailing dot: every such request is
 * the live domain's to answer, never the app's.
 */
export function isLiveHost(host: string, domain: LiveDomain): boolean {
  const name = hostnameOf(host);
  const live = hostnameOf(domain.host);
  return name === live || name.endsWith(`.${live}`);
}

/**
 * The ticket label a Host header names, or null: exactly `t<label>.<live
 * domain>`, as the live domain is written (its port included), in lower case.
 * The apex, `www.`, upper case, a label of the wrong length or alphabet, extra
 * labels and a trailing dot are all null.
 */
export function ticketLabelOf(host: string, domain: LiveDomain): string | null {
  const match = new RegExp(`^(${TICKET_LABEL_PATTERN})\\.${escapeRegExp(domain.host)}$`).exec(host);
  return match?.[1] ?? null;
}

/** The ticket host's origin, as the browser sees it. */
export function ticketOrigin(label: string, domain: LiveDomain): string {
  return `${domain.protocol}//${label}.${domain.host}`;
}

/** Paths that exist only for live hosts; on the app's host they answer 404. */
export function isProxyPath(pathname: string): boolean {
  return /^\/px(?:-none)?(?:\/|$)/.test(pathname);
}

/** One `has` / `missing` condition of a Next.js rewrite or header rule. */
interface HostCondition {
  type: "host";
  value: string;
}

interface HostRewrite {
  source: string;
  destination: string;
  has: HostCondition[];
  missing?: HostCondition[];
}

/**
 * Next.js matches `has: host` against the host name alone (port dropped, lower
 * case), whole: the live domain and every name under it, with or without a
 * trailing dot.
 */
function anyLiveHost(domain: LiveDomain): HostCondition {
  return { type: "host", value: `(?:.+\\.)?${escapeRegExp(hostnameOf(domain.host))}\\.?` };
}

/**
 * A path with a `.` or `..` segment written percent-encoded, wholly or in part
 * (`%2e%2e`, `%2E.`, `.%2e`), in any case. Next matches rewrite sources
 * against the path as sent, but decodes and resolves the destination, so
 * `/%2e%2e/%2e%2e/login` on a ticket host would land on the app's `/login`.
 * Plain `.` and `..` never get this far: Next resolves them before any rewrite.
 */
export const DOT_SEGMENT_SOURCE =
  "/:before*/:dot(\\.|\\.\\.|%2[eE]|%2[eE]%2[eE]|\\.%2[eE]|%2[eE]\\.)/:after*";

/**
 * next.config's beforeFiles rewrites for the live domain, in order. Every path
 * on a ticket host goes to the proxy route, `/_next/static` and `public/`
 * included (they run before Next's own files). Any other name on the live
 * domain goes to `/px-none`, a plain 404, so it never reaches the app's pages
 * or files. Rewrites in one list chain: the second rule sees the first's
 * destination, so a ticket host's path with an encoded dot segment
 * (`DOT_SEGMENT_SOURCE`) goes to `/px-none` after the proxy prefix is added,
 * before Next could resolve it out of `/px/<label>`; and the third rule has to
 * leave ticket hosts out itself. Upper case reaches the proxy route here (Next
 * lowers the name) and is refused there, where the Host must match exactly.
 */
export function liveHostRewrites(domain: LiveDomain | null): HostRewrite[] {
  if (!domain) return [];
  const name = escapeRegExp(hostnameOf(domain.host));
  const ticket = `${TICKET_LABEL_PATTERN}\\.${name}`;
  return [
    {
      source: "/:path*",
      has: [{ type: "host", value: `(?<label>${TICKET_LABEL_PATTERN})\\.${name}` }],
      destination: "/px/:label/:path*",
    },
    { source: DOT_SEGMENT_SOURCE, has: [anyLiveHost(domain)], destination: "/px-none" },
    {
      source: "/:path*",
      has: [anyLiveHost(domain)],
      missing: [{ type: "host", value: ticket }],
      destination: "/px-none",
    },
  ];
}

/**
 * The `missing` condition that keeps one of the app's own header rules
 * (next.config `headers()`) off the live domain, whose responses carry the
 * proxy's headers alone; none without a live domain.
 */
export function appHostOnly(domain: LiveDomain | null): { missing?: HostCondition[] } {
  return domain ? { missing: [anyLiveHost(domain)] } : {};
}
