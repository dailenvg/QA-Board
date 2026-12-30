import type { Browser, Locator, Page } from "@playwright/test";
import type { CommentLive } from "../lib/live/comment-live";
import { asApp } from "./as-app";
import { SIGNED_OUT } from "./auth-fixtures";
import { LIVE_STUB_URL } from "./e2e-env";
import {
  frameOnScreen,
  marker,
  mintApart,
  onScreen,
  liveFrame,
  openShadowRoots,
  posted,
  scrollFrameTo,
  siteShown,
} from "./live-fixtures";
import {
  createUrlProject,
  dropPin,
  hideComments,
  mockCapture,
  mockFrameCheck,
  openFolder,
  pickImages,
  samplePngFiles,
  settled,
  shareImageProject,
  shareWorkspaceProject,
  showComments,
  skipReviewGuide,
} from "./squint-fixtures";
import { expect, test } from "./test";
import { fingers, swipe } from "./touch";
import { e2eWorkspaceId, setLiveWebsites } from "./workspace-db";

/*
 * Reviewing on a phone held sideways, where the design is a strip between the top bar and the
 * comments: a pin's popover and the composer open at the side of the screen away from their pin,
 * and the zoom control steps aside until they close. The top bar is one row, with what it has no
 * room for in its "..." menu. Every other screen keeps what it had.
 */

const TOUCH = { hasTouch: true, isMobile: true };
const PHONE = { ...TOUCH, viewport: { width: 812, height: 375 } };
const SMALL_PHONE = { width: 740, height: 360 };
/** The same iPhone in Safari, whose own bar takes some of the height. */
const SAFARI_PHONE = { width: 812, height: 331 };
const LARGE_PHONE = { width: 932, height: 360 };
/** Where on the screen pins go, either side of its middle. */
const LEFT = 130;
const RIGHT = 560;
/** The gap a docked panel keeps from the screen's edges, in px. */
const GAP = 12;
const NO_NOTCH = { right: 0, bottom: 0, left: 0 };

type Side = "left" | "right";

const stage = (page: Page) => page.getByTestId("canvas-area");
const composerOf = (page: Page) => page.getByTestId("composer");
/** What scrolls in the composer docked to a side, above Cancel and Post. */
const fieldsOf = (composer: Locator) => composer.getByTestId("composer-fields");
const popoverOf = (page: Page) => page.getByTestId("pin-popover");
const zoomControl = (page: Page) => page.getByTestId("zoom-control");
const draftPin = (page: Page) => page.getByTestId("draft-pin");
const anaPin = (page: Page) => page.getByRole("button", { name: "Comment 1 by Ana", exact: true });

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("No box.");
  return found;
}

/**
 * Taps the design at `x` across the screen, low enough on the stage for the whole pin to show:
 * where a finger would, without Playwright scrolling to it first. The composer it opens.
 */
async function tapDesign(page: Page, x: number): Promise<Locator> {
  await page.getByTestId("mode-comment").click();
  await expect(page.getByTestId("comment-overlay")).toBeVisible();
  const area = await box(stage(page));
  await page.touchscreen.tap(x, area.y + area.height * 0.7);
  await expect(composerOf(page)).toBeVisible();
  return composerOf(page);
}

/** Posts `body` from the open composer, which has the person's name already. */
async function post(composer: Locator, body: string) {
  await composer.getByLabel("Comment", { exact: true }).fill(body);
  await composer.getByRole("button", { name: "Post" }).click();
  await expect(composer).toHaveCount(0);
}

/** Posts `body` as Ana from the open composer: the first comment, which asks for a name. */
async function postAsAna(composer: Locator, body: string) {
  await composer.getByLabel("Your name").fill("Ana");
  await post(composer, body);
}

/** Where it is, to the px. */
const placeOf = async (locator: Locator) => Object.values(await box(locator)).map(Math.round);

/** `panel` is docked to `side`, under the top bar and clear of the screen's edges. */
async function expectDocked(page: Page, panel: Locator, side: Side, notch = NO_NOTCH) {
  await settled(panel);
  const screen = page.viewportSize()!;
  await expect
    .poll(async () => {
      const [bar, { x, y, width, height }] = [
        await box(page.getByRole("banner")),
        await box(panel),
      ];
      return {
        edge: Math.round(side === "left" ? x : screen.width - x - width),
        bottom: Math.round(screen.height - y - height),
        underBar: y >= bar.y + bar.height,
        inItsHalf: width <= screen.width / 2,
      };
    })
    .toEqual({
      edge: Math.max(GAP, notch[side]),
      bottom: Math.max(GAP, notch.bottom),
      underBar: true,
      inItsHalf: true,
    });
}

/** `pin` shows on the stage, with nothing over it. */
async function expectPinInSight(page: Page, pin: Locator) {
  await expect
    .poll(async () => {
      const [area, { x, y, width, height }] = [await box(stage(page)), await box(pin)];
      const [middleX, middleY] = [x + width / 2, y + height / 2];
      const onStage = middleY > area.y && middleY < area.y + area.height;
      const covered = await page.evaluate(
        ([left, top]) =>
          document
            .elementFromPoint(left!, top!)
            ?.closest("[data-testid='composer'], [data-testid='pin-popover'], header") != null,
        [middleX, middleY],
      );
      return { onStage, covered };
    })
    .toEqual({ onStage: true, covered: false });
}

