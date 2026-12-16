import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  contentTypeCharset,
  decodeBody,
  sniffCharset,
  SNIFF_BYTES,
  type DecodedKind,
} from "./charset";

const ascii = (text: string) => new TextEncoder().encode(text);
const bytes = (...parts: Array<string | number[]>) =>
  Uint8Array.from(parts.flatMap((part) => (typeof part === "string" ? [...ascii(part)] : part)));

/** 日本語テスト in Shift_JIS. */
const SHIFT_JIS_TEXT = [0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x83, 0x65, 0x83, 0x58, 0x83, 0x67];
/** café €5 in windows-1252. */
const CP1252_TEXT = [0x63, 0x61, 0x66, 0xe9, 0x20, 0x80, 0x35];

async function decode(
  chunks: Uint8Array[],
  contentType: string | null,
  kind: DecodedKind = "html",
): Promise<string> {
  let out = "";
  for await (const text of decodeBody(Readable.from(chunks), contentType, kind)) out += text;
  return out;
}

/** Every one-byte-at-a-time and two-way split of `body`, decoded. */
async function everySplit(body: Uint8Array, contentType: string | null): Promise<Set<string>> {
  const results = new Set<string>();
  results.add(
    await decode(
      [...body].map((byte) => Uint8Array.of(byte)),
      contentType,
    ),
  );
  for (let split = 0; split <= body.length; split += 1) {
    results.add(await decode([body.subarray(0, split), body.subarray(split)], contentType));
  }
  return results;
}

describe("contentTypeCharset", () => {
  it.each([
    ["text/html; charset=Shift_JIS", "Shift_JIS"],
    ['text/html;charset="windows-1252"', "windows-1252"],
    ["text/html", null],
    [null, null],
  ])("%s → %s", (value, expected) => {
    expect(contentTypeCharset(value)).toBe(expected);
  });
});

describe("sniffCharset", () => {
  it("prefers a byte order mark over everything", () => {
    const body = bytes([0xef, 0xbb, 0xbf], '<meta charset="shift_jis">');
    expect(sniffCharset(body, "text/html; charset=windows-1252", "html")).toBe("utf-8");
    expect(sniffCharset(bytes([0xff, 0xfe]), null, "html")).toBe("utf-16le");
  });

  it("prefers the header over a meta", () => {
    expect(
      sniffCharset(bytes('<meta charset="shift_jis">'), "text/html; charset=utf-8", "html"),
    ).toBe("utf-8");
  });

  it.each([
    ['<meta charset="Shift_JIS">', "shift_jis"],
    ["<meta charset=windows-1252>", "windows-1252"],
    ['<meta http-equiv="Content-Type" content="text/html; charset=EUC-JP">', "euc-jp"],
    ['<meta charset="utf-16">', "utf-8"],
    ['<!-- <meta charset="shift_jis"> --><meta charset="iso-8859-2">', "iso-8859-2"],
    ['<meta charset="nonsense"><meta charset="koi8-r">', "koi8-r"],
    ["<p>no declaration</p>", "utf-8"],
  ])("reads %s", (markup, expected) => {
    expect(sniffCharset(bytes(markup), null, "html")).toBe(expected);
  });

  it("looks no further than the first 1024 bytes", () => {
    const late = bytes(" ".repeat(SNIFF_BYTES), '<meta charset="shift_jis">');
    expect(sniffCharset(late, null, "html")).toBe("utf-8");
  });

  it("reads @charset only at the very start of a stylesheet", () => {
    expect(sniffCharset(bytes('@charset "windows-1252";a{}'), null, "css")).toBe("windows-1252");
    expect(sniffCharset(bytes(' @charset "windows-1252";'), null, "css")).toBe("utf-8");
    expect(sniffCharset(bytes('<meta charset="shift_jis">'), null, "css")).toBe("utf-8");
  });
});

describe("decodeBody", () => {
  it("decodes Shift_JIS named by a meta, split anywhere", async () => {
    const body = bytes('<meta charset="shift_jis"><p>', SHIFT_JIS_TEXT, "</p>");
    expect(await everySplit(body, "text/html")).toEqual(
      new Set(['<meta charset="shift_jis"><p>日本語テスト</p>']),
    );
  });

  it("decodes windows-1252 named by the header", async () => {
    expect(await decode([bytes(CP1252_TEXT)], "text/html; charset=windows-1252")).toBe("café €5");
  });

  it("drops a UTF-8 byte order mark and keeps characters split across chunks whole", async () => {
    const body = bytes([0xef, 0xbb, 0xbf], "<p>", [...new TextEncoder().encode("ünï 😀")], "</p>");
    expect(await everySplit(body, null)).toEqual(new Set(["<p>ünï 😀</p>"]));
  });

  it("decodes a UTF-16LE body by its byte order mark", async () => {
    const text = "<p>hi</p>";
    const utf16 = [0xff, 0xfe, ...[...text].flatMap((char) => [char.charCodeAt(0), 0])];
    expect(await decode([Uint8Array.from(utf16)], "text/html; charset=windows-1252")).toBe(text);
  });

  it("decodes a long body past the sniffing window", async () => {
    const long = `<p>${"é".repeat(2000)}</p>`;
    const encoded = new TextEncoder().encode(long);
    const chunks = [encoded.subarray(0, 700), encoded.subarray(700, 1500), encoded.subarray(1500)];
    expect(await decode(chunks, null)).toBe(long);
  });

  it("decodes an empty body to nothing", async () => {
    expect(await decode([], null)).toBe("");
  });
});
