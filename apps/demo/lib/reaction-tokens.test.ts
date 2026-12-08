import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BRAND } from "@/components/brand/mascot/paths";
import { STICKERS } from "@/components/brand/mascot/SquiggySticker";
import { STICKER_WHITE, STICKER_YELLOW } from "@/components/brand/mascot/stickers-paths";
import { CORAL_RED, MINT_GREEN } from "./brand-palette";
import { contrast, mix } from "./color";

/**
 * Reaction stickers' colors (U4, redesigned as die-cut stickers): Squint blue bodies (Dislike's
 * is the theme's danger red) inside a white die-cut edge, with emoji-style marks and, on Agree
 * and Dislike, a flat white hand cut out like the thought cloud: a gap in the mark color, then
 * a body-colored outline round the white. Stickers are
 * SVG, which axe doesn't check, so this holds every pair to WCAG 1.4.11's 3:1 for marks, in
 * both themes: the sticker's outline against the surfaces it sits on, and each mark against what
 * it touches.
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

/** A sticker paint as a hex: a literal, or `var(--token)` read from the theme. */
function paint(theme: Map<string, string>, value: string): string {
  const token = /^var\(--([\w-]+)\)$/.exec(value)?.[1];
  return token ? color(theme, token) : value;
}

/** Where chips sit: seg at rest, your own chip's brand-soft over a card or a panel, the picker's card. */
function surfaces(theme: Map<string, string>): Record<string, string> {
  return {
    seg: color(theme, "seg"),
    "brand-soft on card": color(theme, "brand-soft", color(theme, "card")),
    "brand-soft on panel": color(theme, "brand-soft", color(theme, "panel")),
    card: color(theme, "card"),
  };
}

const blue = STICKERS.love;
const dislike = STICKERS.dislike;

describe.each([
  { theme: "light", tokens: LIGHT },
  { theme: "dark", tokens: DARK },
])("the $theme theme's reaction stickers", ({ theme, tokens }) => {
  const under = surfaces(tokens);

  it("set every sticker apart from its surface at 3:1: the body in light, the white edge in dark", () => {
    for (const [name, surface] of Object.entries(under)) {
      if (theme === "light") {
        expect(
          contrast(paint(tokens, blue.body), surface),
          `blue on ${name}`,
        ).toBeGreaterThanOrEqual(MARK);
      } else {
        expect(contrast(STICKER_WHITE, surface), `edge on ${name}`).toBeGreaterThanOrEqual(MARK);
      }
    }
  });

  it("draw Dislike's danger-red body at 3:1 on every surface", () => {
    for (const [name, surface] of Object.entries(under)) {
      expect(contrast(paint(tokens, dislike.body), surface), name).toBeGreaterThanOrEqual(MARK);
    }
  });

  it("draw Dislike's eyes and the gap round its hand (--card) at 3:1 on its body", () => {
    expect(
      contrast(paint(tokens, dislike.mark), paint(tokens, dislike.body)),
    ).toBeGreaterThanOrEqual(MARK);
  });

  it("set Dislike's white hand apart from its body at 3:1: the --card gap carries it in dark", () => {
    const body = paint(tokens, dislike.body);
    // White straight on the red: about 6.6:1 in light, 2.7:1 on dark's coral, which is why the
    // gap round the hand is --card and not white.
    const white = contrast(STICKER_WHITE, body);
    const gap = contrast(paint(tokens, dislike.mark), body);
    if (theme === "light") expect(white).toBeGreaterThanOrEqual(MARK);
    else expect(white).toBeLessThan(MARK);
    expect(gap).toBeGreaterThanOrEqual(MARK);
  });

  it("set each hand apart from the white die-cut edge at 3:1, by its gap or its outline", () => {
    for (const spec of [STICKERS.agree, dislike]) {
      const best = Math.max(
        contrast(paint(tokens, spec.mark), STICKER_WHITE),
        contrast(paint(tokens, spec.body), STICKER_WHITE),
      );
      expect(best).toBeGreaterThanOrEqual(MARK);
    }
  });
});

describe("marks on the blue body (the same in both themes)", () => {
  it("draw white eyes, the cloud and the hand at 3:1 on the blue, and their blue outline at 3:1 on the white edge", () => {
    expect(blue.body).toBe(BRAND.body);
    expect(blue.mark).toBe(STICKER_WHITE);
    expect(contrast(STICKER_WHITE, BRAND.body)).toBeGreaterThanOrEqual(MARK);
  });

  it("keyline the red hearts in white: red on white and white on the blue both at 3:1", () => {
    // Red on the blue alone is about 1.5:1, which is why hearts wear the keyline.
    expect(contrast(CORAL_RED, BRAND.body)).toBeLessThan(MARK);
    expect(contrast(CORAL_RED, STICKER_WHITE)).toBeGreaterThanOrEqual(MARK);
  });

  it("draw yellow stars and Mint checks at 3:1 on the blue", () => {
    expect(contrast(STICKER_YELLOW, BRAND.body)).toBeGreaterThanOrEqual(MARK);
    expect(contrast(MINT_GREEN, BRAND.body)).toBeGreaterThanOrEqual(MARK);
  });
});
