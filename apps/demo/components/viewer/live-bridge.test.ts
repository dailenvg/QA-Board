import { describe, expect, it, vi } from "vitest";
import { frameMessageOf, liveDomainOf, postToFrame, ticketOriginOf } from "./live-bridge";

const SRC = "https://tabcdef.live.squintreview.app/pricing?x=1";
const ORIGIN = "https://tabcdef.live.squintreview.app";

function frame() {
  const postMessage = vi.fn<(message: unknown, target: string) => void>();
  return { window: { postMessage } as unknown as Window, postMessage };
}

describe("the ticket's origin and live domain", () => {
  it("reads them from the frame's address", () => {
    expect(ticketOriginOf(SRC)).toBe(ORIGIN);
    expect(liveDomainOf(SRC)).toBe("live.squintreview.app");
    expect(liveDomainOf("http://tabc.live.localhost:3100/")).toBe("live.localhost");
    expect(ticketOriginOf("about:blank")).toBeNull();
    expect(ticketOriginOf("nonsense")).toBeNull();
  });
});

describe("postToFrame", () => {
  it("sends every message to the ticket's origin only, never '*'", () => {
    const { window, postMessage } = frame();
    expect(postToFrame(window, SRC, { type: "mode", mode: "browse" })).toBe(true);
    expect(postToFrame(window, SRC, { type: "navigate", route: "/about" })).toBe(true);
    expect(postToFrame(window, SRC, { type: "navigate", step: "reload" })).toBe(true);
    expect(postMessage.mock.calls.map(([, target]) => target)).toEqual([ORIGIN, ORIGIN, ORIGIN]);
  });

  it("sends nothing the schema refuses, or with no frame", () => {
    const { window, postMessage } = frame();
    expect(postToFrame(window, SRC, { type: "navigate", route: "//evil.example/x" })).toBe(false);
    expect(postToFrame(window, SRC, { type: "navigate", route: "javascript:alert(1)" })).toBe(
      false,
    );
    expect(postToFrame(null, SRC, { type: "mode", mode: "browse" })).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();
  });
});

describe("frameMessageOf", () => {
  const own = {} as Window;
  const event = (data: unknown, origin = ORIGIN, source: unknown = own) =>
    ({ data, origin, source }) as Pick<MessageEvent, "data" | "origin" | "source">;

  it("hears the viewer's own frame on the ticket's origin", () => {
    expect(frameMessageOf(event({ type: "route", route: "/pricing" }), own, SRC)).toEqual({
      type: "route",
      route: "/pricing",
    });
  });

  it("drops routes that fail the app's route check", () => {
    for (const route of [
      "//evil.example/x",
      "/\\\\evil",
      "https://evil.example/",
      "javascript:x",
    ]) {
      expect(frameMessageOf(event({ type: "route", route }), own, SRC)).toBeNull();
    }
  });

  it("drops another origin, another window, and anything off-schema", () => {
    expect(frameMessageOf(event({ type: "ready" }, "https://evil.example"), own, SRC)).toBeNull();
    expect(frameMessageOf(event({ type: "ready" }, ORIGIN, {}), own, SRC)).toBeNull();
    expect(frameMessageOf(event({ type: "ready" }), null, SRC)).toBeNull();
    expect(frameMessageOf(event({ type: "steal" }), own, SRC)).toBeNull();
  });
});
