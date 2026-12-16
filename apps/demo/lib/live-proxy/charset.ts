/**
 * Decodes an HTML page or stylesheet the way a browser picks its encoding,
 * so the rewriters work on text and the proxy can serve it as UTF-8 (the
 * response then says `charset=utf-8`, which outranks any `<meta charset>` or
 * `@charset` left in the body). Order: byte order mark, then the
 * Content-Type charset, then `<meta charset>` (HTML) or `@charset` (CSS) in
 * the first 1024 bytes, then UTF-8.
 */

export type DecodedKind = "html" | "css";

/** How far the browser's prescan looks for `<meta charset>`. */
export const SNIFF_BYTES = 1024;

const BOMS: ReadonlyArray<[number[], string]> = [
  [[0xef, 0xbb, 0xbf], "utf-8"],
  [[0xfe, 0xff], "utf-16be"],
  [[0xff, 0xfe], "utf-16le"],
];

/** The encoding a byte order mark names, or null without one. */
export function bomCharset(bytes: Uint8Array): string | null {
  const found = BOMS.find(([marks]) => marks.every((mark, index) => bytes[index] === mark));
  return found ? found[1] : null;
}

/** `charset=` from a Content-Type value, unquoted; null when absent. */
export function contentTypeCharset(contentType: string | null | undefined): string | null {
  const match = /;\s*charset\s*=\s*(?:"([^"]*)"|([^\s;]+))/i.exec(contentType ?? "");
  const value = match?.[1] ?? match?.[2];
  return value ? value.trim() : null;
}

/** A label TextDecoder accepts, as its canonical name; null when it's unknown. */
function supported(label: string | null): string | null {
  if (!label) return null;
  try {
    return new TextDecoder(label.trim()).encoding;
  } catch {
    return null;
  }
}

/**
 * A declared label as the encoding to use. A declaration found by reading
 * the bytes as ASCII can't truthfully claim UTF-16, and `x-user-defined`
 * means windows-1252 here, as the HTML spec has it.
 */
function asciiCompatible(label: string | null): string | null {
  if (label?.startsWith("utf-16")) return "utf-8";
  return label === "x-user-defined" ? "windows-1252" : label;
}

/** Bytes as Latin-1 text, so ASCII markup can be searched without decoding first. */
function asLatin1(bytes: Uint8Array): string {
  return new TextDecoder("latin1").decode(bytes.subarray(0, SNIFF_BYTES));
}

/** `<meta charset>` or `<meta http-equiv="content-type" content="…charset=…">`, outside comments. */
export function metaCharset(bytes: Uint8Array): string | null {
  const head = asLatin1(bytes).replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  for (const tag of head.match(/<meta[\s/][^>]*>?/gi) ?? []) {
    const direct = /[\s/]charset\s*=\s*["']?([^"'\s;/>]+)/i.exec(tag)?.[1];
    const pragma = /\bcontent\s*=\s*["']?[^"'>]*?charset\s*=\s*["']?([^"'\s;/>]+)/i.exec(tag)?.[1];
    const label = asciiCompatible(supported(direct ?? pragma ?? null));
    if (label) return label;
  }
  return null;
}

/** `@charset "…";`, which counts only as the stylesheet's very first bytes. */
export function cssCharset(bytes: Uint8Array): string | null {
  const label = /^@charset "([^"]*)";/.exec(asLatin1(bytes))?.[1] ?? null;
  return asciiCompatible(supported(label));
}

/** The encoding to decode with, from what the first bytes and the header say. */
export function sniffCharset(
  firstBytes: Uint8Array,
  contentType: string | null | undefined,
  kind: DecodedKind,
): string {
  return (
    bomCharset(firstBytes) ??
    supported(contentTypeCharset(contentType)) ??
    (kind === "html" ? metaCharset(firstBytes) : cssCharset(firstBytes)) ??
    "utf-8"
  );
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

/**
 * A body decoded to text as it streams. The first 1024 bytes are held to
 * sniff the encoding; a character split across chunks is decoded whole; a
 * byte order mark is dropped.
 */
export async function* decodeBody(
  source: AsyncIterable<Uint8Array>,
  contentType: string | null | undefined,
  kind: DecodedKind,
): AsyncGenerator<string> {
  const held: Uint8Array[] = [];
  let heldBytes = 0;
  let decoder: TextDecoder | null = null;
  for await (const chunk of source) {
    if (!decoder) {
      held.push(chunk);
      heldBytes += chunk.length;
      if (heldBytes < SNIFF_BYTES) continue;
      const first = concat(held);
      decoder = new TextDecoder(sniffCharset(first, contentType, kind));
      const text = decoder.decode(first, { stream: true });
      if (text) yield text;
      continue;
    }
    const text = decoder.decode(chunk, { stream: true });
    if (text) yield text;
  }
  const first = decoder ? null : concat(held);
  decoder ??= new TextDecoder(sniffCharset(first ?? new Uint8Array(), contentType, kind));
  const rest = (first ? decoder.decode(first, { stream: true }) : "") + decoder.decode();
  if (rest) yield rest;
}
