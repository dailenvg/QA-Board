// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { ReactionActor, Reactions } from "@/lib/reactions/reaction-set";
import type * as MotionModule from "motion/react";
import { CommentPeopleContext } from "./comment-people";
import { ReactionContext, type ReactionActionsValue } from "./reaction-context";
import { ReactionBar } from "./ReactionBar";

const motion = vi.hoisted(() => ({ reduce: false }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof MotionModule>()),
  useReducedMotion: () => motion.reduce,
}));

const ana: ReactionActor = { name: "Ana", key: "k-ana", team: true };
const guest2: ReactionActor = { name: "Guest 2", key: "g-2" };
const you: ReactionActor = { name: "Ben", key: "k-ben", team: true, you: true };
const summary = (...actors: ReactionActor[]) => ({
  count: actors.length,
  actors,
  mine: actors.some((actor) => actor.you),
});

Reflect.deleteProperty(Element.prototype, "animate");

let container: HTMLElement;
let root: Root;
let openNames: Mock<NonNullable<ReactionActionsValue["openNames"]>>;

beforeEach(() => {
  motion.reduce = false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  openNames = vi.fn();
});
afterEach(() => {
  act(() => root.render(null));
  container.remove();
  vi.unstubAllGlobals();
});

interface Options {
  editable?: boolean;
  audience?: "team" | "client";
  inPopover?: boolean;
  teamCompany?: string | null;
}

function render(reactions: Reactions | undefined, options: Options = {}) {
  const { editable = true, audience = "team", inPopover = true, teamCompany = null } = options;
  const value: ReactionActionsValue = {
    audience,
    canReactOn: () => editable,
    set: vi.fn(),
    openNames,
  };
  const bar = createElement(ReactionBar, {
    target: { commentId: "c-1" },
    reactions,
    comment: { status: "active" },
    subject: { kind: "comment", number: "3" },
    inPopover,
  });
  act(() =>
    root.render(
      createElement(
        CommentPeopleContext,
        {
          value: { badge: null, teamCompany, isTeam: (post) => post.team === true },
        },
        createElement(
          ReactionContext,
          { value },
          createElement(
            "div",
            { "data-testid": "pin-popover", tabIndex: -1 },
            createElement("button", { type: "button", "data-testid": "outside" }, "Reply"),
            bar,
          ),
        ),
      ),
    ),
  );
}

const who = () => container.querySelector<HTMLButtonElement>('[data-testid="who-reacted"]');
const list = () => container.querySelector<HTMLElement>('[data-testid="who-reacted-list"]');
const rows = () =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-testid="who-reacted-row"]'));
const chip = (reaction: string) =>
  container.querySelector<HTMLElement>(
    `[data-testid="reaction-chip"][data-reaction="${reaction}"]`,
  );
const key = (name: string, target: Element | null = document.activeElement) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
  act(() => {
    target?.dispatchEvent(event);
  });
  return event;
};
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 400)));

