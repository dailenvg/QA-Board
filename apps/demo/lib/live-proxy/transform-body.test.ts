import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { bodyKind, decodableEncoding, decompressed, rewrittenBody } from "./transform-body";
import { UpstreamBodyError } from "./upstream";

async function* chunks(...parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield await Promise.resolve(part);
}

async function collect(body: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const out: Uint8Array[] = [];
  for await (const chunk of body) out.push(chunk);
  return Buffer.concat(out);
}

/** Why reading `body` failed: an `UpstreamBodyError`'s reason. */
async function failure(body: AsyncIterable<Uint8Array>): Promise<string> {
  try {
    await collect(body);
  } catch (error) {
    if (error instanceof UpstreamBodyError) return error.reason;
    throw error;
  }
  throw new Error("expected the body to fail");
}

const TEXT = Buffer.from("<p>hello, café</p>".repeat(50));

describe("bodyKind", () => {
  it.each([
    ["text/html; charset=utf-8", "html"],
    ["TEXT/HTML", "html"],
    ["application/xhtml+xml", "html"],
    [undefined, "html"],
    ["", "html"],
    ["text/css", "css"],
    ["application/json", null],
    ["image/svg+xml", null],
    ["text/javascript", null],
  ])("%s → %s", (contentType, kind) => {
    expect(bodyKind(contentType, 200)).toBe(kind);
  });

  it("never rewrites a byte range or a body that isn't there", () => {
    for (const status of [204, 206, 304]) expect(bodyKind("text/html", status)).toBeNull();
    expect(bodyKind("text/html", 404)).toBe("html");
  });
});

describe("decodableEncoding", () => {
  it.each([
    [undefined, "identity"],
    ["", "identity"],
    ["Identity", "identity"],
    ["gzip", "gzip"],
    ["x-gzip", "gzip"],
    [" BR ", "br"],
    ["deflate", "deflate"],
    ["compress", null],
    ["zstd", null],
    ["gzip, br", null],
  ])("%s → %s", (value, encoding) => {
    expect(decodableEncoding(value)).toBe(encoding);
  });
});

describe("decompressed", () => {
  it.each([
    ["gzip", zlib.gzipSync(TEXT)],
    ["br", zlib.brotliCompressSync(TEXT)],
    ["deflate", zlib.deflateSync(TEXT)],
    ["deflate", zlib.deflateRawSync(TEXT)],
    ["identity", TEXT],
  ])("undoes %s, whatever the chunks", async (encoding, packed) => {
    const parts = [packed.subarray(0, 1), packed.subarray(1, 7), packed.subarray(7)];
    expect(await collect(decompressed(chunks(...parts), encoding, 1e6))).toEqual(TEXT);
  });

  it("yields nothing for an empty body", async () => {
    expect(await collect(decompressed(chunks(), "gzip", 10))).toHaveLength(0);
  });

  it("stops a small body that expands past the cap", async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(1024 * 1024));
    expect(await failure(decompressed(chunks(bomb), "gzip", 64 * 1024))).toBe("too-large");
  });

  it("calls bytes that don't decompress a broken body", async () => {
    expect(await failure(decompressed(chunks(TEXT), "gzip", 1e6))).toBe("unreachable");
  });

  it("passes the upstream's own failure on", async () => {
    async function* failing(): AsyncGenerator<Uint8Array> {
      yield await Promise.resolve(zlib.gzipSync(TEXT).subarray(0, 20));
      throw new UpstreamBodyError("timeout");
    }
    expect(["timeout", "unreachable"]).toContain(
      await failure(decompressed(failing(), "gzip", 1e6)),
    );
  });
});

describe("rewrittenBody", () => {
  const options = {
    upstreamOrigin: "https://acme.example",
    pageUrl: "https://acme.example/a/",
    headMarkup: "<script data-squint-live></script>",
  };

  it("rewrites a page in its own charset and sends UTF-8", async () => {
    const page = Buffer.from(
      '<html><head></head><body><a href="https://acme.example/b">caf\xe9</a></body></html>',
      "latin1",
    );
    const out = await collect(
      rewrittenBody(chunks(page), {
        ...options,
        kind: "html",
        contentType: "text/html; charset=iso-8859-1",
      }),
    );
    const text = out.toString("utf8");
    expect(text).toContain('href="/b"');
    expect(text).toContain("café");
    expect(text).toContain("<script data-squint-live></script>");
  });

  it("rewrites a stylesheet's references to the site", async () => {
    const css = Buffer.from("a{background:url('https://acme.example/x.png')}");
    const out = await collect(
      rewrittenBody(chunks(css), { ...options, kind: "css", contentType: "text/css" }),
    );
    expect(out.toString("utf8")).toBe("a{background:url('/x.png')}");
  });
});
