import { rewriteReference, type RewriteContext } from "./rewrite-url";

/**
 * Rewrites `url(…)` and `@import "…"` references to the upstream origin as
 * root-relative paths (rewrite-url.ts) in stylesheets, `<style>` blocks and
 * `style` attributes. A small tokenizer, not a regex, so comments and other
 * strings are never touched. Values holding CSS escapes are left as written.
 */

interface Token {
  text: string;
  end: number;
}

interface Scan {
  out: string;
  /** Input held back because a token runs past the end of what has arrived. */
  rest: string;
}

/** Characters that can start a token this rewriter cares about. */
const SPECIAL = /[/"'@uU]/g;
const WHITESPACE = /[\t\n\f\r ]/;
const NEWLINE = /[\n\r\f]/;
/** Characters an unquoted `url(…)` can't hold. */
const UNQUOTED_FORBIDDEN = /[\s"'()\\]/;

function isIdentChar(char: string): boolean {
  return /[\w\-\\]/.test(char) || char.charCodeAt(0) >= 0x80;
}

/** Index after a string starting at `start`, or -1 when it runs past the input. */
function stringEnd(text: string, start: number): number {
  const quote = text.charAt(start);
  let index = start + 1;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === "\\") index += 2;
    else if (char === quote) return index + 1;
    // An unescaped newline ends a bad string before it.
    else if (NEWLINE.test(char)) return index;
    else index += 1;
  }
  return -1;
}

function skipWhitespace(text: string, start: number): number {
  let index = start;
  while (index < text.length && WHITESPACE.test(text.charAt(index))) index += 1;
  return index;
}

/** A quoted reference's contents, rewritten when it's safe to put back between `quote`s. */
function rewriteQuoted(inner: string, quote: string, context: RewriteContext): string {
  if (inner.includes("\\")) return inner;
  const rewritten = rewriteReference(inner, context);
  return rewritten.includes(quote) || NEWLINE.test(rewritten) ? inner : rewritten;
}

/** A string token at `start`, rewritten; null when it's cut off. */
function quotedToken(text: string, start: number, context: RewriteContext): Token | null {
  const end = stringEnd(text, start);
  if (end === -1) return null;
  const quote = text.charAt(start);
  const closed = text.charAt(end - 1) === quote && end - 1 > start;
  if (!closed) return { text: text.slice(start, end), end };
  const inner = text.slice(start + 1, end - 1);
  return { text: `${quote}${rewriteQuoted(inner, quote, context)}${quote}`, end };
}

/** `url(` at `start` through its value; null when it's cut off. */
function urlToken(text: string, start: number, context: RewriteContext): Token | null {
  const valueStart = skipWhitespace(text, start + 4);
  if (valueStart >= text.length) return null;
  const head = text.slice(start, valueStart);
  const first = text.charAt(valueStart);
  if (first === '"' || first === "'") {
    const quoted = quotedToken(text, valueStart, context);
    return quoted && { text: head + quoted.text, end: quoted.end };
  }
  const close = text.indexOf(")", valueStart);
  if (close === -1) return null;
  const raw = text.slice(valueStart, close);
  const value = raw.trimEnd();
  if (UNQUOTED_FORBIDDEN.test(value)) return { text: text.slice(start, close), end: close };
  const rewritten = rewriteReference(value, context);
  const safe = UNQUOTED_FORBIDDEN.test(rewritten) ? value : rewritten;
  return { text: head + safe + raw.slice(value.length), end: close };
}

/** `@import` at `start` and, when a string follows, that string rewritten. */
function importToken(text: string, start: number, context: RewriteContext): Token | null {
  const afterKeyword = start + "@import".length;
  const valueStart = skipWhitespace(text, afterKeyword);
  if (valueStart >= text.length) return null;
  const head = text.slice(start, valueStart);
  const first = text.charAt(valueStart);
  if (first !== '"' && first !== "'") return { text: head, end: valueStart };
  const quoted = quotedToken(text, valueStart, context);
  return quoted && { text: head + quoted.text, end: quoted.end };
}

/** Whether `rest` is cut off partway through `word`, so more input might complete it. */
function couldBecome(rest: string, word: string): boolean {
  return rest.length < word.length && word.startsWith(rest.toLowerCase());
}

