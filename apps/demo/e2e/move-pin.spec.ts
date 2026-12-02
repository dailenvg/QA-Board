import type { Locator, Page, Request } from "@playwright/test";
import { expect, test } from "./test";
import { SIGNED_OUT } from "./auth-fixtures";
import {
  createImageProject,
  openFolder,
  pickImages,
  postComment,
  samplePngFiles,
  shareImageProject,
  showComments,
  skipReviewGuide,
} from "./squint-fixtures";

/** Pin 1 on the stage, by Ana. */
function pin(page: Page): Locator {
  return page.getByRole("button", { name: "Comment 1 by Ana", exact: true });
}

/** Where a pin sits, as the percentages it's placed at. */
async function placeOf(target: Locator): Promise<{ x: number; y: number }> {
  return target.evaluate((node: HTMLElement) => ({
    x: parseFloat(node.style.left),
    y: parseFloat(node.style.top),
  }));
}

const toast = (page: Page, text: string) => page.getByTestId("toast").filter({ hasText: text });

/** Whether a request saves a moved pin. */
function isMove(request: Request): boolean {
  return request.method() === "PATCH" && (request.postData() ?? "").includes('"position"');
}

/** Counts the saves of moved pins from here on. */
function countMoves(page: Page): () => number {
  let sent = 0;
  page.on("request", (request) => {
    if (isMove(request)) sent += 1;
  });
  return () => sent;
}

/** Comment `n`'s More, on its card. */
function moreOf(page: Page, n: number): Locator {
  return page
    .getByTestId("comment-card")
    .getByRole("button", { name: `Actions for comment ${n}`, exact: true });
}

/**
 * Whether Chrome leaves `selector` out of the accessibility tree a screen reader reads (Playwright's
 * own role queries don't apply `inert`).
 */
async function hiddenFromScreenReaders(page: Page, selector: string): Promise<boolean> {
  const cdp = await page.context().newCDPSession(page);
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { nodes } = await cdp.send("Accessibility.getPartialAXTree", {
    nodeId,
    fetchRelatives: false,
  });
  await cdp.detach();
  return nodes[0]?.ignored === true;
}

/** Resolves with the next save of a moved pin, once the server has answered it. */
function nextMove(page: Page) {
  return page.waitForResponse(
    (response) =>
      isMove(response.request()) && /\/comments\/[^/]+$/.test(new URL(response.url()).pathname),
  );
}

/** Drags `target` by (`dx`, `dy`) px with the mouse, in small steps as a hand would. */
async function drag(page: Page, target: Locator, dx: number, dy: number): Promise<void> {
  const box = await target.boundingBox();
  if (!box) throw new Error("no pin to drag");
  const start = { x: box.x + box.width / 4, y: box.y + box.height * 0.75 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 12 });
  await page.mouse.up();
}

test("a dragged pin stays where it was dropped after a reload, and Undo puts it back", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Dragging is for a mouse or a pen.");
  await openFolder(page);
  await createImageProject(page, "move-drag.png");
  await postComment(page, "Move me.", { x: 100, y: 80 }, "Ana");
  const posted = await placeOf(pin(page));

  const saved = nextMove(page);
  await drag(page, pin(page), 160, 90);
  expect((await saved).status()).toBe(200);
  await expect(toast(page, "Pin 1 moved")).toBeVisible();
  // The drop doesn't open the popover, and the ghost has gone.
  await expect(page.getByTestId("pin-popover")).toHaveCount(0);
  await expect(page.getByTestId("pin-ghost")).toHaveCount(0);
  const dropped = await placeOf(pin(page));
  expect(dropped.x).toBeGreaterThan(posted.x);
  expect(dropped.y).toBeGreaterThan(posted.y);

  await page.reload();
  await expect(pin(page)).toBeVisible();
  expect(await placeOf(pin(page))).toEqual(dropped);

  // Moved again, then undone: back where the reload found it.
  const again = nextMove(page);
  await drag(page, pin(page), -120, 40);
  await again;
  const undone = nextMove(page);
  await toast(page, "Pin 1 moved").getByRole("button", { name: "Undo" }).click();
  expect((await undone).status()).toBe(200);
  await expect.poll(() => placeOf(pin(page))).toEqual(dropped);
});

