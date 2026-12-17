import { pipeline, Readable, type Transform } from "node:stream";
import zlib from "node:zlib";
import { decodeBody } from "./charset";
import { rewriteCssStream } from "./css-rewriter";
import { rewriteHtml } from "./html-rewriter";
import { UpstreamBodyError } from "./upstream";

/**
 * A proxied body the proxy rewrites (HTML, CSS): its content encoding undone,
 * decoded to text by its charset, rewritten, and sent on as UTF-8 (the
 * response then drops the upstream's length and encoding). Everything else
 * passes through untouched.
 */

export type BodyKind = "html" | "css";

/** Bodies the proxy never rewrites, whatever their type: a byte range, or none at all. */
const UNTOUCHED_STATUSES = new Set([204, 206, 304]);

function mimeType(contentType: string | undefined): string {
  return (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/**
 * Which rewriter a response's body goes through, or null to pass it on as it
 * is. XHTML and a missing Content-Type count as HTML: browsers render them as
 * a page (sniffing the latter), so they need what every page gets. A partial
 * body (206) is never rewritten: its bytes must stay those of the whole.
 */
export function bodyKind(contentType: string | undefined, status: number): BodyKind | null {
  if (UNTOUCHED_STATUSES.has(status)) return null;
  const mime = mimeType(contentType);
  if (mime === "" || mime === "text/html" || mime === "application/xhtml+xml") return "html";
  return mime === "text/css" ? "css" : null;
}

/** A Content-Encoding the proxy can undo, normalised; null for one it can't (or a list). */
export function decodableEncoding(value: string | undefined): string | null {
  const encoding = (value ?? "").trim().toLowerCase();
  if (encoding === "" || encoding === "identity") return "identity";
  if (encoding === "x-gzip") return "gzip";
  return ["gzip", "deflate", "br"].includes(encoding) ? encoding : null;
}

/** `deflate` is meant to be zlib-wrapped, but some servers send it raw; browsers take both. */
function isZlibHeader(first: Uint8Array): boolean {
  const [cmf = 0, flg = 0] = first;
  return (cmf & 0x0f) === 8 && ((cmf << 8) | flg) % 31 === 0;
}

function decompressor(encoding: string, first: Uint8Array): Transform {
  if (encoding === "gzip") return zlib.createGunzip();
  if (encoding === "br") return zlib.createBrotliDecompress();
  return isZlibHeader(first) ? zlib.createInflate() : zlib.createInflateRaw();
}

/** What `isZlibHeader` reads. */
const ZLIB_HEADER_BYTES = 2;

/** The body's first chunks, joined, until they hold `count` bytes or the body ends. */
async function leadingBytes(source: AsyncIterator<Uint8Array>, count: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  while (size < count) {
    const next = await source.next();
    if (next.done) break;
    parts.push(next.value);
    size += next.value.length;
  }
  return parts.length === 1 ? (parts[0] ?? new Uint8Array()) : Buffer.concat(parts);
}

async function* prepend(
  first: Uint8Array,
  rest: AsyncIterator<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  yield first;
  for (let next = await rest.next(); !next.done; next = await rest.next()) yield next.value;
}

/**
 * The body with its content encoding undone, at most `cap` bytes of it (a
 * small compressed body can expand without end): past it, or when the bytes
 * don't decompress, it throws `UpstreamBodyError`.
 */
export async function* decompressed(
  body: AsyncIterable<Uint8Array>,
  encoding: string,
  cap: number,
): AsyncGenerator<Uint8Array> {
  const source = body[Symbol.asyncIterator]();
  const head = await leadingBytes(source, ZLIB_HEADER_BYTES);
  if (head.length === 0) return;
  const raw = prepend(head, source);
  // `pipeline`, not `pipe`: a failure upstream (past its cap, its deadline) must reach the reader.
  const output =
    encoding === "identity"
      ? raw
      : pipeline(Readable.from(raw), decompressor(encoding, head), () => undefined);
  let size = 0;
  try {
    for await (const chunk of output) {
      const bytes = chunk as Uint8Array;
      size += bytes.length;
      if (size > cap) throw new UpstreamBodyError("too-large");
      yield bytes;
    }
  } catch (error) {
    if (error instanceof UpstreamBodyError) throw error;
    throw new UpstreamBodyError("unreachable");
  } finally {
    if (output instanceof Readable) output.destroy();
  }
}

export interface RewriteOptions {
  kind: BodyKind;
  contentType: string | undefined;
  upstreamOrigin: string;
  /** The upstream URL that answered: the page's references resolve against it. */
  pageUrl: string;
  /** HTML only: trusted markup first in <head> (`pageConfigMarkup`). */
  headMarkup: string;
}

/** Decoded bytes → text → rewritten text → UTF-8 bytes. */
export async function* rewrittenBody(
  bytes: AsyncIterable<Uint8Array>,
  options: RewriteOptions,
): AsyncGenerator<Uint8Array> {
  const text = decodeBody(bytes, options.contentType, options.kind);
  const rewritten =
    options.kind === "html"
      ? rewriteHtml(text, {
          upstreamOrigin: options.upstreamOrigin,
          pageUrl: options.pageUrl,
          headMarkup: options.headMarkup,
        })
      : rewriteCssStream(text, {
          upstreamOrigin: options.upstreamOrigin,
          baseUrl: options.pageUrl,
        });
  const encoder = new TextEncoder();
  for await (const chunk of rewritten) {
    if (chunk) yield encoder.encode(chunk);
  }
}
