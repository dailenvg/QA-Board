// Fails when any client script the build ships assigns `document.domain`. Live
// websites are served on subdomains of the app's domain; a page that sets
// `document.domain` gives up its origin-keyed agent cluster
// (`Origin-Agent-Cluster: ?1`) and could be scripted by one of them. Scans
// every .js file under the folders given (default: this app's .next/static,
// dependencies included). Reads and comparisons (`==`, `===`) pass.
// Usage: node scripts/check-document-domain.mjs [folder ...]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = dirname(dirname(fileURLToPath(import.meta.url)));
const folders = process.argv.length > 2 ? process.argv.slice(2) : [join(app, ".next", "static")];

/**
 * `document.domain` or `document["domain"]`, then `=` or a compound
 * assignment (`+=`, `||=`, …), but not `==`, `===` or `=>`.
 */
const ASSIGNMENT =
  /\bdocument\s*(?:\??\.\s*domain\b|\[\s*(["'`])domain\1\s*\])\s*(?:\*\*|<<|>>>?|&&|\|\||\?\?|[-+*/%&|^])?=(?![=>])/g;

/** Every .js file under `path`. */
function scripts(path) {
  if (statSync(path).isFile()) return path.endsWith(".js") ? [path] : [];
  return readdirSync(path).flatMap((name) => scripts(join(path, name)));
}

/** Where `index` falls in `text`: its line and a short excerpt. */
function locate(text, index) {
  const line = text.slice(0, index).split("\n").length;
  const excerpt = text.slice(Math.max(0, index - 40), index + 60).replace(/\s+/g, " ");
  return { line, excerpt };
}

const missing = folders.filter((folder) => !existsSync(folder));
if (missing.length > 0) {
  console.error(`check-document-domain: nothing to scan at ${missing.join(", ")}; build first.`);
  process.exit(1);
}

const files = folders.flatMap((folder) => scripts(resolve(folder)));
const findings = files.flatMap((file) => {
  const text = readFileSync(file, "utf8");
  return [...text.matchAll(ASSIGNMENT)].map((match) => ({
    file: relative(process.cwd(), file),
    ...locate(text, match.index),
  }));
});

if (findings.length > 0) {
  console.error("check-document-domain: client scripts assign document.domain:");
  for (const { file, line, excerpt } of findings) {
    console.error(`  ${file}:${line}  …${excerpt}…`);
  }
  process.exit(1);
}
process.stdout.write(
  `check-document-domain: no document.domain assignment in ${files.length} scripts.\n`,
);
