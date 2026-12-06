import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import { SIGNED_OUT } from "./auth-fixtures";
import { E2E_COMPANY } from "./e2e-env";
import {
  DEFAULT_FOLDER,
  mockFrameCheck,
  offFolderLink,
  onFolderLink,
  openFolder,
  shareImageProject,
  shareWorkspaceProject,
  showShareTab,
} from "./squint-fixtures";
import { ageShareLink } from "./workspace-db";

const PROJECT = "Spring Campaign";
const CLIENT = "Acme Studio";

/** Opens the owner's Share window on a project shared through the workspace API. */
async function openShareWindow(page: Page, projectId: string): Promise<Locator> {
  await mockFrameCheck(page, {
    verdict: "embeddable",
    finalUrl: "https://example.com/",
    status: 200,
  });
  await page.route("https://example.com/**", (route) => route.abort());
  await page.goto(`/p/${projectId}`);
  await page.getByTestId("share-button").click();
  const dialog = page.getByTestId("share-dialog");
  await expect(dialog).toBeVisible();
  await showShareTab(dialog, "invite");
  return dialog;
}

function invitesAnswer(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.url().endsWith("/share-link/invites") && response.request().method() === "POST",
  );
}

test("the owner names the client and emails the link, and the guest's invitation names them", async ({
  page,
  browser,
}) => {
  const { token, projectId } = await shareWorkspaceProject(page, PROJECT);
  const dialog = await openShareWindow(page, projectId);
  // Enter saves the client's name.
  const name = dialog.getByLabel("Client name");
  await name.fill(CLIENT);
  const named = page.waitForResponse(
    (response) =>
      response.url().endsWith("/share-link/settings") && response.request().method() === "PATCH",
  );
  await name.press("Enter");
  expect((await named).status()).toBe(200);
  await expect(dialog.getByTestId("client-name-status")).toHaveText("Saved");

  // Chips: what isn't an address is marked and explained, and holds Send back.
  const emails = dialog.getByLabel("Email them the link");
  const chips = dialog.getByTestId("invite-chip");
  const send = dialog.getByTestId("send-invites");
  await expect(dialog.getByTestId("invites-sent")).toHaveText("No invites sent yet");
  await emails.fill("not-an-email");
  await emails.press("Enter");
  await expect(chips).toHaveCount(1);
  await expect(chips.first()).toHaveAttribute("data-problem", "invalid");
  await expect(dialog).toContainText(`"not-an-email" isn't an email address.`);
  await expect(send).toHaveAttribute("aria-disabled", "true");
  await dialog.getByRole("button", { name: "Remove not-an-email" }).click();
  await expect(chips).toHaveCount(0);
  await expect(emails).toBeFocused();

  // A comma ends an address; Backspace in the empty field takes the last chip back.
  await emails.fill("ana@acme.studio, owner@e2e.test,");
  await expect(chips).toHaveCount(2);
  await emails.press("Backspace");
  await expect(chips).toHaveCount(1);
  await emails.fill(`${E2E_COMPANY.email},`);
  await expect(chips).toHaveCount(2);
  await expect(send).toHaveText("Send 2 invites");

  // The e2e server is a preview: it only emails the workspace's members.
  const refused = invitesAnswer(page);
  await send.click();
  expect((await refused).status()).toBe(403);
  await expect(chips.filter({ hasText: "ana@acme.studio" })).toHaveAttribute(
    "data-problem",
    "outside",
  );
  await expect(dialog).toContainText("This preview site only emails people in your workspace.");
  await dialog.getByRole("button", { name: "Remove ana@acme.studio" }).click();

  // The owner's own address goes (the email is skipped without Resend), and the count follows.
  const sent = invitesAnswer(page);
  await send.click();
  expect((await sent).status()).toBe(200);
  await expect(
    page.getByTestId("toast").filter({ hasText: "Invite sent to 1 person." }),
  ).toBeVisible();
  await expect(dialog.getByTestId("invites-sent")).toHaveText("Sent to 1 person so far");
  await expect(chips).toHaveCount(0);

  // The guest's invitation and the link's preview name the client.
  const unfurl = await page.request.get(`/s/${token}`);
  expect(await unfurl.text()).toContain(
    `${E2E_COMPANY.name} invited ${CLIENT} to review ${PROJECT}`,
  );
  const context = await browser.newContext({ storageState: SIGNED_OUT });
  const guest = await context.newPage();
  await mockFrameCheck(guest, {
    verdict: "embeddable",
    finalUrl: "https://example.com/",
    status: 200,
  });
  await guest.route("https://example.com/**", (route) => route.abort());
  await guest.goto(`/s/${token}`);
  const guide = guest.getByRole("dialog", { name: "How it works" });
  await expect(guide).toHaveAccessibleDescription(
    new RegExp(`^${E2E_COMPANY.name} has invited ${CLIENT} to review ${PROJECT}\\.`),
  );
  await context.close();
});

