import type { Page } from "@playwright/test";
import type { Breakpoint } from "../lib/store/breakpoints";
import { asApp } from "./as-app";
import { LIVE_STUB_URL } from "./e2e-env";
import {
  clickInFrame,
  expectMarkerOn,
  frameOnScreen,
  liveFrame,
  marker,
  mintApart,
  openShadowRoots,
  placeOn,
  postFromComposer,
  scrollFrameTo,
  siteShown,
} from "./live-fixtures";
import { settleWrites } from "./settle-writes";
import { mockCapture, shareWorkspaceProject, showComments } from "./squint-fixtures";
import { expect, test } from "./test";
import { e2eWorkspaceId, setLiveWebsites } from "./workspace-db";

/**
 * Members seeing live-site comments as pins on the live site (M5 PR 4b-1). The overlay draws
 * the pins' markers in the page (D14's fallback); the viewer keeps the popover, the edge
 * markers, the chips and the list. The stub's /pins page (`e2e/live-site-stub.mjs`) is taller
 * than the frame, and `window.stubPins` hides, covers, removes and restores its button;
 * /pins/fade, /pins/slide, /pins/products and /pins/menu have what can't be seen but isn't always hidden.
 * Comments are seeded through the API. Desktop Chromium.
 */

const PROJECT = "Live pins";
/** The frame's width at Desktop, in CSS px. */
const DESKTOP_WIDTH = 1440;
/** A marker on screen, in px (S6, Browse). */
const MARKER_PX = 32;

interface Seed {
  id: string;
  body: string;
  selector: string;
  route?: string;
  breakpoint?: Breakpoint;
  label?: string;
}

/**
 * Where every seeded pin sits in its element, in %: inside it, as a click would be, so the
 * overlay's covered check (the element at that spot) finds the element itself.
 */
const SPOT = { xPct: 10, yPct: 50 };

/** Opens a live-on project on the stub's `path`, with `seeds` placed on the live site. */
async function openWithPins(page: Page, seeds: readonly Seed[], path = "/pins") {
  await mockCapture(page);
  await mintApart(page);
  await openShadowRoots(page);
  await setLiveWebsites(true);
  const { projectId } = await shareWorkspaceProject(
    page,
    PROJECT,
    undefined,
    `${LIVE_STUB_URL}${path}`,
  );
  const api = `/api/w/${await e2eWorkspaceId()}/projects/${projectId}/comments`;
  for (const seed of seeds) {
    const live = {
      route: seed.route ?? "/pins",
      anchor: {
        selector: seed.selector,
        ...SPOT,
        viewportXPct: 10,
        viewportYPct: 30,
        label: seed.label,
      },
      viewport: { width: DESKTOP_WIDTH, height: 900 },
      breakpoint: seed.breakpoint ?? "desktop",
    };
    const posted = await asApp(page.request).post(api, {
      data: { id: seed.id, x: 10, y: 30, body: seed.body, author: "Olga Owner", live },
    });
    expect(posted.status()).toBe(201);
  }
  await page.goto(`/p/${projectId}`);
  await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-surface", "live");
  await showComments(page);
}

function card(page: Page, body: string) {
  return page.getByTestId("comment-card").filter({ hasText: body });
}

/** One of the stub's toggles for its button (`window.stubPins`), run in the frame. */
async function stubPins(page: Page, action: "hide" | "cover" | "remove" | "restore") {
  await liveFrame(page)
    .locator("html")
    .evaluate((_root, name) => {
      (window as unknown as { stubPins: Record<string, () => void> }).stubPins[name]?.();
    }, action);
}

/** Where a pin's spot (`SPOT`) in `selector` is in the frame's viewport. */
function spot(page: Page, selector: string) {
  return liveFrame(page)
    .locator(selector)
    .evaluate((element, at) => {
      const box = element.getBoundingClientRect();
      return {
        x: box.left + (box.width * at.xPct) / 100,
        y: box.top + (box.height * at.yPct) / 100,
      };
    }, SPOT);
}

