import { describe, expect, it } from "vitest";
import { canReactOn } from "./can-react";

describe("canReactOn", () => {
  it("lets the team react on any comment, resolved ones too (D14)", () => {
    const team = { role: "owner" as const, canReact: true };
    expect(canReactOn(team, { status: "active" })).toBe(true);
    expect(canReactOn(team, { status: "resolved" })).toBe(true);
  });

  it("lets a guest react only on active comments, and never while the link refuses (D15)", () => {
    const guest = { role: "client" as const, canReact: true };
    expect(canReactOn(guest, { status: "active" })).toBe(true);
    expect(canReactOn(guest, { status: "resolved" })).toBe(false);
    expect(canReactOn({ ...guest, canReact: false }, { status: "active" })).toBe(false);
  });
});
