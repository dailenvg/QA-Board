import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = __dirname;

/**
 * Rev 3 (U26): toasts sit outside the dialog's modal panel and its focus trap, so nothing the
 * folder share dialog does may use one. Every result goes through the dialog's own status.
 */
describe("the folder share dialog", () => {
  const sources = readdirSync(DIR).filter(
    (file) => /\.tsx?$/.test(file) && !file.endsWith(".test.ts"),
  );

  it("has sources to check", () => {
    expect(sources.length).toBeGreaterThan(5);
  });

  it.each(sources)("%s never raises a toast", (file) => {
    const source = readFileSync(join(DIR, file), "utf8");
    expect(source).not.toMatch(/ToastProvider|useToast|toast\(/);
  });
});