/** A marker's tip, its bottom-left corner, in the frame's viewport; and its width there. */
function tip(page: Page, id: string) {
  return marker(page, id).evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.left, y: box.bottom, width: box.width };
  });
}

async function expectTipAt(page: Page, id: string, selector: string) {
  await expect
    .poll(async () => {
      const [at, want] = await Promise.all([tip(page, id), spot(page, selector)]);
      return Math.max(Math.abs(at.x - want.x), Math.abs(at.y - want.y));
    })
    .toBeLessThan(1);
}

/**
 * Clicks a marker where it is on screen. The browser hit-tests the scaled frame itself;
 * Playwright's own click aims without the frame's scale (live-browse.spec.ts).
 */
async function clickMarker(page: Page, id: string) {
  const [frame, box] = await Promise.all([
    frameOnScreen(page),
    marker(page, id).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }),
  ]);
  await page.mouse.click(frame.x + box.x * frame.scale, frame.y + box.y * frame.scale);
}

test.describe("live pins", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop Chromium: the phone's live stage has its own.");

  test("a marker sits on its element at 32 px on screen, and the page's scroll carries it", async ({
    page,
  }) => {
    await openWithPins(page, [
      { id: "c-target", body: "Make the trial button bigger.", selector: "#target" },
    ]);
    const target = marker(page, "c-target");
    await expect(target).toBeVisible();
    await expect(target).toHaveAccessibleName("Comment 1");
    await expect(target).toHaveText("1");
    await expectTipAt(page, "c-target", "#target");
    const [{ width }, { scale }] = await Promise.all([tip(page, "c-target"), frameOnScreen(page)]);
    expect(Math.abs(width * scale - MARKER_PX)).toBeLessThan(0.5);
    // Nothing of the pin is drawn by the viewer itself any more.
    await expect(page.getByTestId("live-pins").getByTestId("pin")).toHaveCount(0);

    await scrollFrameTo(page, 120);
    await expectTipAt(page, "c-target", "#target");
    await scrollFrameTo(page, 0);
    await expectTipAt(page, "c-target", "#target");
  });

  test("a marker opens its popover by pointer or keyboard, and Escape hands focus back", async ({
    page,
  }) => {
    await openWithPins(page, [
      { id: "c-target", body: "Make the trial button bigger.", selector: "#target" },
    ]);
    const popover = page.getByTestId("pin-popover");
    await expect(marker(page, "c-target")).toBeVisible();
    await clickMarker(page, "c-target");
    await expect(popover).toBeVisible();
    await expect(popover).toContainText("Make the trial button bigger.");
    await expect(marker(page, "c-target")).toHaveAttribute("aria-expanded", "true");
    await expect(marker(page, "c-target")).toHaveClass(/\bs\b/);
    // The same marker again closes it.
    await clickMarker(page, "c-target");
    await expect(popover).toBeHidden();

    await marker(page, "c-target").focus();
    await page.keyboard.press("Enter");
    await expect(popover).toBeVisible();
    await expect(popover).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    await expect(marker(page, "c-target")).toBeFocused();
  });

  test("the viewer opens only the pins it sent, whatever the page posts", async ({ page }) => {
    await openWithPins(page, [
      { id: "c-target", body: "Make the trial button bigger.", selector: "#target" },
    ]);
    await expect(marker(page, "c-target")).toBeVisible();
    await liveFrame(page)
      .locator("html")
      .evaluate(() => {
        window.parent.postMessage({ type: "pin-select", id: "not-sent" }, "*");
      });
    await page.waitForTimeout(300);
    await expect(page.getByTestId("pin-popover")).toHaveCount(0);
  });

  test("the popover closes when its pin scrolls out of view", async ({ page }) => {
    await openWithPins(page, [
      { id: "c-target", body: "Make the trial button bigger.", selector: "#target" },
    ]);
    await expect(marker(page, "c-target")).toBeVisible();
    await clickMarker(page, "c-target");
    const popover = page.getByTestId("pin-popover");
    await expect(popover).toBeVisible();
    await scrollFrameTo(page, 900);
    await expect(popover).toBeHidden();
    await expect(page.getByTestId("live-edge-above")).toHaveAttribute("data-count", "1");
  });

  test("focus inside a popover that closes itself goes to the StageBar", async ({ page }) => {
    await openWithPins(page, [
      { id: "c-target", body: "Make the trial button bigger.", selector: "#target" },
    ]);
    const popover = page.getByTestId("pin-popover");
    await expect(marker(page, "c-target")).toBeVisible();
    await marker(page, "c-target").focus();
    await page.keyboard.press("Enter");
    await expect(popover).toBeFocused();
    // Scrolled out from under it: its marker is past the top, so focus doesn't go there.
    await scrollFrameTo(page, 900);
    await expect(popover).toBeHidden();
    await expect(page.getByTestId("stage-bar").locator(":focus")).toHaveCount(1);

    await scrollFrameTo(page, 0);
    await expect(marker(page, "c-target")).toBeInViewport();
    await marker(page, "c-target").focus();
    await page.keyboard.press("Enter");
    await expect(popover).toBeFocused();
    // Hide pins: no marker shows, so focus goes to the StageBar.
    await page.keyboard.press("h");
    await expect(popover).toBeHidden();
    await expect(page.getByTestId("stage-bar").locator(":focus")).toHaveCount(1);
  });

  test("Hide pins clears the site, and H brings them back", async ({ page }) => {
    await openWithPins(page, [
      { id: "c-target", body: "Make the trial button bigger.", selector: "#target" },
    ]);
    const target = marker(page, "c-target");
    await expect(target).toBeVisible();
    await page.getByTestId("hide-pins").click();
    await expect(target).toBeHidden();
    await expect(page.getByTestId("pins-status")).toHaveText("Pins hidden");
    await expect(page.getByTestId("hide-pins")).toHaveAccessibleName("Show pins");
    await page.keyboard.press("h");
    await expect(target).toBeVisible();
    await expect(page.getByTestId("pins-status")).toHaveText("Pins shown");
  });

  test("a marker follows its element hidden, covered, gone and back", async ({ page }) => {
    await openWithPins(page, [
      {
        id: "c-target",
        body: "Make the trial button bigger.",
        selector: "#target",
        label: "Start free trial",
      },
    ]);
    const comment = card(page, "Make the trial button bigger.");
    const chip = comment.getByTestId("placement-chip");
    const target = marker(page, "c-target");
    await expect(target).toBeVisible();
    await expect(chip).toHaveCount(0);

    await stubPins(page, "hide");
    await expect(target).toBeHidden();
    await expect(chip).toHaveAttribute("data-placement", "hidden");
    await expect(chip).toHaveText("Element hidden");

    await stubPins(page, "cover");
    await expect(target).toBeVisible();
    await expect(target).toHaveAttribute("data-look", "covered");
    await expect(target).toHaveAccessibleName(/, covered$/);
    await expect(chip).toHaveCount(0);

    await stubPins(page, "remove");
    await expect(target).toBeHidden();
    await expect(chip).toHaveAttribute("data-placement", "not-found");
    await expect(chip).toHaveText("Element not found");
    // Selected, it shows a dashed ghost where it was placed, and its popover says why.
    await comment.locator("[data-card-select]").click();
    await expect(target).toBeVisible();
    await expect(target).toHaveAttribute("data-look", "ghost");
    await expect(target).toHaveAccessibleName(/, element not found$/);
    await clickMarker(page, "c-target");
    await expect(page.getByTestId("missing-note")).toContainText("Start free trial");

    await stubPins(page, "restore");
    await expect(target).toHaveAttribute("data-look", "");
    await expect(chip).toHaveCount(0);
    await expectTipAt(page, "c-target", "#target");
  });

  test("a card from another page takes the site there, and the markers change with it", async ({
    page,
  }) => {
    await openWithPins(page, [
      { id: "c-target", body: "Make the trial button bigger.", selector: "#target" },
      { id: "c-second", body: "Retitle the second page.", selector: "#second", route: "/pins/two" },
    ]);
    await expect(marker(page, "c-target")).toBeVisible();
    await expect(marker(page, "c-second")).toHaveCount(0);
    const other = card(page, "Retitle the second page.");
    await expect(other.getByTestId("placement-chip")).toHaveAttribute("data-placement", "route");
    await expect(other.getByTestId("placement-chip")).toHaveText("On /pins/two");

    await other.locator("[data-card-select]").click();
    await expect(page.getByTestId("live-route-text")).toHaveText("/pins/two");
    await expect(liveFrame(page).locator("#second")).toBeVisible();
    await expect(marker(page, "c-second")).toBeVisible();
    await expect(marker(page, "c-target")).toHaveCount(0);
    await expect(page.getByTestId("live-route-status")).toHaveText("Now on /pins/two");
    await expect(other.getByTestId("placement-chip")).toHaveCount(0);
    await expectTipAt(page, "c-second", "#second");

    await page.getByTestId("live-back").click();
    await expect(page.getByTestId("live-route-text")).toHaveText("/pins");
    await expect(marker(page, "c-target")).toBeVisible();
    await expect(marker(page, "c-second")).toHaveCount(0);
  });

  test("an edge marker counts the pins below, and reveals the nearest", async ({ page }) => {
    await openWithPins(page, [
      { id: "c-target", body: "Make the trial button bigger.", selector: "#target" },
      { id: "c-far", body: "Tidy the far line.", selector: "#far" },
    ]);
    await expect(marker(page, "c-target")).toBeVisible();
    await expect(marker(page, "c-far")).not.toBeInViewport();
    const below = page.getByTestId("live-edge-below");
    await expect(below).toHaveAttribute("data-count", "1");
    await expect(below).toHaveAccessibleName("Show 1 comment below");
    await expect(page.getByTestId("live-edge-above")).toHaveCount(0);

    await below.click();
    await expect(marker(page, "c-far")).toBeInViewport();
    await expectTipAt(page, "c-far", "#far");
    await expect(page.getByTestId("live-edge-below")).toHaveCount(0);
    await expect(page.getByTestId("live-edge-above")).toHaveAttribute("data-count", "1");
  });

  test("an edge marker pressed from the keyboard hands focus to the marker it reveals", async ({
    page,
  }) => {
    await openWithPins(page, [
      { id: "c-target", body: "Make the trial button bigger.", selector: "#target" },
      { id: "c-far", body: "Tidy the far line.", selector: "#far" },
    ]);
    const below = page.getByTestId("live-edge-below");
    await expect(below).toHaveAttribute("data-count", "1");
    await below.focus();
    await page.keyboard.press("Enter");
    await expect(marker(page, "c-far")).toBeInViewport();
    await expect(marker(page, "c-far")).toBeFocused();
    await expect(below).toHaveCount(0);
  });

  test("each breakpoint shows the comments placed at it", async ({ page }) => {
    await openWithPins(page, [
      { id: "c-target", body: "Make the trial button bigger.", selector: "#target" },
      {
        id: "c-tablet",
        body: "Tablet only line.",
        selector: "#tablet-only",
        breakpoint: "tablet",
      },
    ]);
    await expect(marker(page, "c-target")).toBeVisible();
    await expect(marker(page, "c-tablet")).toHaveCount(0);
    await expect(card(page, "Tablet only line.")).toHaveCount(0);

    await page.getByTestId("breakpoint-tablet").click();
    await expect(marker(page, "c-tablet")).toBeVisible();
    await expect(marker(page, "c-target")).toHaveCount(0);
    await expect(card(page, "Tablet only line.")).toBeVisible();
    await expect(card(page, "Make the trial button bigger.")).toHaveCount(0);
    await expectTipAt(page, "c-tablet", "#tablet-only");
  });
});

