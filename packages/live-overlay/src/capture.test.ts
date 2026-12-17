import { describe, expect, it, vi } from "vitest";
import { captureViewport } from "@pinpoint/widget/core";
import { captureFrame } from "./capture";

vi.mock("@pinpoint/widget/core", () => ({ captureViewport: vi.fn() }));

describe("captureFrame (D17)", () => {
  it("sends the PNG's bytes, with the overlay left out and a 10 s limit", async () => {
    vi.mocked(captureViewport).mockResolvedValue(`data:image/png;base64,${btoa("\x89PNG")}`);
    const host = document.createElement("squint-live-overlay");
    const result = await captureFrame(host);
    expect(result).toEqual({
      type: "capture-result",
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    });
    expect(captureViewport).toHaveBeenCalledWith({ exclude: host, timeoutMs: 10_000 });
  });

  it("says it failed when the capture does", async () => {
    vi.mocked(captureViewport).mockResolvedValue(null);
    expect(await captureFrame(document.createElement("div"))).toEqual({
      type: "capture-result",
      failed: true,
    });
  });
});
