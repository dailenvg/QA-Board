import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./test";
import { SIGNED_OUT } from "./auth-fixtures";
import {
  clickInComposer,
  createUrlProject,
  dropPin,
  mockCapture,
  mockFrameCheck,
  openFolder,
  shareImageProject,
  shareWorkspaceProject,
  showShareTab,
  skipReviewGuide,
} from "./squint-fixtures";
import { ageShareLink, shareWindowHours } from "./workspace-db";

const EMBEDDABLE = (baseURL: string | undefined) => ({
  verdict: "embeddable" as const,
  finalUrl: `${baseURL}/sandbox`,
  status: 200,
});

/** "1 day, 2 hours and 5 minutes" as the chip writes it: "1d 2h 5m" (zero units kept). */
function chipForm(spoken: string): string {
  const count = (unit: string) => spoken.match(new RegExp(`(\\d+) ${unit}`))?.[1] ?? "0";
  const [days, hours, minutes] = [count("day"), count("hour"), count("minute")];
  return Number(days) ? `${days}d ${hours}h ${minutes}m` : `${hours}h ${minutes}m`;
}

/** A signed-out browser of its own on the link, past the review guide. */
async function openAsGuest(browser: Browser, link: string, baseURL: string | undefined) {
  const context = await browser.newContext({ storageState: SIGNED_OUT });
  const guest = await context.newPage();
  await skipReviewGuide(guest);
  await mockFrameCheck(guest, EMBEDDABLE(baseURL));
  await guest.route("https://example.com/**", (route) => route.abort());
  expect((await guest.goto(link))?.status()).toBe(200);
  return { context, guest };
}

/** Waits for the share dialog's window change to reach the server. */
function windowSaved(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.url().endsWith("/share-link/settings") && response.request().method() === "PATCH",
  );
}

/** The guest's link refreshes on focus: until `state` shows on the countdown. */
async function refreshUntil(
  guest: Page,
  state: "open" | "closed" | "paused" | "finished",
): Promise<void> {
  await expect(async () => {
    await guest.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(guest.getByTestId("review-countdown")).toHaveAttribute("data-state", state, {
      timeout: 1_000,
    });
  }).toPass({ timeout: 15_000 });
}

test("a link set to 24 hours says so, and No limit takes the guest's countdown away", async ({
  page,
  browser,
  baseURL,
}) => {
  await mockFrameCheck(page, EMBEDDABLE(baseURL));
  await mockCapture(page);
  await openFolder(page);
  await createUrlProject(page, `${baseURL}/sandbox`, "Window review");
  await page.getByTestId("mode-comment").click();
  await expect(page.getByRole("img", { name: /^Snapshot of/ })).toBeVisible();

  // Opening Share makes the link, for 3 days; Settings makes it 24 hours.
  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  const urlField = dialog.getByTestId("copy-share-link");
  await expect(urlField).toHaveAttribute("data-url", /\/s\/[A-Za-z0-9_-]{43}$/);
  await expect(dialog.getByTestId("share-sync")).toHaveAttribute("data-sync", "synced");
  const link = (await urlField.getAttribute("data-url"))!;
  await showShareTab(dialog, "settings");
  const settings = dialog.getByTestId("share-settings-step");
  await expect(settings.getByTestId("review-window-72h")).toHaveAttribute("aria-checked", "true");
  const shortened = windowSaved(page);
  await settings.getByTestId("review-window-24h").click();
  expect((await shortened).status()).toBe(200);
  await expect(settings.getByTestId("review-window-24h")).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByTestId("review-window")).toContainText(
    /Open until .+\. Clients can comment for (1 day|23 hours)/,
  );

  const { context, guest } = await openAsGuest(browser, link, baseURL);
  await expect(guest.getByTestId("review-countdown")).toContainText(/(1d 0h 0m|23h \d+m) left/);

  // Owner and guest count down the same minutes.
  await expect
    .poll(async () => {
      const owner = (await dialog.getByTestId("review-window").textContent()) ?? "";
      const chip =
        (await guest
          .getByTestId("review-countdown")
          .locator('span[aria-hidden="true"]')
          .textContent()) ?? "";
      return `${chipForm(owner)} left` === chip.trim();
    })
    .toBe(true);

  // No limit: the owner's dialog and the server say so, and the guest's countdown goes.
  const saved = windowSaved(page);
  await settings.getByTestId("review-window-none").click();
  expect((await saved).status()).toBe(200);
  await expect(dialog.getByTestId("review-window")).toContainText("No time limit.");
  await expect(settings.getByTestId("review-window-none")).toHaveAttribute("aria-checked", "true");

  await guest.reload();
  await expect(guest.getByRole("heading", { level: 1, name: "Window review" })).toBeVisible();
  await expect(guest.getByTestId("review-countdown")).toHaveCount(0);
  await expect(guest.getByTestId("mode-comment")).not.toHaveAttribute("aria-disabled", "true");
  await context.close();
});

