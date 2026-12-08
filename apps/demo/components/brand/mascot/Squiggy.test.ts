import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { REACTION_MOODS, type ReactionId } from "@/lib/reactions/reaction-set";
import { MOODS } from "./moods";
import { BRAND, BROW_LEFT_PATH, EYE_LEFT_PATH } from "./paths";
import { Squiggy, type SquiggyProps } from "./Squiggy";
import { STICKER_BROW_WIDTH, STICKER_EDGE_WIDTH, STICKER_VIEWBOX } from "./stickers-paths";

const markup = (props: SquiggyProps) => renderToStaticMarkup(createElement(Squiggy, props));

describe("Squiggy without reaction art", () => {
  // Recorded before `art` existed: the mascot everywhere else must draw exactly as it did.
  it.each(MOODS)("draws the %s mood as before", (mood) => {
    expect(markup({ mood })).toMatchSnapshot();
  });

  it.each<[string, SquiggyProps]>([
    [
      "the picker's live mascot",
      { mood: "happy", size: 32, perked: true, followCursor: false, as: "span" },
    ],
    ["a colored, outlined body", { color: "#9DE5C4", eyeColor: "#17213C", outline: "var(--line)" }],
    [
      "averted, still and unblinking",
      { mood: "thinking", averted: true, still: true, blinks: false },
    ],
    ["with the magnifier", { accessory: "magnifier", ink: "#17213C" }],
    ["as a draggable button", { draggable: true, onPoke: () => {}, label: "Squint" }],
  ])("draws %s as before", (_name, props) => {
    expect(markup(props)).toMatchSnapshot();
  });
});

describe("Squiggy wearing a reaction's art", () => {
  const art = (reaction: ReactionId) =>
    markup({ mood: REACTION_MOODS[reaction], art: reaction, size: 32, followCursor: false });
  const parts = (html: string) => [...html.matchAll(/data-part="([a-z-]+)"/g)].map((m) => m[1]);

  it.each<[ReactionId, string[]]>([
    ["love", ["edge", "body", "heart-eyes"]],
    ["agree", ["edge", "body", "art-eyes", "thumb-up"]],
    ["hmm", ["edge", "body", "art-eyes", "cloud"]],
    ["wow", ["edge", "body", "star-eyes"]],
    ["good", ["edge", "body", "check-eyes"]],
    ["dislike", ["edge", "body", "art-eyes", "thumb-down"]],
  ])("draws %s's sticker parts, framed as the sticker is", (reaction, expected) => {
    const html = art(reaction);
    expect(parts(html)).toEqual(expected);
    expect(html).toContain(`viewBox="${STICKER_VIEWBOX}"`);
    expect(html).toContain(`data-art="${reaction}"`);
  });

  it("puts emoji eyes in place of Squiggy's own, which stay on the others", () => {
    for (const reaction of ["love", "wow", "good"] as const) {
      expect(art(reaction)).not.toContain(EYE_LEFT_PATH);
    }
    for (const reaction of ["agree", "hmm", "dislike"] as const) {
      expect(art(reaction)).toContain(EYE_LEFT_PATH);
    }
  });

  it("colors Dislike's body danger red, its eyes and brows the card's color", () => {
    const html = art("dislike");
    expect(html).toContain('style="color:var(--danger)"');
    expect(html).toContain('data-part="art-eyes" transform="');
    expect(html).toContain('style="color:var(--card)"');
    expect(html).toContain(`stroke-width="${STICKER_BROW_WIDTH}"`);
    // The sticker's brows (two paths), not the live mascot's thinner ones as well.
    expect(html.split(BROW_LEFT_PATH)).toHaveLength(2);
    expect(html).not.toContain('stroke-width="16"');
  });

  it("keeps the blue body and the white edge on the others", () => {
    for (const reaction of ["love", "agree", "hmm", "wow", "good"] as const) {
      const html = art(reaction);
      expect(html).toContain(`style="color:${BRAND.body}"`);
      expect(html).toContain(`stroke-width="${STICKER_EDGE_WIDTH}"`);
    }
  });

  it("leaves out the mood's extras, which the art stands in for", () => {
    // Happy's sparkles and Thinking's bubbles: neither draws with the art on.
    expect(markup({ mood: "thinking" })).toContain('r="14"');
    expect(art("hmm")).not.toContain('r="14"');
  });
});
