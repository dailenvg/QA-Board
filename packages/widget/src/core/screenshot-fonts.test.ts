import { afterEach, describe, expect, it, vi } from "vitest";
import { fontCss } from "./screenshot-fonts";

const face = (family: string, status: string) => ({
  family,
  status,
  weight: "normal",
  style: "normal",
  unicodeRange: "U+0-10FFFF",
});

function usePage(css: string, faces: ReturnType<typeof face>[]) {
  document.head.innerHTML = `<style>${css}</style>`;
  Object.defineProperty(document, "fonts", { value: faces, configurable: true });
  Object.defineProperty(document, "adoptedStyleSheets", { value: [], configurable: true });
}

const rule = (family: string, file: string) =>
  `@font-face { font-family: "${family}"; src: url("${file}.woff") format("woff"), url("${file}.woff2") format("woff2"); }`;

afterEach(() => {
  document.head.innerHTML = "";
  Reflect.deleteProperty(document, "fonts");
  Reflect.deleteProperty(document, "adoptedStyleSheets");
});

describe("fontCss", () => {
  it("inlines the woff2 of each font in use, and fetches no other", async () => {
    usePage(rule("Used", "https://site.test/used") + rule("Idle", "https://site.test/idle"), [
      face("Used", "loaded"),
      face("Idle", "unloaded"),
    ]);
    const fetchFile = vi.fn((_url: string) => Promise.resolve(new Response("font")));
    const css = await fontCss(fetchFile);
    expect(fetchFile.mock.calls).toEqual([["https://site.test/used.woff2"]]);
    expect(css).toMatch(/font-family: "?Used"?/);
    expect(css).toContain(`base64,${btoa("font")}`);
    expect(css).not.toContain("https://");
  });

  it("goes without a font whose file doesn't come", async () => {
    usePage(rule("Used", "https://site.test/used"), [face("Used", "loaded")]);
    await expect(fontCss(() => Promise.reject(new Error("timed out")))).resolves.toBe("");
  });
});