test("shortening an old link past its age asks first and closes it; a longer window reopens it", async ({
  page,
  browser,
  baseURL,
}) => {
  const { token, projectId } = await shareWorkspaceProject(page, "Aged review");
  // Created 30 hours ago: 42 of its 72 hours are left.
  await ageShareLink(projectId, 30);
  const { context, guest } = await openAsGuest(browser, `${baseURL}/s/${token}`, baseURL);
  await expect(guest.getByTestId("review-countdown")).toHaveAttribute("data-state", "open");

  await mockFrameCheck(page, {
    verdict: "embeddable",
    finalUrl: "https://example.com/",
    status: 200,
  });
  await page.route("https://example.com/**", (route) => route.abort());
  await page.goto(`/p/${projectId}`);
  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  await showShareTab(dialog, "settings");
  await expect(dialog.getByTestId("review-window")).toContainText(
    /Clients can comment for 1 day(,| and) 1[78] hours/,
  );

  // 24 hours ended six hours ago: the owner is asked before the review closes.
  await dialog.getByTestId("review-window-24h").click();
  const confirm = page.getByRole("dialog", { name: "Close the review now?" });
  await expect(confirm).toContainText("more than 24 hours ago");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog.getByTestId("review-window-72h")).toHaveAttribute("aria-checked", "true");
  expect(await shareWindowHours(projectId)).toBe(72);

  await dialog.getByTestId("review-window-24h").click();
  const saved = windowSaved(page);
  await confirm.getByRole("button", { name: "Change and close review" }).click();
  expect((await saved).status()).toBe(200);
  expect(await shareWindowHours(projectId)).toBe(24);
  await expect(dialog.getByTestId("review-window")).toContainText("Extend it to reopen");

  // The guest's next refresh brings the new deadline: read-only from then on.
  await refreshUntil(guest, "closed");
  await expect(guest.getByTestId("review-countdown")).toHaveText("Review closed");
  await expect(guest.getByTestId("mode-comment")).toHaveAttribute("aria-disabled", "true");

  // Extending needs no confirmation, and the review opens again.
  const extended = windowSaved(page);
  await dialog.getByTestId("review-window-7d").click();
  expect((await extended).status()).toBe(200);
  await expect(page.getByRole("dialog", { name: "Close the review now?" })).toHaveCount(0);
  await expect(dialog.getByTestId("review-window")).toContainText(/Clients can comment for 5 days/);
  await refreshUntil(guest, "open");
  await expect(guest.getByTestId("mode-comment")).not.toHaveAttribute("aria-disabled", "true");
  await context.close();
});

/** Waits for the owner's Pause or Extend to reach the server. */
function controlSaved(page: Page, control: "pause" | "extend") {
  return page.waitForResponse((response) => response.url().endsWith(`/share-link/${control}`));
}

/** The guest drops a pin on the image and sends `body` as Cleo; resolves with the post's status. */
async function guestPosts(guest: Page, body: string): Promise<number> {
  const composer = await dropPin(guest, { x: 160, y: 120 });
  const name = composer.getByLabel("Your name");
  if (await name.isVisible()) await name.fill("Cleo");
  const sent = guest.waitForResponse(
    (response) => response.url().endsWith("/comments") && response.request().method() === "POST",
  );
  await composer.getByLabel("Comment", { exact: true }).fill(body);
  await composer.getByLabel("Comment", { exact: true }).press("Enter");
  return (await sent).status();
}

