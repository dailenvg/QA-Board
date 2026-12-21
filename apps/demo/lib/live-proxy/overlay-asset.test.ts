import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { liveHeadMarkup, OVERLAY_PATH, overlayAssetResponse } from "./overlay-asset";
import { OVERLAY_HASH, OVERLAY_SOURCE } from "./overlay-bundle.generated";
import { PAGE_CONFIG_ATTRIBUTE } from "./page-config";

const APP = "https://squintreview.app";
/** The overlay's budget (packages/live-overlay/scripts/check-bundle-size.mjs). */
const BUDGET_BYTES = 60 * 1024;

describe("the overlay bundle", () => {
  it("is named for its content", () => {
    const hash = createHash("sha256").update(OVERLAY_SOURCE).digest("hex").slice(0, 16);
    expect(OVERLAY_HASH).toBe(hash);
    expect(OVERLAY_PATH).toBe(`/__squint/overlay-${hash}.js`);
  });

  it(`stays within its ${BUDGET_BYTES / 1024} KB budget`, () => {
    expect(Buffer.byteLength(OVERLAY_SOURCE, "utf8")).toBeLessThanOrEqual(BUDGET_BYTES);
  });
});

describe("liveHeadMarkup", () => {
  it("puts the config first, then the overlay as a plain blocking script", () => {
    const markup = liveHeadMarkup({ appOrigin: APP, expiresAt: 1, upstreamOrigin: APP });
    const config = markup.indexOf(PAGE_CONFIG_ATTRIBUTE);
    const overlay = markup.indexOf(`<script src="${OVERLAY_PATH}"></script>`);
    expect(config).toBeGreaterThan(-1);
    expect(overlay).toBeGreaterThan(config);
    expect(markup).not.toMatch(/\b(async|defer|type=)/);
  });
});

describe("overlayAssetResponse", () => {
  it("serves the overlay as JavaScript, cached for good, with the ticket host's headers", async () => {
    const response = overlayAssetResponse(OVERLAY_PATH, "GET", APP);
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(response?.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response?.headers.get("content-security-policy")).toBe(`frame-ancestors 'self' ${APP}`);
    expect(response?.headers.get("set-cookie")).toBeNull();
    expect(await response?.text()).toBe(OVERLAY_SOURCE);
  });

  it("answers HEAD with no body", async () => {
    const response = overlayAssetResponse(OVERLAY_PATH, "HEAD", APP);
    expect(response?.status).toBe(200);
    expect(await response?.text()).toBe("");
  });

  it.each([
    ["a wrong hash", "/__squint/overlay-0000000000000000.js", "GET"],
    ["no hash", "/__squint/overlay.js", "GET"],
    ["another file", "/__squint/other.js", "GET"],
    ["a POST", OVERLAY_PATH, "POST"],
    ["a trailing slash", `${OVERLAY_PATH}/`, "GET"],
  ])("leaves %s to the caller's 404", (_case, path, method) => {
    expect(overlayAssetResponse(path, method, APP)).toBeNull();
  });
});
