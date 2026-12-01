import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import { SIGNED_OUT } from "./auth-fixtures";
import {
  createImageProject,
  hideComments,
  openFolder,
  postComment,
  shareImageProject,
  showComments,
  skipReviewGuide,
} from "./squint-fixtures";
import { addWaitingClientComment } from "./workspace-db";

function card(page: Page, text: string): Locator {
  return page.getByTestId("comment-card").filter({ hasText: text });
}

function searchField(page: Page): Locator {
  return page
    .getByRole("search", { name: "Comments" })
    .getByRole("searchbox", { name: "Search comments" });
}

/** A pin on the stage, by its comment's number. */
function pin(page: Page, number: number): Locator {
  return page.getByRole("button", { name: `Comment ${number} by Ana`, exact: true });
}

test("a search narrows the comment list and the pins, and Escape brings them back", async ({
  page,
}) => {
  await openFolder(page);
  await createImageProject(page, "search.png");
  await postComment(page, "The logo is blurry.", { x: 100, y: 80 }, "Ana");
  await postComment(page, "The footer wraps.", { x: 300, y: 160 });
  await postComment(page, "Hero copy is long. Swap the LOGO too?", { x: 200, y: 240 });
  await showComments(page);

  const field = searchField(page);
  const cards = page.getByTestId("comment-card");
  await expect(cards).toHaveCount(3);
  await expect(page.getByTestId("comments-summary")).toHaveCount(0);

  // Case and accents fold away; every match is marked, and the pins follow the list.
  await field.fill("lógo");
  await expect(cards).toHaveCount(2);
  await expect(card(page, "The footer wraps.")).toHaveCount(0);
  await expect(pin(page, 2)).toHaveCount(0);
  await expect(pin(page, 1)).toHaveCount(1);
  await expect(pin(page, 3)).toHaveCount(1);
  await expect(card(page, "Hero copy").locator("mark")).toHaveText(["LOGO"]);
  await expect(page.getByTestId("tab-active")).toContainText("2");
  await expect(page.getByTestId("comments-shown")).toHaveText("2 comments match");
  await expect(page.getByTestId("comments-summary")).toContainText("2 of 3 comments");
  await expect(page.getByTestId("comment-view-indicator")).toBeVisible();

  // Escape clears it: every card and pin is back.
  await field.press("Escape");
  await expect(field).toHaveValue("");
  await expect(cards).toHaveCount(3);
  await expect(pin(page, 2)).toHaveCount(1);
  await expect(page.getByTestId("comments-summary")).toHaveCount(0);
  await expect(page.getByTestId("comment-view-indicator")).toHaveCount(0);

  // Nothing matches: the empty state quotes the query, and Clear search goes back to the field.
  await field.fill("sidebar");
  const empty = page.getByTestId("comments-empty");
  await expect(empty).toContainText("No comments match “sidebar”");
  await expect(empty).toContainText("Check the spelling, or try fewer letters.");
  await empty.getByRole("button", { name: "Clear search" }).click();
  await expect(field).toBeFocused();
  await expect(cards).toHaveCount(3);

  // `/` finds the field from anywhere; on a phone it opens the collapsed sheet first.
  await field.press("Escape");
  await expect(page.getByRole("heading", { name: "Comments", exact: true })).toBeFocused();
  await hideComments(page);
  await page.keyboard.press("/");
  await expect(searchField(page)).toBeFocused();
});

test("`/` leaves an open menu alone, and finds the field once it closes", async ({ page }) => {
  await openFolder(page);
  await createImageProject(page, "search-menu.png");
  await postComment(page, "The logo is blurry.", { x: 100, y: 80 }, "Ana");
  await showComments(page);

  await page.getByRole("button", { name: "Sort and filter" }).click();
  const menu = page.getByRole("menu", { name: "Sort and filter" });
  const focusedOption = menu.locator(":focus");
  await expect(focusedOption).toHaveCount(1);
  await page.keyboard.press("/");
  await expect(searchField(page)).not.toBeFocused();
  await expect(menu).toBeVisible();
  await expect(focusedOption).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await page.keyboard.press("/");
  await expect(searchField(page)).toBeFocused();
});

test("posting a comment the search would hide clears the search; one it finds keeps it", async ({
  page,
}) => {
  await openFolder(page);
  await createImageProject(page, "search-post.png");
  await postComment(page, "The logo is blurry.", { x: 100, y: 80 }, "Ana");
  await postComment(page, "The footer wraps.", { x: 300, y: 160 });
  await showComments(page);
  const field = searchField(page);
  const cards = page.getByTestId("comment-card");
  await field.fill("logo");
  await expect(cards).toHaveCount(1);

  await hideComments(page);
  await postComment(page, "Swap the logo too.", { x: 200, y: 240 });
  await showComments(page);
  await expect(field).toHaveValue("logo");
  await expect(cards).toHaveCount(2);

  await hideComments(page);
  await postComment(page, "Hero copy is long.", { x: 250, y: 100 });
  await showComments(page);
  await expect(field).toHaveValue("");
  await expect(cards).toHaveCount(4);
  await expect(card(page, "Hero copy is long.")).toBeVisible();
});