test("Messages carries the invitation message, and Copy link copies the link", async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  const { token, projectId } = await shareWorkspaceProject(page, PROJECT);
  const dialog = await openShareWindow(page, projectId);
  const ways = dialog.getByTestId("share-other-ways");
  // Only Messages and Copy link: Slack, ClickUp and the system share sheet are gone.
  await expect(ways.getByRole("link")).toHaveCount(1);
  await expect(ways.getByRole("button")).toHaveCount(1);

  const href = (await dialog.getByTestId("share-via-messages").getAttribute("href")) ?? "";
  expect(href.startsWith("sms:?&body=")).toBe(true);
  const message = decodeURIComponent(href.slice("sms:?&body=".length));
  expect(message.split("\n").slice(0, 4)).toEqual([
    "Hi,",
    "",
    `${E2E_COMPANY.name} has invited you to review ${PROJECT}:`,
    `${baseURL}/s/${token}`,
  ]);
  expect(message).toContain("You have about 3 days to comment.");
  expect(message).not.toContain("password");

  const status = dialog.getByTestId("share-other-ways-status");
  await dialog.getByTestId("copy-share-link").click();
  await expect(status).toHaveText("Link copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/s/${token}`);
});

test("a closed review holds Send, and Go to settings takes the keyboard to Extend", async ({
  page,
}) => {
  const { projectId } = await shareWorkspaceProject(page, PROJECT);
  // Created 80 hours ago: its 3 days are over.
  await ageShareLink(projectId, 80);
  const dialog = await openShareWindow(page, projectId);
  const error = dialog.getByTestId("invite-error");
  await expect(error).toContainText("The review window has closed");
  await expect(error).toHaveAttribute("role", "alert");

  // Send stays off: nothing goes, however it's pressed.
  let sends = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/share-link/invites")) sends += 1;
  });
  const emails = dialog.getByLabel("Email them the link");
  await emails.fill(`${E2E_COMPANY.email},`);
  const send = dialog.getByTestId("send-invites");
  await expect(send).toHaveAttribute("aria-disabled", "true");
  // aria-disabled keeps it focusable and clickable: Playwright's click would wait for it to enable.
  await send.dispatchEvent("click");
  await expect(dialog.getByTestId("invite-chip")).toHaveCount(1);
  expect(sends).toBe(0);

  // On a phone the Settings tab opens first; the first Extend button takes focus once it's there.
  const goTo = error.getByRole("button", { name: "Go to settings" });
  await goTo.focus();
  await page.keyboard.press("Enter");
  const extend = dialog.getByTestId("share-settings-step").getByTestId("extend-review-24h");
  await expect(extend).toBeFocused();
  expect(
    await page.evaluate(() =>
      Boolean(document.activeElement?.closest('[data-testid="share-dialog"]')),
    ),
  ).toBe(true);
});

test("on a phone, the Invite and Settings tabs keep the sheet one height", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phones only: wider windows show both steps at once.");
  const { projectId } = await shareWorkspaceProject(page, PROJECT);
  const dialog = await openShareWindow(page, projectId);
  const height = async () => (await dialog.boundingBox())?.height;
  const invite = await height();
  await showShareTab(dialog, "settings");
  await expect(dialog.getByTestId("share-settings-step")).toBeVisible();
  expect(await height()).toBe(invite);
  await showShareTab(dialog, "invite");
  await expect(dialog.getByTestId("share-invite-step")).toBeVisible();
  expect(await height()).toBe(invite);
});

