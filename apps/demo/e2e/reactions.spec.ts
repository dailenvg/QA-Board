import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type { SquintData } from "../lib/store/types";
import { reloadInTheme } from "./avatar-fixtures";
import {
  DEFAULT_FOLDER,
  hideComments,
  samplePng,
  seedFile,
  seedWorkspace,
  settled,
  showComments,
} from "./squint-fixtures";
import { expect, test } from "./test";
import { e2eWorkspaceId } from "./workspace-db";

/*
 * Comment reactions for members (Squiggy reactions PR 3): a bar of chips and Add under each
 * comment and reply, on cards and in the pin's popover; a picker of six; one Tab stop per bar.
 */

const PROJECT = "reacting";
const PAGE = `${PROJECT}-1`;
const NOW = Date.now();

const WORLD: SquintData = {
  version: 3,
  folders: [{ id: DEFAULT_FOLDER.id, name: DEFAULT_FOLDER.name, parentId: null, createdAt: 0 }],
  projects: [
    {
      id: PROJECT,
      name: "Launch mockup",
      folderId: DEFAULT_FOLDER.id,
      source: {
        kind: "pages",
        origin: "image",
        fileName: "launch.png",
        pages: [
          { id: PAGE, blobKey: `page:${PAGE}`, name: "launch.png", width: 1200, height: 900 },
        ],
      },
      createdAt: NOW,
      updatedAt: NOW,
    },
  ],
  comments: [
    {
      id: "c-1",
      projectId: PROJECT,
      pageId: PAGE,
      x: 30,
      y: 30,
      body: "Tighten the hero.",
      author: "Ana",
      status: "active",
      createdAt: NOW,
      updatedAt: NOW,
    },
  ],
  snapshots: [],
  replies: [],
  authorName: "Ana",
};

const api = async (path: string) => `/api/w/${await e2eWorkspaceId()}/projects/${PROJECT}${path}`;

/**
 * The project with comment 1 and a reply under it, its page's picture stored; `reactions` are
 * put on comment 1 first, as the member. Opens the viewer with the comments showing.
 */
async function openWorld(page: Page, reactions: readonly string[] = []): Promise<void> {
  await seedWorkspace(page, WORLD);
  await seedFile(page, PROJECT, `page:${PAGE}`, await samplePng(page));
  const reply = { id: "r-1", body: "On it.", author: "Ana", createdAt: NOW + 1 };
  const posted = await page.request.post(await api("/comments/c-1/replies"), { data: reply });
  expect(posted.status()).toBe(201);
  for (const reaction of reactions) {
    const put = await page.request.put(await api(`/comments/c-1/reactions/${reaction}`), {
      data: {},
    });
    expect(put.status()).toBe(204);
  }
  await page.goto(`/p/${PROJECT}`);
  await showComments(page);
}

const card = (page: Page): Locator => page.getByTestId("comment-card");
/** The comment's own bar on its card (the reply's comes after it, in the thread). */
const cardBar = (page: Page): Locator =>
  card(page).getByRole("toolbar", { name: "Reactions" }).first();
const replyBar = (page: Page): Locator =>
  page.getByTestId("reply").filter({ visible: true }).getByRole("toolbar", { name: "Reactions" });
const chip = (bar: Locator, label: string): Locator =>
  bar.getByRole("button", { name: new RegExp(`^${label}, `) });
const addButton = (bar: Locator): Locator => bar.getByRole("button", { name: "Add reaction" });
const picker = (page: Page): Locator => page.getByRole("menu", { name: /^React to / });

/** Waits for the server's answer to a reaction's PUT or DELETE. */
const saved = (page: Page, method: "PUT" | "DELETE") =>
  page.waitForResponse(
    (response) =>
      response.request().method() === method &&
      /\/reactions\/[a-z]+$/.test(new URL(response.url()).pathname),
  );

async function pick(page: Page, bar: Locator, label: string): Promise<void> {
  await addButton(bar).click();
  const answer = saved(page, "PUT");
  await picker(page).getByRole("menuitemcheckbox", { name: label, exact: true }).click();
  await answer;
}

/**
 * How many px of the open picker lie outside what may show it: the `[data-menu-bounds]` body
 * of `container` while that clips, else the screen. Rounded, so 0 is "shown whole".
 */
function pickerOverflow(container: Locator): Promise<number> {
  return container.evaluate((root) => {
    const menu = document.querySelector('[role="menu"][aria-label^="React to "]');
    if (!menu) return Number.POSITIVE_INFINITY;
    const body = root.querySelector("[data-menu-bounds]");
    const clips = body !== null && getComputedStyle(body).overflowY !== "visible";
    const bounds = clips
      ? body.getBoundingClientRect()
      : { top: 0, left: 0, right: innerWidth, bottom: innerHeight };
    const box = menu.getBoundingClientRect();
    const outside = Math.max(
      bounds.top - box.top,
      bounds.left - box.left,
      box.right - bounds.right,
      box.bottom - bounds.bottom,
      0,
    );
    return Math.round(outside);
  });
}

/** Selects comment 1's card, which shows its thread. */
async function selectCard(page: Page): Promise<void> {
  await card(page).locator("[data-card-select]").click();
  await expect(page.getByTestId("reply").filter({ visible: true })).toHaveCount(1);
}