test("a team link to a guest's comment the search hides clears the search once the pull brings it", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  await shareImageProject(page, "search-link.png");
  const projectId = new URL(page.url()).pathname.split("/").pop()!;
  await postComment(page, "The footer wraps.", { x: 300, y: 160 }, "Ana");
  // Leave the viewer, so nothing of the team's pulls the guest's comment before the link is opened.
  await page.goto("about:blank");
  await addWaitingClientComment(projectId, {
    id: "search-link-guest",
    body: "Is this the final logo?",
    author: "Cleo",
    createdAt: Date.now(),
  });

  // The first pull waits until a search that hides the guest's comment is on.
  let pullAsked!: () => void;
  const pulling = new Promise<void>((done) => (pullAsked = done));
  let releasePull!: () => void;
  const released = new Promise<void>((done) => (releasePull = done));
  await page.route(
    (url) => url.pathname.endsWith("/changes"),
    async (route) => {
      pullAsked();
      await released;
      await route.continue();
    },
  );
  await page.goto(`/p/${projectId}?comment=search-link-guest`);
  await pulling;
  await showComments(page);
  const field = searchField(page);
  const cards = page.getByTestId("comment-card");
  await field.fill("footer");
  // Applied once typing pauses: only then does the list say how far it's narrowed.
  await expect(page.getByTestId("comments-summary")).toBeVisible();

  releasePull();
  await expect(page.getByTestId("pin-popover")).toContainText("Is this the final logo?");
  await expect(field).toHaveValue("");
  await expect(cards).toHaveCount(2);
});

async function guestBrowser(page: Page): Promise<{ client: Page; close: () => Promise<void> }> {
  const context = await page.context().browser()!.newContext({ storageState: SIGNED_OUT });
  const client = await context.newPage();
  await skipReviewGuide(client);
  return { client, close: () => context.close() };
}

test("a guest searches a review link, replies included", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "One desktop browser is enough for this.");
  await openFolder(page);
  await createImageProject(page, "guest-search.png");
  await postComment(page, "The logo is blurry.", { x: 100, y: 80 }, "Ana");
  await postComment(page, "The footer wraps.", { x: 300, y: 160 });
  await showComments(page);
  // The comment just posted is the one selected, with its Reply button.
  const footer = card(page, "The footer wraps.");
  await footer.getByRole("button", { name: "Reply", exact: true }).click();
  const box = footer.getByRole("textbox", { name: "Reply", exact: true });
  const posted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith("/replies") &&
      response.request().method() === "POST",
  );
  await box.fill("Same logo issue down here.");
  await box.press("Enter");
  expect((await posted).status()).toBe(201);

  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  const link = (await dialog.getByTestId("copy-share-link").getAttribute("data-url"))!;
  await expect(dialog.getByTestId("share-sync")).toHaveAttribute("data-sync", "synced");
  await page.keyboard.press("Escape");

  const { client, close } = await guestBrowser(page);
  await client.goto(link);
  await showComments(client);
  await searchField(client).fill("LOGO");
  const guestCards = client.getByTestId("comment-card");
  await expect(guestCards).toHaveCount(2);
  await expect(card(client, "The logo is blurry.").locator("mark")).toHaveText(["logo"]);

  // The footer matched only in its reply: its collapsed thread says so, read with the card.
  const guestFooter = card(client, "The footer wraps.");
  await expect(guestFooter.getByTestId("reply-summary-matching")).toHaveText(/1 matching/);
  await expect(guestFooter.locator("[data-card-select]")).toHaveAccessibleDescription(
    /1 reply, 1 matching your search/,
  );
  // Opened, the thread marks the reply instead.
  await guestFooter.locator("[data-card-select]").click();
  await expect(guestFooter.getByTestId("reply-body").locator("mark")).toHaveText(["logo"]);
  await expect(guestFooter.getByTestId("reply-summary")).toHaveCount(0);

  // An author's name is searched too.
  await searchField(client).fill("ana");
  await expect(guestCards).toHaveCount(2);
  await searchField(client).fill("footer");
  await expect(guestCards).toHaveCount(1);
  await expect(client.getByTestId("comments-shown")).toHaveText("1 comment matches");
  await close();
});
