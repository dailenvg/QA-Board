import { describe, expect, it, vi } from "vitest";
import { createPost } from "./post";

describe("createPost", () => {
  it("posts only to the app's origin, never '*'", () => {
    const parent = { postMessage: vi.fn() };
    const post = createPost(parent as unknown as Window, "https://squintreview.app");
    post({ type: "ready" });
    expect(parent.postMessage).toHaveBeenCalledExactlyOnceWith(
      { type: "ready" },
      "https://squintreview.app",
      [],
    );
  });

  it("hands a capture's buffer over instead of copying it", () => {
    const parent = { postMessage: vi.fn() };
    const bytes = new Uint8Array([1, 2, 3]);
    createPost(
      parent as unknown as Window,
      "https://squintreview.app",
    )({
      type: "capture-result",
      bytes,
    });
    expect(parent.postMessage.mock.calls[0]?.[2]).toEqual([bytes.buffer]);
  });
});
