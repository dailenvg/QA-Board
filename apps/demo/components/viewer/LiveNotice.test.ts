import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import { LiveNotice, type LiveNoticeLine } from "./LiveNotice";

const PROTECTED: LiveNoticeLine = {
  kind: "refused",
  line: "The live site is behind a login.",
  retry: false,
  login: true,
};

function render(notice: LiveNoticeLine, onSiteAccess: (() => void) | null) {
  return renderToStaticMarkup(
    createElement(LiveNotice, {
      notice,
      retrying: false,
      reloading: false,
      onRetry: vi.fn(),
      onUseSnapshot: vi.fn(),
      onReload: vi.fn(),
      onSiteAccess,
    }),
  );
}

describe("the notice row behind a login (W7e)", () => {
  it("offers Add site access where it's offered", () => {
    const html = render(PROTECTED, vi.fn());
    expect(html).toContain(PROTECTED.line);
    expect(html).toContain(SITE_ACCESS_COPY.add);
  });

  it("says the line alone for an http project or a guest (F6)", () => {
    const html = render(PROTECTED, null);
    expect(html).toContain(PROTECTED.line);
    expect(html).not.toContain("<button");
  });

  it("offers it for nothing but a login", () => {
    const html = render(
      { ...PROTECTED, line: "Couldn't reach the live site.", login: false, retry: true },
      vi.fn(),
    );
    expect(html).not.toContain(SITE_ACCESS_COPY.add);
    expect(html).toContain("Retry live");
  });
});