/** An image taller than the stage, opened, so there's something to scroll. */
async function openTallImage(page: Page) {
  await openFolder(page);
  const dialog = await pickImages(page, await samplePngFiles(page, ["Tall"], { Tall: 2400 }));
  await dialog.getByTestId("create-project").click();
  await expect(zoomControl(page)).toBeVisible();
}

/** Ana's comment at `at`, its popover open. */
async function openPopover(page: Page, x: number, body = "The logo is blurry.") {
  await openTallImage(page);
  await postAsAna(await tapDesign(page, x), body);
  await hideComments(page);
  await anaPin(page).click();
  await settled(popoverOf(page));
}

const moreButton = (page: Page) => page.getByTestId("top-bar-menu");

/** The top bar's controls are 44px targets, level with each other: one row, none cut off. */
async function expectOneRow(page: Page) {
  const bar = page.getByRole("banner");
  await expect(moreButton(page)).toBeVisible();
  await expect
    .poll(() =>
      bar.evaluate((header) => {
        const edge = header.getBoundingClientRect();
        const controls = Array.from(header.querySelectorAll("a, button"))
          .map((control) => control.getBoundingClientRect())
          .filter(({ width }) => width > 0);
        const middles = controls.map(({ top, height }) => top + height / 2);
        return {
          rows: Math.max(...middles) - Math.min(...middles) < 10 ? 1 : 2,
          // Give or take the phone's sub-pixel rounding.
          targets: controls.every(({ width, height }) => width >= 43.9 && height >= 43.9),
          inside: controls.every(({ left, right }) => left >= edge.left && right <= edge.right),
          titleShows: header.querySelector("h1")!.getBoundingClientRect().width > 0,
        };
      }),
    )
    .toEqual({ rows: 1, targets: true, inside: true, titleShows: true });
}

/** The open menu's items, by their accessible names. */
async function expectItems(page: Page, names: readonly (string | RegExp)[]) {
  const items = page.getByRole("menu").getByRole("menuitem");
  await expect(items).toHaveCount(names.length);
  for (const [index, name] of names.entries())
    await expect(items.nth(index)).toHaveAccessibleName(name);
}

/** Emulated phones have no keyboard: the visual viewport says one leaves `height` px. */
async function openKeyboard(page: Page, height: number) {
  await page.evaluate((visible) => {
    Object.defineProperty(window.visualViewport, "height", { value: visible, configurable: true });
    window.visualViewport?.dispatchEvent(new Event("resize"));
  }, height);
}

