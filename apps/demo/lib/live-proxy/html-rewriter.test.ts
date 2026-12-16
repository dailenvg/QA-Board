import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { REFERRER_META, rewriteHtml, type HtmlRewriteOptions } from "./html-rewriter";

const HEAD = '<script src="/__squint/overlay.js"></script>';
const OPTIONS: HtmlRewriteOptions = {
  upstreamOrigin: "https://site.test",
  pageUrl: "https://site.test/docs/page",
  headMarkup: HEAD,
};
const INJECTED = REFERRER_META + HEAD;

async function rewrite(chunks: string[] | string, options = OPTIONS): Promise<string> {
  let out = "";
  for await (const part of rewriteHtml(
    Readable.from(typeof chunks === "string" ? [chunks] : chunks),
    options,
  ))
    out += part;
  return out;
}

/** The rewritten <body>'s inner HTML, for attribute cases. */
async function body(html: string): Promise<string> {
  const out = await rewrite(`<!doctype html><html><head></head><body>${html}</body></html>`);
  return out.slice(out.indexOf("<body>") + 6, out.indexOf("</body>"));
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe("rewriteHtml: injection", () => {
  it("puts our referrer meta, then the head markup, first in <head>", async () => {
    const out = await rewrite(
      '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body>Hi</body></html>',
    );
    expect(out).toBe(
      `<!DOCTYPE html><html lang="en"><head>${INJECTED}<meta charset="utf-8"><title>T</title></head><body>Hi</body></html>`,
    );
  });

  it.each([
    [
      "no <head>",
      "<!doctype html><html><title>T</title>",
      `<!doctype html><html>${INJECTED}<title>T</title>`,
    ],
    [
      "no <html> or <head>",
      "<!doctype html><meta charset=utf-8><p>x",
      `<!doctype html>${INJECTED}<meta charset=utf-8><p>x`,
    ],
    ["body content first", "<!-- c --><div>x</div>", `<!-- c -->${INJECTED}<div>x</div>`],
    ["text first", "\n  Hello", `${INJECTED}\n  Hello`],
    ["an end tag first", "</p>x", `${INJECTED}</p>x`],
    ["an empty document", "", INJECTED],
    ["only a doctype", "<!doctype html>", `<!doctype html>${INJECTED}`],
  ])("injects with %s", async (_name, html, expected) => {
    expect(await rewrite(html)).toBe(expected);
  });

  it("injects once, even with a second <head>", async () => {
    const out = await rewrite("<html><head></head><head></head><body></body></html>");
    expect(count(out, REFERRER_META)).toBe(1);
  });
});

describe("rewriteHtml: URLs", () => {
  it.each([
    [
      '<a href="https://site.test/pricing?plan=pro#faq">x</a>',
      '<a href="/pricing?plan=pro#faq">x</a>',
    ],
    ['<a href="//site.test/a">x</a>', '<a href="/a">x</a>'],
    ['<img src="https://site.test/a.png">', '<img src="/a.png">'],
    [
      '<form action="https://site.test/login"><button formaction="https://site.test/alt">b</button></form>',
      '<form action="/login"><button formaction="/alt">b</button></form>',
    ],
    ['<video poster="https://site.test/p.jpg"></video>', '<video poster="/p.jpg"></video>'],
    ['<object data="https://site.test/a.svg"></object>', '<object data="/a.svg"></object>'],
    ['<iframe src="https://site.test/embed"></iframe>', '<iframe src="/embed"></iframe>'],
    [
      '<svg><use xlink:href="https://site.test/s.svg#i"></use></svg>',
      '<svg><use xlink:href="/s.svg#i"></use></svg>',
    ],
    [
      '<img srcset="https://site.test/a.png 1x, https://cdn.example/b.png 2x">',
      '<img srcset="/a.png 1x, https://cdn.example/b.png 2x">',
    ],
    [
      '<link rel="preload" as="image" imagesrcset="https://site.test/a.png 480w">',
      '<link rel="preload" as="image" imagesrcset="/a.png 480w">',
    ],
    [
      '<div style="background:url(https://site.test/a.png)"></div>',
      '<div style="background:url(/a.png)"></div>',
    ],
    ['<a href="https://site.test/a?x=1&amp;y=2">x</a>', '<a href="/a?x=1&amp;y=2">x</a>'],
  ])("rewrites %s", async (html, expected) => {
    expect(await body(html)).toBe(expected);
  });

  it.each([
    '<a href="https://cdn.example/a">x</a>',
    '<a href="http://site.test/a">x</a>',
    '<a href="/already">x</a>',
    '<a href="relative">x</a>',
    '<img src="data:image/png;base64,AAAA">',
    '<img src="blob:https://site.test/0b6f">',
    '<a href="javascript:void(0)">x</a>',
    '<a href="mailto:hi@site.test">x</a>',
    '<div data-src="https://site.test/a.png"></div>',
    '<div data="https://site.test/a.png"></div>',
    "<p>https://site.test/a in text</p>",
    '<script>fetch("https://site.test/api")</script>',
  ])("leaves %s as written", async (html) => {
    expect(await body(html)).toBe(html);
  });

  it("rewrites <base> and resolves later references against it", async () => {
    const out = await body(
      '<base href="https://site.test/sub/"><link rel="stylesheet" href="a.css" integrity="sha384-x">',
    );
    expect(out).toBe('<base href="/sub/"><link rel="stylesheet" href="a.css">');
  });

  it("leaves upstream URLs absolute under a <base> on another origin", async () => {
    const html =
      '<base href="https://cdn.example/"><a href="https://site.test/x">x</a><img srcset="https://site.test/a.png 1x"><link rel="stylesheet" href="https://site.test/a.css" integrity="sha384-x">';
    expect(await body(html)).toBe(html);
  });

  it("keeps integrity when <base> sends relative references to another origin", async () => {
    const html =
      '<base href="https://cdn.example/"><link rel="stylesheet" href="a.css" integrity="sha384-x">';
    expect(await body(html)).toBe(html);
  });

  it("rewrites the refresh meta's URL to the upstream origin and leaves others", async () => {
    expect(await body('<meta http-equiv="refresh" content="0;url=https://site.test/next">')).toBe(
      '<meta http-equiv="refresh" content="0; url=/next">',
    );
    const elsewhere = '<meta http-equiv="Refresh" content="0; url=https://other.example/">';
    expect(await body(elsewhere)).toBe(elsewhere);
  });

  it("rewrites url() in <style>, even split across chunks", async () => {
    const html = '<style>a{background:url("https://site.test/a.png")}</style><p>x</p>';
    const expected = `${INJECTED}<style>a{background:url("/a.png")}</style><p>x</p>`;
    for (let split = 0; split <= html.length; split += 1) {
      expect(await rewrite([html.slice(0, split), html.slice(split)])).toBe(expected);
    }
  });
});

describe("rewriteHtml: what the page can't keep", () => {
  it("drops meta CSP, wherever it is", async () => {
    const out = await rewrite(
      `<head><meta http-equiv="Content-Security-Policy" content="default-src 'self'"><meta http-equiv="content-security-policy-report-only" content="x"></head><body><meta http-equiv=" CONTENT-SECURITY-POLICY " content="y"></body>`,
    );
    expect(out.toLowerCase()).not.toContain("content-security-policy");
  });

  it("drops a set-cookie meta", async () => {
    expect(await body('<meta http-equiv="Set-Cookie" content="a=1">')).toBe("");
  });

  it("drops every page referrer meta, leaving ours the only one (B2)", async () => {
    const out = await rewrite(
      '<meta name="referrer" content="unsafe-url"><html><head><meta name="REFERRER" content="unsafe-url"><title>T</title><meta name=referrer content=origin></head><body><meta name=" referrer " content="unsafe-url"><svg><meta name="referrer" content="unsafe-url"></svg><template><meta name="referrer" content="unsafe-url"></template></body></html>',
    );
    expect(out.match(/name\s*=\s*["']?\s*referrer/gi)).toHaveLength(1);
    expect(out.startsWith(INJECTED)).toBe(true);
  });

  it.each(["a", "img", "script", "link", "iframe", "area"])(
    "drops referrerpolicy on <%s>",
    async (tag) => {
      const out = await body(`<${tag} referrerpolicy="unsafe-url" REFERRERPOLICY="origin" id="k">`);
      expect(out.toLowerCase()).not.toContain("referrerpolicy");
      expect(out).toContain('id="k"');
    },
  );

  it("drops integrity on upstream stylesheets only", async () => {
    const out = await body(
      [
        '<link rel="stylesheet" href="https://site.test/a.css" integrity="sha384-a">',
        '<link rel="Preload StyleSheet" href="/b.css" integrity="sha384-b">',
        '<link rel="preload" as="style" href="c.css" integrity="sha384-c">',
        '<link rel="stylesheet" href="https://cdn.example/d.css" integrity="sha384-d">',
        '<script src="https://site.test/e.js" integrity="sha384-e"></script>',
        '<link rel="modulepreload" href="/f.js" integrity="sha384-f">',
      ].join(""),
    );
    expect(out).not.toContain("sha384-a");
    expect(out).not.toContain("sha384-b");
    expect(out).not.toContain("sha384-c");
    expect(out).toContain("sha384-d");
    expect(out).toContain('<script src="/e.js" integrity="sha384-e">');
    expect(out).toContain("sha384-f");
  });

  it("applies the same rules inside srcdoc, entities and all", async () => {
    const out = await body(
      '<iframe srcdoc="<meta name=&quot;&#114;eferrer&quot; content=unsafe-url><a referrerpolicy=unsafe-url href=&quot;https://site.test/q&quot;>q</a>"></iframe>',
    );
    expect(out.toLowerCase()).not.toContain("referrer");
    expect(out).toContain("/q");
    expect(out).not.toContain("https://site.test/q");
  });

  it("drops srcdoc nested too deep to follow", async () => {
    let html = "<p>deep</p>";
    for (let depth = 0; depth < 5; depth += 1) {
      html = `<iframe srcdoc="${html.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></iframe>`;
    }
    const out = await body(html);
    expect(out).not.toContain("deep");
  });
});

describe("rewriteHtml: chunk boundaries", () => {
  const page =
    '<!doctype html><html><head><meta name="referrer" content="unsafe-url"><link rel="stylesheet" href="https://site.test/a.css" integrity="sha384-a" referrerpolicy="no-referrer-when-downgrade"></head><body><a href="https://site.test/x">x</a><img srcset="https://site.test/a.png 1x, https://site.test/b.png 2x"></body></html>';

  it("gives the same output for a tag or attribute split at every point", async () => {
    const whole = await rewrite(page);
    expect(whole).toContain('<link rel="stylesheet" href="/a.css">');
    expect(whole).toContain('<a href="/x">');
    for (let split = 1; split < page.length; split += 1) {
      expect(await rewrite([page.slice(0, split), page.slice(split)])).toBe(whole);
    }
  });

  it("gives the same output one character at a time", async () => {
    expect(await rewrite([...page])).toBe(await rewrite(page));
  });
});
