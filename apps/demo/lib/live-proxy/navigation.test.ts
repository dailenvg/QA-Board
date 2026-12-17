import { describe, expect, it } from "vitest";
import { isNavigation } from "./navigation";

const headers = (mode?: string, dest?: string) =>
  new Headers({
    ...(mode ? { "sec-fetch-mode": mode } : {}),
    ...(dest ? { "sec-fetch-dest": dest } : {}),
  });

describe("isNavigation", () => {
  it("takes a request with no Fetch Metadata for a navigation, the safer reading", () => {
    expect(isNavigation(headers())).toBe(true);
  });

  it.each([
    ["navigate", "iframe"],
    ["navigate", "document"],
    ["navigate", undefined],
    ["no-cors", "embed"],
    ["no-cors", "object"],
    [undefined, "frame"],
  ])("reads mode %s, dest %s as a navigation", (mode, dest) => {
    expect(isNavigation(headers(mode, dest))).toBe(true);
  });

  it.each([
    ["no-cors", "image"],
    ["no-cors", "script"],
    ["cors", "empty"],
    ["same-origin", "style"],
    ["websocket", "websocket"],
    [undefined, "font"],
  ])("reads mode %s, dest %s as something a page uses", (mode, dest) => {
    expect(isNavigation(headers(mode, dest))).toBe(false);
  });
});
