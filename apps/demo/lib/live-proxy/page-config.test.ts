import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { isSquintPath, PAGE_CONFIG_ATTRIBUTE, pageConfigMarkup } from "./page-config";

const CONFIG = {
  appOrigin: "https://squintreview.app",
  expiresAt: 1_900_000_000_000,
  upstreamOrigin: "https://acme.example",
};

/** The config script's body, run in a bare context standing in for the page. */
function run(markup: string): Record<string, unknown> {
  const script = /^<script [^>]*>(.*)<\/script>$/s.exec(markup)?.[1] ?? "";
  const window: Record<string, unknown> = {};
  runInNewContext(script, { window, Object });
  return window;
}

describe("pageConfigMarkup", () => {
  it("fixes the page's config, read-only and frozen", () => {
    const markup = pageConfigMarkup(CONFIG);
    expect(markup.startsWith(`<script ${PAGE_CONFIG_ATTRIBUTE}>`)).toBe(true);
    const window = run(markup);
    expect(window.__SQUINT_LIVE__).toEqual(CONFIG);
    expect(Object.isFrozen(window.__SQUINT_LIVE__)).toBe(true);
    expect(() => {
      "use strict";
      window.__SQUINT_LIVE__ = {};
    }).toThrow();
    expect(Object.getOwnPropertyDescriptor(window, "__SQUINT_LIVE__")).toMatchObject({
      writable: false,
      configurable: false,
    });
  });

  it("carries only the ticket's fields, whatever else it's handed", () => {
    const window = run(pageConfigMarkup({ ...CONFIG, nonce: "x" } as typeof CONFIG));
    expect(Object.keys(window.__SQUINT_LIVE__ as object)).toEqual([
      "appOrigin",
      "expiresAt",
      "upstreamOrigin",
    ]);
  });

  it("can't be broken out of by what it carries", () => {
    const upstreamOrigin = "https://x.example</script><script>alert(1)</script>\u2028";
    const markup = pageConfigMarkup({ ...CONFIG, upstreamOrigin });
    expect(markup.match(/<\/script>/g)).toHaveLength(1);
    expect(markup).not.toContain("\u2028");
    expect(run(markup).__SQUINT_LIVE__).toEqual({ ...CONFIG, upstreamOrigin });
  });
});

describe("isSquintPath", () => {
  it("sets /__squint/ aside on every ticket host", () => {
    expect(isSquintPath("/__squint/overlay.js")).toBe(true);
    expect(isSquintPath("/__squint/")).toBe(true);
    expect(isSquintPath("/__squint")).toBe(false);
    expect(isSquintPath("/__squintx/a")).toBe(false);
    expect(isSquintPath("/a/__squint/b")).toBe(false);
  });
});
