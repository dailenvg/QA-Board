import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CORAL_RED, FOREST_GREEN, MINT_GREEN } from "./brand-palette";
import { contrast, mix } from "./color";

/**
 * The status colors in globals.css (open comments, resolved, danger, warning), measured
 * the way they're drawn: text at 4.5:1 and marks at 3:1 (WCAG 1.4.3 and
 * 1.4.11) on every surface they sit on, and on their own -soft tints laid over
 * those surfaces.
 */

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

/** The custom properties of the first rule whose selector is exactly `selector`. */
function block(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`No "${selector}" rule in globals.css.`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("\n}", start));
  const tokens = new Map<string, string>();
  for (const [, name, value] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    if (name && value) tokens.set(name, value.trim().toLowerCase());
  }
  return tokens;
}

/** Light is the default, and a `data-theme="light"` box inside a dark page wears it too. */
const LIGHT = block(':root,\n[data-theme="light"]');
/** The dark theme sets only what changes; the rest comes from :root. */
const DARK = new Map([...LIGHT, ...block('[data-theme="dark"]')]);
/** Light mock-ups inside dark illustrations, on their dimmer card and tile. */
const MOCK = new Map([...DARK, ...block('[data-theme="dark"] .mock-light')]);

const TEXT = 4.5;
const MARK = 3;