test("Move pin: arrow keys and Save move it; a click places a preview that Cancel puts back", async ({
  page,
}, testInfo) => {
  await openFolder(page);
  await createImageProject(page, "move-mode.png");
  await postComment(page, "Move me.", { x: 100, y: 80 }, "Ana");
  const posted = await placeOf(pin(page));
  await showComments(page);
  const card = page.getByTestId("comment-card");
  const more = card.getByRole("button", { name: "Actions for comment 1" });

  await more.click();
  await page.getByRole("menuitem", { name: "Move pin" }).click();
  const layer = page.getByRole("application", { name: "Move pin 1" });
  const bar = page.getByTestId("pin-move-bar");
  const save = bar.getByRole("button", { name: "Save" });
  await expect(layer).toBeFocused();
  await expect(bar).toContainText("Moving pin 1");
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("pin-ghost")).toHaveCount(1);

  // Nothing to save until it has moved: Enter and the dimmed Save leave move mode as it was, and
  // send and say nothing. The layer leaves at once when the mode ends (the bar fades out).
  const sent = countMoves(page);
  await page.keyboard.press("Enter");
  await expect(layer).toHaveCount(1);
  // Save refuses Playwright's click while it's aria-disabled, so it's forced; a trial click on
  // Cancel first waits until the bar has finished rising into place, so the force lands on Save.
  await bar.getByRole("button", { name: "Cancel" }).click({ trial: true });
  await save.click({ force: true });
  await expect(layer).toHaveCount(1);
  await expect(bar).toBeVisible();
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await expect(toast(page, "Pin 1 moved")).toHaveCount(0);
  expect(sent()).toBe(0);
  await layer.focus();

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(save).toHaveAttribute("aria-disabled", "false");
  const saved = nextMove(page);
  await page.keyboard.press("Enter");
  expect((await saved).status()).toBe(200);
  await expect(toast(page, "Pin 1 moved")).toBeVisible();
  await expect(bar).toHaveCount(0);
  const moved = await placeOf(pin(page));
  expect(moved.x).toBeCloseTo(posted.x + 4, 5);
  expect(moved.y).toBeCloseTo(posted.y + 10, 5);
  // Focus goes back to where the mode started: the card's More on a wide screen; on a phone
  // the sheet collapsed to show the stage, so the pin.
  if (testInfo.project.name === "chromium") await expect(more).toBeFocused();
  else await expect(pin(page)).toBeFocused();

  // A click places a preview only; Cancel puts it back, says so, and saves nothing.
  expect(sent()).toBe(1);
  await showComments(page);
  await more.click();
  await page.getByRole("menuitem", { name: "Move pin" }).click();
  await layer.click({ position: { x: 40, y: 40 } });
  // The pin is the layer's cursor while it moves, so it's out of the accessibility tree.
  const preview = page.locator('[data-testid="pin"][data-lifted]');
  await expect.poll(async () => (await placeOf(preview)).x).toBeLessThan(moved.x);
  await bar.getByRole("button", { name: "Cancel" }).click();
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId("pin-move-status")).toHaveText("Pin 1 stays where it was.");
  await expect.poll(() => placeOf(pin(page))).toEqual(moved);
  expect(sent()).toBe(1);
});

test("while a pin moves, the others are inert: nothing, a screen reader included, opens one", async ({
  page,
}) => {
  await openFolder(page);
  await createImageProject(page, "move-inert.png");
  await postComment(page, "Move me.", { x: 100, y: 80 }, "Ana");
  await postComment(page, "Stay put.", { x: 260, y: 200 });
  await showComments(page);
  await moreOf(page, 1).click();
  await page.getByRole("menuitem", { name: "Move pin" }).click();
  const layer = page.getByRole("application", { name: "Move pin 1" });
  await expect(layer).toBeFocused();

  const selector = '[data-testid="pin"][aria-label="Comment 2 by Ana"]';
  const other = page.locator(selector);
  await expect(other).toHaveAttribute("inert", "");
  await expect.poll(() => hiddenFromScreenReaders(page, selector)).toBe(true);
  // A click no pointer can make here, as assistive tech might send: it opens nothing.
  await other.dispatchEvent("click");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pin-move-status")).toHaveText("Pin 1 stays where it was.");
  await expect(page.getByTestId("pin-popover")).toHaveCount(0);
  await expect(other).not.toHaveAttribute("inert");
  await expect.poll(() => hiddenFromScreenReaders(page, selector)).toBe(false);
});

