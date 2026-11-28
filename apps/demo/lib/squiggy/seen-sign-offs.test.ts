import { describe, expect, it } from "vitest";
import { firstSighting, SEEN_SIGN_OFFS_KEY } from "./seen-sign-offs";

const memory = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    storage: () => ({
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value),
    }),
  };
};

describe("firstSighting", () => {
  it("answers the newest unseen sign-off once, then never again", () => {
    const { storage } = memory();
    const signOffs = [
      { id: "a", at: 1 },
      { id: "b", at: 5 },
    ];
    expect(firstSighting(signOffs, storage)).toEqual({ id: "b", at: 5 });
    expect(firstSighting(signOffs, storage)).toBeNull();
    expect(firstSighting([...signOffs, { id: "c", at: 2 }], storage)).toEqual({ id: "c", at: 2 });
  });

  it("keeps the newest 50 ids, and stays quiet when storage is blocked or odd", () => {
    const { kept, storage } = memory();
    for (let index = 0; index < 60; index += 1)
      firstSighting([{ id: `s${index}`, at: index }], storage);
    expect(JSON.parse(kept.get(SEEN_SIGN_OFFS_KEY) ?? "[]")).toHaveLength(50);
    const blocked = () => {
      throw new Error("blocked");
    };
    expect(firstSighting([{ id: "x", at: 1 }], blocked)).toBeNull();
    kept.set(SEEN_SIGN_OFFS_KEY, "{not json");
    expect(firstSighting([{ id: "y", at: 1 }], storage)).toEqual({ id: "y", at: 1 });
  });
});
