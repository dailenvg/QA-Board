import { describe, expect, it, vi } from "vitest";
import { externalUrl, openExternal, type TabOpener } from "./open-external";

const LIVE = "live.squintreview.app";

function opener(activated = true) {
  const open = vi.fn();
  const stub: TabOpener = { open, activated: () => activated };
  return { stub, open };
}

describe("externalUrl", () => {
  it("takes http and https addresses on the site's own hosts", () => {
    expect(externalUrl("https://acme.example/pricing", LIVE)).toBe("https://acme.example/pricing");
    expect(externalUrl("http://acme.example/", LIVE)).toBe("http://acme.example/");
  });

  it("refuses anything that isn't http or https", () => {
    for (const url of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "blob:x"]) {
      expect(externalUrl(url, LIVE)).toBeNull();
    }
    expect(externalUrl("not a url", LIVE)).toBeNull();
  });

  it("refuses the live domain and every ticket host, trailing dots or a port included", () => {
    for (const url of [
      `https://${LIVE}/`,
      `https://tabc.${LIVE}/pricing`,
      `https://tabc.${LIVE}./pricing`,
      `https://tabc.${LIVE}../pricing`,
      `https://${LIVE}.../`,
      `https://TABC.LIVE.SquintReview.App/`,
      `http://tabc.live.localhost:3100/`,
    ]) {
      expect(externalUrl(url, url.includes("localhost") ? "live.localhost" : LIVE)).toBeNull();
    }
    expect(externalUrl("https://notlive.squintreview.app/", LIVE)).toBe(
      "https://notlive.squintreview.app/",
    );
  });
});

describe("openExternal", () => {
  it("opens a new tab without an opener or a referrer", () => {
    const { stub, open } = opener();
    expect(openExternal("https://acme.example/", LIVE, stub)).toBe(true);
    expect(open).toHaveBeenCalledWith("https://acme.example/", "_blank", "noopener,noreferrer");
  });

  it("opens nothing without a fresh click or key press", () => {
    const { stub, open } = opener(false);
    expect(openExternal("https://acme.example/", LIVE, stub)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("opens nothing for a ticket host, even right after a click", () => {
    const { stub, open } = opener();
    expect(openExternal(`https://tabc.${LIVE}/`, LIVE, stub)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});
