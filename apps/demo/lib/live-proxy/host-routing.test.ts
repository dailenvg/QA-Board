import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { describe, expect, it } from "vitest";
import type { LiveDomain } from "../live/live-config";
import {
  appHostOnly,
  DOT_SEGMENT_SOURCE,
  isLiveHost,
  isProxyPath,
  isTicketLabel,
  liveHostRewrites,
  ticketLabelOf,
  ticketOrigin,
} from "./host-routing";

const PRODUCTION: LiveDomain = { protocol: "https:", host: "live.squintreview.app" };
const LOCAL: LiveDomain = { protocol: "http:", host: "live.localhost:3100" };
const LABEL = `t${"a".repeat(20)}234567`;

describe("ticketLabelOf", () => {
  it("reads the label of exactly t<label>.<live domain>, port and all", () => {
    expect(ticketLabelOf(`${LABEL}.live.squintreview.app`, PRODUCTION)).toBe(LABEL);
    expect(ticketLabelOf(`${LABEL}.live.localhost:3100`, LOCAL)).toBe(LABEL);
  });

  it.each([
    ["the apex", "live.squintreview.app"],
    ["www.", "www.live.squintreview.app"],
    ["25 characters", `t${"a".repeat(25)}.live.squintreview.app`],
    ["27 characters", `t${"a".repeat(27)}.live.squintreview.app`],
    ["upper case", `${LABEL.toUpperCase()}.live.squintreview.app`],
    ["an upper-case domain", `${LABEL}.LIVE.squintreview.app`],
    ["digits outside base32", `t${"a".repeat(25)}1.live.squintreview.app`],
    ["an extra label", `${LABEL}.x.live.squintreview.app`],
    ["a label in front", `x.${LABEL}.live.squintreview.app`],
    ["a trailing dot", `${LABEL}.live.squintreview.app.`],
    ["a port on production", `${LABEL}.live.squintreview.app:443`],
    ["the app's host", "squintreview.app"],
    ["a lookalike suffix", `${LABEL}.live.squintreview.app.evil.example`],
    ["a lookalike in the middle", `${LABEL}.livexsquintreview.app`],
  ])("is null for %s", (_name, host) => {
    expect(ticketLabelOf(host, PRODUCTION)).toBeNull();
  });

  it("is null on another port of the local live domain", () => {
    expect(ticketLabelOf(`${LABEL}.live.localhost:3101`, LOCAL)).toBeNull();
    expect(ticketLabelOf(`${LABEL}.live.localhost`, LOCAL)).toBeNull();
  });
});

describe("isLiveHost", () => {
  it("covers the live domain and every name under it, in any case, port or trailing dot", () => {
    for (const host of [
      "live.squintreview.app",
      "www.live.squintreview.app",
      `${LABEL}.live.squintreview.app`,
      `${LABEL.toUpperCase()}.LIVE.SQUINTREVIEW.APP`,
      "a.b.live.squintreview.app:8443",
      "live.squintreview.app.",
    ]) {
      expect(isLiveHost(host, PRODUCTION), host).toBe(true);
    }
  });

  it("leaves the app's hosts and lookalikes to the app", () => {
    for (const host of [
      "squintreview.app",
      "www.squintreview.app",
      "xlive.squintreview.app",
      "live.squintreview.app.evil.example",
      "squint-v1-git-main.vercel.app",
      "",
    ]) {
      expect(isLiveHost(host, PRODUCTION), host).toBe(false);
    }
  });

  it("matches the local live domain by name, whatever the port", () => {
    expect(isLiveHost("www.live.localhost:3100", LOCAL)).toBe(true);
    expect(isLiveHost("live.localhost:9999", LOCAL)).toBe(true);
    expect(isLiveHost("127.0.0.1:3100", LOCAL)).toBe(false);
    expect(isLiveHost("localhost:3100", LOCAL)).toBe(false);
  });
});

