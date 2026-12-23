# @pinpoint/live-overlay

The one script Squint's live proxy runs inside every page of a live site (private, not published). The proxy puts it at the top of each page's `<head>`, right after the page config (`window.__SQUINT_LIVE__`), as a classic blocking script, so it runs before any of the site's own scripts.

- **The shim** (`src/shim/`) runs on every page, framed or not. Ticket hosts (`t<label>.live.squintreview.app`) share a site with the app, so it keeps page cookies host-only, under the ticket's lifetime and under 4 KB in all; forces no referrer on requests and elements; keeps the site's absolute URLs on the ticket host; and refuses service workers.
- **The overlay** (`src/overlay.ts`) runs only when the page is the app's direct child, the viewer's frame; a page framed deeper gets the shim alone. It reports routes, readiness and pin positions, draws the pins' markers on their elements in a closed shadow root (`src/markers.ts`, D14), runs Comment mode and the keyboard crosshair, relays keys and new-tab links, and takes the viewer's commands. It talks only to the app's origin, both ways.

What the shim can't stop: page scripts share the overlay's origin. Once a native function is replaced this window no longer has it, so wrappers (monitoring scripts, polyfills) still go through the shim. But the shim patches this window only. Same-origin `about:blank` and `srcdoc` frames, `blob:` documents, and SVG or XML documents opened in a frame run without it, and script in them (or script here using their natives) can write `Domain=` cookies, send a Referer and call every API unpatched. Markup parsed at run time (`innerHTML`, `document.write`) is checked by a MutationObserver, after the fact. These residual vectors (R21, R22) are listed in `src/shim/lock.ts` for the R21 exit-rule review.

The message types are in `src/protocol.ts` (`@pinpoint/live-overlay/protocol`); the app checks what it receives with zod in `apps/demo/lib/live/messages.ts`, and `apps/demo/lib/live/live-overlay-contract.test.ts` fails if the copied rules drift.

`pnpm build` writes `dist/overlay.js` (IIFE, minified, es2019, the widget's core and html-to-image bundled in) and fails above the 60 KB budget. The app compiles it into its server code (`apps/demo/scripts/generate-live-overlay.mjs`) and serves it at `/__squint/overlay-<hash>.js`.
