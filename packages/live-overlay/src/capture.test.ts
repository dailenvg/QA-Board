import { describe, expect, it, vi } from "vitest";
import { captureViewportResult } from "@pinpoint/widget/core";
import { captureFrame } from "./capture";

vi.mock("@pinpoint/widget/core", () => ({ captureViewportResult: vi.fn() }));

describe("captureFrame (D17)", () => {
  it("sends the PNG's bytes, with the overlay's layers left out and a 10 s limit", async () => {
    const dataUrl = `data:image/png;base64,${btoa("\x89PNG")}`;
    vi.mocked(captureViewportResult).mockResolvedValue({ dataUrl });
    const exclude = [
      document.createElement("squint-live-overlay"),
      document.createElement("squint-live-pins"),
    ];
    const result = await captureFrame(exclude, 7);
    expect(result).toEqual({
      type: "capture-result",
      id: 7,
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    });
    expect(captureViewportResult).toHaveBeenCalledWith({ exclude, timeoutMs: 10_000 });
  });

  it("says why it failed when the capture does, and nothing of the error's own words", async () => {
    const error = new Error("a word from the page");
    vi.mocked(captureViewportResult).mockResolvedValue({ failed: "blocked", error });
    expect(await captureFrame([document.createElement("div")], 8)).toEqual({
      type: "capture-result",
      id: 8,
      failed: true,
      reason: "blocked",
    });
  });
});
