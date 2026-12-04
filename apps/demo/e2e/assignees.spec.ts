import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import { SIGNED_OUT } from "./auth-fixtures";
import { addDisposableMember, scheduleOwnDeletion, type DisposableAccount } from "./account-db";
import { OWNER, team } from "./members-fixtures";
import {
  addDefaultFolder,
  DEFAULT_FOLDER,
  mockCapture,
  mockFrameCheck,
  showComments,
} from "./squint-fixtures";

/*
 * Assignees (M4b-4 PR 4, §8.5): any member assigns a comment from its More menu, "Assign to me"
 * at once or anyone through AssignDialog, with Undo; the card says who ("Assigned to you"), and
 * Sort and filter's "Assigned to me" finds the viewer's. Each test has a workspace of its own,
 * Olga's, with Ben Ito as a member.
 */

test.use({ storageState: SIGNED_OUT });

const BEN = "Ben Ito";

/** Olga's workspace with Ben, signed in as Olga on `page`, and a website project with two comments. */
async function assignWorld(
  page: Page,
  label: string,
  baseURL: string | undefined,
): Promise<{ owner: DisposableAccount; ben: DisposableAccount; projectId: string }> {
  const { owner } = await team(page, label, baseURL);
  const ben = await addDisposableMember(owner, label, { name: BEN });
  await addDefaultFolder(page, owner.workspaceId);
  const projectId = `assign-${Date.now().toString(36)}`;
  const api = `/api/w/${owner.workspaceId}/projects`;
  const site = { kind: "url", url: `${baseURL}/sandbox` };
  const created = await page.request.post(api, {
    data: { id: projectId, folderId: DEFAULT_FOLDER.id, name: "Assign page", source: site },
  });
  expect(created.status()).toBe(201);
  for (const [id, body, x] of [
    ["c-logo", "Fix the logo.", 10],
    ["c-footer", "Tighten the footer.", 40],
  ] as const) {
    const comment = { id, x, y: 10, body, author: OWNER };
    const posted = await page.request.post(`${api}/${projectId}/comments`, { data: comment });
    expect(posted.status()).toBe(201);
  }
  await mockFrameCheck(page, {
    verdict: "embeddable",
    finalUrl: `${baseURL}/sandbox`,
    status: 200,
  });
  await mockCapture(page);
  await page.goto(`/p/${projectId}`);
  await showComments(page);
  return { owner, ben, projectId };
}

const card = (page: Page, text: string): Locator =>
  page.getByTestId("comment-card").filter({ hasText: text });

const toast = (page: Page, text: string): Locator =>
  page.getByTestId("toast").filter({ hasText: text });