/** Notes from now on, across reloads, whether any card ever says "Element hidden". */
async function watchForHidden(page: Page) {
  await page.addInitScript(() => {
    const note = () => {
      if (!document.querySelector('[data-placement="hidden"]')) return;
      (window as unknown as { saidHidden: boolean }).saidHidden = true;
    };
    new MutationObserver(note).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
    });
  });
}

function saidHidden(page: Page) {
  return page.evaluate(() => Boolean((window as unknown as { saidHidden?: boolean }).saidHidden));
}

test.describe("live pins on what can't be seen", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop's list and stage side by side.");

  for (const jump of ["card", "edge arrow"] as const) {
    test(`at Mobile, text that fades in on scroll counts as below, and its ${jump} lands on its pin`, async ({
      page,
    }) => {
      await watchForHidden(page);
      await openWithPins(
        page,
        [
          {
            id: "c-fade",
            body: "Shorten this line.",
            selector: "#fade",
            route: "/pins/fade",
            breakpoint: "mobile",
          },
        ],
        "/pins/fade",
      );
      await page.getByTestId("breakpoint-mobile").click();
      const comment = card(page, "Shorten this line.");
      const below = page.getByTestId("live-edge-below");
      await expect(below).toHaveAttribute("data-count", "1");
      await expect(liveFrame(page).locator("#fade")).toHaveCSS("opacity", "0");
      await expect(comment.getByTestId("placement-chip")).toHaveCount(0);

      if (jump === "card") await comment.locator("[data-card-select]").click();
      else await below.click();
      await expect(marker(page, "c-fade")).toBeInViewport();
      await expect(liveFrame(page).locator("#fade")).toHaveCSS("opacity", "1");
      await expectTipAt(page, "c-fade", "#fade");
      await expect(marker(page, "c-fade")).toHaveAttribute("data-look", "");
      await expect(below).toHaveCount(0);
      expect(await saidHidden(page)).toBe(false);
    });
  }

  test("at Mobile, text that also slides in from the side counts as below, and ends on its pin", async ({
    page,
  }) => {
    await watchForHidden(page);
    await openWithPins(
      page,
      [
        {
          id: "c-slide",
          body: "Shorten this line.",
          selector: "#fade",
          route: "/pins/slide",
          breakpoint: "mobile",
        },
      ],
      "/pins/slide",
    );
    await page.getByTestId("breakpoint-mobile").click();
    const below = page.getByTestId("live-edge-below");
    await expect(below).toHaveAttribute("data-count", "1");
    // Its spot starts off to the side, as well as below.
    expect((await spot(page, "#fade")).x).toBeLessThan(0);
    expect(await saidHidden(page)).toBe(false);

    await below.click();
    await expect(liveFrame(page).locator("#fade")).toHaveCSS("opacity", "1");
    await expect(marker(page, "c-slide")).toBeInViewport();
    await expectTipAt(page, "c-slide", "#fade");
    await expect(marker(page, "c-slide")).toHaveAttribute("data-look", "");
    await expect(card(page, "Shorten this line.").getByTestId("placement-chip")).toHaveCount(0);
  });

  test("a pin on a photo under a transparent link shows once posted, and after a reload", async ({
    page,
  }) => {
    await watchForHidden(page);
    await openWithPins(page, [], "/pins/products");
    await siteShown(page);
    await page.getByTestId("mode-comment").click();
    await placeOn(page, "#light");
    const comment = await postFromComposer(page, "Brighter photo, please.");
    expect(comment.live.anchor.selector).toContain("light-link");
    await expectMarkerOn(page, comment.id, "#light");
    await expect(marker(page, comment.id)).toHaveAttribute("data-look", "");

    await settleWrites(page);
    await page.reload();
    await siteShown(page);
    await expectMarkerOn(page, comment.id, "#light");
    await expect(card(page, "Brighter photo").getByTestId("placement-chip")).toHaveCount(0);
    expect(await saidHidden(page)).toBe(false);
  });

  test("a pin in a closed menu says its element is hidden, and shows once the menu opens", async ({
    page,
  }) => {
    const seeds = ["clear", "none", "panel"].map((menu) => ({
      id: `c-${menu}`,
      body: `Rename the ${menu} link.`,
      selector: `#${menu}-item`,
      route: "/pins/menu",
    }));
    await openWithPins(page, seeds, "/pins/menu");
    for (const { id, body } of seeds) {
      await expect(card(page, body).getByTestId("placement-chip")).toHaveText("Element hidden");
      await expect(marker(page, id)).toBeHidden();
    }
    await clickInFrame(page, "#toggle");
    for (const { id, body, selector } of seeds) {
      await expectMarkerOn(page, id, selector);
      await expect(card(page, body).getByTestId("placement-chip")).toHaveCount(0);
    }
  });
});