/** The strongest magenta from Cancel and Post's row to the panel's edge, from 0 to 1. */
async function magentaUnderActions(page: Page, composer: Locator): Promise<number> {
  const [panel, row] = [await box(composer), await box(composer.getByTestId("composer-actions"))];
  // From inside the row, below the line along its top.
  const top = Math.ceil(row.y) + 4;
  const shot = await page.screenshot({
    clip: { x: panel.x, y: top, width: panel.width, height: panel.y + panel.height - top },
  });
  return page.evaluate(async (png) => {
    const bytes = Uint8Array.from(atob(png), (letter) => letter.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let strongest = 0;
    for (let at = 0; at < data.length; at += 4)
      strongest = Math.max(strongest, Math.min(data[at]!, data[at + 2]!) - data[at + 1]!);
    return strongest / 255;
  }, shot.toString("base64"));
}

/** These set the device themselves, so one project is enough. */
function onlyIn(project: "mobile" | "chromium") {
  test.beforeEach(({ isMobile: _ }, testInfo) => {
    test.skip(testInfo.project.name !== project, "The same screen in every project.");
  });
}

test.describe("on a phone held sideways", () => {
  test.use(PHONE);
  onlyIn("mobile");

  for (const [name, at, side] of [
    ["left", LEFT, "right"],
    ["right", RIGHT, "left"],
  ] as const) {
    test(`a pin on the ${name} opens its composer and popover on the ${side}`, async ({ page }) => {
      await openTallImage(page);
      const composer = await tapDesign(page, at);
      await expectDocked(page, composer, side);
      await expectPinInSight(page, draftPin(page));
      await expect(zoomControl(page)).toHaveCount(0);
      await postAsAna(composer, "The logo is blurry.");
      await hideComments(page);
      await expect(zoomControl(page)).toBeVisible();

      await anaPin(page).click();
      const popover = popoverOf(page);
      await expectDocked(page, popover, side);
      await expectPinInSight(page, anaPin(page));
      await expect(popover.getByText("The logo is blurry.")).toBeInViewport({ ratio: 1 });
      await expect(zoomControl(page)).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);
      await expect(anaPin(page)).toBeFocused();
      await expect(zoomControl(page)).toBeVisible();
    });
  }

  test("it keeps clear of a notch and the home indicator", async ({ page }) => {
    const notch = { right: 59, bottom: 21, left: 59 };
    await openTallImage(page);
    await page.addStyleTag({
      content: `:root { --safe-right: ${notch.right}px; --safe-bottom: ${notch.bottom}px; --safe-left: ${notch.left}px; }`,
    });
    await expectDocked(page, await tapDesign(page, LEFT), "right", notch);
    await page.keyboard.press("Escape");
    await expect(composerOf(page)).toHaveCount(0);
    await expectDocked(page, await tapDesign(page, RIGHT), "left", notch);
  });

  test("it stays on its side while the design scrolls and zooms", async ({ page }) => {
    // A touch on the design closes a popover, on every screen; the composer stays.
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await expectDocked(page, composer, "right");
    const placed = await placeOf(composer);
    const area = await box(stage(page));
    const y = area.y + area.height / 2;
    const scrolled = () => stage(page).evaluate((node) => node.scrollTop);
    const before = await scrolled();
    await swipe(page, { x: 300, y }, -60);
    await expect.poll(scrolled).toBeGreaterThan(before + 20);
    expect(await placeOf(composer)).toEqual(placed);
    // Zoomed from its left edge, the pin goes right, past the middle of the screen.
    const hand = await fingers(page);
    await hand.set([
      { x: 40, y },
      { x: 100, y },
    ]);
    await hand.glide([
      { x: 40, y },
      { x: 460, y },
    ]);
    await hand.set([]);
    const pinX = async () => (await box(draftPin(page))).x;
    await expect.poll(pinX).toBeGreaterThan(PHONE.viewport.width / 2);
    expect(await placeOf(composer)).toEqual(placed);
  });

  test("a long comment scrolls inside it, to the reply box", async ({ page }) => {
    await openPopover(page, LEFT, "Too long to fit. ".repeat(40));
    const popover = popoverOf(page);
    await expectDocked(page, popover, "right");
    const { x, y, width, height } = await box(popover);
    const scrolled = () => stage(page).evaluate((node) => node.scrollTop);
    const before = await scrolled();
    for (let pull = 0; pull < 8; pull += 1)
      await swipe(page, { x: x + width / 2, y: y + height - 30 }, -130);
    await expect(popover.getByRole("textbox", { name: /reply/i })).toBeInViewport({ ratio: 1 });
    // Its close button came along.
    await expect(popover.getByRole("button", { name: /^Close/ })).toBeInViewport({ ratio: 1 });
    expect(await scrolled()).toBe(before);
  });

  test("scrolled, nothing of the comment shows above or beside its header", async ({ page }) => {
    await openPopover(page, LEFT, "Too long to fit. ".repeat(40));
    const popover = popoverOf(page);
    await expectDocked(page, popover, "right");
    const { x, y, width, height } = await box(popover);
    await swipe(page, { x: x + width / 2, y: y + height - 30 }, -130);
    await expect.poll(() => popover.evaluate((panel) => panel.scrollTop)).toBeGreaterThan(40);

    // What's on top, every 2px from the panel's top edge to the header's bottom.
    const showing = await popover.evaluate((panel) => {
      const header = panel.firstElementChild!;
      const edge = panel.getBoundingClientRect();
      const points: string[] = [];
      for (let top = edge.top + 1; top < header.getBoundingClientRect().bottom; top += 2)
        for (let left = edge.left + 1; left < edge.right; left += 2) {
          const hit = document.elementFromPoint(left, top);
          if (hit && panel.contains(hit) && !header.contains(hit))
            points.push(`${Math.round(left - edge.left)},${Math.round(top - edge.top)}`);
        }
      return points;
    });
    expect(showing).toEqual([]);

    // Going back up by keyboard, what takes focus stops below the header.
    await popover.getByRole("textbox", { name: /reply/i }).focus();
    const underHeader = () =>
      popover.evaluate((panel) => {
        const [header, focused] = [panel.firstElementChild!, document.activeElement!];
        if (header.contains(focused) || !panel.contains(focused)) return null;
        return focused.getBoundingClientRect().top < header.getBoundingClientRect().bottom;
      });
    let stops = 0;
    for (let under = await underHeader(); under !== null; under = await underHeader()) {
      expect(under).toBe(false);
      stops += 1;
      await page.keyboard.press("Shift+Tab");
    }
    expect(stops).toBeGreaterThan(1);
  });

  test("with the keyboard open, the field and Post are in reach", async ({ page }) => {
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await expectDocked(page, composer, "right");
    await composer.getByLabel("Your name").fill("Ana");
    const field = composer.getByLabel("Comment", { exact: true });
    await field.fill("The logo is blurry.");
    const visible = 190;
    await openKeyboard(page, visible);
    const { x, width } = await box(composer);
    await expect
      .poll(async () => {
        const { y, height } = await box(composer);
        return { top: y >= 0, bottom: Math.round(y + height) };
      })
      .toEqual({ top: true, bottom: visible - GAP });
    await expect(field).toBeFocused();
    const inSight = async (target: Locator) => {
      const [panel, { y, height }] = [await box(composer), await box(target)];
      return y >= panel.y - 1 && y + height <= panel.y + panel.height + 1;
    };
    await expect.poll(() => inSight(field)).toBe(true);
    const post = composer.getByRole("button", { name: "Post" });
    for (let pull = 0; pull < 3; pull += 1)
      await swipe(page, { x: x + width / 2, y: visible - 40 }, -130);
    await expect.poll(() => inSight(post)).toBe(true);
    await post.click();
    await expect(composer).toHaveCount(0);
  });

  test("Cancel and Post stay in sight, and so does what stopped a post", async ({ page }) => {
    await page.setViewportSize(SMALL_PHONE);
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await expectDocked(page, composer, "right");
    const expectActions = async () => {
      for (const name of ["Cancel", "Post"])
        await expect(composer.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
    };
    const scrolled = () => fieldsOf(composer).evaluate((fields) => fields.scrollTop);
    const { x, y, width, height } = await box(composer);
    // It opens at its top, with more under the actions than fits.
    await expect
      .poll(() =>
        fieldsOf(composer).evaluate((fields) => fields.scrollHeight - fields.clientHeight),
      )
      .toBeGreaterThan(0);
    await fieldsOf(composer).evaluate((fields) => fields.scrollTo(0, 0));
    await expectActions();
    await swipe(page, { x: x + width / 2, y: y + height / 2 }, -130);
    await expect.poll(scrolled).toBeGreaterThan(0);
    await expectActions();

    await composer.getByRole("button", { name: "Post" }).click();
    const problem = composer.getByRole("alert");
    await expect(problem).toHaveText("Add your name so others know who commented.");
    await expect(problem).toBeInViewport({ ratio: 1 });
    // Above the actions, not under them.
    const cancel = composer.getByRole("button", { name: "Cancel" });
    await expect
      .poll(async () => {
        const [line, action] = [await box(problem), await box(cancel)];
        return line.y + line.height <= action.y;
      })
      .toBe(true);
  });

  test("nothing shows under Cancel and Post, down to the panel's edge", async ({ page }) => {
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await expectDocked(page, composer, "right");
    // Everything that scrolls under them, in a color nothing else has.
    await page.addStyleTag({
      content:
        "[data-testid='composer-fields'], [data-testid='composer-fields'] > * { background: rgb(255 0 255); }",
    });
    for (const height of [375, 360, 331]) {
      await page.setViewportSize({ width: PHONE.viewport.width, height });
      await expectDocked(page, composer, "right");
      for (const scrolled of [0, 0.25, 0.5, 0.75, 1]) {
        await fieldsOf(composer).evaluate((fields, part) => {
          fields.scrollTo(0, (fields.scrollHeight - fields.clientHeight) * part);
        }, scrolled);
        expect
          .soft(await magentaUnderActions(page, composer), `${height}px tall, at ${scrolled}`)
          .toBeLessThan(0.05);
      }
    }
  });

  test("with very large text and the keyboard open, the field gets the room", async ({ page }) => {
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await composer.getByLabel("Your name").fill("Ana");
    await page.addStyleTag({ content: "html { font-size: 32px; }" });
    const field = composer.getByLabel("Comment", { exact: true });
    await field.fill("The logo is blurry.");
    await openKeyboard(page, 190);
    const actions = composer.getByTestId("composer-actions");
    // Cancel and Post are a scroll away: kept in sight, they'd leave less than a line of it.
    const roomForField = async () => {
      const [panel, input, row] = [await box(composer), await box(field), await box(actions)];
      const bottom = Math.min(panel.y + panel.height, input.y + input.height, row.y);
      return (bottom - Math.max(panel.y, input.y)) / panel.height;
    };
    await expect.poll(roomForField).toBeGreaterThan(0.7);
    const { x, y, width, height } = await box(composer);
    const post = composer.getByRole("button", { name: "Post" });
    for (let pull = 0; pull < 8; pull += 1)
      await swipe(page, { x: x + width / 2, y: y + height - 30 }, -110);
    for (const name of ["Cancel", "Post"])
      await expect
        .poll(async () => {
          const [panel, button] = [
            await box(composer),
            await box(composer.getByRole("button", { name })),
          ];
          return button.y >= panel.y && button.y + button.height <= panel.y + panel.height + 1;
        })
        .toBe(true);
    await post.click();
    await expect(composer).toHaveCount(0);
  });

  test("a draft's pin comes back into sight as the phone is turned", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openTallImage(page);
    // Far enough down that the strip a turned phone has doesn't reach it.
    await stage(page).evaluate((area) => area.scrollTo(0, area.scrollHeight));
    const composer = await tapDesign(page, LEFT);
    await composer.getByLabel("Comment", { exact: true }).fill("The logo is blurry.");
    await page.setViewportSize(PHONE.viewport);
    await expectDocked(page, composer, "right");
    await expect(draftPin(page)).toBeInViewport({ ratio: 0.9 });
    await expectPinInSight(page, draftPin(page));
    await expect(composer.getByLabel("Comment", { exact: true })).toHaveValue(
      "The logo is blurry.",
    );
  });

  test("a pin at the far right shows whole and opens, however short the stage", async ({
    page,
  }) => {
    await openTallImage(page);
    await page.getByTestId("mode-comment").click();
    await expect(page.getByTestId("comment-overlay")).toBeVisible();
    const design = await box(page.getByTestId("canvas"));
    const area = await box(stage(page));
    // High enough to miss the zoom control, which a stage this tall has room for.
    await page.touchscreen.tap(design.x + design.width * 0.95, area.y + area.height * 0.35);
    await expect(composerOf(page)).toBeVisible();
    await postAsAna(composerOf(page), "Off the edge.");
    // Back later, so the pin isn't selected, and so grown, as it's scrolled to.
    await page.reload();
    await expect(zoomControl(page)).toBeVisible();
    const pin = anaPin(page);
    const stageHeight = async () => Math.round((await box(stage(page))).height);
    const around = PHONE.viewport.height - (await stageHeight());

    for (const height of [52, 75, 91, 130]) {
      await page.setViewportSize({ width: PHONE.viewport.width, height: around + height });
      await expect.poll(stageHeight).toBe(height);
      // Beside a stage too short for it, which gets narrower for that: until it has, the pin moves.
      await expect
        .poll(async () => {
          const [area, zoom] = [await box(stage(page)), await box(zoomControl(page))];
          return zoom.x >= area.x + area.width;
        })
        .toBe(height < 124);
      // As choosing its comment scrolls it, and again while the stage settles.
      await expect
        .poll(() =>
          pin.evaluate((button) => {
            button.scrollIntoView({ block: "nearest", inline: "nearest" });
            const mark = button.querySelector(".pin-marker")!.getBoundingClientRect();
            const steps = [0.15, 0.5, 0.85];
            return steps.every((across) =>
              steps.every((down) => {
                const [x, y] = [mark.left + mark.width * across, mark.top + mark.height * down];
                return button.contains(document.elementFromPoint(x, y));
              }),
            );
          }),
        )
        .toBe(true);
      const { x, y, width, height: tall } = await box(pin.locator(".pin-marker"));
      await page.touchscreen.tap(x + width / 2, y + tall / 2);
      await expect(popoverOf(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(popoverOf(page)).toHaveCount(0);
    }
  });

  test("beside a short stage, the zoom's menu still zooms", async ({ page }) => {
    await openTallImage(page);
    const { height } = await box(stage(page));
    await page.setViewportSize({
      width: PHONE.viewport.width,
      height: Math.round(PHONE.viewport.height - height + 75),
    });
    await expect(page.getByTestId("zoom-in")).toHaveCount(0);
    await expect
      .poll(async () => {
        const [area, zoom] = [await box(stage(page)), await box(zoomControl(page))];
        return zoom.x >= area.x + area.width;
      })
      .toBe(true);
    await page.getByTestId("zoom-level").click();
    await page.getByTestId("zoom-200").click();
    await expect(page.getByTestId("zoom-level")).toHaveText("200%");
  });

  test("focus in the zoom control isn't lost as it steps aside", async ({ page }) => {
    // Upright, where both show; then the phone is turned.
    await page.setViewportSize({ width: 375, height: 812 });
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await page.getByTestId("zoom-in").focus();
    await page.setViewportSize(PHONE.viewport);
    await expect(zoomControl(page)).toHaveCount(0);
    await expect
      .poll(() => composer.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
    // Upright again, it's back at the bottom, and so is the zoom control.
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(zoomControl(page)).toBeVisible();
    await expect.poll(async () => (await box(composer)).width).toBe(375 - 2 * GAP);
  });

  test("with reduced motion it only fades", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    expect(await composer.evaluate((node) => getComputedStyle(node).transform)).toBe("none");
    await expectDocked(page, composer, "right");
    await expect(zoomControl(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(zoomControl(page)).toBeVisible();
  });

  test("a guest's composer and popover open the same way", async ({ page, browser }) => {
    const guest = await openAsGuest(browser, await shareImageProject(page, "sideways.png"));
    const composer = await tapDesign(guest, LEFT);
    await expectDocked(guest, composer, "right");
    await expectPinInSight(guest, draftPin(guest));
    await expect(zoomControl(guest)).toHaveCount(0);
    await postAsAna(composer, "From the link.");
    await hideComments(guest);
    await anaPin(guest).click();
    await expectDocked(guest, popoverOf(guest), "right");
    await expectPinInSight(guest, anaPin(guest));
    await guest.context().close();
  });

  for (const viewport of [PHONE.viewport, SMALL_PHONE]) {
    test(`on a website's snapshot too, ${viewport.width}px wide`, async ({ page, baseURL }) => {
      await page.setViewportSize(viewport);
      await mockFrameCheck(page, { verdict: "unknown", reason: "private-host" });
      await mockCapture(page);
      await openFolder(page);
      await createUrlProject(page, `${baseURL}/sandbox`, "Sideways site");
      await page.getByTestId("mode-comment").click();
      await expect(page.getByTestId("comment-overlay")).toBeVisible();
      // The snapshot starts below its bar, which scrolls away to leave it the whole stage.
      const { x, y, width, height } = await box(stage(page));
      await swipe(page, { x: x + width / 2, y: y + height / 2 }, -120);
      await expect(page.getByTestId("snapshot-bar")).not.toBeInViewport();
      const composer = await tapDesign(page, LEFT);
      await expectDocked(page, composer, "right");
      await expectPinInSight(page, draftPin(page));
    });
  }

  for (const [from, name] of [
    ["bottom", "Comment 1 by Ana"],
    ["top", "Comment 2 by Ana"],
  ] as const) {
    test(`from the ${from} of the page, a comment chosen in the list shows its pin`, async ({
      page,
      browser,
    }) => {
      const guest = await openSnapshotAsGuest(page, browser);
      await scrollStage(guest, from);
      const pin = guest.getByRole("button", { name, exact: true });
      await expect(pin).not.toBeInViewport();
      await showComments(guest);
      const card = guest.getByTestId("comment-card").filter({ hasText: `From the ${from}.` });
      await card.locator("[data-card-select]").click();
      await hideComments(guest);
      await expect(pin).toBeInViewport({ ratio: 0.9 });
      await expectPinInSight(guest, pin);
      await guest.context().close();
    });
  }

  test("Tab to Refresh snapshot shows it whole, clear of the zoom control", async ({
    page,
    browser,
  }) => {
    const guest = await openSnapshotAsGuest(page, browser);
    const refresh = guest.getByRole("button", { name: "Refresh snapshot" });
    for (const from of ["bottom", "top"] as const) {
      await scrollStage(guest, from);
      // The top bar's last control.
      await moreButton(guest).focus();
      await guest.keyboard.press("Tab");
      await expect(refresh).toBeFocused();
      await expect(refresh).toBeInViewport({ ratio: 0.9 });
      const [button, zoom] = [await box(refresh), await box(zoomControl(guest))];
      expect(button.x + button.width).toBeLessThanOrEqual(zoom.x);
    }
    await guest.context().close();
  });

  test("the live site's composer docks as the phone is turned", async ({ page }) => {
    const { projectId } = await shareLiveSite(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/p/${projectId}`);
    await siteShown(page);
    await page.getByTestId("mode-comment").click();
    const button = await onScreen(page, "#target");
    await page.touchscreen.tap(button.x, button.y);
    const composer = composerOf(page);
    await expect(composer).toBeVisible();
    // At the top of the page, the button is below the strip the turned phone has.
    await settled(composer);
    await scrollFrameTo(page, 0);
    const fromTop = (await onScreen(page, "#target")).y - (await frameOnScreen(page)).y;
    await page.setViewportSize(LARGE_PHONE);
    await expectDocked(page, composer, "right");
    expect((await box(page.getByTestId("live-frame"))).height).toBeLessThan(fromTop);
    await expectPinInSight(page, draftPin(page));
    await postAsAna(composer, "This button is wrong.");
  });

  test("a comment on the live site posts from the short strip Safari leaves it", async ({
    page,
  }) => {
    const { projectId } = await shareLiveSite(page);
    await page.setViewportSize(SAFARI_PHONE);
    await page.goto(`/p/${projectId}`);
    await siteShown(page);
    await page.getByTestId("mode-comment").click();
    await liveFrame(page)
      .locator("#two")
      .evaluate((link) => link.scrollIntoView({ block: "center" }));
    const link = await onScreen(page, "#two");
    await page.touchscreen.tap(link.x, link.y);
    const composer = composerOf(page);
    await expectDocked(page, composer, "right");
    await expectPinInSight(page, draftPin(page));
    const answer = posted(page);
    await postAsAna(composer, "This link is wrong.");
    const response = await answer;
    expect(response.status()).toBe(201);
    const { live } = (await response.json()) as { live: CommentLive };
    expect(live.viewport.height).toBeGreaterThanOrEqual(40);
    // Too short for a comment before.
    expect(live.viewport.height).toBeLessThan(200);
  });

  test("a pin on the live site opens its popover on the other side", async ({ page }) => {
    const { workspaceId, projectId } = await shareLiveSite(page);
    const live: CommentLive = {
      route: "/pins",
      anchor: { selector: "#two", xPct: 50, yPct: 50, viewportXPct: 5, viewportYPct: 10 },
      viewport: { width: 1440, height: 900 },
      breakpoint: "desktop",
    };
    const api = `/api/w/${workspaceId}/projects/${projectId}/comments`;
    const seeded = await asApp(page.request).post(api, {
      data: { id: "c-two", x: 5, y: 10, body: "This link is wrong.", author: "Ana", live },
    });
    expect(seeded.status()).toBe(201);
    await page.setViewportSize({ width: 932, height: 430 });
    await page.goto(`/p/${projectId}`);
    await siteShown(page);
    await expect(marker(page, "c-two")).toBeVisible();
    const pin = await onScreen(page, '[data-pin-id="c-two"]');
    await page.touchscreen.tap(pin.x, pin.y);
    await expectDocked(page, popoverOf(page), "right");
    await expect(popoverOf(page).getByText("This link is wrong.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(popoverOf(page)).toHaveCount(0);
    await expect(marker(page, "c-two")).toBeFocused();
  });
});

test.describe("the top bar on a phone held sideways", () => {
  test.use(PHONE);
  onlyIn("mobile");

  /** A website's project as a member, whose bar has the most to hold. */
  async function openWebsite(page: Page, baseURL: string | undefined) {
    await mockFrameCheck(page, { verdict: "unknown", reason: "private-host" });
    await mockCapture(page);
    await openFolder(page);
    await createUrlProject(page, `${baseURL}/sandbox`, "A website with a rather long name");
  }

  /** An iPhone's notch, which leaves an 812px screen 718px. */
  const addNotch = (page: Page) =>
    page.addStyleTag({ content: ":root { --safe-right: 47px; --safe-left: 47px; }" });
  /** Text wider than this machine's, as other systems' fonts are. */
  const widenText = (page: Page) =>
    page.addStyleTag({ content: "body, button { letter-spacing: 0.08em; }" });

  const SIZES = [
    ["an iPhone", PHONE.viewport],
    ["an iPhone in Safari", SAFARI_PHONE],
    ["a small iPhone", { width: 667, height: 375 }],
    ["an Android phone", SMALL_PHONE],
    ["a large Android phone", { width: 915, height: 412 }],
  ] as const;

  test("a member's is one row, on every phone", async ({ page, baseURL }) => {
    await openWebsite(page, baseURL);
    const expectEverySize = async () => {
      for (const [name, viewport] of SIZES)
        await test.step(name, async () => {
          await page.setViewportSize(viewport);
          await expectOneRow(page);
        });
    };
    await expectEverySize();
    await addNotch(page);
    await expectEverySize();
    await widenText(page);
    await expectEverySize();
    await expect(page.getByRole("radio", { name: "Browse", exact: true })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Comment", exact: true })).toBeVisible();
    await expect(page.getByTestId("share-button")).toBeVisible();
  });

  test("a guest's is one row, on every phone", async ({ page, browser }) => {
    const { token } = await shareWorkspaceProject(page, "A website with a rather long name");
    const guest = await openAsGuest(browser, `/s/${token}`);
    await addNotch(guest);
    await widenText(guest);
    for (const [name, viewport] of SIZES)
      await test.step(name, async () => {
        await guest.setViewportSize(viewport);
        await expectOneRow(guest);
      });
    await expect(guest.getByRole("button", { name: "Finish review" })).toBeVisible();
    await guest.context().close();
  });

  test("with text at 200% it may wrap, but nothing is cut off", async ({ page, baseURL }) => {
    await openWebsite(page, baseURL);
    await page.addStyleTag({ content: "html { font-size: 32px; }" });
    const screen = page.viewportSize()!;
    await expect
      .poll(() =>
        page.getByRole("banner").evaluate((header, width) => {
          const edge = header.getBoundingClientRect();
          return Array.from(header.querySelectorAll("a, button"))
            .map((control) => control.getBoundingClientRect())
            .filter((control) => control.width > 0)
            .every(
              ({ left, right, top, bottom }) =>
                left >= 0 && right <= width && top >= edge.top && bottom <= edge.bottom,
            );
        }, screen.width),
      )
      .toBe(true);
    await moreButton(page).click();
    await expect(page.getByTestId("top-bar-screen-size")).toBeVisible();
  });

  test("a member's menu holds the rest, and gives focus back", async ({ page, baseURL }) => {
    await openWebsite(page, baseURL);
    const more = moreButton(page);
    await more.click();
    const menu = page.getByRole("menu", { name: "More options" });
    await expect(menu).toHaveAccessibleDescription("Ready to review");
    await expectItems(page, [
      "Set stage",
      "Screen size: Desktop",
      "Export (no comments yet)",
      "Send to ClickUp",
      "Original site, opens in a new tab",
    ]);
    await expect(page.getByTestId("top-bar-original")).toHaveAttribute(
      "href",
      `${baseURL}/sandbox`,
    );
    await expect(page.getByTestId("top-bar-original")).toHaveAttribute("target", "_blank");

    await page.getByTestId("top-bar-stage").click();
    await expect(menu).toHaveCount(0);
    await page.getByRole("menuitemradio", { name: "Approved" }).click();
    await expect(more).toBeFocused();
    await more.click();
    await expect(page.getByTestId("top-bar-stage")).toHaveText("Stage: Approved");

    await page.getByTestId("top-bar-screen-size").click();
    await page.getByTestId("screen-size-mobile").click();
    await expect(more).toBeFocused();
    await more.click();
    await expect(page.getByTestId("top-bar-screen-size")).toHaveText("Screen size: Mobile");

    await page.getByTestId("top-bar-clickup").click();
    await expect(page.getByTestId("clickup-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("clickup-dialog")).toHaveCount(0);
    await expect(more).toBeFocused();
  });

  for (const [name, item, back] of [
    ["the menu", null, "h1"],
    ["the Stage sheet", "top-bar-stage", '[data-testid="stage-menu"]'],
  ] as const) {
    test(`turned upright with ${name} open, focus isn't lost`, async ({ page }) => {
      await openTallImage(page);
      await moreButton(page).click();
      if (item) await page.getByTestId(item).click();
      const sheet = page.getByRole("menu", { name: item ? "Stage" : "More options" });
      await expect
        .poll(() => sheet.evaluate((menu) => menu.contains(document.activeElement)))
        .toBe(true);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(page.locator(back)).toBeFocused();
    });
  }

  test("its Export is the same one, once there's a comment", async ({ page }) => {
    await openTallImage(page);
    await postAsAna(await tapDesign(page, LEFT), "The logo is blurry.");
    await hideComments(page);
    await moreButton(page).click();
    await expect(page.getByRole("menu")).toHaveAccessibleDescription("Comments in");
    // An image has no screen size or original site.
    await expectItems(page, ["Set stage", "Export", "Send to ClickUp"]);
    await page.getByTestId("top-bar-export").click();
    const download = page.waitForEvent("download");
    const forTeam = page.getByRole("group", { name: "For your team" });
    await forTeam.getByRole("menuitem", { name: "JSON", exact: true }).click();
    expect((await download).suggestedFilename()).toMatch(/\.json$/);
    await expect(moreButton(page)).toBeFocused();
  });

  test("a guest's menu holds the rest, with the time left", async ({ page, browser }) => {
    const guest = await openAsGuest(browser, await shareImageProject(page, "sideways.png"));
    const more = moreButton(guest);
    await more.click();
    await expect(guest.getByRole("menu")).toHaveAccessibleDescription(
      /^Ready to review.* left to comment$/,
    );
    await expectItems(guest, ["Export (no comments yet)", "How it works"]);
    await guest.getByTestId("top-bar-guide").click();
    await guest.getByTestId("review-guide-start").click();
    await expect(guest.getByTestId("review-guide")).toHaveCount(0);
    await expect(more).toBeFocused();
    await guest.context().close();
  });

  test("the guide a first visit opens gives focus to the menu it's in", async ({
    page,
    browser,
  }) => {
    const link = await shareImageProject(page, "sideways.png");
    const context = await browser.newContext({ ...PHONE, storageState: SIGNED_OUT });
    const guest = await context.newPage();
    await guest.goto(link);
    await guest.getByTestId("review-guide-start").click();
    await expect(moreButton(guest)).toBeFocused();
    await context.close();
  });
});

/** A website project with its live site on: the stub's /pins page. */
async function shareLiveSite(page: Page) {
  await mockCapture(page);
  await mintApart(page);
  await openShadowRoots(page);
  await setLiveWebsites(true);
  const url = `${LIVE_STUB_URL}/pins`;
  const { projectId } = await shareWorkspaceProject(page, "Sideways live", undefined, url);
  return { workspaceId: await e2eWorkspaceId(), projectId };
}

/**
 * A website's snapshot on a small sideways phone, where the bars leave a guest the least of it:
 * their comments are near its top ("From the bottom.") and its end ("From the top.").
 */
async function openSnapshotAsGuest(page: Page, browser: Browser): Promise<Page> {
  await mockCapture(page);
  await mockFrameCheck(page, { verdict: "unknown", reason: "private-host" });
  const { token } = await shareWorkspaceProject(page, "Sideways snapshot");
  const context = await browser.newContext({
    ...PHONE,
    storageState: SIGNED_OUT,
    // Guests' snapshots are limited per address: one of its own, as `shareWorkspaceProject`'s.
    extraHTTPHeaders: {
      "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 250) + 1}`,
    },
  });
  const guest = await context.newPage();
  await skipReviewGuide(guest);
  await mockCapture(guest);
  await mockFrameCheck(guest, { verdict: "unknown", reason: "private-host" });
  await guest.goto(`/s/${token}`);
  // Placed upright, where there's room to.
  await guest.setViewportSize({ width: 375, height: 812 });
  await guest.getByTestId("mode-comment").click();
  const overlay = guest.getByTestId("comment-overlay");
  await expect(overlay).toBeVisible();
  const place = async (y: number) => {
    const { width, height } = await box(overlay);
    await overlay.click({ position: { x: width * 0.3, y: height * y } });
    return composerOf(guest);
  };
  await postAsAna(await place(0.1), "From the bottom.");
  await post(await place(0.92), "From the top.");
  await guest.setViewportSize(SMALL_PHONE);
  // Back later, so the comment just posted isn't selected: choosing it would only deselect it.
  await guest.reload();
  await guest.getByTestId("mode-comment").click();
  await expect(overlay).toBeVisible();
  await expect(zoomControl(guest)).toBeVisible();
  return guest;
}

/** Scrolls the stage to one end of the design. */
const scrollStage = (page: Page, to: "top" | "bottom") =>
  stage(page).evaluate((area, end) => {
    area.scrollTop = end === "top" ? 0 : area.scrollHeight;
  }, to);

/** A signed-out phone held sideways, on the link and past the review guide. */
async function openAsGuest(browser: Browser, link: string): Promise<Page> {
  const context = await browser.newContext({ ...PHONE, storageState: SIGNED_OUT });
  const guest = await context.newPage();
  await skipReviewGuide(guest);
  expect((await guest.goto(link))?.status()).toBe(200);
  return guest;
}

test.describe("on an upright phone", () => {
  test.use({ ...TOUCH, viewport: { width: 375, height: 812 } });
  onlyIn("mobile");

  test("both stay at the bottom, with the zoom control there", async ({ page }) => {
    await openTallImage(page);
    const composer = await tapDesign(page, LEFT);
    await settled(composer);
    const { x, y, width, height } = await box(composer);
    expect([x, width, Math.round(y + height)]).toEqual([GAP, 375 - 2 * GAP, 812 - GAP]);
    await expect(zoomControl(page)).toHaveCount(1);
  });

  test("the top bar keeps every control, and no menu for the rest", async ({ page }) => {
    await openTallImage(page);
    for (const id of ["status-chip", "stage-menu", "export-menu", "clickup-button", "share-button"])
      await expect(page.getByRole("banner").getByTestId(id)).toBeVisible();
    await expect(moreButton(page)).toBeHidden();
  });
});

for (const [name, project, device] of [
  ["a sideways tablet", "mobile", { ...TOUCH, viewport: { width: 1180, height: 820 } }],
  [
    "a short desktop window",
    "chromium",
    { hasTouch: false, isMobile: false, viewport: { width: 900, height: 480 } },
  ],
] as const) {
  test.describe(`on ${name}`, () => {
    test.use(device);
    onlyIn(project);

    test("the composer opens beside its pin, with the zoom control there", async ({ page }) => {
      await openTallImage(page);
      const composer = await dropPin(page, { x: 90, y: 60 });
      await settled(composer);
      expect(await composer.evaluate((node) => getComputedStyle(node).position)).toBe("absolute");
      const [pin, panel] = [await box(draftPin(page)), await box(composer)];
      expect(panel.x - (pin.x + pin.width)).toBeLessThan(40);
      await expect(zoomControl(page)).toBeVisible();
    });
  });
}
