import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SquiggySpeechLine } from "./SquiggySpeechLine";

describe("SquiggySpeechLine for others' new reactions (U19)", () => {
  it("is a link to the comment it names, the bubble its tap target", () => {
    const html = renderToStaticMarkup(
      createElement(SquiggySpeechLine, {
        speech: {
          kind: "reactions-arrived",
          reaction: "love",
          count: 2,
          people: 2,
          subject: "Make the hero bigger",
          href: "/p/p1?comment=c-7",
        },
        fallback: "Your projects",
      }),
    );
    expect(html).toMatch(
      /<a [^>]*href="\/p\/p1\?comment=c-7"[^>]*>2 people love “Make the hero bigger”\.<\/a>/,
    );
    expect(html).toContain("py-3");
    expect(html).not.toContain("aria-live");
  });
});