/** A token as an opaque hex: `rgb(r g b / a)` is laid over `surface`. */
function color(theme: Map<string, string>, name: string, surface = "#ffffff"): string {
  const value = theme.get(name);
  if (!value) throw new Error(`No --${name}.`);
  if (value.startsWith("#")) return value;
  const rgba = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(value);
  if (!rgba) throw new Error(`--${name} is neither a hex nor rgb(r g b / a): ${value}`);
  const [, r, g, b, alpha] = rgba.map(Number) as [number, number, number, number, number];
  const hex = `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
  return mix(surface, hex, alpha);
}

/** The theme's surface colors by name. */
function surfaces(theme: Map<string, string>, names: readonly string[]): string[] {
  return names.map((name) => color(theme, name));
}

/** The lowest contrast of `foreground` on any of `backgrounds`. */
function worst(foreground: string, backgrounds: readonly string[]): number {
  return Math.min(...backgrounds.map((background) => contrast(foreground, background)));
}

/** `soft` laid over each surface. */
function softOver(theme: Map<string, string>, soft: string, under: readonly string[]): string[] {
  return under.map((surface) => color(theme, soft, surface));
}

const ALL_SURFACES = ["card", "panel", "bg", "tile"] as const;

describe.each([
  { theme: "light", tokens: LIGHT },
  { theme: "dark", tokens: DARK },
])("the $theme theme's status colors", ({ tokens }) => {
  const under = surfaces(tokens, ALL_SURFACES);

  it("reads red text (counts, errors, the last day) at 4.5:1 on every surface and its -soft", () => {
    for (const [text, soft] of [
      ["comments-text", "comments-soft"],
      ["danger", "danger-soft"],
    ] as const) {
      const red = color(tokens, text);
      expect(worst(red, under), text).toBeGreaterThanOrEqual(TEXT);
      expect(
        worst(red, softOver(tokens, soft, under)),
        `${text} on ${soft}`,
      ).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("keeps one red: errors and the deletion notice match", () => {
    expect(tokens.get("danger")).toBe(tokens.get("comments-text"));
  });

  it("carries --card text on danger fills at 4.5:1", () => {
    expect(contrast(color(tokens, "danger"), color(tokens, "card"))).toBeGreaterThanOrEqual(TEXT);
  });

  it("draws open comments' marks at 3:1 on cards, panels and tiles", () => {
    const open = color(tokens, "comments");
    expect(worst(open, surfaces(tokens, ["card", "panel", "tile"]))).toBeGreaterThanOrEqual(MARK);
  });

  it("draws resolved marks at 3:1 on every surface and beside open ones", () => {
    const resolved = color(tokens, "resolved");
    expect(worst(resolved, under)).toBeGreaterThanOrEqual(MARK);
    expect(contrast(resolved, color(tokens, "comments"))).toBeGreaterThanOrEqual(MARK);
  });

  it("reads resolved text at 4.5:1 on every surface and on its badge", () => {
    const text = color(tokens, "resolved-text");
    expect(worst(text, under)).toBeGreaterThanOrEqual(TEXT);
    expect(worst(text, softOver(tokens, "resolved-soft", under))).toBeGreaterThanOrEqual(TEXT);
  });

  it("reads amber warning text at 4.5:1 on every surface and on its -soft over each", () => {
    const text = color(tokens, "warning-text");
    expect(worst(text, under)).toBeGreaterThanOrEqual(TEXT);
    expect(worst(text, softOver(tokens, "warning-soft", under))).toBeGreaterThanOrEqual(TEXT);
  });

  it("draws the amber warning fill (a full seat meter) at 3:1 on cards", () => {
    expect(contrast(color(tokens, "warning"), color(tokens, "card"))).toBeGreaterThanOrEqual(MARK);
  });

  it("reads status chip labels at 4.5:1 on their solid fills", () => {
    const ink = color(tokens, "on-highlight");
    for (const fill of ["ready", "comments"] as const) {
      expect(contrast(color(tokens, fill), ink), fill).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("reads a search match's lime mark at 4.5:1", () => {
    expect(
      contrast(color(tokens, "highlight"), color(tokens, "on-highlight")),
    ).toBeGreaterThanOrEqual(TEXT);
  });

  it("reads a mention token's cobalt at 4.5:1 on cards (pressed too) and panels, and on the tint of your own", () => {
    const cobalt = color(tokens, "brand-text");
    // A card's hover and press fill (CommentCard) is `hover`, or a mix of it and `panel`.
    const behind = surfaces(tokens, ["card", "panel", "hover"]);
    expect(worst(cobalt, behind)).toBeGreaterThanOrEqual(TEXT);
    expect(worst(cobalt, softOver(tokens, "brand-soft", behind))).toBeGreaterThanOrEqual(TEXT);
  });

  it("reads the assignee chip at 4.5:1: ink-2 on its fill, and cobalt on its tint when it's you (U17)", () => {
    // On a card (at rest, hovered or pressed) and in the pin's popover, on the panel.
    const behind = surfaces(tokens, ["card", "panel", "hover"]);
    expect(worst(color(tokens, "ink-2"), softOver(tokens, "seg", behind))).toBeGreaterThanOrEqual(
      TEXT,
    );
    expect(
      worst(color(tokens, "brand-text"), softOver(tokens, "brand-soft", behind)),
    ).toBeGreaterThanOrEqual(TEXT);
  });

  it("numbers resolved pins at 4.5:1", () => {
    expect(
      contrast(color(tokens, "resolved-pin"), color(tokens, "on-resolved-pin")),
    ).toBeGreaterThanOrEqual(TEXT);
  });

  it("draws a pin's priority dot at 3:1 on the pin's white halo", () => {
    const halo = color(tokens, "pin-halo");
    for (const dot of ["pin-must", "pin-should", "pin-nit"] as const) {
      expect(contrast(color(tokens, dot), halo), dot).toBeGreaterThanOrEqual(MARK);
    }
  });

  it("draws a badge's priority dot at 3:1 on the cards and panels it sits on", () => {
    const behind = surfaces(tokens, ["card", "panel"]);
    for (const dot of ["danger", "warning", "muted"] as const) {
      expect(worst(color(tokens, dot), behind), dot).toBeGreaterThanOrEqual(MARK);
    }
  });

  it("reads a stage's ink-2 at 4.5:1 on its card fill, and Set stage's on the top bar", () => {
    const ink = color(tokens, "ink-2");
    expect(contrast(ink, color(tokens, "card"))).toBeGreaterThanOrEqual(TEXT);
    // Set stage sits on the bar itself, its trigger's hover and open fill, and its pressed fill.
    expect(worst(ink, surfaces(tokens, ["panel", "hover", "seg"]))).toBeGreaterThanOrEqual(TEXT);
  });

  it("draws a team-only pin's lock on its band, and the Team only chip's word, at 4.5:1", () => {
    expect(contrast(color(tokens, "pin-halo"), color(tokens, "pin-band"))).toBeGreaterThanOrEqual(
      TEXT,
    );
    expect(contrast(color(tokens, "on-inv"), color(tokens, "inv"))).toBeGreaterThanOrEqual(TEXT);
  });

  it("draws a CheckRow's box edge at 3:1 on its row, resting and hovered, and its tick on the fill (U38)", () => {
    expect(worst(color(tokens, "ink-2"), surfaces(tokens, ["tile", "seg"]))).toBeGreaterThanOrEqual(
      MARK,
    );
    expect(contrast(color(tokens, "card"), color(tokens, "brand-text"))).toBeGreaterThanOrEqual(
      MARK,
    );
  });

  it("reads a folder link's warning chip at 4.5:1 on its tint over a row (U27)", () => {
    const rows = surfaces(tokens, ["tile", "seg"]);
    expect(
      worst(color(tokens, "warning-text"), softOver(tokens, "warning-soft", rows)),
    ).toBeGreaterThanOrEqual(TEXT);
  });

  it("edges resolved pins at 3:1 on their white halo and on their Mint fill", () => {
    // Mint is about as light as the halo, so this line is what draws the pin's edge.
    const line = color(tokens, "resolved-pin-line");
    expect(contrast(color(tokens, "resolved-pin"), color(tokens, "pin-halo"))).toBeLessThan(MARK);
    expect(contrast(line, color(tokens, "pin-halo"))).toBeGreaterThanOrEqual(MARK);
    expect(contrast(line, color(tokens, "resolved-pin"))).toBeGreaterThanOrEqual(MARK);
  });
});

describe.each([
  { theme: "light", tokens: LIGHT },
  { theme: "dark", tokens: DARK },
])("the $theme theme's touch press", ({ tokens }) => {
  const channels = (hex: string) =>
    [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

  it("changes every surface by 16 of 255 or more, and keeps ink readable on it", () => {
    for (const name of [...ALL_SURFACES, "seg"]) {
      const surface = color(tokens, name);
      const pressed = color(tokens, "press-touch", surface);
      const before = channels(surface);
      const change = Math.max(
        ...channels(pressed).map((value, at) => Math.abs(value - (before[at] ?? 0))),
      );
      expect(change, name).toBeGreaterThanOrEqual(16);
      expect(contrast(color(tokens, "ink"), pressed), name).toBeGreaterThanOrEqual(TEXT);
      expect(contrast(color(tokens, "ink-2"), pressed), name).toBeGreaterThanOrEqual(TEXT);
    }
  });
});

describe("the brand's status colors", () => {
  it("fills open comments with Coral Red in both themes", () => {
    expect(LIGHT.get("comments")).toBe(CORAL_RED.toLowerCase());
    expect(DARK.get("comments")).toBe(CORAL_RED.toLowerCase());
  });

  it("marks resolved in Forest Green on light and Mint Green on dark", () => {
    expect(LIGHT.get("resolved")).toBe(FOREST_GREEN.toLowerCase());
    expect(LIGHT.get("resolved-text")).toBe(FOREST_GREEN.toLowerCase());
    expect(LIGHT.get("resolved-soft")).toBe(MINT_GREEN.toLowerCase());
    expect(DARK.get("resolved")).toBe(MINT_GREEN.toLowerCase());
    expect(DARK.get("resolved-text")).toBe(MINT_GREEN.toLowerCase());
    expect(DARK.get("resolved-soft")).toBe(FOREST_GREEN.toLowerCase());
  });

  it("fills resolved pins with Mint, and numbers and edges them in Forest, in both themes", () => {
    for (const tokens of [LIGHT, DARK]) {
      expect(tokens.get("resolved-pin")).toBe(MINT_GREEN.toLowerCase());
      expect(tokens.get("on-resolved-pin")).toBe(FOREST_GREEN.toLowerCase());
      expect(tokens.get("resolved-pin-line")).toBe(FOREST_GREEN.toLowerCase());
    }
  });
});

describe("light mock-ups in dark illustrations", () => {
  it("draw status colors as the light theme does", () => {
    for (const name of [
      "comments",
      "comments-soft",
      "comments-text",
      "resolved",
      "resolved-soft",
      "resolved-text",
    ]) {
      expect(MOCK.get(name), name).toBe(LIGHT.get(name));
    }
  });

  it("read red and resolved text at 4.5:1 on their dimmer card and tile", () => {
    const under = surfaces(MOCK, ["card", "tile"]);
    expect(worst(color(MOCK, "comments-text"), under)).toBeGreaterThanOrEqual(TEXT);
    expect(
      contrast(color(MOCK, "comments-text"), color(MOCK, "comments-soft", color(MOCK, "card"))),
    ).toBeGreaterThanOrEqual(TEXT);
    expect(worst(color(MOCK, "resolved-text"), under)).toBeGreaterThanOrEqual(TEXT);
  });
});
