import { describe, expect, it } from "vitest";
import { composerKey, savesOnModEnter, sendsOnEnter } from "./send-key";

const key = (overrides: Partial<Parameters<typeof sendsOnEnter>[0]> = {}) =>
  sendsOnEnter({ key: "Enter", shiftKey: false, isComposing: false, keyCode: 13, ...overrides });

describe("sendsOnEnter", () => {
  it("sends on Enter, with or without Cmd or Ctrl", () => {
    expect(key()).toBe(true);
    expect(key({ keyCode: undefined })).toBe(true);
  });

  it("leaves Shift+Enter to add a new line", () => {
    expect(key({ shiftKey: true })).toBe(false);
  });

  it("leaves an Enter that picks an input method's word, Safari's included", () => {
    expect(key({ isComposing: true })).toBe(false);
    expect(key({ keyCode: 229 })).toBe(false);
  });

  it("ignores every other key", () => {
    expect(key({ key: "a", keyCode: 65 })).toBe(false);
    expect(key({ key: "Escape", keyCode: 27 })).toBe(false);
  });
});

describe("composerKey", () => {
  const keyIn = (overrides: Partial<Parameters<typeof composerKey>[0]> = {}) =>
    composerKey({
      key: "Enter",
      shiftKey: false,
      isComposing: false,
      keyCode: 13,
      inField: true,
      ...overrides,
    });

  it("posts on Enter in a field, and cancels on Escape anywhere", () => {
    expect(keyIn()).toBe("post");
    expect(keyIn({ key: "Escape", keyCode: 27, inField: false })).toBe("cancel");
  });

  it("never posts on Safari's input method Enter (keyCode 229), Shift+Enter or off the fields", () => {
    expect(keyIn({ keyCode: 229 })).toBeNull();
    expect(keyIn({ isComposing: true })).toBeNull();
    expect(keyIn({ shiftKey: true })).toBeNull();
    expect(keyIn({ inField: false })).toBeNull();
  });
});

describe("savesOnModEnter", () => {
  const keyed = (overrides: Partial<Parameters<typeof savesOnModEnter>[0]> = {}) =>
    savesOnModEnter({
      key: "Enter",
      shiftKey: false,
      isComposing: false,
      keyCode: 13,
      metaKey: true,
      ctrlKey: false,
      ...overrides,
    });

  it("saves on Cmd or Ctrl with Enter only", () => {
    expect(keyed()).toBe(true);
    expect(keyed({ metaKey: false, ctrlKey: true })).toBe(true);
    expect(keyed({ metaKey: false })).toBe(false);
  });

  it("never saves on an input method's Enter, Safari's keyCode 229 included", () => {
    expect(keyed({ keyCode: 229 })).toBe(false);
    expect(keyed({ isComposing: true })).toBe(false);
  });
});