test("a member reacts on a comment and a reply, keeps them after a reload, and takes them back", async ({
  page,
}) => {
  await openWorld(page);
  await expect(addButton(cardBar(page))).toBeVisible();
  await pick(page, cardBar(page), "Love it");
  await expect(chip(cardBar(page), "Love it")).toHaveAttribute("aria-pressed", "true");
  await expect(chip(cardBar(page), "Love it")).toHaveAccessibleName("Love it, 1, from you");
  await expect(page.getByTestId("change-status")).toHaveText("Love it added to comment 1.");

  await selectCard(page);
  await pick(page, replyBar(page), "Looks good");
  await expect(chip(replyBar(page), "Looks good")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("change-status")).toHaveText(
    "Looks good added to the reply by Ana.",
  );

  await page.reload();
  await showComments(page);
  await expect(chip(cardBar(page), "Love it")).toHaveAttribute("aria-pressed", "true");
  await selectCard(page);
  await expect(chip(replyBar(page), "Looks good")).toHaveAttribute("aria-pressed", "true");

  let answer = saved(page, "DELETE");
  await chip(cardBar(page), "Love it").click();
  await answer;
  // The only Love it, taken back on its chip: the chip goes, so the region says so (U12).
  await expect(page.getByTestId("change-status")).toHaveText("Love it removed from comment 1.");
  answer = saved(page, "DELETE");
  await chip(replyBar(page), "Looks good").click();
  await answer;
  await expect(page.getByTestId("change-status")).toHaveText(
    "Looks good removed from the reply by Ana.",
  );
  await expect(cardBar(page).getByTestId("reaction-chip")).toHaveCount(0);
  await expect(replyBar(page).getByTestId("reaction-chip")).toHaveCount(0);

  await page.reload();
  await showComments(page);
  await expect(addButton(cardBar(page))).toBeVisible();
  await expect(cardBar(page).getByTestId("reaction-chip")).toHaveCount(0);
});

test("a bar is one Tab stop the keyboard works through, picker included (U21)", async ({
  page,
}, testInfo) => {
  await openWorld(page, ["agree"]);
  const bar = cardBar(page);
  const agree = chip(bar, "Agree");
  await card(page).locator("[data-card-select]").focus();
  await page.keyboard.press("Tab");
  await expect(agree).toBeFocused();
  // One stop: Tab goes on past Add to the card's actions.
  await page.keyboard.press("Tab");
  await expect(card(page).getByRole("button", { name: "Resolve" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(agree).toBeFocused();

  await page.keyboard.press("ArrowRight");
  await expect(addButton(bar)).toBeFocused();
  await page.keyboard.press("Enter");
  const options = picker(page).getByRole("menuitemcheckbox");
  await expect(options.first()).toBeFocused();
  await expect(options.nth(1)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowRight");
  await expect(options.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(options.nth(5)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(options.first()).toBeFocused();
  const answer = saved(page, "PUT");
  await page.keyboard.press("Enter");
  await answer;
  await expect(picker(page)).toHaveCount(0);
  await expect(addButton(bar)).toBeFocused();
  await expect(chip(bar, "Love it")).toHaveAttribute("aria-pressed", "true");

  await page.keyboard.press("Enter");
  await expect(options.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(addButton(bar)).toBeFocused();
  await expect(bar.getByTestId("reaction-chip")).toHaveCount(2);

  // In the pin's popover, Escape closes the picker, not the popover.
  await hideComments(page);
  await page.getByRole("button", { name: "Comment 1 by Ana", exact: true }).click();
  const popover = page.getByTestId("pin-popover");
  const popoverBar = popover.getByRole("toolbar", { name: "Reactions" }).first();
  await chip(popoverBar, "Agree").focus();
  await page.keyboard.press("End");
  await expect(addButton(popoverBar)).toBeFocused();
  await page.keyboard.press("Enter");
  const popoverOptions = picker(page).getByRole("menuitemcheckbox");
  await expect(popoverOptions.first()).toBeFocused();
  // Shown whole: inside the popover's body while it scrolls (it does here, the composer under
  // it), else on screen, spilling over the stage.
  await expect.poll(() => pickerOverflow(popover)).toBe(0);
  if (testInfo.project.name === "chromium") {
    // A mouse over the far end: its sticker turns into the live Squiggy in its art (U11).
    await popoverOptions.last().hover();
    const live = popoverOptions.last().getByTestId("picker-live-squiggy");
    await expect(live).toBeVisible();
    await expect(live.locator("[data-art]")).toHaveAttribute("data-art", "dislike");
  }
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(popover).toBeVisible();
  await expect(addButton(popoverBar)).toBeFocused();
});

test("on a phone, chips and Add are 44px targets that fit, and dark mode passes axe", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "The touch layout is the phone's.");
  await openWorld(page, ["love", "agree", "hmm", "wow", "good", "dislike"]);
  const bar = cardBar(page);
  const targets = bar.locator("[data-roving-key]");
  await expect(targets).toHaveCount(7);
  for (const box of await Promise.all(
    (await targets.all()).map((target) => target.boundingBox()),
  )) {
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  const list = page.getByRole("list", { name: "Active comments" });
  expect(await list.evaluate((node) => node.scrollWidth === node.clientWidth)).toBe(true);

  await addButton(bar).tap();
  await settled(picker(page));
  const box = await picker(page).boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error("no picker");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);

  const answer = saved(page, "DELETE");
  await chip(bar, "Wow").tap();
  await answer;
  await expect(bar.getByTestId("reaction-chip")).toHaveCount(5);

  await reloadInTheme(page, "dark");
  await showComments(page);
  await addButton(cardBar(page)).tap();
  await settled(picker(page));
  await settled(cardBar(page));
  const scan = await new AxeBuilder({ page }).include('[data-testid="reaction-bar"]').analyze();
  await testInfo.attach("reaction bar and picker, dark", {
    body: await card(page).screenshot(),
    contentType: "image/png",
  });
  expect(scan.violations).toEqual([]);
});
