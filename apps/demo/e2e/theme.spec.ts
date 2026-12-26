import { sessionCookie, SIGNED_OUT } from "./auth-fixtures";
import { E2E_ADMIN } from "./e2e-env";
import { accountCard } from "./squint-fixtures";
import { expect, test } from "./test";

test("dark mode, in the account menu, switches the theme in place and persists across reloads", async ({
  page,
  isMobile,
}) => {
  // On every page's sidebar on desktop; on Account on phones and tablets.
  await page.goto(isMobile ? "/account/profile" : "/");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "light");

  const trigger = accountCard(page).getByTestId("account-menu");
  await trigger.click();
  const darkMode = page.getByRole("menuitemcheckbox", { name: "Dark mode" });
  await expect(darkMode).toHaveAttribute("aria-checked", "false");
  await darkMode.click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  // A setting toggles in place: the menu stays open on it.
  await expect(darkMode).toHaveAttribute("aria-checked", "true");
  await expect(darkMode).toBeFocused();

  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");

  // By keyboard: arrows step over the separator, Home and End reach the ends, Escape goes back.
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  const account = page.getByRole("menuitem", { name: "Account" });
  await expect(account).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(darkMode).toBeFocused();
  await expect(darkMode).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("sign-out")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(account).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByTestId("sign-out")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(darkMode).toBeFocused();
  await page.keyboard.press("Space");
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(darkMode).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(darkMode).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "light");
});

test("the toggle in the account settings' own shell switches the theme too", async ({
  browser,
  baseURL,
}) => {
  // The admin, in no workspace: no sidebar or bar there, so the shell's header has the toggle.
  const context = await browser.newContext({ storageState: SIGNED_OUT });
  await context.addCookies([await sessionCookie(E2E_ADMIN.email, baseURL ?? "")]);
  const page = await context.newPage();
  await page.goto("/account/profile");
  const html = page.locator("html");
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await context.close();
});

test("the account menu opens where there's room, clear of its trigger, and stays on screen", async ({
  page,
  isMobile,
}) => {
  // Above the trigger at the sidebar's foot; below it at the top of Account.
  await page.goto(isMobile ? "/account/profile" : "/");
  const trigger = accountCard(page).getByTestId("account-menu");
  await trigger.scrollIntoViewIfNeeded();
  const box = await trigger.boundingBox();
  expect(box && box.width >= 44 && box.height >= 44).toBe(true);
  await trigger.click();
  const menu = page.getByRole("menu", { name: "Account menu" });
  await expect(menu).toBeVisible();
  // Polled: the menu pops in from slightly smaller, and Account's card is still rising into place.
  await expect
    .poll(async () => {
      const [rect, anchor] = await Promise.all([menu.boundingBox(), trigger.boundingBox()]);
      const viewport = page.viewportSize();
      if (!rect || !anchor || !viewport) return false;
      return (
        rect.y >= 0 &&
        (isMobile
          ? rect.y >= anchor.y + anchor.height - 1
          : rect.y + rect.height <= anchor.y + 1) &&
        rect.y + rect.height <= viewport.height &&
        rect.x >= 0 &&
        rect.x + rect.width <= viewport.width
      );
    })
    .toBe(true);
});
