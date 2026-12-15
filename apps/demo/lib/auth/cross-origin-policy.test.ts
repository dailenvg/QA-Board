import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Live websites share the app's site, so two things must never appear in the
 * app's code or config: CORS headers (which would let another origin read
 * the app's answers) and SameSite=None (which would send the session cookie
 * along from anywhere).
 */

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const SOURCES = [
  "apps/demo/app",
  "apps/demo/components",
  "apps/demo/lib",
  "apps/demo/middleware.ts",
  "apps/demo/next.config.ts",
  "packages/server/src",
  "packages/widget/src",
  "vercel.json",
];
const CODE = /\.(?:[cm]?[jt]sx?|json)$/;

/** Every code or config file under `path`, tests left out (they name what they look for). */
function sourceFiles(path: string): string[] {
  if (statSync(path).isFile()) return [path];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(child);
    return CODE.test(entry.name) && !/\.test\.[jt]sx?$/.test(entry.name) ? [child] : [];
  });
}

const FILES = SOURCES.flatMap((source) => sourceFiles(join(ROOT, source)));

function filesMatching(pattern: RegExp): string[] {
  return FILES.filter((file) => pattern.test(readFileSync(file, "utf8"))).map((file) =>
    relative(ROOT, file),
  );
}

describe("the app's code and config", () => {
  it("are found", () => {
    expect(FILES.length).toBeGreaterThan(500);
  });

  it("set no CORS header", () => {
    expect(filesMatching(/access-control-allow-/i)).toEqual([]);
  });

  it("never set a cookie with SameSite=None", () => {
    expect(filesMatching(/same-?site["']?\s*[:=]\s*["']?none/i)).toEqual([]);
  });
});
