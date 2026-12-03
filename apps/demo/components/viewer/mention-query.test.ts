import { describe, expect, it } from "vitest";
import type { Person } from "@/lib/workspace/types";
import {
  dismissalHolds,
  finishedMention,
  insertMention,
  mentionOptions,
  mentionQueryAt,
  pickerKey,
  PICKER_LIMIT,
  type PickerKeyEvent,
} from "./mention-query";

const person = (key: string, name: string | null, you = false): Person => ({
  key,
  name,
  avatarSrc: null,
  you,
});

describe("mentionQueryAt", () => {
  const at = (text: string) => mentionQueryAt(text, text.length);

  it("opens on an @ at the start, after a space or an opening mark", () => {
    expect(at("@")).toEqual({ start: 0, query: "" });
    expect(at("Hi @Da")).toEqual({ start: 3, query: "Da" });
    expect(at("Hi (@Da")).toEqual({ start: 4, query: "Da" });
    expect(at("Line\n@Dana Sm")).toEqual({ start: 5, query: "Dana Sm" });
  });

  it("stays shut in an address, across a line, after a bare @ and a space, and far back", () => {
    expect(at("ana@acme")).toBeNull();
    expect(at("@Dana\nSm")).toBeNull();
    expect(at("@ Dana")).toBeNull();
    expect(at("no at sign")).toBeNull();
    expect(at(`@${"x".repeat(41)}`)).toBeNull();
  });

  it("reads up to the caret, not the end", () => {
    expect(mentionQueryAt("@Dana and more", 3)).toEqual({ start: 0, query: "Da" });
  });
});

describe("mentionOptions (D21)", () => {
  const people = [
    person("k-you", "Dana You", true),
    person("k-nameless", null),
    person("k-zed", "Zed Adana"),
    person("k-dana", "Dana Smith"),
    person("k-eloise", "Éloïse"),
  ];

  it("offers everyone else with a name, never the viewer, names starting with the typed part first", () => {
    expect(mentionOptions(people, "").map((option) => option.person.key)).toEqual([
      "k-dana",
      "k-eloise",
      "k-zed",
    ]);
    expect(mentionOptions(people, "dana").map((option) => option.person.key)).toEqual([
      "k-dana",
      "k-zed",
    ]);
  });

  it("ignores case and accents, and marks the typed part", () => {
    const [eloise] = mentionOptions(people, "ELO");
    expect(eloise?.person.key).toBe("k-eloise");
    expect(eloise?.match).toEqual({ start: 0, end: 3 });
    expect(mentionOptions(people, "nobody")).toEqual([]);
  });

  it(`lists at most ${PICKER_LIMIT}`, () => {
    const many = Array.from({ length: 9 }, (_, i) => person(`k-${i}`, `Member ${i}`));
    expect(mentionOptions(many, "mem")).toHaveLength(PICKER_LIMIT);
  });
});

describe("finishedMention", () => {
  const people = [person("k-ben", "Ben Ito"), person("k-you", "Ana", true)];

  it("leaves a whole name and a space alone, picked or typed, but not one still being typed", () => {
    expect(finishedMention(people, { start: 0, query: "Ben Ito " })).toBe(true);
    expect(finishedMention(people, { start: 0, query: "Ben Ito" })).toBe(false);
    expect(finishedMention(people, { start: 0, query: "Ben " })).toBe(false);
    expect(finishedMention(people, { start: 0, query: "Ana " }), "the viewer").toBe(false);
  });
});

describe("dismissalHolds: an @word closed or filled in stays shut only while it's there", () => {
  it("keeps a still-present dismissed @word shut, typing on included", () => {
    const escaped = { start: 5, word: "Cl" };
    expect(dismissalHolds("ping @Cl", escaped)).toBe(true);
    expect(dismissalHolds("ping @Cleo", escaped)).toBe(true);
    const picked = { start: 5, word: "Cleo Park" };
    expect(dismissalHolds("ping @Cleo Park ", picked)).toBe(true);
    expect(dismissalHolds("ping @Cleo Park and more", picked)).toBe(true);
  });

  it("ends once a picked mention is deleted, so an @ typed at the same place opens again", () => {
    const picked = { start: 5, word: "Cleo Park" };
    expect(dismissalHolds("ping ", picked)).toBe(false);
    expect(dismissalHolds("ping @", picked)).toBe(false);
    // Undo of the pick puts back what was typed.
    expect(dismissalHolds("ping @Cl", picked)).toBe(false);
    // The name edited.
    expect(dismissalHolds("ping @Cleo Par", picked)).toBe(false);
  });

  it("ends once an escaped @word is deleted or cut back, then retyped", () => {
    const escaped = { start: 5, word: "Cl" };
    expect(dismissalHolds("ping ", escaped)).toBe(false);
    expect(dismissalHolds("ping @C", escaped)).toBe(false);
    expect(dismissalHolds("ping x@Cl", escaped)).toBe(false);
  });
});

describe("insertMention", () => {
  it("puts @Name and a space in place of the @word, the caret after them", () => {
    const text = "Hi @Da, look";
    expect(insertMention(text, 6, { start: 3, query: "Da" }, "Dana Smith")).toEqual({
      value: "Hi @Dana Smith , look",
      caret: 15,
    });
  });
});

describe("pickerKey, the picker's keyboard (U20)", () => {
  const key = (name: string, extra: Partial<PickerKeyEvent> = {}): PickerKeyEvent => ({
    key: name,
    shiftKey: false,
    isComposing: false,
    ...extra,
  });
  const three = { count: 3, active: 0 };

  it("moves with Up and Down, wrapping round", () => {
    expect(pickerKey(key("ArrowDown"), three)).toEqual({ kind: "move", index: 1 });
    expect(pickerKey(key("ArrowUp"), three)).toEqual({ kind: "move", index: 2 });
    expect(pickerKey(key("ArrowDown"), { count: 3, active: 2 })).toEqual({
      kind: "move",
      index: 0,
    });
  });

  it("inserts the active person with Enter or Tab", () => {
    expect(pickerKey(key("Enter"), { count: 3, active: 1 })).toEqual({ kind: "insert", index: 1 });
    expect(pickerKey(key("Tab"), three)).toEqual({ kind: "insert", index: 0 });
  });

  it("never lets Enter post while it's open, even with nobody listed", () => {
    expect(pickerKey(key("Enter"), { count: 0, active: 0 })).toEqual({ kind: "swallow" });
    expect(pickerKey(key("Enter", { shiftKey: true }), three)).toEqual({
      kind: "insert",
      index: 0,
    });
  });

  it("closes on Escape, the picker only", () => {
    expect(pickerKey(key("Escape"), three)).toEqual({ kind: "close" });
  });

  it("leaves caret keys, Shift+Tab, typing and an input method's keys to the field", () => {
    for (const name of ["Home", "End", "ArrowLeft", "ArrowRight", "a", " "]) {
      expect(pickerKey(key(name), three), name).toBeNull();
    }
    expect(pickerKey(key("Tab", { shiftKey: true }), three)).toBeNull();
    expect(pickerKey(key("Tab"), { count: 0, active: 0 })).toBeNull();
    expect(pickerKey(key("Enter", { isComposing: true }), three)).toBeNull();
  });
});