describe("Who reacted in a pin's popover (U14, W21)", () => {
  it("ends the toolbar, after Add, while there are reactions, and joins its arrow keys", () => {
    render({ love: summary(you, ana), hmm: summary(guest2) });
    const keys = Array.from(
      container.querySelectorAll<HTMLElement>('[role="toolbar"] [data-roving-key]'),
    ).map((item) => item.dataset.rovingKey);
    expect(keys).toEqual(["love", "hmm", "add", "who"]);
    act(() => chip("love")?.focus());
    key("End");
    expect(document.activeElement).toBe(who());
    key("ArrowRight");
    expect(document.activeElement).toBe(chip("love"));
    expect(who()?.textContent).toBe("Who reacted");
    expect(who()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("isn't there without reactions, or outside a popover", () => {
    render(undefined);
    expect(who()).toBeNull();
    render({ love: summary(ana) }, { inPopover: false });
    expect(who()).toBeNull();
  });

  it("opens a row per reaction in set order: the viewer first as You, every name, the other side marked", async () => {
    render({
      love: summary(ana, you, guest2),
      hmm: summary(guest2),
    });
    act(() => who()?.click());
    expect(who()?.getAttribute("aria-expanded")).toBe("true");
    expect(who()?.getAttribute("aria-controls")).toBe(list()?.id);
    expect(list()?.getAttribute("aria-label")).toBe("Who reacted");
    expect(rows().map((row) => row.dataset.reaction)).toEqual(["love", "hmm"]);
    // Workspace: clients carry the Client chip, with its sr-only suffix; the viewer and team don't.
    expect(rows()[0]?.textContent).toBe("Love it: You, Ana and Guest 2 (Client)Client");
    expect(rows()[1]?.textContent).toBe("Hmm: Guest 2 (Client)Client");
    expect(rows()[0]?.querySelector(".sr-only")?.textContent).toBe(":");
    const marks = list()?.querySelectorAll('[data-testid="reactor-mark"]');
    expect(marks).toHaveLength(2);
    expect(marks?.[0]?.getAttribute("aria-hidden")).toBe("true");
    await settle();
  });

  it("marks the team on a review link, by the company or Team", async () => {
    render({ love: summary(ana, guest2) }, { audience: "client", teamCompany: "Acme Studio" });
    act(() => who()?.click());
    expect(rows()[0]?.textContent).toBe("Love it: Ana (Acme Studio team)Acme Studio and Guest 2");
    act(() => who()?.click());
    await settle();
    render({ love: summary(ana, guest2) }, { audience: "client" });
    act(() => who()?.click());
    expect(rows()[0]?.textContent).toBe("Love it: Ana (Team)Team and Guest 2");
  });

  it("closes again, and the list leaves with the last reaction", async () => {
    render({ love: summary(ana) });
    act(() => who()?.click());
    expect(list()).not.toBeNull();
    act(() => who()?.click());
    await settle();
    expect(list()).toBeNull();
    act(() => who()?.click());
    render(undefined);
    await settle();
    expect(list()).toBeNull();
    expect(who()).toBeNull();
  });

  it("is still the bar's one Tab stop on a read-only bar, and opens (B4)", async () => {
    render({ love: summary(ana, guest2) }, { editable: false, audience: "client" });
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
    expect(container.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("Reactions");
    const stops = Array.from(
      container.querySelectorAll<HTMLElement>('[role="group"] button, [role="group"] [tabindex]'),
    );
    expect(stops).toEqual([who()]);
    expect(who()?.tabIndex).toBe(0);
    expect(who()?.className).toContain("min-h-11");
    act(() => who()?.click());
    expect(rows()[0]?.textContent).toContain("Guest 2");
    await settle();
  });

  it("takes the first Escape to shut the list and keep focus on its button; the next goes on", async () => {
    const onKey = vi.fn<(event: KeyboardEvent) => void>();
    document.addEventListener("keydown", onKey);
    render({ love: summary(ana) });
    act(() => who()?.click());
    act(() => who()?.focus());
    const first = key("Escape");
    expect(first.defaultPrevented).toBe(true);
    expect(who()?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(who());
    // The popover's own listener skips an Escape that was handled (`defaultPrevented`).
    expect(onKey.mock.calls[0]?.[0].defaultPrevented).toBe(true);
    const second = key("Escape");
    expect(second.defaultPrevented).toBe(false);
    document.removeEventListener("keydown", onKey);
    await settle();
  });

  it("leaves an Escape from elsewhere in the popover alone", () => {
    render({ love: summary(ana) });
    act(() => who()?.click());
    const outside = container.querySelector('[data-testid="outside"]');
    expect(key("Escape", outside).defaultPrevented).toBe(false);
    expect(who()?.getAttribute("aria-expanded")).toBe("true");
  });

  it("fades under reduced motion, still opening and shutting", async () => {
    motion.reduce = true;
    render({ love: summary(ana) });
    act(() => who()?.click());
    expect(list()).not.toBeNull();
    act(() => who()?.click());
    await settle();
    expect(list()).toBeNull();
  });
});

describe("tapping a read-only chip on a card or reply (R13)", () => {
  it("opens the comment's names, and nothing happens in the popover's own bar", () => {
    render({ love: summary(ana) }, { editable: false, inPopover: false });
    const readOnly = container.querySelector<HTMLElement>(
      '[data-testid="reaction-chip-read-only"]',
    );
    act(() => readOnly?.click());
    expect(openNames).toHaveBeenCalledWith("c-1");
    openNames.mockClear();
    render({ love: summary(ana) }, { editable: false, inPopover: true });
    act(() =>
      container.querySelector<HTMLElement>('[data-testid="reaction-chip-read-only"]')?.click(),
    );
    expect(openNames).not.toHaveBeenCalled();
  });
});
