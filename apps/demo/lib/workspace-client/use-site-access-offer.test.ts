import { describe, expect, it } from "vitest";
import type { SignedInWorkspace } from "../workspace/types";
import { siteAccessOfferFor } from "./use-site-access-offer";

const ACCESS = {
  role: "member",
  permissions: [],
  siteAccess: true,
  captureUsesSiteAccess: true,
  siteAccessLocalOrigin: null,
} as unknown as SignedInWorkspace;

const site = (url: string) => ({ kind: "url" as const, url });

describe("siteAccessOfferFor", () => {
  it("offers it to members for an https website project (D37)", () => {
    expect(siteAccessOfferFor(ACCESS, site("https://preview.example.com/"))).toEqual({
      editable: true,
      capture: true,
    });
  });

  it("offers no item, lock or button for an http project (F6)", () => {
    expect(siteAccessOfferFor(ACCESS, site("http://example.com/"))).toEqual({
      editable: false,
      capture: false,
    });
  });

  it("offers it for the e2e stub's origin, which counts as https", () => {
    const stub = { ...ACCESS, siteAccessLocalOrigin: "http://127.0.0.1:4555" };
    expect(siteAccessOfferFor(stub, site("http://127.0.0.1:4555/")).editable).toBe(true);
  });

  it("offers nothing outside a workspace, where it's off, or for pages", () => {
    const pages = {
      kind: "pages" as const,
      origin: "image" as const,
      pages: [],
      fileName: "a.png",
    };
    expect(siteAccessOfferFor(null, site("https://a.test")).editable).toBe(false);
    expect(
      siteAccessOfferFor({ ...ACCESS, siteAccess: false }, site("https://a.test")).editable,
    ).toBe(false);
    expect(siteAccessOfferFor(ACCESS, pages).editable).toBe(false);
  });

  it("leaves CaptureFailed out where a capture wouldn't use it (D38)", () => {
    const remote = { ...ACCESS, captureUsesSiteAccess: false };
    expect(siteAccessOfferFor(remote, site("https://a.test"))).toEqual({
      editable: true,
      capture: false,
    });
  });
});
