import { cloneNode } from "html-to-image/es/clone-node.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureViewport, captureViewportResult, estimateDataUrlBytes } from "./screenshot";
import { layoutCss } from "./screenshot-layout";

vi.mock("./screenshot-layout", () => ({ layoutCss: vi.fn(() => "") }));
vi.mock("html-to-image/es/clone-node.js", () => ({
  cloneNode: vi.fn(() => Promise.reject(new Error("SecurityError: tainted canvas"))),
}));

/** A canvas that draws nothing and encodes as `encode` says, its image's decoding done at once. */
function stubCanvas(encode: (canvas: HTMLCanvasElement) => string) {
  const context = { fillRect: () => undefined, drawImage: () => undefined };
  const canvas = HTMLCanvasElement.prototype;
  vi.spyOn(canvas, "getContext").mockReturnValue(context as never);
  vi.spyOn(canvas, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
    return `data:image/png;base64,${btoa(encode(this))}`;
  });
  vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue();
}

const COPY = document.createElement("html");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("estimateDataUrlBytes", () => {
  it("computes decoded size from base64", () => {
    expect(estimateDataUrlBytes(`data:image/png;base64,${btoa("abc")}`)).toBe(3);
    expect(estimateDataUrlBytes(`data:image/png;base64,${btoa("abcd")}`)).toBe(4);
    expect(estimateDataUrlBytes(`data:image/png;base64,${btoa("abcde")}`)).toBe(5);
  });
});

describe("captureViewport", () => {
  it("resolves to null instead of throwing when capture fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const host = document.createElement("div");
    await expect(captureViewport({ exclude: host })).resolves.toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("says why it failed: blocked, out of time, over budget, or anything else", async () => {
    const exclude = document.createElement("div");
    const fail = async (options = {}) => {
      const result = await captureViewportResult({ exclude, ...options });
      return "failed" in result ? result.failed : "captured";
    };
    expect(await fail()).toBe("other");
    vi.mocked(cloneNode).mockRejectedValueOnce(new DOMException("tainted", "SecurityError"));
    expect(await fail()).toBe("blocked");
    vi.mocked(cloneNode).mockReturnValueOnce(new Promise(() => {}));
    expect(await fail({ timeoutMs: 5 })).toBe("timeout");
    stubCanvas(() => "a heavy picture");
    vi.mocked(cloneNode).mockResolvedValueOnce(COPY);
    expect(await fail({ maxBytes: 4 })).toBe("too-large");
    vi.mocked(cloneNode).mockResolvedValueOnce(COPY);
    expect(await fail()).toBe("captured");
  });

  it("scales a picture over its budget down until it fits", async () => {
    vi.stubGlobal("innerWidth", 1000);
    // A byte a px across, so only the smallest step fits.
    stubCanvas((canvas) => "x".repeat(canvas.width));
    vi.mocked(cloneNode).mockResolvedValueOnce(COPY);
    const dataUrl = await captureViewport({
      exclude: document.createElement("div"),
      maxBytes: 150,
    });
    expect(estimateDataUrlBytes(dataUrl ?? "")).toBe(150);
    vi.unstubAllGlobals();
  });

  it("draws a copy with a large mask again once Safari has decoded it, and any other once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const drawImage = vi.fn();
    stubCanvas(() => "picture");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillRect: () => undefined,
      drawImage,
    } as never);
    const draws = async (style: string) => {
      const copy = document.createElement("html");
      copy.style.setProperty("mask-image", style);
      vi.mocked(cloneNode).mockResolvedValueOnce(copy);
      drawImage.mockClear();
      const capture = captureViewport({ exclude: document.createElement("div") });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await capture).not.toBeNull();
      return drawImage.mock.calls.length;
    };
    expect(await draws('url("data:image/png;base64,AAAA")')).toBe(2);
    expect(await draws("none")).toBe(1);
    vi.useRealTimers();
  });

  it("gives html-to-image's list of styles back whole, even when measuring the page fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const exclude = document.createElement("div");
    await captureViewport({ exclude });
    const names = vi.mocked(cloneNode).mock.lastCall?.[1].includeStyleProperties;
    const all = Array.from(getComputedStyle(document.documentElement));
    expect(names).toEqual(all);
    vi.mocked(layoutCss).mockImplementationOnce(() => {
      throw new Error("A page's own mischief");
    });
    await captureViewport({ exclude });
    expect(names).toEqual(all);
  });

  it("leaves out every node it's given", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const [first, second, kept] = ["a", "b", "c"].map((id) => document.createElement(id));
    await captureViewport({ exclude: [first as Element, second as Element] });
    const filter = vi.mocked(cloneNode).mock.lastCall?.[1]?.filter;
    expect([first, second, kept].map((node) => filter?.(node as HTMLElement))).toEqual([
      false,
      false,
      true,
    ]);
  });
});
