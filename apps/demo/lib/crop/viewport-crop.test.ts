import { afterEach, describe, expect, it, vi } from "vitest";
import { planViewportCrop } from "./plan-comment-crop";
import { MAX_CAPTURE_SIDE, renderViewportCrop, viewportCropRect } from "./viewport-crop";

vi.mock("./render-crop", () => ({
  renderCrop: vi.fn(() => Promise.resolve(new Blob(["jpeg"], { type: "image/jpeg" }))),
}));

/** A PNG's first bytes: its signature and the IHDR chunk's size, nothing to decode. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  bytes.set(new TextEncoder().encode("IHDR"), 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const PNG = png(1440, 900);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("planViewportCrop (D17, S18)", () => {
  it("takes the whole captured viewport, with the pin where it is now", () => {
    const plan = planViewportCrop({ width: 1440, height: 900 }, { x: 25, y: 50 });
    expect(plan?.rect).toEqual({ x: 0, y: 0, width: 1440, height: 900 });
    expect(plan?.pin).toEqual({ x: 360, y: 450 });
    expect(plan?.scale).toBe(1);
    expect(plan?.markerSize).toBe(32);
  });

  it("works in the bitmap's px when the capture was scaled down to fit its budget", () => {
    const plan = planViewportCrop({ width: 720, height: 450 }, { x: 50, y: 50 });
    expect(plan?.rect).toEqual({ x: 0, y: 0, width: 720, height: 450 });
    expect(plan?.pin).toEqual({ x: 360, y: 225 });
  });

  it("keeps a phone's narrow viewport whole", () => {
    const plan = planViewportCrop({ width: 390, height: 700 }, { x: 10, y: 90 });
    expect(plan?.rect).toEqual({ x: 0, y: 0, width: 390, height: 700 });
  });

  it("plans nothing for an empty bitmap", () => {
    expect(planViewportCrop({ width: 0, height: 0 }, { x: 50, y: 50 })).toBeNull();
  });
});

describe("viewportCropRect", () => {
  it("is the whole viewport, in its CSS px", () => {
    expect(viewportCropRect({ width: 1440, height: 812.4 })).toEqual({
      x: 0,
      y: 0,
      width: 1440,
      height: 812,
    });
  });
});

describe("renderViewportCrop", () => {
  it("decodes only a PNG, by its first bytes", async () => {
    const decode = vi.fn(() => Promise.resolve({ width: 1440, height: 900, close: vi.fn() }));
    vi.stubGlobal("createImageBitmap", decode);
    const html = new TextEncoder().encode("<svg onload=alert(1)>");
    expect(await renderViewportCrop(html, { x: 50, y: 50 })).toBeNull();
    expect(decode).not.toHaveBeenCalled();
    const crop = await renderViewportCrop(PNG, { x: 50, y: 50 });
    expect(crop?.type).toBe("image/jpeg");
    expect(decode).toHaveBeenCalledOnce();
  });

  it("never decodes a PNG whose header claims more than a capture ever is (a bomb)", async () => {
    const decode = vi.fn(() => Promise.resolve({ width: 1, height: 1, close: vi.fn() }));
    vi.stubGlobal("createImageBitmap", decode);
    expect(await renderViewportCrop(png(100_000, 100_000), { x: 50, y: 50 })).toBeNull();
    expect(await renderViewportCrop(png(MAX_CAPTURE_SIDE + 1, 10), { x: 50, y: 50 })).toBeNull();
    expect(await renderViewportCrop(png(0, 0), { x: 50, y: 50 })).toBeNull();
    expect(decode).not.toHaveBeenCalled();
    await renderViewportCrop(png(MAX_CAPTURE_SIDE, MAX_CAPTURE_SIDE), { x: 50, y: 50 });
    expect(decode).toHaveBeenCalledOnce();
  });

  it("is null when the PNG doesn't decode", async () => {
    vi.stubGlobal("createImageBitmap", () => Promise.reject(new Error("broken")));
    expect(await renderViewportCrop(PNG, { x: 50, y: 50 })).toBeNull();
  });
});