/** Opens comment `n`'s More menu on `scope` (its card, or the pin's popover) and picks `item`. */
async function fromMore(page: Page, scope: Locator, n: number, item: string): Promise<void> {
  await scope.getByRole("button", { name: `Actions for comment ${n}`, exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

const assignDialog = (page: Page, n: number): Locator =>
  page.getByRole("dialog", { name: `Assign comment ${n}` });

/** A person's row in AssignDialog, by the name it shows. */
const option = (dialog: Locator, name: string): Locator =>
  dialog.getByTestId("assign-picker-option").filter({ hasText: name });

async function showOnly(page: Page, choice: "Everyone" | "Assigned to me"): Promise<void> {
  await page.getByRole("button", { name: "Sort and filter" }).click();
  await page
    .getByRole("group", { name: "People" })
    .getByRole("menuitemradio", { name: choice })
    .click();
}

test("Assign to me takes a comment with Undo, and AssignDialog reassigns and unassigns it", async ({
  page,
  baseURL,
}, testInfo) => {
  const { projectId } = await assignWorld(page, testInfo.project.name, baseURL);
  const logo = card(page, "Fix the logo.");
  const chip = logo.getByTestId("comment-assignee");

  // Assign to me: the chip says "you" at once, and the toast's Undo takes it back.
  await fromMore(page, logo, 1, "Assign to me");
  await expect(chip).toHaveText("Assigned to you");
  await expect(chip).toHaveAttribute("data-you", "true");
  await toast(page, "Comment 1 assigned to you").getByRole("button", { name: "Undo" }).click();
  await expect(chip).toHaveCount(0);

  // Assign… lists everyone with a name, Unassigned first and checked, with no filter for two.
  await fromMore(page, logo, 1, "Assign…");
  const dialog = assignDialog(page, 1);
  await expect(dialog.getByRole("group", { name: "Assign to" })).toBeVisible();
  await expect(dialog.getByRole("radio")).toHaveCount(3);
  await expect(dialog.getByRole("radio", { name: "Unassigned" })).toBeChecked();
  await expect(dialog.getByRole("radio", { name: `${OWNER} (you)` })).toBeVisible();
  await expect(dialog.getByRole("searchbox")).toHaveCount(0);
  await option(dialog, BEN).click();
  await expect(dialog.getByRole("radio", { name: BEN })).toBeChecked();
  await dialog.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(toast(page, `Comment 1 assigned to ${BEN}`)).toBeVisible();
  await expect(chip).toHaveText(`Assigned to ${BEN}`);
  await expect(chip).not.toHaveAttribute("data-you", "true");

  // The server has it: after a reload the chip is there, and More offers Reassign….
  await page.goto(`/p/${projectId}`);
  await showComments(page);
  await expect(chip).toHaveText(`Assigned to ${BEN}`);
  await fromMore(page, logo, 1, "Reassign…");
  await expect(dialog.getByRole("radio", { name: BEN })).toBeChecked();

  // Unassigned turns the button into Unassign.
  await option(dialog, "Unassigned").click();
  await dialog.getByRole("button", { name: "Unassign", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(toast(page, "Comment 1 unassigned")).toBeVisible();
  await expect(chip).toHaveCount(0);
  await expect(card(page, "Tighten the footer.").getByTestId("comment-assignee")).toHaveCount(0);
});

test("Assigned to me shows only the viewer's comments, and an empty tab offers Show all", async ({
  page,
  baseURL,
}, testInfo) => {
  await assignWorld(page, testInfo.project.name, baseURL);
  const cards = page.getByTestId("comment-card");
  await fromMore(page, card(page, "Fix the logo."), 1, "Assign to me");
  await expect(card(page, "Fix the logo.").getByTestId("comment-assignee")).toBeVisible();

  await showOnly(page, "Assigned to me");
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Fix the logo.");
  await expect(page.getByTestId("comments-shown")).toHaveText("1 comment shown");
  await expect(page.getByTestId("comments-summary")).toContainText("1 of 2 comments");

  // Unassigned from the filtered list, it leaves it: the tab says why, and Show all brings both.
  await fromMore(page, card(page, "Fix the logo."), 1, "Reassign…");
  const dialog = assignDialog(page, 1);
  await option(dialog, "Unassigned").click();
  await dialog.getByRole("button", { name: "Unassign", exact: true }).click();
  const empty = page.getByTestId("comments-empty");
  await expect(empty).toContainText("No comments assigned to you here");
  // On a phone the toast sits over the sheet's empty state until it goes (4 s, paused while the
  // pointer rests on it, as Unassign's did).
  const unassigned = toast(page, "Comment 1 unassigned");
  await expect(unassigned).toBeVisible();
  await page.mouse.move(1, 1);
  await expect(unassigned).toHaveCount(0);
  await empty.getByRole("button", { name: "Show all" }).click();
  await expect(cards).toHaveCount(2);
  await expect(page.getByTestId("comment-view-indicator")).toHaveCount(0);
});

test("the keyboard assigns through the dialog, and Escape leaves it as it was", async ({
  page,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "A desktop keyboard is enough for this.");
  await assignWorld(page, testInfo.project.name, baseURL);
  const logo = card(page, "Fix the logo.");
  const more = logo.getByRole("button", { name: "Actions for comment 1", exact: true });
  const dialog = assignDialog(page, 1);

  /** Opens More from the keyboard and moves down to `item`, then presses Enter. */
  async function choose(item: string) {
    await more.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "Actions for comment 1" });
    const target = menu.getByRole("menuitem", { name: item, exact: true });
    for (
      let step = 0;
      step < 12 && !(await target.evaluate((node) => node === document.activeElement));
      step += 1
    ) {
      await page.keyboard.press("ArrowDown");
    }
    await expect(target).toBeFocused();
    await page.keyboard.press("Enter");
  }

  // Focus starts on the checked radio; arrows move the pick without saving; Enter saves it.
  await choose("Assign…");
  await expect(dialog.getByRole("radio", { name: "Unassigned" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("radio", { name: BEN })).toBeChecked();
  await expect(logo.getByTestId("comment-assignee")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(logo.getByTestId("comment-assignee")).toHaveText(`Assigned to ${BEN}`);
  await expect(more).toBeFocused();

  // Escape closes it with nothing changed, focus back on More.
  await choose("Reassign…");
  await expect(dialog.getByRole("radio", { name: BEN })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(logo.getByTestId("comment-assignee")).toHaveText(`Assigned to ${BEN}`);
  await expect(more).toBeFocused();
});

test("a save that fails is rolled back with Retry, and the dialog says who left", async ({
  page,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  const { ben } = await assignWorld(page, testInfo.project.name, baseURL);
  const logo = card(page, "Fix the logo.");
  const chip = logo.getByTestId("comment-assignee");
  let failNext = true;
  await page.route("**/comments/c-logo", async (route) => {
    const assigning = route.request().method() === "PATCH";
    if (assigning && failNext) {
      failNext = false;
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

  // From More: the chip shows, then goes back once the save fails; Retry saves it and says so.
  await fromMore(page, logo, 1, "Assign to me");
  const failed = toast(page, "Couldn't change the assignee.");
  await expect(failed).toBeVisible();
  await expect(chip).toHaveCount(0);
  await failed.getByRole("button", { name: "Retry" }).click();
  await expect(toast(page, "Comment 1 assigned to you")).toBeVisible();
  await expect(chip).toHaveText("Assigned to you");

  // In the dialog: it stays open, says so, and offers Try again, which saves.
  failNext = true;
  await fromMore(page, logo, 1, "Reassign…");
  const dialog = assignDialog(page, 1);
  await option(dialog, BEN).click();
  await dialog.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(dialog.getByTestId("assign-alert")).toHaveText(
    "The comment wasn't assigned. Check your connection and try again.",
  );
  await expect(chip).toHaveText("Assigned to you");
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(chip).toHaveText(`Assigned to ${BEN}`);

  // Ben leaves while the dialog is open on someone else's comment: it names him, and he's gone.
  await scheduleOwnDeletion(ben.email);
  const footer = card(page, "Tighten the footer.");
  await fromMore(page, footer, 2, "Assign…");
  const second = assignDialog(page, 2);
  await option(second, BEN).click();
  await second.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(second.getByTestId("assign-alert")).toHaveText(
    `${BEN} isn't in this workspace any more. The list is up to date now, so pick someone else.`,
  );
  await expect(second.getByRole("radio", { name: BEN })).toHaveCount(0);
  await expect(second.getByRole("radio", { name: "Unassigned" })).toBeChecked();
  await expect(footer.getByTestId("comment-assignee")).toHaveCount(0);
});

test("from the pin's popover too, the chip shows there and on the card", async ({
  page,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  await assignWorld(page, testInfo.project.name, baseURL);
  await page.getByRole("button", { name: `Comment 1 by ${OWNER}`, exact: true }).click();
  const popover = page.getByTestId("pin-popover");
  await fromMore(page, popover, 1, "Assign to me");
  await expect(popover.getByTestId("comment-assignee")).toHaveText("Assigned to you");
  await expect(card(page, "Fix the logo.").getByTestId("comment-assignee")).toHaveText(
    "Assigned to you",
  );
});
