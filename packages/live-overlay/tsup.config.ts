import { defineConfig } from "tsup";

/**
 * One classic script, `dist/overlay.js`, that the live proxy serves on every
 * ticket host (D30). Everything it needs is bundled in, the widget's core
 * and html-to-image included: it runs inside the client's page and loads
 * nothing else.
 */
export default defineConfig({
  entry: { overlay: "src/index.ts" },
  format: ["iife"],
  outExtension: () => ({ js: ".js" }),
  minify: true,
  target: "es2019",
  platform: "browser",
  noExternal: [/^@pinpoint\/widget/, "html-to-image"],
  clean: true,
  sourcemap: false,
  dts: false,
});
