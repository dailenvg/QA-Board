import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Source checks that keep every guest token going through the one resolver (4b-4 R4), and the
 * team's folder link data out of everything a guest is served (Qanto 2). A new caller or route
 * that skips them fails here, before review.
 */

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Every non-test `.ts`/`.tsx` file below `dir` (relative to the app). */
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

const APP_CODE = ["app", "lib", "components"].flatMap((dir) => sources(dir));

describe("guest token resolution", () => {
  it("calls clientShare only inside clientAccess", () => {
    const callers = APP_CODE.filter((file) => /\bclientShare\(/.test(read(file))).map((file) =>
      relative(".", file),
    );
    // Its definition, and the resolver: nothing else may skip the folder link's rule.
    expect(callers.sort()).toEqual(["lib/share/folder-access.ts", "lib/share/service.ts"]);
    const definition = read("lib/share/service.ts").match(/\bclientShare\(/g) ?? [];
    expect(definition, "service.ts only defines it").toHaveLength(1);
  });

  it("asks isPausedShare only inside isPausedAccess", () => {
    const callers = APP_CODE.filter((file) => /\bisPausedShare\(/.test(read(file)));
    expect(callers.sort()).toEqual(["lib/share/folder-access.ts", "lib/share/service.ts"]);
  });

  it("serves every guest route through a guard that resolves its token", () => {
    const routes = sources("app/api/s");
    expect(routes.length).toBeGreaterThan(10);
    for (const file of routes) {
      const source = read(file);
      const guarded = /\b(asClient|asFolderGuest|asBrandGuest|asGuestLock|invitationCard)\(/.test(
        source,
      );
      expect(guarded, `${file} resolves its token through a guard`).toBe(true);
      expect(source, `${file} never reads a token's row itself`).not.toMatch(
        /byTokenHash|folderLink\(|folderEntry\(|hashSecret/,
      );
    }
  });
});

describe("folder links' team data", () => {
  /** Everything a guest is served from: their routes, pages, and the code that builds answers. */
  const GUEST_CODE = [
    ...sources("app/api/s"),
    ...sources("app/s"),
    ...sources("components/share"),
    "lib/share/guest-share.ts",
    "lib/share/folder-listing.ts",
    "lib/share/folder-access.ts",
    "lib/share/routes.ts",
  ];

  it("never reaches a guest route, page or answer", () => {
    for (const file of GUEST_CODE) {
      const source = read(file);
      expect(source, file).not.toMatch(/folderLinks|entryProjectIds|listFolderLinks/);
      expect(source, file).not.toMatch(/from "[^"]*workspace\/folder-links"/);
    }
  });
});