/** A sample of where something was, at a frame's time on the shared clock. */
interface Sample {
  t: number;
  y: number;
}

/** Where the site's samples put the spot at `t`, between the two nearest frames. */
function siteAt(site: readonly Sample[], t: number): number | null {
  const after = site.findIndex((sample) => sample.t >= t);
  if (after <= 0) return null;
  const a = site[after - 1] as Sample;
  const b = site[after] as Sample;
  return a.y + ((b.y - a.y) * (t - a.t)) / (b.t - a.t || 1);
}

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

function summary(offsets: readonly number[]) {
  return `p50 ${percentile(offsets, 50).toFixed(1)} px, p95 ${percentile(offsets, 95).toFixed(1)} px, max ${Math.max(...offsets).toFixed(1)} px over ${offsets.length} samples`;
}

/**
 * Scrolls the site `step` CSS px a frame, `frames` times, noting where the pin's spot is in
 * each; and, after each frame's updates, where the marker's tip is. Both in the frame's
 * viewport, stamped on the shared clock.
 */
function driveScroll(page: Page, id: string, selector: string, step: number, frames: number) {
  return liveFrame(page)
    .locator("html")
    .evaluate(
      (_root, { id, selector, step, frames, at }) => {
        const element = document.querySelector(selector);
        const host = document.querySelector("squint-live-pins");
        const pin = host?.shadowRoot?.querySelector(`[data-pin-id="${id}"]`) ?? null;
        const site: Sample[] = [];
        const marks: Sample[] = [];
        return new Promise<{ site: Sample[]; marks: Sample[] }>((resolve) => {
          const tick = (stamp: number) => {
            window.scrollBy(0, step);
            const box = element?.getBoundingClientRect();
            const t = performance.timeOrigin + stamp;
            site.push({ t, y: box ? box.top + (box.height * at.yPct) / 100 : 0 });
            setTimeout(() => {
              if (pin) marks.push({ t, y: pin.getBoundingClientRect().bottom });
              if (site.length < frames) requestAnimationFrame(tick);
              else resolve({ site, marks });
            });
          };
          requestAnimationFrame(tick);
        });
      },
      { id, selector, step, frames, at: SPOT },
    );
}

