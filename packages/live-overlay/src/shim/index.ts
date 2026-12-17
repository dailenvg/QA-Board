import type { PageConfig } from "../config";
import { installCookieShim } from "./cookies";
import { installHistoryShim } from "./history";
import { lockProperty } from "./lock";
import { installNetworkShim } from "./network";
import { installReferrerShim } from "./referrer";
import { installServiceWorkerShim } from "./service-worker";

/**
 * The shim: patches the overlay script makes before any of the site's own
 * scripts run, framed or not (D-e), because they protect the app the ticket
 * host shares a site with. Cookies host-only, capped in lifetime and size
 * (cookies.ts); no referrer (referrer.ts, network.ts); the site's absolute
 * URLs kept on the ticket host (network.ts, history.ts); no service workers
 * (service-worker.ts). lock.ts says what this can and can't stop.
 */

export interface Shim {
  /** Called after every `pushState` and `replaceState`. */
  onHistoryChange: (listener: () => void) => void;
}

/** Marks a window the shim has patched, so a second copy of the script patches nothing. */
const INSTALLED = "__squintLiveShim";

export function installShim(win: Window & typeof globalThis, config: PageConfig): Shim | null {
  if (Object.prototype.hasOwnProperty.call(win, INSTALLED)) return null;
  lockProperty(win, INSTALLED, { value: true });
  const listeners: Array<() => void> = [];
  // The overlay's own listeners must never break the page's navigation.
  const notify = () =>
    listeners.forEach((listener) => {
      try {
        listener();
      } catch (error) {
        console.error("Squint: live overlay route report failed", error);
      }
    });
  installCookieShim(win, { expiresAt: config.expiresAt });
  installReferrerShim(win);
  installServiceWorkerShim(win);
  installNetworkShim(win, config.upstreamOrigin);
  installHistoryShim(win, config.upstreamOrigin, notify);
  return { onHistoryChange: (listener) => listeners.push(listener) };
}
