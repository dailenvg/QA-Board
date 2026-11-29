import { describe, expect, it } from "vitest";
import { linkSignOffs, signOffName } from "./own-sign-off";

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

describe("linkSignOffs", () => {
  it("keeps when this browser finished each link, apart", () => {
    const { kept, storage } = memory();
    linkSignOffs("a", storage).save(9);
    expect(linkSignOffs("a", storage).at()).toBe(9);
    expect(linkSignOffs("b", storage).at()).toBeNull();
    expect(kept.get(signOffName("a"))).toBe("9");
  });

  it("reads nothing from blocked storage or a value that isn't a time", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    expect(linkSignOffs("a", blocked).at()).toBeNull();
    expect(() => linkSignOffs("a", blocked).save(9)).not.toThrow();
    const { kept, storage } = memory();
    kept.set(signOffName("a"), "soon");
    expect(linkSignOffs("a", storage).at()).toBeNull();
  });
});
