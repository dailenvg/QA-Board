import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { routeSiteAccess } from "../lib/capture/capture-access";
import { asApp } from "./as-app";
import { LIVE_STUB_URL } from "./e2e-env";
import { liveFrame, mintApart } from "./live-fixtures";
import { DEFAULT_FOLDER, mockCapture, shareWorkspaceProject } from "./squint-fixtures";
import { expect, test } from "./test";
import { e2eWorkspaceId, setLiveWebsites } from "./workspace-db";

/**
 * Site access (M5 PR 5): a member saves a way past a protected preview's login, and the live
 * site and this server's snapshots get past it. The stub's /vercel, /basic and /header answer
 * 401 with a login page unless their access comes along (`e2e/live-site-stub.mjs`).
 */

/** What the stub's protected paths let through (`SITE_ACCESS` in the stub). */
const BYPASS = "StubBypassSecret0123456789abcdef";
const BASIC = { username: "stub-user", password: "stub-pass" };

const LOGIN_LINE = "The live site is behind a login.";
const LOADS = "Site access saved. The site loads now.";
const STILL_LOGIN =
  "Site access saved, but the site still asks for a login. Check the details and replace them.";

interface OpenOptions {
  /** Site access saved before the viewer opens. */
  access?: Record<string, unknown>;
  /** Snapshots: mocked (the default), mocked to fail with a login page, or this server's own. */
  capture?: "mock" | "login-page" | "real";
}

/** Saves site access for the project through the API, as the dialog's Save does. */
async function saveAccess(page: Page, projectId: string, change: Record<string, unknown>) {
  const workspaceId = await e2eWorkspaceId();
  const response = await asApp(page.request).put(
    `/api/w/${workspaceId}/projects/${projectId}/site-access`,
    { data: change, headers: { "x-forwarded-for": "198.51.100.77" } },
  );
  expect(response.status()).toBe(200);
}

/** A live-on website project at `url` (the stub's `path`, by default), opened in the viewer. */
async function openProject(
  page: Page,
  name: string,
  path: string,
  { access, capture = "mock" }: OpenOptions = {},
) {
  if (capture === "real") await page.unroute("**/api/capture");
  else await mockCapture(page, capture === "login-page" ? { failWith: "login-page" } : {});
  await setLiveWebsites(true);
  await mintApart(page);
  const url = path.startsWith("http") ? path : `${LIVE_STUB_URL}${path}`;
  const { projectId } = await shareWorkspaceProject(page, name, undefined, url);
  if (access) await saveAccess(page, projectId, access);
  await page.goto(`/p/${projectId}`);
  await expect(page.getByTestId("stage-bar")).toBeVisible();
  return projectId;
}

