// @vitest-environment happy-dom
import { runInNewContext } from "node:vm";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contrast } from "../color";
import { duration, ease, rise } from "../motion";
import {
  escapeHtml,
  interstitialHtml,
  interstitialResponse,
  INTERSTITIAL_MOTION,
  INTERSTITIAL_PALETTE,
  proxyErrorReason,
  type InterstitialKind,
  type InterstitialOptions,
} from "./interstitial";

const KINDS: InterstitialKind[] = [
  "left-site",
  "too-large",
  "timeout",
  "blocked",
  "session-expired",
];
const APP = "https://squintreview.app";
const LIVE = "live.squintreview.app";
const MEMBER: InterstitialOptions = { appOrigin: APP, guest: false, liveDomain: LIVE };
const NONCE = "bm9uY2U=";

/** Loads the page into the test document; `run` executes its inline script. */
function load(html: string, run = false): Document {
  const parsed = new DOMParser().parseFromString(html, "text/html").documentElement;
  const root = document.documentElement;
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  for (const { name, value } of [...parsed.attributes]) root.setAttribute(name, value);
  root.innerHTML = parsed.innerHTML;
  if (run) {
    const code = document.querySelector("script")?.textContent ?? "";
    runInNewContext(code, { window, document, history: window.history });
  }
  return document;
}

afterEach(() => {
  document.documentElement.innerHTML = "<head></head><body></body>";
});

