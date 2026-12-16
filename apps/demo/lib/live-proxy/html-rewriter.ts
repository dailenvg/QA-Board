import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import { RewritingStream } from "parse5-html-rewriting-stream";
import { rewriteCss } from "./css-rewriter";
import {
  formatRefresh,
  loadsThroughProxy,
  parseRefresh,
  resolveReference,
  rewriteReference,
  rewriteSrcset,
  type RewriteContext,
} from "./rewrite-url";

type Attribute = DefaultTreeAdapterTypes.Element["attrs"][number];
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type StartTag = Parameters<RewritingStream["emitStartTag"]>[0];

/**
 * Ours, first in <head>: with the Referrer-Policy header it keeps the ticket
 * host out of every Referer the page sends (B2). The page's own referrer
 * metas and `referrerpolicy` attributes are dropped, so it's the only one.
 */
export const REFERRER_META = '<meta name="referrer" content="no-referrer">';

/** `http-equiv` values dropped wherever they appear: the proxy decides these (D10). */
const DROPPED_PRAGMAS = new Set([
  "content-security-policy",
  "content-security-policy-report-only",
  "set-cookie",
]);
/** Attributes that hold one URL, on any element. */
const URL_ATTRIBUTES = new Set(["href", "src", "action", "formaction", "poster", "xlink:href"]);
const SRCSET_ATTRIBUTES = new Set(["srcset", "imagesrcset"]);
/** How deep `srcdoc` inside `srcdoc` is rewritten; deeper ones are dropped. */
const MAX_SRCDOC_DEPTH = 3;

export interface HtmlRewriteOptions {
  /** The upstream origin fixed at mint, as `URL.origin` writes it. */
  upstreamOrigin: string;
  /** The upstream URL of this page: relative references resolve against it until a `<base>`. */
  pageUrl: string;
  /** Trusted markup placed first in <head>, right after our referrer meta (config + overlay). */
  headMarkup: string;
}

/** What rewriting one document needs to remember. */
interface PageState {
  upstreamOrigin: string;
  /** The URL a `<base href>` resolves against. */
  documentUrl: string;
  baseUrl: string;
  /** Only the first `<base href>` sets the base URL. */
  baseSeen: boolean;
  srcdocDepth: number;
}

function context(page: PageState): RewriteContext {
  return { upstreamOrigin: page.upstreamOrigin, baseUrl: page.baseUrl };
}

function attribute(attrs: readonly Attribute[], name: string): string | undefined {
  return attrs.find((attr) => attr.name === name)?.value;
}