/** Opens the dialog from the StageBar: the lock, or on a phone the address's menu. */
async function openFromBar(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByTestId("live-route").click();
    await page.getByRole("menuitem", { name: "Edit site access" }).click();
  } else {
    await page.getByTestId("site-access-lock").click();
  }
  const dialog = page.getByTestId("site-access-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

const toast = (page: Page, text: string) => page.getByTestId("toast").filter({ hasText: text });

test("a protected preview says so, and saving Vercel access loads it live", async ({
  page,
  isMobile,
}) => {
  await openProject(page, "Vercel preview", "/vercel");
  const notice = page.getByTestId("live-notice");
  await expect(notice).toContainText(LOGIN_LINE);
  await notice.getByRole("button", { name: "Add site access" }).click();

  const dialog = page.getByTestId("site-access-dialog");
  await expect(
    dialog.getByRole("heading", { name: "Site access for Vercel preview" }),
  ).toBeVisible();
  const secret = dialog.getByTestId("site-access-secret");
  const save = dialog.getByTestId("site-access-save");
  // Nothing saved and nothing typed: Save has nothing to do, and the dialog stays.
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await expect(save).toBeDisabled();
  await secret.press("Enter");
  await expect(dialog).toBeVisible();
  // On a desktop focus moves to the first field as the sections load; a phone keeps its keyboard down.
  if (!isMobile) await expect(secret).toBeFocused();
  await expect(secret).toHaveAttribute("autocomplete", "off");
  await expect(secret).toHaveAttribute("data-1p-ignore", "true");
  await expect(secret).toHaveAttribute("type", "password");
  // A partly filled secret says what's wrong once focus leaves it.
  await secret.fill("too-short");
  await secret.blur();
  await expect(dialog).toContainText("A bypass secret is 32 letters and numbers.");
  await secret.fill(BYPASS);
  await expect(save).not.toHaveAttribute("aria-disabled");
  await save.click();

  await expect(toast(page, LOADS)).toBeVisible();
  await expect(dialog).toBeHidden();
  // The notice's button left as the site loaded: focus is on the StageBar's switch.
  await expect(page.getByTestId("surface-live")).toBeFocused();
  await expect(page.getByTestId("canvas-area")).toHaveAttribute("data-surface", "live");
  await expect(liveFrame(page).getByRole("heading", { name: "Vercel preview" })).toBeVisible();
  await expect(notice).not.toContainText(LOGIN_LINE);
});

test("replacing the username and password keeps the saved Vercel access", async ({
  page,
  isMobile,
}) => {
  await openProject(page, "Both kinds", "/vercel", {
    access: {
      vercel: { set: { secret: BYPASS } },
      basic: { set: { username: "old-user", password: "old-pass" } },
    },
  });
  await expect(liveFrame(page).getByRole("heading", { name: "Vercel preview" })).toBeVisible();

  let dialog = await openFromBar(page, isMobile);
  const vercel = dialog.getByTestId("site-access-section-vercel");
  await expect(vercel).toContainText(/Saved /);
  await dialog.getByRole("button", { name: "Replace Username and password" }).click();
  await dialog.getByTestId("site-access-username").fill(BASIC.username);
  await dialog.getByTestId("site-access-password").fill(BASIC.password);
  await dialog.getByTestId("site-access-save").click();
  await expect(toast(page, LOADS)).toBeVisible();
  await expect(dialog).toBeHidden();

  dialog = await openFromBar(page, isMobile);
  await expect(dialog.getByTestId("site-access-section-vercel")).toHaveAttribute(
    "data-mode",
    "saved",
  );
  await expect(dialog.getByTestId("site-access-section-basic")).toHaveAttribute(
    "data-mode",
    "saved",
  );
  // Nothing saved is ever shown again.
  await expect(dialog).not.toContainText(BYPASS);
  await expect(dialog).not.toContainText(BASIC.password);
});

test("a Clear waits for Save: Undo keeps it, Save makes the preview protected again", async ({
  page,
  isMobile,
}) => {
  await openProject(page, "Clear it", "/vercel", {
    access: { vercel: { set: { secret: BYPASS } } },
  });
  await expect(liveFrame(page).getByRole("heading", { name: "Vercel preview" })).toBeVisible();

  const dialog = await openFromBar(page, isMobile);
  const section = dialog.getByTestId("site-access-section-vercel");
  await dialog.getByRole("button", { name: "Clear Vercel protection" }).click();
  await expect(section).toContainText("Cleared when you save");
  await section.getByRole("button", { name: "Undo" }).click();
  await expect(section).toHaveAttribute("data-mode", "saved");
  await dialog.getByRole("button", { name: "Clear Vercel protection" }).click();
  await dialog.getByTestId("site-access-save").click();

  await expect(toast(page, STILL_LOGIN)).toBeVisible();
  await expect(page.getByTestId("live-notice")).toContainText(LOGIN_LINE);
});

test.describe("snapshots with site access", () => {
  test.slow();

  test("a snapshot of a protected preview gets past its login", async ({ page }) => {
    // This server's own browser takes it: no mocked capture.
    await openProject(page, "Snapshot it", "/vercel", {
      capture: "real",
      access: { vercel: { set: { secret: BYPASS } } },
    });
    await page.getByTestId("surface-snapshot").click();
    await expect(page.getByRole("img", { name: /^Snapshot of / })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("capture-failed")).toHaveCount(0);
  });

  test("a username and password get a snapshot past a Basic login", async ({ page }) => {
    await openProject(page, "Basic snapshot", "/basic", {
      capture: "real",
      access: { basic: { set: BASIC } },
    });
    await page.getByTestId("surface-snapshot").click();
    await expect(page.getByRole("img", { name: /^Snapshot of / })).toBeVisible({ timeout: 60_000 });
  });
});

test("CaptureFailed offers site access at a login, for a capture this server takes", async ({
  page,
  isMobile,
}) => {
  await openProject(page, "Login snapshot", "/vercel", { capture: "login-page" });
  // The live site is behind the login too, so the stage falls back to the snapshot.
  const failed = page.getByTestId("capture-failed");
  await expect(failed).toContainText(
    "Squint got a sign-in page instead of the site's content. Add site access so Squint can get past it.",
  );
  const buttons = failed.getByRole("button");
  await expect(buttons.first()).toHaveText("Add site access");
  if (isMobile) {
    // On a phone the three ways on are one full-width stack, in order.
    const stack = [
      failed.getByRole("button", { name: "Add site access" }),
      failed.getByText("Upload a screenshot", { exact: true }),
      failed.getByRole("button", { name: "Try again" }),
    ];
    const boxes = await Promise.all(stack.map((control) => control.boundingBox()));
    const [first] = boxes;
    for (const [index, box] of boxes.entries()) {
      expect(box?.width).toBeCloseTo(first?.width ?? 0, 0);
      expect(box?.x).toBeCloseTo(first?.x ?? 0, 0);
      if (index > 0) expect(box?.y ?? 0).toBeGreaterThan(boxes[index - 1]?.y ?? 0);
    }
  }
  await buttons.first().click();
  await expect(page.getByTestId("site-access-dialog")).toBeVisible();
});

test("an http project offers no site access anywhere", async ({ page }) => {
  // A local http address: never reached (the live proxy and capture refuse it), and not https.
  await openProject(page, "Plain http", "http://127.0.0.1:3999/", { capture: "login-page" });
  const failed = page.getByTestId("capture-failed");
  await expect(failed).toBeVisible();
  await expect(failed.getByRole("button", { name: "Add site access" })).toHaveCount(0);
  await expect(page.getByTestId("site-access-lock")).toHaveCount(0);
  await expect(page.getByTestId("live-notice").getByRole("button")).toHaveCount(0);

  await page.goto(`/f/${DEFAULT_FOLDER.id}`);
  const card = page.getByTestId("project-card").filter({ hasText: "Plain http" });
  await card.getByTestId("project-menu").click();
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Edit site access" })).toHaveCount(0);
});

test("the card menu opens site access for a preview the stub serves", async ({ page }) => {
  await setLiveWebsites(true);
  await shareWorkspaceProject(page, "Card preview", undefined, `${LIVE_STUB_URL}/vercel`);
  await page.goto(`/f/${DEFAULT_FOLDER.id}`);
  const card = page.getByTestId("project-card").filter({ hasText: "Card preview" });
  await card.getByTestId("project-menu").click();
  await page.getByRole("menuitem", { name: "Edit site access" }).click();
  const dialog = page.getByTestId("site-access-dialog");
  await expect(dialog.getByRole("heading", { name: "Site access for Card preview" })).toBeVisible();
  await expect(dialog.getByTestId("site-access-section-header")).toHaveAttribute(
    "data-mode",
    "empty",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

test("a capture's site access requests go out through the capture's proxy, never around it", async ({
  browser,
}) => {
  // The guard proxy's place: a proxy that records each tunnel asked of it, and opens none.
  const tunnels: Array<{ target: string; userAgent: string | undefined }> = [];
  const proxy = http.createServer((_request, response) => response.writeHead(502).end());
  proxy.on("connect", (request, socket) => {
    tunnels.push({ target: request.url ?? "", userAgent: request.headers["user-agent"] });
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const { port } = proxy.address() as AddressInfo;
  const context = await browser.newContext({
    proxy: { server: `http://127.0.0.1:${port}`, bypass: "<-loopback>" },
  });
  try {
    const origin = "https://site-access-proxy.invalid";
    const steps: string[] = [];
    await routeSiteAccess(
      context,
      { origin, access: { header: { name: "X-Preview-Token", value: "token" } } },
      (step) => steps.push(step),
    );
    const page = await context.newPage();
    const response = await page.goto(`${origin}/`);
    // The page's request is the route's to fetch (`route.fetch`, from Node), and the one tunnel
    // asked of the proxy is that fetch's: without the browser's User-Agent, which Chromium's own
    // tunnels carry. Around the proxy, the fetch would have looked the host up itself and
    // failed there, asking the proxy for nothing. The proxy's refusal is what the page got.
    expect(tunnels).toEqual([{ target: "site-access-proxy.invalid:443", userAgent: undefined }]);
    expect(response?.status()).toBe(502);
    expect(steps).toEqual(["site access"]);
  } finally {
    await context.close();
    proxy.close();
  }
});
