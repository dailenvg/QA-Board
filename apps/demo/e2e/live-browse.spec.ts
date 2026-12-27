import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { LIVE_STUB_URL } from "./e2e-env";
import { clickAfterResize, LANDED_MS } from "./live-fixtures";
import { mockCapture, mockFrameCheck, shareWorkspaceProject } from "./squint-fixtures";
import { expect, test } from "./test";
import { settleWrites } from "./settle-writes";
import { setLiveWebsites } from "./workspace-db";

/**
 * Members browsing the live site (M5 PR 4a): the stub (`e2e/live-site-stub.mjs`) through the
 * live proxy, in the viewer's own frame, with the StageBar above it. Desktop Chromium, apart
 * from the phone's StageBar.
 */

const PROJECT = "Live stub";
const SANDBOX = "allow-scripts allow-same-origin allow-forms allow-modals allow-downloads";

/** Opens a live-on website project showing the stub at `path`, with a snapshot to fall back on. */
async function openLive(page: Page, path = "/app") {
  await mockCapture(page);
  await setLiveWebsites(true);
  const { projectId } = await shareWorkspaceProject(
    page,
    PROJECT,
    undefined,
    `${LIVE_STUB_URL}${path}`,
  );
  await page.goto(`/p/${projectId}`);
  await expect(page.getByTestId("stage-bar")).toBeVisible();
}

function liveFrame(page: Page) {
  return page.frameLocator('[data-testid="live-frame"]');
}

/**
 * Tablet's 768 px fits the desktop stage unscaled. Playwright aims its clicks without the
 * frame's scale, so tests that click inside the site switch to it first (the browser itself
 * hit-tests a scaled frame correctly). It's the same frame, so nothing reloads. A click just
 * after goes through `clickAfterResize`.
 */
async function unscaled(page: Page) {
  await page.getByTestId("breakpoint-tablet").click();
  await expect(page.getByTestId("live-stage")).toHaveAttribute("data-scale", "1.000");
}

/** Waits for the StageBar's entrance to finish, so axe reads its colors at full opacity. */
async function settledBar(page: Page) {
  await expect
    .poll(() =>
      page.getByTestId("stage-bar").evaluate((element) => getComputedStyle(element).opacity),
    )
    .toBe("1");
}

/**
 * Whether the site has the keyboard. The iframe being the viewer's focused element doesn't say
 * so: a click that misses the site just after a resize (`clickAfterResize`) focuses the iframe
 * alone, and keys stay with the viewer.
 */
function siteHasFocus(page: Page) {
  return liveFrame(page)
    .locator("html")
    .evaluate(() => document.hasFocus());
}

function routeText(page: Page) {
  return page.getByTestId("live-route-text");
}

