import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appHostHeaders } from "./app-host-headers";

interface VercelConfig {
  headers?: { source: string; headers: { key: string; value: string }[] }[];
  rewrites?: { source: string; destination: unknown }[];
}

const config = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../../vercel.json"), "utf8"),
) as VercelConfig;

describe("appHostHeaders", () => {
  it("gives pages their own agent cluster and framing by the app alone", () => {
    expect(appHostHeaders("/s/abc")).toEqual({
      "Origin-Agent-Cluster": "?1",
      "X-Frame-Options": "SAMEORIGIN",
      "Content-Security-Policy": "frame-ancestors 'self'",
    });
  });

  it("leaves an API route's Content-Security-Policy to the route", () => {
    expect(appHostHeaders("/api/s/abc/blobs/k")).toEqual({
      "Origin-Agent-Cluster": "?1",
      "X-Frame-Options": "SAMEORIGIN",
    });
  });
});

describe("vercel.json", () => {
  it("sends the app host's headers on every path it rewrites past Next's middleware", () => {
    const bypassing = (config.rewrites ?? [])
      .filter(({ destination }) => JSON.stringify(destination) !== '{"service":"demo"}')
      .map(({ source }) => source);
    expect(bypassing).toEqual(["/mascot", "/mascot/(.*)"]);
    for (const source of bypassing) {
      const entry = config.headers?.find((rule) => rule.source === source);
      const headers = Object.fromEntries(
        entry?.headers.map(({ key, value }) => [key, value]) ?? [],
      );
      expect(headers, source).toEqual(appHostHeaders(source));
    }
  });
});
