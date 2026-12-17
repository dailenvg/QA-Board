import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { isSquintPath, PAGE_CONFIG_ATTRIBUTE, pageConfigMarkup } from "./page-config";

/** The config script's body, run in a bare context standing in for the page. */
function run(markup: string): Record<string, unknown> {
  const script = /^<script [^>]*>(.*)<\/script>$/s.exec(markup)?.[1] ?? "";
  const window: Record<string, unknown> = {};
  runInNewContext(script, { window, Object });
  return window;
}

describe("pageConfigMarkup", () => {
  it("fixes the page's config, read-only and frozen", () => {
    const markup = pageConfigMarkup({ appOrigin: "https://squintreview.app" });
    expect(markup.startsWith(`<script ${PAGE_CONFIG_ATTRIBUTE}>`)).toBe(true);
    const window = run(markup);
    expect(window.__SQUINT_LIVE__).toEqual({ appOrigin: "https://squintreview.app" });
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

  it("can't be broken out of by what it carries", () => {
    const appOrigin = "https://x.example</script><script>alert(1)</script> ";
    const markup = pageConfigMarkup({ appOrigin });
    expect(markup.match(/<\/script>/g)).toHaveLength(1);
    expect(markup).not.toContain(" ");
    expect(run(markup).__SQUINT_LIVE__).toEqual({ appOrigin });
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
