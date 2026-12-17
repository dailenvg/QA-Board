// Fails the build when the overlay outgrows its budget. Every proxied page loads it before
// any of the site's own scripts, so its size is paid on every page of every live site.
import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The most the minified overlay may weigh, in bytes. */
const BUDGET_BYTES = 60 * 1024;

const bundle = join(dirname(dirname(fileURLToPath(import.meta.url))), "dist", "overlay.js");
const size = statSync(bundle).size;
const kilobytes = (size / 1024).toFixed(1);
if (size > BUDGET_BYTES) {
  console.error(`live overlay: ${kilobytes} KB, over its ${BUDGET_BYTES / 1024} KB budget`);
  process.exit(1);
}
console.warn(`live overlay: ${kilobytes} KB of ${BUDGET_BYTES / 1024} KB`);