describe("interstitial pages", () => {
  it.each(KINDS)("%s has no axe violations", async (kind) => {
    load(interstitialHtml(kind, { ...MEMBER, destination: "https://idp.example/login" }, NONCE));
    // Contrast needs layout, which happy-dom doesn't have: checked against the palette below.
    const results = await axe.run(document, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
    // The rules that matter here ran and passed, so an empty violation list means something.
    const evaluated = [
      "html-has-lang",
      "document-title",
      "page-has-heading-one",
      "landmark-one-main",
      "region",
      "aria-valid-attr-value",
      ...(kind === "session-expired" ? [] : ["button-name"]),
      ...(kind === "left-site" ? ["link-name"] : []),
    ];
    expect(results.passes.map((rule) => rule.id)).toEqual(expect.arrayContaining(evaluated));
  });

  it.each(KINDS)("%s sets lang, a title and one heading that match", (kind) => {
    const page = load(interstitialHtml(kind, MEMBER, NONCE));
    expect(page.documentElement.lang).toBe("en");
    expect(page.querySelectorAll("h1")).toHaveLength(1);
    expect(page.title).toBe(page.querySelector("h1")?.textContent);
  });

  it("uses W11's copy for left-site, with Go back first and the new tab second", () => {
    const page = load(
      interstitialHtml("left-site", { ...MEMBER, destination: "https://idp.example/a?b=1" }, NONCE),
    );
    expect(page.title).toBe("This page is on another site");
    expect(page.querySelector("p")?.textContent).toBe(
      "Squint shows pages from the site you're reviewing. You can go back, or open this one in a new tab.",
    );
    const controls = [...page.querySelectorAll("button, a")];
    expect(controls.map((control) => control.textContent)).toEqual(["Go back", "Open in new tab"]);
    // The script focuses it (when the frame has focus); autofocus could pull focus from the app.
    expect(controls[0]?.hasAttribute("autofocus")).toBe(false);
    expect(controls[0]?.getAttribute("aria-describedby")).toBe("title message");
    const link = controls[1] as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://idp.example/a?b=1");
    expect(link.target).toBe("_blank");
    expect(link.rel.split(" ")).toEqual(expect.arrayContaining(["noopener", "noreferrer"]));
  });

  it.each([
    ["too-large", "This page is too large to show here", "Go back to keep reviewing."],
    [
      "timeout",
      "This page took too long to load",
      "The site didn't respond in time. Go back, or reload to try again.",
    ],
    ["blocked", "This page can't be shown here", "Go back to keep reviewing."],
  ] as const)("uses W12's copy for %s, Go back only", (kind, title, text) => {
    const page = load(
      interstitialHtml(kind, { ...MEMBER, destination: "https://x.example/" }, NONCE),
    );
    expect(page.title).toBe(title);
    expect(page.querySelector("p")?.textContent).toBe(text);
    expect([...page.querySelectorAll("button, a")].map((control) => control.textContent)).toEqual([
      "Go back",
    ]);
  });

  it("uses W55's copy for the expired session, with no buttons", () => {
    const page = load(interstitialHtml("session-expired", MEMBER, NONCE));
    expect(page.title).toBe("Reconnecting to the site");
    expect(page.querySelector("p")?.textContent).toBe(
      "This takes a moment. If this page stays, reload it.",
    );
    expect(page.querySelectorAll("button, a")).toHaveLength(0);
    expect(page.querySelector(".pulse")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("announces the expired session in a status region once loaded", async () => {
    const page = load(interstitialHtml("session-expired", MEMBER, NONCE), true);
    const status = page.querySelector('[role="status"]');
    expect(status?.closest("main")).not.toBeNull();
    await vi.waitFor(() =>
      expect([...(status?.querySelectorAll("p") ?? [])].map((line) => line.textContent)).toEqual([
        "Reconnecting to the site",
        "This takes a moment. If this page stays, reload it.",
      ]),
    );
  });

  it.each(["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "not a url", ""])(
    "links no destination that isn't http(s): %s",
    (destination) => {
      const page = load(interstitialHtml("left-site", { ...MEMBER, destination }, NONCE));
      expect(page.querySelector("a")).toBeNull();
    },
  );

  it.each([undefined, "javascript:alert(1)", "not a url"])(
    "drops the new-tab offer from left-site's text when there's no link: %s",
    (destination) => {
      const page = load(interstitialHtml("left-site", { ...MEMBER, destination }, NONCE));
      expect(page.querySelector("p")?.textContent).toBe(
        "Squint shows pages from the site you're reviewing. You can go back.",
      );
      expect([...page.querySelectorAll("button, a")].map((control) => control.textContent)).toEqual(
        ["Go back"],
      );
    },
  );

  it.each([
    "https://tabcdefghijklmnopqrstuvwxyz.live.squintreview.app/pricing",
    "https://TABC.LIVE.SQUINTREVIEW.APP./x",
    "https://live.squintreview.app/",
    "http://squintreview.app/account",
    "https://squintreview.app:8443/admin",
  ])("links no Squint host, the live domain or the app: %s", (destination) => {
    const page = load(interstitialHtml("left-site", { ...MEMBER, destination }, NONCE));
    expect(page.querySelector("a")).toBeNull();
    expect(page.querySelector("p")?.textContent).toBe(
      "Squint shows pages from the site you're reviewing. You can go back.",
    );
  });

  it("refuses ticket hosts on a local live domain with a port", () => {
    const options = { ...MEMBER, liveDomain: "live.localhost:3100" };
    const ticket = "http://tabc.live.localhost:3100/x";
    expect(
      load(interstitialHtml("left-site", { ...options, destination: ticket }, NONCE)).querySelector(
        "a",
      ),
    ).toBeNull();
  });

  it("still links lookalike hosts that aren't Squint's", () => {
    const destination = "https://notlive.squintreview.app.evil.example/";
    const page = load(interstitialHtml("left-site", { ...MEMBER, destination }, NONCE));
    expect(page.querySelector("a")?.getAttribute("href")).toBe(destination);
  });

  it("escapes the destination", () => {
    const html = interstitialHtml(
      "left-site",
      { ...MEMBER, destination: 'https://x.example/"><script>alert(1)</script>' },
      NONCE,
    );
    expect(html).not.toContain("<script>alert(1)");
    const page = load(html);
    expect(page.querySelectorAll("script")).toHaveLength(1);
    expect(page.querySelector("a")?.getAttribute("href")).toBe(
      "https://x.example/%22%3E%3Cscript%3Ealert(1)%3C/script%3E",
    );
  });

  it("keeps the app origin from closing its script", () => {
    const html = interstitialHtml("blocked", { ...MEMBER, appOrigin: "</script><b>x" }, NONCE);
    expect(html).not.toContain("</script><b>");
  });

  it("escapes HTML", () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
    );
  });
});

describe("the page's message to the parent", () => {
  it.each([
    [false, "left-site", "left-site"],
    [false, "session-expired", "session-expired"],
    [true, "left-site", "unavailable"],
    [true, "too-large", "unavailable"],
    [true, "blocked", "unavailable"],
    [true, "timeout", "unavailable"],
    [true, "session-expired", "retry"],
  ] as const)("guest %s, %s → %s", (guest, kind, reason) => {
    expect(proxyErrorReason(kind, guest)).toBe(reason);
  });

  /** The page as the viewer's direct child: its parent is the top window. */
  function framedBy(parent: { postMessage: (...args: unknown[]) => void }) {
    vi.spyOn(window, "parent", "get").mockReturnValue(parent as unknown as Window);
    vi.spyOn(window, "top", "get").mockReturnValue(parent as unknown as Window);
  }

  it("posts proxy-error to the app origin only, and focuses Go back", () => {
    const parent = { postMessage: vi.fn() };
    framedBy(parent);
    const page = load(interstitialHtml("timeout", { ...MEMBER, guest: true }, NONCE), true);
    expect(parent.postMessage).toHaveBeenCalledExactlyOnceWith(
      { type: "proxy-error", reason: "unavailable" },
      APP,
    );
    expect(page.activeElement?.id).toBe("back");
  });

  it("leaves focus in the app when the frame doesn't have it", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const page = load(interstitialHtml("blocked", MEMBER, NONCE), true);
    expect(page.activeElement?.id).not.toBe("back");
  });

  it("still wires Go back when the post fails", () => {
    const parent = {
      postMessage: vi.fn(() => {
        throw new Error("detached");
      }),
    };
    framedBy(parent);
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const page = load(interstitialHtml("too-large", MEMBER, NONCE), true);
    (page.getElementById("back") as HTMLButtonElement).click();
    expect(back).toHaveBeenCalledOnce();
  });

  it("in the viewer's frame, hands Go back and the new tab to the viewer", () => {
    const parent = { postMessage: vi.fn() };
    framedBy(parent);
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const destination = "https://idp.example/login?next=1";
    const page = load(interstitialHtml("left-site", { ...MEMBER, destination }, NONCE), true);
    (page.getElementById("back") as HTMLButtonElement).click();
    const link = page.getElementById("out") as HTMLAnchorElement;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(back).not.toHaveBeenCalled();
    expect(parent.postMessage.mock.calls).toEqual([
      [{ type: "proxy-error", reason: "left-site" }, APP],
      [{ type: "go-back" }, APP],
      [{ type: "open", url: destination }, APP],
    ]);
  });

  it("works as plain controls when framed deeper than the viewer's frame", () => {
    const parent = { postMessage: vi.fn() };
    vi.spyOn(window, "parent", "get").mockReturnValue(parent as unknown as Window);
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const destination = "https://idp.example/";
    const page = load(interstitialHtml("left-site", { ...MEMBER, destination }, NONCE), true);
    (page.getElementById("back") as HTMLButtonElement).click();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    page.getElementById("out")?.addEventListener("click", (event) => event.preventDefault());
    page.getElementById("out")?.dispatchEvent(click);
    expect(back).toHaveBeenCalledOnce();
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it("posts nothing when it isn't framed", () => {
    const post = vi.spyOn(window, "postMessage");
    load(interstitialHtml("blocked", MEMBER, NONCE), true);
    expect(post).not.toHaveBeenCalled();
  });
});

describe("interstitialResponse", () => {
  it("sends the page with a nonce-only CSP and the ticket-host headers", async () => {
    const response = interstitialResponse("blocked", MEMBER);
    expect(response.status).toBe(403);
    const csp = response.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1] ?? "";
    expect(nonce).not.toBe("");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(`frame-ancestors 'self' ${APP}`);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await response.text();
    expect(html).toContain(`<style nonce="${nonce}">`);
    expect(html).toContain(`<script nonce="${nonce}">`);
  });

  it("uses a fresh nonce each time", () => {
    const csp = () =>
      interstitialResponse("timeout", MEMBER).headers.get("content-security-policy");
    expect(csp()).not.toBe(csp());
  });

  it("refuses an app origin that isn't one", () => {
    expect(() => interstitialResponse("blocked", { ...MEMBER, appOrigin: "*" })).toThrow();
  });
});

describe("look and motion", () => {
  it("copies lib/motion's tokens (D42)", () => {
    expect(INTERSTITIAL_MOTION).toEqual({
      microSeconds: duration.micro,
      componentSeconds: duration.component,
      loopSeconds: duration.loop,
      easeOut: ease.out,
      easeBreathe: ease.breathe,
      risePx: rise,
    });
  });

  it("turns motion off for reduced motion and keeps 44 px targets", () => {
    const html = interstitialHtml(
      "left-site",
      { ...MEMBER, destination: "https://x.example/" },
      NONCE,
    );
    expect(html).toMatch(
      /@media \(prefers-reduced-motion:reduce\)\{[^}]*animation:none!important;transition:none!important\}\.button\{transform:none!important\}\}/,
    );
    expect(html).toContain("min-height:44px;min-width:44px");
    // Hover lifts only where there's a pointer, so a tap doesn't leave a button stuck scaled.
    expect(html).toMatch(/@media \(hover:hover\)\{\.button:not\(:disabled\):hover\{transform:/);
    // A page taller than a small frame scrolls from its top instead of clipping it.
    expect(html).toContain("min-height:100%");
    expect(html).not.toMatch(/html,body\{height:100%/);
  });

  it.each(["light", "dark"] as const)("meets AA contrast in %s", (scheme) => {
    const palette = INTERSTITIAL_PALETTE[scheme];
    // Text: title, body and labels sit on the card.
    expect(contrast(palette.ink, palette.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.muted, palette.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.onBrand, palette.brand)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.onBrand, palette.brandHover)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.brandText, palette.brandSoft)).toBeGreaterThanOrEqual(4.5);
    // Non-text (1.4.11): the secondary button's edge, at rest and hovered, and the focus ring.
    expect(contrast(palette.fieldLine, palette.card)).toBeGreaterThanOrEqual(3);
    expect(contrast(palette.brandText, palette.card)).toBeGreaterThanOrEqual(3);
    expect(contrast(palette.focus, palette.card)).toBeGreaterThanOrEqual(3);
  });
});