/**
 * Samples, after each frame's updates, the point on screen the popover is placed beside: its
 * pin as the viewer last heard of it. Its own edges move as it flips side or its room changes.
 */
function samplePopover(page: Page, ms: number): Promise<Sample[]> {
  return page.evaluate((duration) => {
    const samples: Sample[] = [];
    const end = performance.now() + duration;
    return new Promise<Sample[]>((resolve) => {
      const tick = (stamp: number) => {
        setTimeout(() => {
          const popover = document.querySelector<HTMLElement>('[data-testid="pin-popover"]');
          const box = popover?.offsetParent?.getBoundingClientRect();
          if (popover && box) {
            samples.push({
              t: performance.timeOrigin + stamp,
              y: box.top + (parseFloat(popover.style.top) / 100) * box.height,
            });
          }
          if (performance.now() < end) requestAnimationFrame(tick);
          else resolve(samples);
        });
      };
      requestAnimationFrame(tick);
    });
  }, ms);
}

/**
 * The lag gate (D14): how far, in screen px, a pin trails its element while the site scrolls
 * fast. The site scrolls itself a set step every frame (40 px is a trackpad flick of about
 * 2,400 px/s), noting where the pin's spot is; the marker's tip is noted after each frame's
 * updates; each marker sample is compared with the spot's place at that moment. The marker is
 * in the page, so the same scroll moves both. The popover, which the viewer moves on each
 * full report, is measured the same way: the point it's placed beside, against the spot.
 * Three passes at each speed. The numbers go in the test's annotations (`live-pin-lag`); the
 * gate isn't asserted, as frame timing on a loaded test machine says little about a person's
 * browser.
 */
