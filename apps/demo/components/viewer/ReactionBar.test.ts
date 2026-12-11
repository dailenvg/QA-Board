// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { ReactionActor, Reactions } from "@/lib/reactions/reaction-set";
import type * as MotionModule from "motion/react";
import { ReactionContext, type ReactionActionsValue } from "./reaction-context";
import { ReactionBar } from "./ReactionBar";

const motion = vi.hoisted(() => ({ reduce: false }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof MotionModule>()),
  useReducedMotion: () => motion.reduce,
}));

const ana: ReactionActor = { name: "Ana", key: "k-ana", team: true };
const guestAna: ReactionActor = { name: "Ana", key: "g-1" };
const you: ReactionActor = { name: "Ben", key: "k-ben", team: true, you: true };
const one = (actor: ReactionActor) => ({ count: 1, actors: [actor], mine: actor.you === true });

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

let container: HTMLElement;
let root: Root;
let set: Mock<ReactionActionsValue["set"]>;

beforeEach(() => {
  motion.reduce = false;
  // A mouse: hover drives the picker's live Squiggy.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("hover"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  set = vi.fn<ReactionActionsValue["set"]>();
});
afterEach(() => {
  act(() => root.render(null));
  container.remove();
  vi.unstubAllGlobals();
});

function render(
  reactions: Reactions | undefined,
  editable = true,
  audience: "team" | "client" = "team",
) {
  const value: ReactionActionsValue = {
    audience,
    canReactOn: () => editable,
    set,
  };
  act(() =>
    root.render(
      createElement(
        ReactionContext,
        { value },
        createElement(
          "div",
          { "data-comment-id": "c-1" },
          createElement("button", { type: "button", "data-card-select": true }, "Comment 3"),
          createElement(ReactionBar, {
            target: { commentId: "c-1" },
            reactions,
            comment: { status: "active" },
            subject: { kind: "comment", number: "3" },
          }),
        ),
      ),
    ),
  );
}

const items = () =>
  Array.from(container.querySelectorAll<HTMLElement>('[role="toolbar"] [data-roving-key]'));
const chip = (reaction: string) =>
  container.querySelector<HTMLElement>(
    `[data-testid="reaction-chip"][data-reaction="${reaction}"]`,
  );
const add = () => container.querySelector<HTMLElement>('[data-testid="add-reaction"]');
const press = (key: string) =>
  act(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });

describe("the reaction bar's toolbar (U1)", () => {
  it("has one Tab stop, and arrows, Home and End move along its chips and Add, wrapping", () => {
    render({ love: one(you), hmm: one(ana) });
    const bar = container.querySelector('[role="toolbar"]');
    expect(bar?.getAttribute("aria-label")).toBe("Reactions");
    expect(items().map((item) => item.tabIndex)).toEqual([0, -1, -1]);

    act(() => chip("love")?.focus());
    press("ArrowRight");
    expect(document.activeElement).toBe(chip("hmm"));
    expect(items().map((item) => item.tabIndex)).toEqual([-1, 0, -1]);
    press("End");
    expect(document.activeElement).toBe(add());
    press("ArrowRight");
    expect(document.activeElement).toBe(chip("love"));
    press("ArrowLeft");
    expect(document.activeElement).toBe(add());
    press("Home");
    expect(document.activeElement).toBe(chip("love"));
  });

  it("toggles from a chip: pressed when it's the viewer's, named and titled with who", () => {
    render({
      love: one(you),
      hmm: { count: 2, actors: [ana, guestAna], mine: false },
      wow: { count: 2, actors: [ana, you], mine: true },
    });
    expect(chip("love")?.getAttribute("aria-pressed")).toBe("true");
    expect(chip("hmm")?.getAttribute("aria-pressed")).toBe("false");
    expect(chip("hmm")?.getAttribute("aria-label")).toBe("Hmm, 2, from Ana and Ana (Client)");
    expect(chip("hmm")?.getAttribute("title")).toBe("Hmm: Ana, Ana (Client)");
    act(() => chip("love")?.click());
    act(() => chip("hmm")?.click());
    act(() => chip("wow")?.click());
    // Taking back the only Love it takes its chip away, so it's said (U12); the rest aren't.
    expect(set.mock.calls.map(([, reaction, on, , via]) => [reaction, on, via])).toEqual([
      ["love", false, "last-chip"],
      ["hmm", true, "chip"],
      ["wow", false, "chip"],
    ]);
  });

  it("moves focus on when the focused chip leaves: the next, else the one before, else Add", () => {
    render({ love: one(ana), hmm: one(you), wow: one(you) });
    act(() => chip("hmm")?.focus());
    render({ love: one(ana), wow: one(you) });
    expect(document.activeElement).toBe(chip("wow"));
    render({ love: one(ana) });
    expect(document.activeElement).toBe(chip("love"));
    render(undefined);
    expect(document.activeElement).toBe(add());
  });

  it("hands focus to the card, never the page, when it turns read-only under it (U6)", () => {
    render({ love: one(you) });
    act(() => chip("love")?.focus());
    render({ love: one(you) }, false);
    expect(document.activeElement).toBe(container.querySelector("[data-card-select]"));
  });
});

