import { describe, expect, it } from "vitest";
import { siteAccessHeaders } from "./site-access-headers";

describe("siteAccessHeaders", () => {
  it("sends each saved kind as its header, the custom one by its lower-case name", () => {
    expect(
      siteAccessHeaders({
        vercel: { secret: "s".repeat(32) },
        basic: { username: "ana:ops", password: "pä55" },
        header: { name: "X-Preview-Token", value: "tok" },
      }),
    ).toEqual({
      "x-vercel-protection-bypass": "s".repeat(32),
      authorization: `Basic ${Buffer.from("ana:ops:pä55", "utf8").toString("base64")}`,
      "x-preview-token": "tok",
    });
  });

  it("never asks Vercel for a bypass cookie, which the proxy would drop", () => {
    const headers = siteAccessHeaders({ vercel: { secret: "s".repeat(32) } });
    expect(Object.keys(headers)).toEqual(["x-vercel-protection-bypass"]);
  });

  it("sends nothing for nothing saved", () => {
    expect(siteAccessHeaders({})).toEqual({});
  });
});