function lowerTrimmed(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** Metas that are dropped: every referrer policy (B2), CSP, and cookie pragmas. */
function isDroppedMeta(attrs: readonly Attribute[]): boolean {
  return (
    lowerTrimmed(attribute(attrs, "name")) === "referrer" ||
    DROPPED_PRAGMAS.has(lowerTrimmed(attribute(attrs, "http-equiv")))
  );
}

/** A stylesheet (or its preload) from the upstream origin: its body is rewritten, so its hash fails. */
function isUpstreamStylesheet(tagName: string, attrs: readonly Attribute[], page: PageState) {
  if (tagName !== "link") return false;
  const rel = lowerTrimmed(attribute(attrs, "rel")).split(/[\t\n\f\r ]+/);
  const isStyle =
    rel.includes("stylesheet") ||
    (rel.includes("preload") && lowerTrimmed(attribute(attrs, "as")) === "style");
  const href = attribute(attrs, "href");
  return isStyle && href !== undefined && loadsThroughProxy(href, context(page));
}

function rewriteRefreshContent(value: string, page: PageState): string {
  const { delay, url } = parseRefresh(value);
  if (url === null) return value;
  const rewritten = rewriteReference(url, context(page));
  return rewritten === url ? value : formatRefresh(delay, rewritten);
}

/** The first `<base href>` sets where later references resolve; the href itself is rewritten. */
function applyBase(attrs: readonly Attribute[], page: PageState): void {
  const href = attribute(attrs, "href");
  if (page.baseSeen || href === undefined) return;
  page.baseSeen = true;
  const base = resolveReference(href, page.documentUrl);
  if (base) page.baseUrl = base.href;
}

/** What an element's attributes are rewritten with. */
interface ElementRules {
  tagName: string;
  /** A `<meta http-equiv="refresh">`: its `content` holds a URL. */
  refresh: boolean;
  dropIntegrity: boolean;
}

/** One attribute's new value; null drops it. */
function rewriteAttribute(attr: Attribute, rules: ElementRules, page: PageState): string | null {
  const { name, value } = attr;
  if (name === "referrerpolicy") return null;
  if (name === "integrity" && rules.dropIntegrity) return null;
  if (URL_ATTRIBUTES.has(name) || (name === "data" && rules.tagName === "object")) {
    return rewriteReference(value, context(page));
  }
  if (SRCSET_ATTRIBUTES.has(name)) return rewriteSrcset(value, context(page));
  if (name === "style") return rewriteCss(value, context(page));
  if (name === "content" && rules.refresh) return rewriteRefreshContent(value, page);
  if (name === "srcdoc") return rewriteSrcdoc(value, page);
  return value;
}

/**
 * An element's attributes, rewritten; the same array when nothing changed,
 * so the tag can go out exactly as written; null when the element is dropped.
 */
function rewriteAttributes(
  tagName: string,
  attrs: Attribute[],
  page: PageState,
): Attribute[] | null {
  const isMeta = tagName === "meta";
  if (isMeta && isDroppedMeta(attrs)) return null;
  const rules: ElementRules = {
    tagName,
    refresh: isMeta && lowerTrimmed(attribute(attrs, "http-equiv")) === "refresh",
    dropIntegrity: isUpstreamStylesheet(tagName, attrs, page),
  };
  let changed = false;
  const next: Attribute[] = [];
  for (const attr of attrs) {
    const value = rewriteAttribute(attr, rules, page);
    if (value !== attr.value) changed = true;
    if (value !== null) next.push(value === attr.value ? attr : { ...attr, value });
  }
  if (tagName === "base") applyBase(next, page);
  return changed ? next : attrs;
}

function isElement(node: ChildNode): node is DefaultTreeAdapterTypes.Element {
  return "tagName" in node;
}

/** Rewrites a parsed tree in place, as the stream does tag by tag. */
function rewriteTree(parent: ParentNode, page: PageState): void {
  parent.childNodes = parent.childNodes.filter((child) => {
    if (!isElement(child)) return true;
    const attrs = rewriteAttributes(child.tagName, child.attrs, page);
    if (attrs === null) return false;
    child.attrs = attrs;
    if (child.tagName === "style") {
      for (const text of child.childNodes) {
        if ("value" in text) text.value = rewriteCss(text.value, context(page));
      }
    }
    if ("content" in child) rewriteTree(child.content, page);
    rewriteTree(child, page);
    return true;
  });
}

/**
 * An `<iframe srcdoc>` document gets the same rules (it inherits our
 * referrer policy unless a meta inside overrides it). Parsed whole, as the
 * browser will, so entities in the attribute can't hide a meta.
 */
function rewriteSrcdoc(value: string, page: PageState): string | null {
  if (page.srcdocDepth >= MAX_SRCDOC_DEPTH) return null;
  const document = parse(value);
  rewriteTree(document, {
    upstreamOrigin: page.upstreamOrigin,
    documentUrl: page.baseUrl,
    baseUrl: page.baseUrl,
    baseSeen: false,
    srcdocDepth: page.srcdocDepth + 1,
  });
  return serialize(document);
}

/**
 * The attribute under the name it was written with. In SVG and MathML the
 * tokenizer splits `xlink:href` into a prefix and `href`, and `emitStartTag`
 * writes the name alone.
 */
function qualified(attr: Attribute): Attribute {
  return attr.prefix ? { name: `${attr.prefix}:${attr.name}`, value: attr.value } : attr;
}

/** Holds HTML whitespace only. */
const BLANK = /^[\t\n\f\r ]*$/;

/**
 * The streaming rewriter. Unchanged tags and text go out byte for byte; a
 * tag split across chunks is held by the tokenizer until it's whole.
 */
class PageRewriter extends RewritingStream {
  private injected = false;
  /** An open <style>'s raw text, held until its end tag so CSS split across chunks is whole. */
  private styleText: string | null = null;

  constructor(
    private readonly page: PageState,
    private readonly headMarkup: string,
  ) {
    super();
    this.on("startTag", (tag: StartTag, raw: string) => this.rewriteStartTag(tag, raw));
    this.on("endTag", (_tag: unknown, raw: string) => this.rewriteEndTag(raw));
    this.on("text", (text: { text: string }, raw: string) => this.rewriteText(text.text, raw));
    this.on("comment", (_comment: unknown, raw: string) => this.rewriteComment(raw));
  }

  override _flush(callback: () => void): void {
    this.flushStyle();
    this.inject();
    callback();
  }

  /** Our meta and the head markup, once, before anything that belongs in <head> or <body>. */
  private inject(): void {
    if (this.injected) return;
    this.injected = true;
    this.emitRaw(REFERRER_META + this.headMarkup);
  }

  private flushStyle(): void {
    if (this.styleText === null) return;
    this.emitRaw(rewriteCss(this.styleText, context(this.page)));
    this.styleText = null;
  }

  private rewriteStartTag(tag: StartTag, raw: string): void {
    this.flushStyle();
    if (tag.tagName !== "html" && tag.tagName !== "head") this.inject();
    const attrs = rewriteAttributes(tag.tagName, tag.attrs, this.page);
    if (attrs === null) return;
    if (attrs === tag.attrs) this.emitRaw(raw);
    else this.emitStartTag({ ...tag, attrs: attrs.map(qualified) });
    if (tag.tagName === "head") this.inject();
    if (tag.tagName === "style" && !tag.selfClosing) this.styleText = "";
  }

  private rewriteEndTag(raw: string): void {
    this.flushStyle();
    this.inject();
    this.emitRaw(raw);
  }

  private rewriteText(text: string, raw: string): void {
    if (this.styleText !== null) {
      this.styleText += raw;
      return;
    }
    if (!BLANK.test(text)) this.inject();
    this.emitRaw(raw);
  }

  private rewriteComment(raw: string): void {
    this.flushStyle();
    this.emitRaw(raw);
  }
}

/** A Node transform (string in, string out) that rewrites one HTML page. */
export function createHtmlRewriter(options: HtmlRewriteOptions): RewritingStream {
  return new PageRewriter(
    {
      upstreamOrigin: options.upstreamOrigin,
      documentUrl: options.pageUrl,
      baseUrl: options.pageUrl,
      baseSeen: false,
      srcdocDepth: 0,
    },
    options.headMarkup,
  );
}

/** An HTML page rewritten as it streams (decoded text in, text out). */
export async function* rewriteHtml(
  source: AsyncIterable<string>,
  options: HtmlRewriteOptions,
): AsyncGenerator<string> {
  const rewriter = createHtmlRewriter(options);
  const piping = pipeline(Readable.from(source), rewriter);
  // A failure surfaces through the iteration below; this only keeps it from going unhandled.
  piping.catch(() => undefined);
  for await (const chunk of rewriter) yield chunk as string;
  await piping;
}