test("pausing refuses the guest with the paused words, and resuming takes their comment, without a reload", async ({
  page,
  browser,
  baseURL,
}) => {
  const link = await shareImageProject(page, "pause-review.png");
  const { context, guest } = await openAsGuest(browser, link, baseURL);
  await expect(guest.getByRole("img", { name: /the image under review/ })).toBeVisible();

  // The owner pauses from Settings: the switch moves once the server has it.
  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  await showShareTab(dialog, "settings");
  const pausing = controlSaved(page, "pause");
  await dialog.getByTestId("share-pause-switch").click();
  expect((await pausing).status()).toBe(200);
  await expect(dialog.getByTestId("share-pause-switch")).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByTestId("share-pause-status")).toHaveText("Paused");
  await expect(dialog.getByTestId("share-pause-state")).toContainText(/^Paused since .+\. Clients/);
  await expect(dialog.getByTestId("review-window")).toContainText(
    "Comments stay paused until you resume them.",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("share-button")).toHaveAccessibleName(/comments paused/);
  const bar = page.getByTestId("review-state-notice");
  await expect(bar).toContainText("Comments paused since");

  // The guest's tab hasn't heard yet: the post is refused, keeps its words, and the page says why.
  expect(await guestPosts(guest, "Sent while paused")).toBe(403);
  const composer = guest.getByTestId("composer");
  await expect(composer.getByTestId("composer-send-error")).toHaveText(
    "Your comment wasn't sent: comments are paused. Copy your text to keep it.",
  );
  await expect(composer.getByLabel("Comment", { exact: true })).toHaveValue("Sent while paused");
  // The chips cross-fade: wait for the paused one alone.
  const chip = guest.getByTestId("review-countdown");
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveAttribute("data-state", "paused");
  await expect(chip).toHaveText("Comments paused");

  // Resume from the viewer's bar: it leaves, and a toast says so.
  await bar.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByText("Comments resumed. Clients can comment again.")).toBeVisible();
  await expect(bar).toHaveCount(0);

  // The guest's next refresh takes comments again: the same words go through.
  await refreshUntil(guest, "open");
  const sent = guest.waitForResponse(
    (response) => response.url().endsWith("/comments") && response.request().method() === "POST",
  );
  await clickInComposer(composer.getByRole("button", { name: "Retry" }));
  expect((await sent).status()).toBe(201);
  await expect(composer).toHaveCount(0);
  await context.close();
});

test("extending a closed link opens it to the guest, and a window chosen after asks before replacing it", async ({
  page,
  browser,
  baseURL,
}) => {
  const link = await shareImageProject(page, "extend-review.png");
  const projectId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  // Created 80 hours ago: its 3 days are over.
  await ageShareLink(projectId, 80);
  await page.reload();
  const { context, guest } = await openAsGuest(browser, link, baseURL);
  await expect(guest.getByTestId("review-countdown")).toHaveAttribute("data-state", "closed");
  await expect(guest.getByTestId("mode-comment")).toHaveAttribute("aria-disabled", "true");

  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  await expect(dialog.getByTestId("invite-error")).toContainText(
    "The review window has closed, so clients can't comment. Extend it in Settings, then send again.",
  );
  await showShareTab(dialog, "settings");
  await expect(dialog.getByTestId("review-window")).toContainText("Extend it to reopen");
  const extending = controlSaved(page, "extend");
  await dialog.getByTestId("extend-review-24h").click();
  expect((await extending).status()).toBe(200);
  await expect(dialog.getByTestId("review-window")).toContainText(
    /^Extended until .+\. Clients can comment for (1 day|23 hours)/,
  );
  await expect(dialog.getByTestId("review-window-status")).toContainText(/^Extended until /);

  // The guest's next refresh opens the review: their comment goes through.
  await refreshUntil(guest, "open");
  expect(await guestPosts(guest, "After the extension")).toBe(201);

  // Choosing a window now asks in place first: Keep sends nothing and keeps the extension.
  let windowChanges = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/share-link/settings")) windowChanges += 1;
  });
  await dialog.getByTestId("review-window-7d").click();
  const tile = dialog.getByTestId("replace-extension");
  await expect(tile).toContainText(
    /^Choosing 7 days replaces the extension until .+, which you can't restore\./,
  );
  await expect(dialog.getByTestId("review-window-7d")).toHaveAttribute("aria-checked", "true");
  await tile.getByRole("button", { name: "Keep extension" }).click();
  await expect(tile).toHaveCount(0);
  await expect(dialog.getByTestId("review-window-72h")).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByTestId("review-window-72h")).toBeFocused();
  expect(windowChanges).toBe(0);
  await expect(dialog.getByTestId("review-window")).toContainText(/^Extended until/);
  await context.close();
});

