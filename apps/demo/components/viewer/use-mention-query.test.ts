import type { KeyboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { PEOPLE } from "@/test/viewer-people";
import { useMentionQuery } from "./use-mention-query";

/** A minimal stand-in for React's state and refs, so the hook runs outside a component. */
const harness = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useId: () => "list",
  useLayoutEffect: () => {},
  useRef: (initial: unknown) => {
    const slot = harness.cursor++;
    if (!(slot in harness.slots)) harness.slots[slot] = { current: initial };
    return harness.slots[slot];
  },
  useState: (initial: unknown) => {
    const slot = harness.cursor++;
    if (!(slot in harness.slots)) {
      harness.slots[slot] = typeof initial === "function" ? (initial as () => unknown)() : initial;
    }
    const set = (next: unknown) => {
      harness.slots[slot] =
        typeof next === "function"
          ? (next as (value: unknown) => unknown)(harness.slots[slot])
          : next;
    };
    return [harness.slots[slot], set];
  },
}));

vi.mock("./use-comment-search", () => ({ useSettledAnnouncement: (line: string) => line }));

type Hook = ReturnType<typeof useMentionQuery>;
/** Called outside a component on purpose: the mocked hooks above stand in for React's. */
const runHook: (options: Parameters<typeof useMentionQuery>[0]) => Hook = useMentionQuery;

/** A reply box's words and caret, with the hook rendered over them as React would. */
function field(initial: string, initialPicks: { key: string; name: string }[] = []) {
  harness.slots = [];
  let value = initial;
  const render = (): Hook => {
    let hook: Hook | null = null;
    // Twice, as React re-renders after a state change made while rendering.
    for (let pass = 0; pass < 2; pass += 1) {
      harness.cursor = 0;
      hook = runHook({
        value,
        onChange: (next) => {
          value = next;
        },
        people: PEOPLE,
        fieldRef: { current: null },
        initialPicks,
      });
    }
    return hook as unknown as Hook;
  };
  /** Types `next` as the field's whole text, the caret at its end (or at `caret`). */
  const type = (next: string, caret = next.length) => {
    value = next;
    render().noteCaret({ selectionStart: caret } as HTMLTextAreaElement);
    return render();
  };
  const press = (key: string, keyCode = 0) => {
    const event = {
      key,
      shiftKey: false,
      keyCode,
      nativeEvent: { isComposing: false },
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };
    const taken = render().onKeyDown(event as unknown as KeyboardEvent<HTMLTextAreaElement>);
    return { taken, event, after: render() };
  };
  render().fieldProps.onFocus?.();
  return { type, press, value: () => value, render };
}

describe("the mention picker on a field (U20)", () => {
  it("opens again on an @ typed where a picked mention was deleted", () => {
    const box = field("");
    expect(box.type("ping @Cl").picker.open).toBe(true);
    box.press("Enter");
    expect(box.value()).toBe("ping @Cleo Park ");
    expect(box.type(box.value()).picker.open).toBe(false);
    box.type("ping ");
    expect(box.type("ping @").picker.open).toBe(true);
  });

  it("opens again on an @ retyped after Escape and deleting it", () => {
    const box = field("");
    box.type("ping @Cl");
    const { taken, after } = box.press("Escape");
    expect(taken).toBe(true);
    expect(after.picker.open).toBe(false);
    box.type("ping ");
    expect(box.type("ping @").picker.open).toBe(true);
  });

  it("opens again when a pick is undone back to what was typed", () => {
    const box = field("");
    box.type("ping @Cl");
    box.press("Enter");
    expect(box.type("ping @Cl").picker.open).toBe(true);
  });

  it("stays shut on a dismissed @word that's still there, typing on included", () => {
    const box = field("");
    box.type("ping @Cl");
    box.press("Escape");
    expect(box.type("ping @Cle").picker.open).toBe(false);
    expect(box.type("ping @Cle", 6).picker.open).toBe(false);
  });

  it("leaves a finished mention alone once another @ after it is deleted", () => {
    const box = field("");
    box.type("ping @Cl");
    box.press("Enter");
    box.type("ping @Cleo Park @");
    expect(box.type("ping @Cleo Park ").picker.open).toBe(false);
  });
});

describe("a field mounted again from a draft", () => {
  it("starts from the draft's picks, so its mentions still send", () => {
    const box = field("ping @Cleo Park ", [{ key: "k-cleo", name: "Cleo Park" }]);
    expect(box.render().picks).toEqual([{ key: "k-cleo", name: "Cleo Park" }]);
  });
});

describe("the picker's keys in the field", () => {
  it("takes Escape for itself alone: the composer or editor around it never hears it", () => {
    const box = field("");
    box.type("ping @Cl");
    const { taken, event, after } = box.press("Escape");
    expect(taken).toBe(true);
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(after.picker.open).toBe(false);
    expect(box.value()).toBe("ping @Cl");
  });

  it("takes Enter while open, so it never posts or saves", () => {
    const box = field("");
    box.type("ping @Cl");
    const { taken, event } = box.press("Enter");
    expect(taken).toBe(true);
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  it("leaves keys alone while shut, and Safari's input method Enter while open", () => {
    const box = field("");
    box.type("no mention");
    const shut = box.press("Escape");
    expect(shut.taken).toBe(false);
    expect(shut.event.stopPropagation).not.toHaveBeenCalled();
    box.type("ping @Cl");
    const ime = box.press("Enter", 229);
    expect(ime.taken).toBe(false);
    expect(ime.event.stopPropagation).not.toHaveBeenCalled();
    expect(box.value()).toBe("ping @Cl");
  });
});