describe("the rest", () => {
  it("knows a ticket label", () => {
    expect(isTicketLabel(LABEL)).toBe(true);
    expect(isTicketLabel(LABEL.slice(0, -1))).toBe(false);
    expect(isTicketLabel(` ${LABEL}`)).toBe(false);
  });

  it("builds the ticket's origin as the browser sees it", () => {
    expect(ticketOrigin(LABEL, PRODUCTION)).toBe(`https://${LABEL}.live.squintreview.app`);
    expect(ticketOrigin(LABEL, LOCAL)).toBe(`http://${LABEL}.live.localhost:3100`);
  });

  it("names the proxy's paths, and nothing that only starts like them", () => {
    for (const path of ["/px", "/px/", `/px/${LABEL}/a`, "/px-none", "/px-none/x"]) {
      expect(isProxyPath(path), path).toBe(true);
    }
    for (const path of ["/pxa", "/p/x", "/px-nonex", "/api/px", "/"]) {
      expect(isProxyPath(path), path).toBe(false);
    }
  });
});

/** Next.js's own reading of a `has: host` value: the whole host name, lower case, no port. */
function nextMatches(value: string, host: string): RegExpMatchArray | null {
  return (host.split(":", 1)[0] ?? "").toLowerCase().match(new RegExp(`^${value}$`));
}

describe("liveHostRewrites", () => {
  it("adds none without a live domain", () => {
    expect(liveHostRewrites(null)).toEqual([]);
    expect(appHostOnly(null)).toEqual({});
  });

  it("sends a ticket host's every path to the proxy route, with its label", () => {
    const [ticket] = liveHostRewrites(PRODUCTION);
    expect(ticket).toMatchObject({ source: "/:path*", destination: "/px/:label/:path*" });
    const match = nextMatches(ticket?.has[0]?.value ?? "", `${LABEL}.live.squintreview.app`);
    expect(match?.groups?.label).toBe(LABEL);
  });

  it("sends every other live host to the 404, and leaves ticket hosts and the app alone", () => {
    const [, , other] = liveHostRewrites(LOCAL);
    expect(other?.destination).toBe("/px-none");
    const has = other?.has[0]?.value ?? "";
    const missing = other?.missing?.[0]?.value ?? "";
    for (const host of ["live.localhost:3100", "www.live.localhost:3100", "tbad.live.localhost"]) {
      expect(nextMatches(has, host), host).not.toBeNull();
      expect(nextMatches(missing, host), host).toBeNull();
    }
    expect(nextMatches(missing, `${LABEL}.live.localhost:3100`)).not.toBeNull();
    for (const host of ["127.0.0.1:3100", "localhost:3100", "xlive.localhost"]) {
      expect(nextMatches(has, host), host).toBeNull();
    }
  });

  it("sends a path with an encoded dot segment to the 404, after the proxy prefix", () => {
    const [ticket, dots, other] = liveHostRewrites(PRODUCTION);
    expect(dots).toEqual({
      source: DOT_SEGMENT_SOURCE,
      has: appHostOnly(PRODUCTION).missing,
      destination: "/px-none",
    });
    expect(dots?.missing).toBeUndefined();
    expect([ticket?.destination, other?.destination]).toEqual(["/px/:label/:path*", "/px-none"]);
  });

  /** Next.js's own matcher for a rewrite source, on the path as sent. */
  const dotSegment = getPathMatch(DOT_SEGMENT_SOURCE);

  it.each([
    "/%2e%2e/%2e%2e/login",
    "/%2E%2E/%2E%2E/login",
    "/%2e./%2e./login",
    "/.%2E/x",
    "/%2E./x",
    "/%2e/x",
    "/a/%2e%2e/%2e%2e/%2e%2e/login",
    "/a/b/%2e%2e",
    `/px/${LABEL}/%2e%2e/%2e%2e/login`,
    `/px/${LABEL}/_next/static/%2e%2e/%2e%2e/%2e%2e/login`,
  ])("takes %s for a dot segment", (path) => {
    expect(dotSegment(path)).not.toBe(false);
  });

  it.each(["/", "/a/b", "/a..b/c", "/%2e%2ex/y", "/x%2e%2e/y", "/.well-known/x", "/a%2F%2e%2e/b"])(
    "leaves %s alone",
    (path) => {
      expect(dotSegment(path)).toBe(false);
    },
  );

  it("keeps the app's header rules off every live host", () => {
    const value = appHostOnly(PRODUCTION).missing?.[0]?.value ?? "";
    expect(nextMatches(value, `${LABEL}.live.squintreview.app`)).not.toBeNull();
    expect(nextMatches(value, "live.squintreview.app")).not.toBeNull();
    expect(nextMatches(value, "squintreview.app")).toBeNull();
  });
});