/** The token at `start` (a special character); null when it needs more input. */
function readToken(
  text: string,
  start: number,
  previous: string,
  context: RewriteContext,
): Token | null {
  const rest = text.slice(start);
  const lower = rest.slice(0, 7).toLowerCase();
  const char = text.charAt(start);
  if (char === "/") {
    if (rest.length === 1) return null;
    if (rest.charAt(1) !== "*") return { text: char, end: start + 1 };
    const close = text.indexOf("*/", start + 2);
    return close === -1 ? null : { text: text.slice(start, close + 2), end: close + 2 };
  }
  if (char === '"' || char === "'") {
    const end = stringEnd(text, start);
    return end === -1 ? null : { text: text.slice(start, end), end };
  }
  if (char === "@") {
    if (couldBecome(rest, "@import ")) return null;
    const isImport = lower === "@import" && /[\s"']/.test(rest.charAt(7));
    return isImport ? importToken(text, start, context) : { text: char, end: start + 1 };
  }
  if (couldBecome(rest, "url(")) return null;
  if (lower.startsWith("url(") && !isIdentChar(previous)) return urlToken(text, start, context);
  return { text: char, end: start + 1 };
}

function scan(text: string, context: RewriteContext, final: boolean, before: string): Scan {
  const special = new RegExp(SPECIAL.source, "g");
  let out = "";
  let index = 0;
  while (index < text.length) {
    special.lastIndex = index;
    const found = special.exec(text);
    if (!found) break;
    out += text.slice(index, found.index);
    index = found.index;
    const previous = index > 0 ? text.charAt(index - 1) : before;
    const token = readToken(text, index, previous, context);
    if (!token) {
      if (final) break;
      return { out, rest: text.slice(index) };
    }
    out += token.text;
    index = token.end;
  }
  return { out: out + text.slice(index), rest: "" };
}

/** A whole stylesheet, rewritten. */
export function rewriteCss(css: string, context: RewriteContext): string {
  return scan(css, context, true, "").out;
}

/** The most input held back for one cut-off token; past it the token goes out as written. */
export const MAX_HELD_CHARS = 64 * 1024;

/**
 * A token cut off at a chunk's end, and how far its end has been looked for,
 * so each new chunk is searched once instead of the whole held text again.
 */
type Hold =
  | { kind: "comment"; star: boolean }
  | { kind: "string"; quote: string; escaped: boolean }
  | { kind: "url" }
  /** `url(` or `@import` and whitespace: whatever comes next decides. */
  | { kind: "space" }
  /** A few characters that might start a token (`u`, `@imp`): rescanned whole. */
  | { kind: "prefix" };

/** What kind of token `held` (input from a token's start) was cut off in. */
function holdOf(held: string): Hold {
  if (held.startsWith("/*"))
    return { kind: "comment", star: held.length > 2 && held.endsWith("*") };
  const quote = /^(?:url\(\s*|@import\s*)?(["'])/i.exec(held)?.[1];
  if (quote) {
    const backslashes = /\\*$/.exec(held)?.[0].length ?? 0;
    return { kind: "string", quote, escaped: backslashes % 2 === 1 };
  }
  if (/^url\(\s*[^\s"']/i.test(held)) return { kind: "url" };
  if (/^(?:url\(|@import)\s*$/i.test(held)) return { kind: "space" };
  return { kind: "prefix" };
}

/**
 * Where `hold`'s token ends in `chunk` (the index just past it), or -1 when
 * it runs on; `hold` carries what this chunk leaves for the next.
 */
function endIn(hold: Hold, chunk: string): number {
  if (hold.kind === "prefix") return 0;
  if (hold.kind === "url") {
    const close = chunk.indexOf(")");
    return close === -1 ? -1 : close + 1;
  }
  if (hold.kind === "space") return chunk.search(/[^\t\n\f\r ]/);
  for (let index = 0; index < chunk.length; index += 1) {
    const char = chunk.charAt(index);
    if (hold.kind === "comment") {
      if (hold.star && char === "/") return index + 1;
      hold.star = char === "*";
    } else if (hold.escaped) hold.escaped = false;
    else if (char === "\\") hold.escaped = true;
    else if (char === hold.quote) return index + 1;
    else if (NEWLINE.test(char)) return index;
  }
  return -1;
}

/**
 * A stylesheet rewritten as it streams, in work linear in its length. A
 * token cut off at a chunk's end is held until the chunk holding its end
 * arrives, then rescanned once, so a split never hides a reference. Past
 * `MAX_HELD_CHARS` (a huge data URL, or a string or comment never closed)
 * the token goes out as written and the rest of it passes straight through.
 */
export async function* rewriteCssStream(
  source: AsyncIterable<string>,
  context: RewriteContext,
): AsyncGenerator<string> {
  let held = "";
  let hold: Hold | null = null;
  /** The held token already went out as written; the rest of it follows unscanned. */
  let passing = false;
  let before = "";
  for await (const chunk of source) {
    let text = chunk;
    if (hold) {
      const end = endIn(hold, chunk);
      if (end === -1 && passing) {
        if (chunk) yield chunk;
        before = chunk.charAt(chunk.length - 1) || before;
        continue;
      }
      if (end === -1) {
        held += chunk;
        if (held.length > MAX_HELD_CHARS) {
          yield held;
          before = held.charAt(held.length - 1);
          held = "";
          passing = true;
        }
        continue;
      }
      if (passing) {
        const tail = chunk.slice(0, end);
        if (tail) yield tail;
        before = tail.charAt(tail.length - 1) || before;
        text = chunk.slice(end);
      } else text = held + chunk;
      held = "";
      hold = null;
      passing = false;
    }
    const { out, rest } = scan(text, context, false, before);
    const consumed = text.length - rest.length;
    if (consumed > 0) before = text.charAt(consumed - 1);
    if (out) yield out;
    if (!rest) continue;
    hold = holdOf(rest);
    if (rest.length > MAX_HELD_CHARS) {
      yield rest;
      before = rest.charAt(rest.length - 1);
      passing = hold.kind !== "prefix" && hold.kind !== "space";
      if (!passing) hold = null;
    } else held = rest;
  }
  if (!passing) {
    const { out } = scan(held, context, true, before);
    if (out) yield out;
  }
}
