import { readConfig } from "./config";
import { startOverlay } from "./overlay";
import { installShim } from "./shim";

/**
 * The shim goes on always, framed or not (D-e): it protects the app the
 * ticket host shares a site with. The overlay starts only in the viewer's
 * own frame, the app's direct child, and then it talks only to the app. A
 * ticket host opened on its own, or a site's page in a frame of another of
 * its pages, gets the shim alone: it posts nothing and leaves links be. No
 * config (or a malformed one), and nothing happens.
 */
export function boot(win: Window & typeof globalThis): void {
  const config = readConfig(win);
  if (!config) return;
  const shim = installShim(win, config);
  const isViewerFrame = win.parent !== win && win.parent === win.top;
  if (shim && isViewerFrame) startOverlay(win, config, shim);
}
