import type { Locator, Page } from "@playwright/test";

/**
 * The toasts on screen whose message has `text`, leaving out one still fading away: the toast
 * region keeps a replaced toast (marked `data-motion-pop-id` by Framer Motion) until its exit
 * animation ends, so a message said twice in a row (Retry saving what its first try said) is
 * briefly two nodes, and a strict locator would match both.
 */
export const toast = (page: Page, text: string | RegExp): Locator =>
  page.locator('[data-testid="toast"]:not([data-motion-pop-id])').filter({ hasText: text });
