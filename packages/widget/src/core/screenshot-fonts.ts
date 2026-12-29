/**
 * The page's own fonts for its copy, which can't load files: each `@font-face` the page has in
 * use, its file inlined. Written here rather than left to html-to-image, which waits on every
 * font file with no limit and writes other sites' rules into the page's own stylesheets.
 */
import { toDataUrl } from "./screenshot-files";

/** Fetches a file under the capture's limits. */
export type FetchFile = (url: string) => Promise<Response>;

const URL_IN_CSS = /url\(\s*(["']?)(.*?)\1\s*\)/;

interface FontRule {
  rule: CSSFontFaceRule;
  /** What its file's address is relative to. */
  base: string;
}

/** `rules`' font faces, those in media queries, layers and imported sheets among them. */
function fontRules(rules: Iterable<CSSRule>, base: string): FontRule[] {
  return Array.from(rules).flatMap((rule) => {
    if (rule instanceof CSSFontFaceRule) return [{ rule, base }];
    if (rule instanceof CSSImportRule) return rule.styleSheet ? readSheet(rule.styleSheet) : [];
    return "cssRules" in rule ? fontRules((rule as CSSGroupingRule).cssRules, base) : [];
  });
}

/** A sheet's font faces; throws for one from another site, which the page may not read. */
function readSheet(sheet: CSSStyleSheet): FontRule[] {
  return fontRules(sheet.cssRules, sheet.href ?? document.baseURI);
}

/** A sheet the page may not read, fetched and parsed apart from the page. */
async function fetchSheet(href: string, fetchFile: FetchFile): Promise<FontRule[]> {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(await (await fetchFile(href)).text());
  return fontRules(sheet.cssRules, href);
}

const plainFamily = (family: string) => family.replace(/["']/g, "").trim().toLowerCase();

/**
 * Whether the page has a rule's font in use. A rule that matches none of the page's fonts, by
 * its family, weight, style and range, counts as used: better a font too many than one missing.
 */
function isLoaded({ style }: CSSFontFaceRule, faces: readonly FontFace[]): boolean {
  const of = (name: string, initial: string) => style.getPropertyValue(name) || initial;
  const matches = faces.filter(
    (face) =>
      plainFamily(face.family) === plainFamily(of("font-family", "")) &&
      face.weight === of("font-weight", "normal") &&
      face.style === of("font-style", "normal") &&
      face.unicodeRange === of("unicode-range", "U+0-10FFFF"),
  );
  return matches.length === 0 || matches.some((face) => face.status === "loaded");
}

/** The rule with its file inlined: its woff2, which every browser takes, or the first it lists. */
async function inlineFont({ rule, base }: FontRule, fetchFile: FetchFile): Promise<string> {
  const source = rule.style.getPropertyValue("src");
  const woff2 = source.split(/,(?=\s*(?:url|local)\()/).find((file) => /url.*woff2/.test(file));
  const address = URL_IN_CSS.exec(woff2 ?? source)?.[2];
  // A font of the computer's own, which the copy can use too, or one inlined already.
  if (!address || address.startsWith("data:")) return rule.cssText;
  const response = await fetchFile(new URL(address, base).href);
  if (!response.ok) return "";
  const file = await toDataUrl(await response.blob());
  return rule.cssText.replace(/src:[^;}]*/, () => `src: url("${file}")`);
}

/**
 * Every font face the page has in use, ready for its copy. Each stylesheet's are had apart from
 * the others', so one that never comes costs only its own.
 */
export async function fontCss(fetchFile: FetchFile): Promise<string> {
  const faces = Array.from(document.fonts);
  if (!faces.some((face) => face.status === "loaded")) return "";
  const inline = (fonts: readonly FontRule[]) =>
    fonts
      .filter(({ rule }) => isLoaded(rule, faces))
      .map((font) => inlineFont(font, fetchFile).catch(() => ""));
  const sheets = [...document.styleSheets, ...document.adoptedStyleSheets].map(async (sheet) => {
    try {
      return await Promise.all(inline(readSheet(sheet)));
    } catch {
      if (!sheet.href) return [];
      return Promise.all(inline(await fetchSheet(sheet.href, fetchFile).catch(() => [])));
    }
  });
  return (await Promise.all(sheets)).flat().join("\n");
}
