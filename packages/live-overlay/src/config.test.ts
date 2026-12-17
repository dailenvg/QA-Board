import { describe, expect, it } from "vitest";
import { readConfig } from "./config";

const CONFIG = {
  appOrigin: "https://squintreview.app",
  expiresAt: 1_900_000_000_000,
  upstreamOrigin: "https://acme.example",
};

function withConfig(value: unknown): Window {
  return { __SQUINT_LIVE__: value } as unknown as Window;
}

describe("readConfig", () => {
  it("reads the page config", () => {
    expect(readConfig(withConfig(CONFIG))).toEqual(CONFIG);
  });

  it.each([
    ["missing", undefined],
    ["not an object", "https://squintreview.app"],
    ["an app origin with a path", { ...CONFIG, appOrigin: "https://squintreview.app/x" }],
    ["a non-http upstream", { ...CONFIG, upstreamOrigin: "javascript:alert(1)" }],
    ["no expiry", { ...CONFIG, expiresAt: undefined }],
    ["an endless expiry", { ...CONFIG, expiresAt: Infinity }],
  ])("is null when the config is %s", (_case, value) => {
    expect(readConfig(withConfig(value))).toBeNull();
  });
});