test("on a wide screen, another card's Move pin or a card on another page puts the moving pin back", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Only a wide screen keeps the cards in reach.");
  await openFolder(page);
  const dialog = await pickImages(page, await samplePngFiles(page, ["Home", "About"]));
  await dialog.getByTestId("grouping-combine").click();
  await dialog.getByTestId("create-project").click();
  const position = page.getByTestId("page-position");
  await expect(position).toHaveText("Page 1 of 2");
  await postComment(page, "Home note.", { x: 100, y: 80 }, "Ana");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(position).toHaveText("Page 2 of 2");
  await postComment(page, "About note.", { x: 100, y: 80 });
  const second = page.locator('[data-testid="pin"][aria-label="Comment 2 by Ana"]');
  const posted = await placeOf(second);
  await showComments(page);
  const sent = countMoves(page);
  const status = page.getByTestId("pin-move-status");
  const bar = page.getByTestId("pin-move-bar");
  const movePin = async (n: number) => {
    await moreOf(page, n).click();
    // By its menu: the last one may still be fading out.
    await page
      .getByRole("menu", { name: `Actions for comment ${n}` })
      .getByRole("menuitem", { name: "Move pin" })
      .click();
    await expect(page.getByRole("application", { name: `Move pin ${n}` })).toBeFocused();
  };

  // Another card's Move pin: the first preview goes back, said as a cancel is.
  await movePin(2);
  await page.keyboard.press("ArrowRight");
  await movePin(1);
  await expect(status).toHaveText("Pin 2 stays where it was.");
  await expect(position).toHaveText("Page 1 of 2");
  await expect(bar).toContainText("Moving pin 1");
  await page.keyboard.press("Escape");
  await expect(status).toHaveText("Pin 1 stays where it was.");
  await expect(moreOf(page, 1)).toBeFocused();

  // A card on another page ends the move there: said, and focus stays on the card.
  await movePin(1);
  await expect(status).toHaveText("");
  await page.keyboard.press("ArrowDown");
  const card = page.getByTestId("comment-card").filter({ hasText: "About note." });
  await card.locator("[data-card-select]").click();
  await expect(position).toHaveText("Page 2 of 2");
  await expect(bar).toHaveCount(0);
  await expect(status).toHaveText("Pin 1 stays where it was.");
  await expect(card.locator("[data-card-select]")).toBeFocused();
  expect(await placeOf(second)).toEqual(posted);
  expect(sent()).toBe(0);
});

test("a moved pin reaches the review link's guest", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  const link = await shareImageProject(page, "move-guest.png");
  await postComment(page, "Move me.", { x: 100, y: 80 }, "Ana");
  await showComments(page);
  await page
    .getByTestId("comment-card")
    .getByRole("button", { name: "Actions for comment 1" })
    .click();
  await page.getByRole("menuitem", { name: "Move pin" }).click();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  const saved = nextMove(page);
  await page.keyboard.press("Enter");
  await saved;
  const moved = await placeOf(pin(page));

  const context = await page.context().browser()!.newContext({ storageState: SIGNED_OUT });
  const client = await context.newPage();
  await skipReviewGuide(client);
  await client.goto(link);
  const guestPin = client.getByRole("button", { name: "Comment 1 by Ana", exact: true });
  await expect(guestPin).toBeVisible();
  // The owner's push carries it within moments; the link shows it on the next load.
  await expect
    .poll(async () => {
      await client.reload();
      await expect(guestPin).toBeVisible();
      return placeOf(guestPin);
    })
    .toEqual(moved);
  // Guests never move pins: their pin has no More, and doesn't follow a drag.
  await drag(client, guestPin, 120, 60);
  expect(await placeOf(guestPin)).toEqual(moved);
  await context.close();
});
