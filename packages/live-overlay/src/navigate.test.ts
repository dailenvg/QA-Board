import { describe, expect, it, vi } from "vitest";
import { navigateToRoute, stepHistory, type Navigator } from "./navigate";

function frame(): Navigator & { assign: ReturnType<typeof vi.fn> } {
  const assign = vi.fn();
  return {
    assign,
    location: { origin: "https://tabc.live.squintreview.app", assign, reload: vi.fn() },
    history: { back: vi.fn(), forward: vi.fn() },
  };
}

describe("navigate (B3)", () => {
  it("follows a route on the frame's own origin", () => {
    const target = frame();
    expect(navigateToRoute(target, "/pricing")).toBe(true);
    expect(target.assign).toHaveBeenCalledWith("https://tabc.live.squintreview.app/pricing");
    expect(navigateToRoute(target, "/a//b?x=1#top")).toBe(true);
    expect(target.assign).toHaveBeenLastCalledWith(
      "https://tabc.live.squintreview.app/a//b?x=1#top",
    );
  });

  it.each([
    "//evil.example/x",
    "/\\evil",
    "/\\\\evil.example",
    "https://evil.example/",
    "javascript:alert(1)",
    "pricing",
    "/a\tb",
  ])("refuses %j", (route) => {
    const target = frame();
    expect(navigateToRoute(target, route)).toBe(false);
    expect(target.assign).not.toHaveBeenCalled();
  });

  it("steps back, forward and reloads", () => {
    const target = frame();
    stepHistory(target, "back");
    stepHistory(target, "forward");
    stepHistory(target, "reload");
    expect(target.history.back).toHaveBeenCalledOnce();
    expect(target.history.forward).toHaveBeenCalledOnce();
    expect(target.location.reload).toHaveBeenCalledOnce();
  });
});