test("a guest finishes the review, the team sees it, approves and reopens it, and the guest comments again", async ({
  page,
  browser,
  baseURL,
}) => {
  const link = await shareImageProject(page, "sign-off-review.png");
  const { context, guest } = await openAsGuest(browser, link, baseURL);
  await expect(guest.getByRole("img", { name: /the image under review/ })).toBeVisible();
  expect(await guestPosts(guest, "One thing to fix")).toBe(201);

  // The guest finishes, as the name their comment used, with a note.
  await guest.getByRole("button", { name: "Finish review" }).click();
  const finishing = guest.getByTestId("finish-review-dialog");
  await expect(finishing).toContainText("Reviewers left 1 comment, still open.");
  await expect(finishing.getByTestId("finish-review-as")).toContainText("Finishing as Cleo");
  await finishing.getByLabel("Note (optional)").fill("Looks good apart from that.");
  const signing = guest.waitForResponse((response) => response.url().endsWith("/sign-off"));
  await finishing.getByTestId("finish-review-submit").click();
  expect((await signing).status()).toBe(201);
  await expect(finishing).toHaveCount(0);
  const chip = guest.getByTestId("review-countdown");
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveAttribute("data-state", "finished");
  await expect(chip).toHaveText("Review finished");
  await expect(guest.getByRole("button", { name: "Finish review" })).toHaveCount(0);
  await expect(guest.getByTestId("mode-comment")).toHaveAttribute("aria-disabled", "true");
  await expect(guest.getByTestId("review-countdown-status")).toHaveText(
    "You finished the review. You can still read every comment.",
  );

  // The team's next read brings it: the bar, the Share button, and the Share window's row.
  await page.reload();
  const bar = page.getByTestId("review-state-notice");
  await expect(bar).toHaveAttribute("data-state", "finished");
  await expect(bar).toContainText("Cleo finished the review");
  await expect(bar).toContainText("1 comment, 1 open");
  // Phones keep the note behind its toggle; wider screens show it.
  const showNote = bar.getByRole("button", { name: "Show note" });
  if (await showNote.isVisible()) await showNote.click();
  await expect(bar.getByTestId("sign-off-note")).toHaveText(
    "\u201cLooks good apart from that.\u201d",
  );
  await bar.getByRole("button", { name: "Mark as Approved" }).click();
  await expect(page.getByText("Stage set to Approved")).toBeVisible();
  await expect(bar.getByRole("button", { name: "Mark as Approved" })).toHaveCount(0);
  await expect(page.getByTestId("share-button")).toHaveAccessibleName(/review finished/);

  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  await showShareTab(dialog, "settings");
  const row = dialog.getByTestId("share-sign-off-row");
  await expect(row).toContainText("Cleo finished the review on");
  await expect(row).toContainText("1 comment, 1 open");
  await expect(dialog.getByTestId("share-pause-state")).toContainText("Reopen it first.");
  await row.getByRole("button", { name: "Reopen" }).click();
  const reopen = page.getByTestId("share-reopen-dialog");
  await expect(reopen).toContainText("Clients with the link can comment again.");
  const reopening = page.waitForResponse((response) =>
    response.url().endsWith("/share-link/reopen"),
  );
  await reopen.getByRole("button", { name: "Reopen review" }).click();
  expect((await reopening).status()).toBe(200);
  await expect(dialog.getByTestId("share-sign-off-status")).toContainText(
    /^Review reopened\. Clients can comment until /,
  );
  await expect(dialog.getByTestId("sign-off-history-toggle")).toBeFocused();
  await expect(dialog.getByTestId("share-sign-off-state")).toHaveText(
    "Not finished. Clients can finish the review from the link.",
  );

  // The guest's next refresh takes comments again.
  await refreshUntil(guest, "open");
  await expect(guest.getByRole("button", { name: "Finish review" })).toBeVisible();
  expect(await guestPosts(guest, "After the reopen")).toBe(201);
  await context.close();
});