test("lag: a marker keeps up with a fast scroll, and the popover follows", async ({
  page,
  isMobile,
  browserName,
}) => {
  test.skip(isMobile || browserName !== "chromium", "Measured on desktop Chromium.");
  await openWithPins(page, [{ id: "c-track", body: "Track this line.", selector: "#track" }]);
  const { start, height } = await liveFrame(page)
    .locator("#track")
    .evaluate((element) => {
      const top = element.getBoundingClientRect().top + window.scrollY;
      return { start: Math.round(top - window.innerHeight * 0.9), height: window.innerHeight };
    });
  const note = (description: string) =>
    test.info().annotations.push({ type: "live-pin-lag", description });

  for (const step of [8, 16, 40]) {
    const frames = Math.floor((height * 0.8) / step);
    const offsets: number[] = [];
    let scale = 0;
    for (let pass = 0; pass < 3; pass += 1) {
      await scrollFrameTo(page, start);
      await expectTipAt(page, "c-track", "#track");
      scale = (await frameOnScreen(page)).scale;
      const { site, marks } = await driveScroll(page, "c-track", "#track", step, frames);
      for (const sample of marks) {
        const y = siteAt(site, sample.t);
        if (y !== null) offsets.push(Math.abs(sample.y - y) * scale);
      }
    }
    expect(offsets.length).toBeGreaterThan(frames);
    note(`marker, step ${step} CSS px/frame at scale ${scale.toFixed(3)}: ${summary(offsets)}`);
  }

  // The popover, opened on the pin in the middle of the view, over a scroll that keeps it there.
  for (const step of [16, 40]) {
    const frames = Math.floor((height * 0.3) / step);
    const offsets: number[] = [];
    let scale = 0;
    for (let pass = 0; pass < 3; pass += 1) {
      await scrollFrameTo(page, start + Math.round(height * 0.25));
      await expectTipAt(page, "c-track", "#track");
      await clickMarker(page, "c-track");
      const popover = page.getByTestId("pin-popover");
      await expect(popover).toBeVisible();
      const frame = await frameOnScreen(page);
      scale = frame.scale;
      const [samples, { site }] = await Promise.all([
        samplePopover(page, frames * 17 + 400),
        driveScroll(page, "c-track", "#track", step, frames),
      ]);
      for (const sample of samples) {
        const y = siteAt(site, sample.t);
        if (y !== null) offsets.push(Math.abs(sample.y - (frame.y + y * frame.scale)));
      }
      await page.keyboard.press("Escape");
      await expect(popover).toBeHidden();
    }
    expect(offsets.length).toBeGreaterThan(frames);
    note(`popover, step ${step} CSS px/frame at scale ${scale.toFixed(3)}: ${summary(offsets)}`);
  }
});
