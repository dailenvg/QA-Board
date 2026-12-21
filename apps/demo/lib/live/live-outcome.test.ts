import { describe, expect, it } from "vitest";
import { isTransient, liveNotice, ticketOutcome } from "./live-outcome";

describe("ticketOutcome", () => {
  it("reads a ticket, or a refusal's reason", () => {
    expect(ticketOutcome({ src: "https://t.live.example/", expiresAt: 5 })).toEqual({
      kind: "ticket",
      src: "https://t.live.example/",
      expiresAt: 5,
    });
    expect(ticketOutcome({ reason: "protected" })).toEqual({
      kind: "refused",
      reason: "protected",
    });
    expect(ticketOutcome({ reason: "retry" })).toEqual({ kind: "refused", reason: "retry" });
  });

  it("takes anything else as a failure, a ticket that isn't http(s) included", () => {
    for (const body of [
      null,
      "x",
      {},
      { reason: "nope" },
      { src: "javascript:alert(1)", expiresAt: 5 },
      { src: "https://t.live.example/" },
    ]) {
      expect(ticketOutcome(body)).toEqual({ kind: "failed", failure: "failed" });
    }
  });
});

describe("liveNotice", () => {
  it("stays silent where the fallback is (off, unavailable)", () => {
    expect(liveNotice("off", false)).toBeNull();
    expect(liveNotice("unavailable", false)).toBeNull();
    expect(liveNotice("off", true)).toBeNull();
  });

  it("offers Retry live for reasons that may pass, and not for lasting ones", () => {
    expect(liveNotice("unreachable", false)).toEqual({
      line: "Couldn't reach the live site.",
      retry: true,
    });
    expect(liveNotice("incomplete", false)).toEqual({
      line: "The live site didn't finish loading.",
      retry: true,
    });
    expect(liveNotice("private-host", false)).toEqual({
      line: "Squint can't load live sites on local or private addresses.",
      retry: false,
    });
    expect(isTransient("timeout")).toBe(true);
    expect(isTransient("too-large")).toBe(false);
  });

  it("tells guests only whether to try again (W25)", () => {
    expect(liveNotice("unreachable", true)).toEqual({
      line: "The live site didn't load.",
      retry: true,
    });
    expect(liveNotice("protected", true)).toEqual({
      line: "The live site can't be shown here.",
      retry: false,
    });
  });
});