describe("a read-only bar (U6, B4)", () => {
  it("is a group of plain chips: no Tab stop, no Add, its words sr-only, no aria-label on spans", () => {
    render({ love: { count: 2, actors: [ana, guestAna], mine: false } }, false, "client");
    const group = container.querySelector('[role="group"]');
    expect(group?.getAttribute("aria-label")).toBe("Reactions");
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
    expect(container.querySelectorAll("[role=group] button, [role=group] [tabindex]")).toHaveLength(
      0,
    );
    expect(add()).toBeNull();
    const readOnly = container.querySelector('[data-testid="reaction-chip-read-only"]');
    expect(readOnly?.querySelector(".sr-only")?.textContent).toBe(
      "Love it, 2, from Ana (Team) and Ana",
    );
    expect(readOnly?.querySelector('[aria-hidden="true"]')?.textContent).toBe("2");
    expect(group?.querySelectorAll("span[aria-label]")).toHaveLength(0);
    expect(readOnly?.getAttribute("title")).toBe("Love it: Ana (Team), Ana");
  });

  it("shows nothing without reactions", () => {
    render(undefined, false);
    expect(container.querySelector('[role="group"]')).toBeNull();
  });
});

describe("turning read-only under the viewer (U6)", () => {
  const menu = () => container.querySelector('[role="menu"]');
  const card = () => container.querySelector("[data-card-select]");

  it("swaps its chips at once, while Add and its open picker pop out, focus on the card", async () => {
    render({ love: one(you) });
    act(() => add()?.click());
    await act(async () => {});
    expect(document.activeElement?.getAttribute("role")).toBe("menuitemcheckbox");
    render({ love: one(you) }, false);
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
    expect(container.querySelector('[data-testid="reaction-chip-read-only"]')).not.toBeNull();
    expect(chip("love")).toBeNull();
    // Still leaving, taking no taps, and focus already moved on.
    expect(menu()).not.toBeNull();
    expect(add()?.parentElement?.className).toContain("pointer-events-none");
    // Inert, so Tab can't land on it, whatever tabIndex the toolbar left it.
    expect(add()?.closest("[inert]")).not.toBeNull();
    expect(document.activeElement).toBe(card());
    await vi.waitFor(() => expect(add()).toBeNull());
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(card());
  });

  it("hands focus on Add to the card as Add leaves, and Add is inert till it's gone", () => {
    render({ love: one(ana) });
    expect(add()?.closest("[inert]")).toBeNull();
    act(() => add()?.focus());
    render({ love: one(ana) }, false);
    expect(document.activeElement).toBe(card());
    expect(add()?.closest("[inert]")).not.toBeNull();
  });

  it("stays without reactions until Add is gone, then shows nothing", async () => {
    render(undefined);
    render(undefined, false);
    expect(container.querySelector('[role="group"]')).not.toBeNull();
    await vi.waitFor(() => expect(container.querySelector('[role="group"]')).toBeNull());
  });

  it("fades Add out under reduced motion, and leaves no trace", async () => {
    motion.reduce = true;
    render({ love: one(ana) });
    render({ love: one(ana) }, false);
    await vi.waitFor(() => expect(add()).toBeNull());
    expect(container.querySelector('[role="group"]')).not.toBeNull();
  });
});

describe("the reaction picker (U8-U11)", () => {
  const open = () => act(() => add()?.click());
  const options = () =>
    Array.from(container.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'));

  it("opens from Add on the first of six options, the viewer's checked, named for its comment", async () => {
    render({ hmm: one(you) });
    open();
    await act(async () => {});
    const menu = container.querySelector('[role="menu"]');
    expect(menu?.getAttribute("aria-label")).toBe("React to comment 3");
    expect(menu?.getAttribute("aria-orientation")).toBe("horizontal");
    expect(add()?.getAttribute("aria-expanded")).toBe("true");
    expect(add()?.getAttribute("aria-controls")).toBe(menu?.id);
    expect(options().map((option) => option.getAttribute("aria-label"))).toEqual([
      "Love it",
      "Agree",
      "Hmm",
      "Wow",
      "Looks good",
      "Dislike",
    ]);
    expect(options().map((option) => option.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
      "true",
      "false",
      "false",
      "false",
    ]);
    expect(document.activeElement).toBe(options()[0]);
  });

  it("picks with Enter, then closes with focus back on Add; Escape closes changing nothing", async () => {
    render(undefined);
    open();
    await act(async () => {});
    press("End");
    expect(document.activeElement).toBe(options()[5]);
    press("Enter");
    expect(set).toHaveBeenCalledWith(
      { commentId: "c-1" },
      "dislike",
      true,
      { kind: "comment", number: "3" },
      "pick",
      "card",
    );
    expect(document.activeElement).toBe(add());
    expect(add()?.getAttribute("aria-expanded")).toBe("false");

    open();
    await act(async () => {});
    press("Escape");
    expect(document.activeElement).toBe(add());
    expect(set).toHaveBeenCalledTimes(1);
  });

  const hoverSecond = () =>
    act(() => {
      options()[1]?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    });

  it("turns the hovered option's sticker into a live Squiggy in its art, and the caption names it", async () => {
    render(undefined);
    open();
    await act(async () => {});
    hoverSecond();
    const live = options()[1]?.querySelector('[data-testid="picker-live-squiggy"]');
    // Wearing Agree's art (U11, C): its hand, in Listening, Agree's mood.
    const mascot = live?.querySelector(".squint-mascot");
    expect(mascot?.getAttribute("data-art")).toBe("agree");
    expect(mascot?.getAttribute("data-mood")).toBe("listening");
    expect(mascot?.querySelector('[data-part="thumb-up"]')).not.toBeNull();
    expect(container.querySelector('[role="menu"] p')?.textContent).toBe("Agree");
  });

  it("never mounts the live Squiggy under reduced motion, though the caption still names it", async () => {
    motion.reduce = true;
    render(undefined);
    open();
    await act(async () => {});
    hoverSecond();
    expect(container.querySelector('[data-testid="picker-live-squiggy"]')).toBeNull();
    expect(container.querySelector('[role="menu"] p')?.textContent).toBe("Agree");
  });
});