/** Collects what React reports when the server's render and hydration disagree (#418 and kin). */
function hydrationErrors(page: Page) {
  const errors: string[] = [];
  const keep = (text: string) => {
    if (/hydrat|#418|#423|#425/i.test(text)) errors.push(text);
  };
  page.on("console", (message) => {
    if (message.type() === "error") keep(message.text());
  });
  page.on("pageerror", (error) => keep(error.message));
  return errors;
}

test.describe("on a desktop", () => {
  test.skip(({ isMobile }) => isMobile, "The phone's StageBar has its own test.");

  test("the live site renders at the breakpoint's width, scaled to fit, sandboxed", async ({
    page,
  }) => {
    const errors = hydrationErrors(page);
    await openLive(page);
    const frame = page.getByTestId("live-frame");
    await expect(liveFrame(page).getByRole("heading", { name: "App /app" })).toBeVisible();
    expect(errors).toEqual([]);
    await expect(page.getByTestId("live-skeleton")).toBeHidden();
    await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-surface", "live");
    await expect(frame).toHaveAttribute("sandbox", SANDBOX);
    expect(await frame.getAttribute("sandbox")).not.toContain("allow-popups");
    await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(frame).toHaveAttribute("title", `Live preview of ${PROJECT}`);
    expect(await frame.evaluate((element) => element.style.width)).toBe("1440px");
    const scale = Number(await page.getByTestId("live-stage").getAttribute("data-scale"));
    expect(scale).toBeGreaterThan(0);
    expect(scale).toBeLessThan(1);
    // The site's own list arrived through the proxy.
    await expect(liveFrame(page).locator("#items")).toHaveText("1, 2, 3");
    await expect(page.getByTestId("surface-live")).toHaveAttribute("aria-checked", "true");
    await expect(routeText(page)).toHaveText("/app");
    await expect(page.getByRole("button", { name: "Current page: /app" })).toBeVisible();
  });

  test("a client-side route shows in the address bar, and Back and Forward step through", async ({
    page,
  }) => {
    await openLive(page);
    await unscaled(page);
    await clickAfterResize(
      () => liveFrame(page).getByRole("link", { name: "Pricing" }).click(),
      () => expect(routeText(page)).toHaveText("/app/pricing", { timeout: LANDED_MS }),
    );
    await expect(liveFrame(page).getByRole("heading", { name: "App /app/pricing" })).toBeVisible();

    await page.getByTestId("live-back").click();
    await expect(routeText(page)).toHaveText("/app");
    await expect(liveFrame(page).getByRole("heading", { name: "App /app" })).toBeVisible();
    await expect(page.getByTestId("live-back")).toHaveAttribute("aria-disabled", "true");

    await page.getByTestId("live-forward").click();
    await expect(routeText(page)).toHaveText("/app/pricing");
    await expect(page.getByTestId("live-forward")).toHaveAttribute("aria-disabled", "true");
    // The viewer never left its page.
    expect(new URL(page.url()).pathname).toMatch(/^\/p\//);
  });

  test("switching breakpoint resizes the same frame, so the page keeps its state", async ({
    page,
  }) => {
    await openLive(page);
    const field = liveFrame(page).locator("#field");
    await field.fill("kept");
    await page.getByTestId("live-frame").evaluate((element) => {
      (element as HTMLIFrameElement & { marked?: boolean }).marked = true;
    });
    await page.getByTestId("breakpoint-tablet").click();
    const frame = page.getByTestId("live-frame");
    await expect.poll(() => frame.evaluate((element) => element.style.width)).toBe("768px");
    expect(
      await frame.evaluate(
        (element) => (element as HTMLIFrameElement & { marked?: boolean }).marked,
      ),
    ).toBe(true);
    await expect(field).toHaveValue("kept");
  });

  test("Comment mode keeps the live site, with the crosshair layer in place of the frame's Tab stop", async ({
    page,
  }) => {
    await openLive(page);
    await expect(liveFrame(page).getByRole("heading", { name: "App /app" })).toBeVisible();
    await page.getByTestId("mode-comment").click();
    await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-surface", "live");
    await expect(page.getByTestId("surface-live")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("surface-live")).not.toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("live-frame")).toHaveAttribute("tabindex", "-1");
    await expect(page.getByTestId("live-comment-overlay")).toBeFocused();
    await page.getByTestId("mode-browse").click();
    await expect(page.getByTestId("live-comment-overlay")).toHaveCount(0);
    await expect(page.getByTestId("live-frame")).not.toHaveAttribute("tabindex", "-1");
  });

  test("a remembered Snapshot pick and Comment mode reopen as they were, with no hydration error", async ({
    page,
  }) => {
    await openLive(page);
    await expect(liveFrame(page).getByRole("heading", { name: "App /app" })).toBeVisible();
    await page.getByTestId("surface-snapshot").click();
    await page.getByTestId("mode-comment").click();
    const errors = hydrationErrors(page);
    await settleWrites(page);
    await page.reload();
    await expect(page.getByTestId("mode-comment")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-surface", "snapshot");
    await page.getByTestId("mode-browse").click();
    // The Snapshot pick was remembered too.
    await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-surface", "snapshot");
    await expect(page.getByTestId("surface-snapshot")).toHaveAttribute("aria-checked", "true");
    expect(errors).toEqual([]);
  });

  test("a site that's down: the notice row says so, and the snapshot shows", async ({ page }) => {
    await openLive(page, "/down");
    const notice = page.getByTestId("live-notice");
    await expect(notice).toContainText("Couldn't reach the live site.");
    await expect(notice.getByRole("button", { name: "Retry live" })).toBeVisible();
    await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-surface", "snapshot");
    await expect(page.getByTestId("surface-snapshot")).toHaveAttribute("aria-checked", "true");
  });

  test("the skip link leads past the frame, and Escape inside it lands on the StageBar", async ({
    page,
  }) => {
    await openLive(page);
    await expect(liveFrame(page).getByRole("heading", { name: "App /app" })).toBeVisible();
    const skip = page.getByRole("link", { name: "Skip past the live site" });
    await skip.focus();
    await expect(skip).toBeVisible();
    await page.keyboard.press("Enter");
    const landed = await page.evaluate(() => {
      const active = document.activeElement;
      return {
        inStage: Boolean(active?.closest('[data-testid="live-stage"]')),
        frame: active?.tagName === "IFRAME",
        skip: active?.tagName === "A",
      };
    });
    expect(landed).toEqual({ inStage: true, frame: false, skip: false });

    await unscaled(page);
    await clickAfterResize(
      () => liveFrame(page).getByRole("heading", { name: "App /app" }).click(),
      () => expect.poll(() => siteHasFocus(page), { timeout: LANDED_MS }).toBe(true),
    );
    await expect(page.getByTestId("live-frame")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("surface-live")).toBeFocused();
  });

  test("a page that tries to leave the frame or open a popup stays in the viewer", async ({
    page,
    context,
  }) => {
    await context.route("https://example.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Elsewhere</h1>" }),
    );
    const opened: Page[] = [];
    context.on("page", (popup) => opened.push(popup));
    await openLive(page, "/bust");
    const frame = liveFrame(page);
    await expect(frame.getByRole("heading", { name: "Frame buster" })).toBeVisible();
    // The page has asked for its popup; a route posted after it arrives after it too, so once
    // the address bar shows that route, the viewer has handled the ask.
    await expect(frame.locator("html")).toHaveAttribute("data-asked", "open");
    await frame.locator("html").evaluate(() => history.pushState(null, "", "/bust/handled"));
    await expect(routeText(page)).toHaveText("/bust/handled");
    expect(new URL(page.url()).pathname).toMatch(/^\/p\//);
    // Accepted residual (open-external.ts): a fresh activation, such as the one Chromium grants
    // after a navigation, lets a page open one tab, only ever on an outside address.
    expect(opened.length).toBeLessThanOrEqual(1);
    for (const popup of opened) {
      await expect(popup).toHaveURL("https://example.com/popup");
      expect(new URL(popup.url()).hostname).not.toMatch(/(^|\.)live\.localhost$/);
    }
  });

  test("a link to a new tab opens one tab, on the site's own address", async ({
    page,
    context,
  }) => {
    await context.route("https://example.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Elsewhere</h1>" }),
    );
    const opened: Page[] = [];
    context.on("page", (popup) => opened.push(popup));
    await openLive(page, "/links");
    await expect(liveFrame(page).getByRole("heading", { name: "Links" })).toBeVisible();
    await unscaled(page);
    await clickAfterResize(
      () => liveFrame(page).locator("#tab").click(),
      () => expect.poll(() => opened.length, { timeout: LANDED_MS }).toBe(1),
    );
    await expect(opened[0]!).toHaveURL("https://example.com/tab");
    await expect(page.getByTestId("stage-bar")).toBeVisible();
    // Exactly one tab, on the site's own address: never a ticket host.
    expect(opened.map((popup) => popup.url())).toEqual(["https://example.com/tab"]);
    expect(new URL(page.url()).pathname).toMatch(/^\/p\//);
  });

  test("axe finds nothing on the StageBar and the live stage", async ({ page }) => {
    await openLive(page);
    await expect(liveFrame(page).getByRole("heading", { name: "App /app" })).toBeVisible();
    await settledBar(page);
    const results = await new AxeBuilder({ page })
      .include('[data-testid="stage-bar"]')
      .include('[data-testid="live-stage"]')
      .exclude('[data-testid="live-frame"]')
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test("with live websites off, the site is framed as before, after its frame check", async ({
    page,
  }) => {
    await mockCapture(page);
    await mockFrameCheck(page, {
      verdict: "embeddable",
      finalUrl: `${LIVE_STUB_URL}/app`,
      status: 200,
    });
    const { projectId } = await shareWorkspaceProject(
      page,
      PROJECT,
      undefined,
      `${LIVE_STUB_URL}/app`,
    );
    await page.goto(`/p/${projectId}`);
    await expect(page.getByTitle(`Preview of ${PROJECT}`)).toBeVisible();
    await expect(page.getByTestId("stage-bar")).toHaveCount(0);
    await expect(page.getByTestId("live-frame")).toHaveCount(0);
  });
});

test("on a phone, the StageBar fits its width with 44 px controls", async ({ page, isMobile }) => {
  test.skip(!isMobile, "The phone's StageBar.");
  const errors = hydrationErrors(page);
  await openLive(page);
  await expect(liveFrame(page).getByRole("heading", { name: /^App / })).toBeVisible();
  expect(errors).toEqual([]);
  // Phones start on the Mobile breakpoint, at its real width.
  await expect(page.getByTestId("breakpoint-mobile")).toHaveAttribute("aria-checked", "true");
  const bar = page.getByTestId("stage-bar");
  const viewport = page.viewportSize();
  const box = await bar.boundingBox();
  expect(box && viewport && box.x + box.width).toBeLessThanOrEqual(viewport?.width ?? 0);
  expect(await bar.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(page.getByTestId("live-forward")).toHaveCount(0);
  for (const id of ["live-back", "live-reload", "surface-live", "surface-snapshot"]) {
    const control = await page.getByTestId(id).boundingBox();
    // 44 px, give or take the phone's sub-pixel rounding.
    expect(control?.width).toBeGreaterThanOrEqual(43.9);
    expect(control?.height).toBeGreaterThanOrEqual(43.9);
  }
  const route = await page.getByTestId("live-route").boundingBox();
  expect(route?.width).toBeGreaterThanOrEqual(96);
  await page.getByTestId("live-route").click();
  await expect(page.getByRole("menuitem", { name: "Forward" })).toBeVisible();
  // The note isn't an item, so it's beside the menu in its sheet, and describes it.
  await expect(page.getByTestId("menu-sheet")).toContainText("No comments on any page yet.");
  await expect(page.getByRole("menu")).toHaveAccessibleDescription("No comments on any page yet.");
  await page.keyboard.press("Escape");

  // Landscape: the stage is shorter than 320 px, and the frame never runs past its bottom.
  await page.setViewportSize({ width: 915, height: 412 });
  await expect
    .poll(async () => {
      const stage = await page.getByTestId("live-stage").boundingBox();
      const main = await page.getByTestId("canvas-area").boundingBox();
      if (!stage || !main) return false;
      return stage.height > 0 && stage.y + stage.height <= main.y + main.height + 1;
    })
    .toBe(true);
});