test("Share folder emails its link only to members on a preview, and says so in the dialog", async ({
  page,
  baseURL,
}) => {
  await shareImageProject(page, "launch.png");
  const token = await onFolderLink(page);
  await openFolder(page);
  await page.getByTestId("folder-share-button").click();
  const dialog = page.getByTestId("folder-share-dialog");
  await showShareTab(dialog, "invite");
  await expect(dialog.getByTestId("invites-sent")).toHaveText("No invites sent yet");

  // The folder's invitation as a message: its name, its link and the projects on it.
  const href = (await dialog.getByTestId("share-via-messages").getAttribute("href")) ?? "";
  const message = decodeURIComponent(href.slice("sms:?&body=".length));
  expect(message).toContain(
    `${E2E_COMPANY.name} has invited you to review ${DEFAULT_FOLDER.name}:`,
  );
  expect(message).toContain(`${baseURL}/s/${token}`);
  expect(message).toContain("The link has 1 project to review.");

  // The e2e server is a preview: an address outside the workspace is marked, and nothing goes.
  const emails = dialog.getByLabel("Email them the link");
  const chips = dialog.getByTestId("invite-chip");
  await emails.fill(`ana@acme.studio, ${E2E_COMPANY.email},`);
  await expect(chips).toHaveCount(2);
  const send = dialog.getByTestId("send-invites");
  const refused = invitesAnswer(page);
  await send.click();
  expect((await refused).status()).toBe(403);
  await expect(chips.filter({ hasText: "ana@acme.studio" })).toHaveAttribute(
    "data-problem",
    "outside",
  );
  await expect(dialog.getByTestId("invites-sent")).toHaveText("No invites sent yet");

  // The member's own address goes; the dialog's status says so, never a toast, and the count follows.
  await dialog.getByRole("button", { name: "Remove ana@acme.studio" }).click();
  const sent = invitesAnswer(page);
  await send.click();
  const answer = await sent;
  expect(answer.url()).toContain(`/folders/${DEFAULT_FOLDER.id}/share-link/invites`);
  expect(answer.status()).toBe(200);
  await expect(page.getByTestId("folder-share-status")).toHaveText("Invite sent to 1 person.");
  await expect(dialog.getByTestId("invites-sent")).toHaveText("Sent to 1 person so far");
  await expect(chips).toHaveCount(0);
  await expect(page.getByTestId("toast")).toHaveCount(0);
  // Said under Send too, until the field changes.
  const line = dialog.getByTestId("invite-sent-line");
  await expect(line).toHaveText("Invite sent to 1 person.");
  await emails.pressSequentially("le");
  await expect(line).toHaveCount(0);
});

test("Share folder holds Send on an empty link, and says why when its link is gone", async ({
  page,
}) => {
  await shareImageProject(page, "launch.png");
  await onFolderLink(page);
  await openFolder(page);
  await page.getByTestId("folder-share-button").click();
  const dialog = page.getByTestId("folder-share-dialog");
  const status = page.getByTestId("folder-share-status");
  const gone = dialog.getByTestId("folder-share-gone");
  await showShareTab(dialog, "invite");
  // The dialog's own read has landed: the revoke below can't race it.
  await expect(dialog.getByTestId("folder-share-entries-toggle")).toHaveText(/On the link \(1\)/);

  // Revoked behind the dialog: Send finds it gone, and View 1 says why, read once by the status.
  await offFolderLink(page);
  await dialog.getByLabel("Email them the link").fill(`${E2E_COMPANY.email},`);
  const answer = invitesAnswer(page);
  await dialog.getByTestId("send-invites").click();
  expect((await answer).status()).toBe(404);
  const afterSend =
    "This folder link no longer works, so nothing was sent. It was revoked, or the server no longer has it. Create a new link to share again.";
  await expect(gone).toHaveText(afterSend);
  await expect(gone).toHaveAttribute("aria-live", "off");
  await expect(status).toHaveText(afterSend);
  await expect(dialog.getByRole("checkbox").first()).toBeFocused();

  // A new link, with nothing ticked: the note goes, and Send waits for a project.
  await dialog.getByTestId("folder-share-create").click();
  await expect(dialog.getByTestId("folder-share-ready")).toBeVisible();
  await expect(gone).toHaveCount(0);
  await showShareTab(dialog, "invite");
  const blocker = dialog.getByTestId("invite-error");
  await expect(blocker).toContainText("This link has no projects yet. Add one to send it.");
  await expect(dialog.getByTestId("send-invites")).toHaveAttribute("aria-disabled", "true");
  // Read with Send, not announced; nothing to invite anyone to, so only Copy link stays.
  await expect(blocker).not.toHaveAttribute("role", "alert");
  await expect(dialog.getByTestId("share-via-messages")).toHaveCount(0);

  // Its Add opens the Add view, as "Not on the link yet"'s does, focus on the first box.
  await blocker.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByTestId("folder-share-add")).toBeVisible();
  await expect(dialog.getByRole("checkbox").first()).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog.getByTestId("folder-share-ready")).toBeVisible();
  await showShareTab(dialog, "invite");

  // Gone again, under a setting this time.
  await offFolderLink(page);
  await dialog.getByLabel("Client name").fill("Bravo Co");
  await dialog.getByLabel("Client name").press("Enter");
  await expect(gone).toHaveText(
    "This folder link no longer works. It was revoked, or the server no longer has it. Create a new link to share again.",
  );
  await expect(dialog.getByRole("checkbox").first()).toBeFocused();
});
