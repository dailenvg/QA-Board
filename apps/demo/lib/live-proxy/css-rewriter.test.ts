import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { MAX_HELD_CHARS, rewriteCss, rewriteCssStream } from "./css-rewriter";

const CONTEXT = { upstreamOrigin: "https://site.test", baseUrl: "https://site.test/css/main.css" };

/** `text` cut into `size`-character chunks. */
function chunked(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let index = 0; index < text.length; index += size)
    chunks.push(text.slice(index, index + size));
  return chunks;
}

async function streamed(chunks: string[]): Promise<string> {
  let out = "";
  for await (const part of rewriteCssStream(Readable.from(chunks), CONTEXT)) out += part;
  return out;
}

describe("rewriteCss", () => {
  it.each([
    ['a{background:url("https://site.test/a.png")}', 'a{background:url("/a.png")}'],
    ["a{background:url('https://site.test/a.png')}", "a{background:url('/a.png')}"],
    ["a{background:url(https://site.test/a.png)}", "a{background:url(/a.png)}"],
    ["a{background:URL(  https://site.test/a.png  )}", "a{background:URL(  /a.png  )}"],
    ["a{background:url(//site.test/a.png)}", "a{background:url(/a.png)}"],
    ['@import "https://site.test/b.css";', '@import "/b.css";'],
    ["@import 'https://site.test/b.css' screen;", "@import '/b.css' screen;"],
    ['@IMPORT url("https://site.test/b.css");', '@IMPORT url("/b.css");'],
    [
      "@font-face{src:url(https://site.test/f.woff2) format('woff2')}",
      "@font-face{src:url(/f.woff2) format('woff2')}",
    ],
  ])("rewrites %s", (css, expected) => {
    expect(rewriteCss(css, CONTEXT)).toBe(expected);
  });

  it.each([
    "a{background:url(https://cdn.example/a.png)}",
    "a{background:url(data:image/svg+xml;utf8,<svg></svg>)}",
    "a{background:url(../img/a.png)}",
    "/* url(https://site.test/a.png) */a{}",
    'a::before{content:"url(https://site.test/a.png)"}',
    'a{background:url("https://site.test/a\\"b.png")}',
    "a{background:myurl(https://site.test/a.png)}",
    '@importx "https://site.test/b.css";',
  ])("leaves %s as written", (css) => {
    expect(rewriteCss(css, CONTEXT)).toBe(css);
  });

  it("keeps a rewritten value from closing its quotes", () => {
    const css = `a{background:url('https://site.test/it"s.png')}`;
    expect(rewriteCss(css, CONTEXT)).toBe(`a{background:url('/it%22s.png')}`);
  });
});

describe("rewriteCssStream", () => {
  it("finds a reference split at every point across two chunks", async () => {
    const css =
      'b{x:1}@import "https://site.test/b.css";a{background:url(https://site.test/a.png)}/* c */';
    const expected = rewriteCss(css, CONTEXT);
    for (let split = 0; split <= css.length; split += 1) {
      expect(await streamed([css.slice(0, split), css.slice(split)])).toBe(expected);
    }
  });

  it("passes an unterminated token through at the end", async () => {
    expect(await streamed(["a{background:url(https://site.test/a.png", ""])).toBe(
      "a{background:url(https://site.test/a.png",
    );
  });

  it.each([
    ["an unterminated string", '"'],
    ["an unterminated url string", 'a{background:url("'],
    ["an unclosed url(", "a{background:url(https://site.test/"],
    ["an unclosed comment", "/*"],
    ["url( and endless whitespace", "a{background:url("],
  ])("does linear work for %s across many chunks", async (_name, opener) => {
    const filler = opener.endsWith("url(") ? " " : "a";
    const css = opener + filler.repeat(4 * 1024 * 1024);
    const started = performance.now();
    // Rescanning the held text on every chunk took seconds here.
    expect(await streamed(chunked(css, 4096))).toBe(css);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("does linear work one character at a time", async () => {
    const css = `/*${"x".repeat(MAX_HELD_CHARS + 20_000)}`;
    const started = performance.now();
    expect(await streamed([...css])).toBe(css);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it.each([1000, 997, 1])(
    "rewrites what follows a token too long to hold (%i-character chunks)",
    async (size) => {
      const references =
        "c{background:url(https://site.test/x.png)}@import 'https://site.test/y.css';";
      const long = Math.ceil(MAX_HELD_CHARS * 1.5);
      for (const css of [
        `a{b:url("data:font/woff2;base64,${"A".repeat(long)}")}${references}`,
        `/* ${"*".repeat(long)} */${references}`,
        `a{content:"${'\\"'.repeat(long / 2)}"}${references}`,
        `a{b:url(data:x,${"A".repeat(long)})}${references}`,
      ]) {
        const out = await streamed(chunked(css, size));
        expect(out).toBe(rewriteCss(css, CONTEXT));
        expect(out.endsWith("c{background:url(/x.png)}@import '/y.css';")).toBe(true);
      }
    },
  );
});
