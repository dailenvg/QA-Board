import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import config from "@/next.config";

/**
 * The Next patch (`patchedDependencies` in pnpm-workspace.yaml): it's in the Next installed, and
 * in the version of webpack's saved cache, so a build never goes on serving unpatched files.
 */

const NEXT = path.dirname(createRequire(import.meta.url).resolve("next/package.json"));
const PATCH = fileURLToPath(new URL("../../../patches/next@15.5.28.patch", import.meta.url));

const REMEDY =
  "Next's own React can lose the signal that a page's data has arrived, so a navigation never " +
  "finishes. Next 16.3 and later have the fix. On an earlier version, run `pnpm install`; if " +
  "Next's version changed, make patches/next@<version>.patch again with `pnpm patch`.";

/** React's `pingSuspendedRoot`, as Next's copy of React DOM has it, on one line. */
function pingSuspendedRoot(build: string): string {
  const file = path.join(NEXT, `dist/compiled/react-dom/cjs/react-dom-client.${build}.js`);
  const source = readFileSync(file, "utf8");
  // Up to the next function: its own closing brace's indent differs between the builds.
  const [, body = ""] = /function pingSuspendedRoot\(([\s\S]*?)\n\s*function /.exec(source) ?? [];
  return body.replace(/\s+/g, " ");
}

describe("the installed Next's React", () => {
  it.each(["production", "development"])(
    "keeps a signal that comes while it renders (%s)",
    (build) => {
      const ping = pingSuspendedRoot(build);
      expect(ping, `pingSuspendedRoot isn't where it was: check it by hand. ${REMEDY}`).toContain(
        "prepareFreshStack(root, 0)",
      );
      // Unfixed, it's `not rendering && prepareFreshStack(root, 0)`: while rendering, nothing. Fixed,
      // it's a choice between that and keeping the signal in `workInProgressRootPingedLanes`.
      expect(ping, REMEDY).not.toMatch(/&& prepareFreshStack\(root, 0\)/);
    },
  );
});

describe("next.config's webpack", () => {
  /** What the config makes of webpack's `cache` setting. */
  const cacheAfter = (webpack: { cache?: unknown }): unknown => {
    const input = { module: { rules: [] }, ...webpack };
    return (config.webpack?.(input, {} as never) as { cache?: unknown }).cache;
  };

  it("adds the patch's hash to the cache version Next set", () => {
    const hash = createHash("sha256").update(readFileSync(PATCH)).digest("hex");
    expect(cacheAfter({ cache: { type: "filesystem", version: "next's own" } })).toEqual({
      type: "filesystem",
      version: `next's own|${hash}`,
    });
  });

  it("leaves a cache that's off or missing alone", () => {
    expect(cacheAfter({ cache: false })).toBe(false);
    expect(cacheAfter({})).toBeUndefined();
  });
});
