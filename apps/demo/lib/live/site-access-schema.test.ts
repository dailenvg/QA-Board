import { describe, expect, it } from "vitest";
import {
  bypassSecretProblem,
  headerNameProblem,
  isSendableHeaderValue,
  siteAccessOriginOf,
  siteAccessPutSchema,
  textProblem,
} from "./site-access-schema";

const SECRET = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";

describe("the site access PUT", () => {
  it("takes each kind as a set or a clear, and keeps what it leaves out", () => {
    expect(
      siteAccessPutSchema.parse({
        vercel: { set: { secret: ` ${SECRET} ` } },
        basic: { clear: true },
        header: { set: { name: " X-Preview ", value: "v" } },
      }),
    ).toEqual({
      vercel: { set: { secret: SECRET } },
      basic: { clear: true },
      header: { set: { name: "X-Preview", value: "v" } },
    });
    expect(
      siteAccessPutSchema.parse({ basic: { set: { username: "a:b", password: " p " } } }),
    ).toEqual({ basic: { set: { username: "a:b", password: " p " } } });
  });

  it.each([
    {},
    { vercel: {} },
    { vercel: { clear: false } },
    { vercel: { set: { secret: SECRET.slice(1) } } },
    { vercel: { set: { secret: `${SECRET.slice(1)}!` } } },
    { basic: { set: { username: "a" } } },
    { basic: { set: { username: "a".repeat(257), password: "p" } } },
    { header: { set: { name: "", value: "v" } } },
    { header: { set: { name: "X:Y", value: "v" } } },
    { header: { set: { name: "X-Y", value: "" } } },
    { header: { set: { name: "X-Y", value: "a\nb" } } },
    { vercel: { clear: true }, extra: 1 },
  ])("refuses %j", (body) => {
    expect(siteAccessPutSchema.safeParse(body).success).toBe(false);
  });
});

describe("the dialog's rules", () => {
  it("checks a bypass secret", () => {
    expect(bypassSecretProblem("")).toBe("missing");
    expect(bypassSecretProblem("   ")).toBe("missing");
    expect(bypassSecretProblem("abc")).toBe("invalid");
    expect(bypassSecretProblem(` ${SECRET}`)).toBeNull();
  });

  it("checks text against its limit, untrimmed", () => {
    expect(textProblem("", 256)).toBe("missing");
    expect(textProblem(" ", 256)).toBeNull();
    expect(textProblem("x".repeat(257), 256)).toBe("too-long");
  });

  it("checks a header name: a token, not one Squint keeps, not Authorization beside basic", () => {
    expect(headerNameProblem("", false)).toBe("missing");
    expect(headerNameProblem("Bad Name", false)).toBe("invalid");
    expect(headerNameProblem("x".repeat(257), false)).toBe("invalid");
    for (const name of [
      "Host",
      "cookie",
      "Content-Length",
      "Transfer-Encoding",
      "Connection",
      "X-Forwarded-For",
      "Proxy-Authorization",
      "Sec-Fetch-Mode",
      "Origin",
      "x-vercel-protection-bypass",
      "x-vercel-set-bypass-cookie",
    ]) {
      expect(headerNameProblem(name, false)).toBe("denied");
    }
    expect(headerNameProblem("Authorization", false)).toBeNull();
    expect(headerNameProblem("authorization", true)).toBe("authorization");
    expect(headerNameProblem("X-Preview-Token", true)).toBeNull();
  });

  it("sends header values without line breaks or controls only", () => {
    expect(isSendableHeaderValue("Bearer abc\tdef")).toBe(true);
    expect(isSendableHeaderValue("a\r\nb")).toBe(false);
    expect(isSendableHeaderValue("a\u0000b")).toBe(false);
  });
});

describe("siteAccessOriginOf", () => {
  it("offers site access for https addresses only, or the e2e stub's origin", () => {
    expect(siteAccessOriginOf("https://preview.example.com/a?b")).toBe(
      "https://preview.example.com",
    );
    expect(siteAccessOriginOf("http://example.com/")).toBeNull();
    expect(siteAccessOriginOf("not a url")).toBeNull();
    expect(siteAccessOriginOf("http://127.0.0.1:4555/x", "http://127.0.0.1:4555")).toBe(
      "http://127.0.0.1:4555",
    );
    expect(siteAccessOriginOf("http://127.0.0.1:4556/x", "http://127.0.0.1:4555")).toBeNull();
  });
});
