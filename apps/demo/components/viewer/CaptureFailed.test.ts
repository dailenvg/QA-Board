import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CAPTURE_MESSAGES } from "@/lib/capture/messages";
import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import { CaptureFailed } from "./CaptureFailed";
import { ViewerSiteAccessContext, type ViewerSiteAccess } from "./site-access-context";

/** As React writes text into markup. */
const escaped = (text: string) => text.replaceAll("'", "&#x27;");
const LOGIN = escaped(CAPTURE_MESSAGES["login-page"]);

function render(siteAccess: ViewerSiteAccess | null, loginPage = true, upload = true) {
  return renderToStaticMarkup(
    createElement(
      ViewerSiteAccessContext.Provider,
      { value: siteAccess },
      createElement(CaptureFailed, {
        message: loginPage ? CAPTURE_MESSAGES["login-page"] : "Couldn't reach the site.",
        loginPage,
        onRetry: vi.fn(),
        onScreenshot: upload ? vi.fn(() => Promise.resolve(null)) : null,
        onBrowse: vi.fn(),
      }),
    ),
  );
}

/** The visible words of each button and upload control, in order. */
function actions(html: string): string[] {
  return [...html.matchAll(/<(?:button|label)[^>]*>(.*?)<\/(?:button|label)>/g)].map((match) =>
    (match[1] ?? "").replace(/<[^>]+>/g, "").trim(),
  );
}

describe("CaptureFailed at a login (U21, W17)", () => {
  it("leads with Add site access and its own message, when a capture here would use it", () => {
    const html = render({ open: vi.fn(), capture: true });
    expect(html).toContain(escaped(SITE_ACCESS_COPY.captureLoginPage));
    expect(html).not.toContain(LOGIN);
    expect(actions(html)).toEqual([
      "Add site access",
      "Upload a screenshot",
      "Try again",
      "Back to Browse",
    ]);
  });

  it("keeps the shared message and no button when capture is remote, or it isn't offered", () => {
    for (const siteAccess of [{ open: vi.fn(), capture: false }, null]) {
      const html = render(siteAccess);
      expect(html).toContain(LOGIN);
      expect(html).not.toContain(SITE_ACCESS_COPY.add);
      expect(actions(html)[0]).toBe("Upload a screenshot");
    }
  });

  it("never offers it for a capture that failed for another reason", () => {
    const html = render({ open: vi.fn(), capture: true }, false);
    expect(html).not.toContain(SITE_ACCESS_COPY.add);
  });
});
