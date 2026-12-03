import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { inViewer, PEOPLE } from "@/test/viewer-people";
import { MentionText } from "./MentionText";

const render = (props: Parameters<typeof MentionText>[0], role?: "owner" | "client") =>
  renderToStaticMarkup(inViewer(createElement(MentionText, props), role));

describe("MentionText (U16)", () => {
  it("draws each mention as a token, the viewer's own on the tint", () => {
    const html = render({ text: "@Ana Ruiz, over to @Ben Ito", mentions: ["k-ana", "k-ben"] });
    expect(html).toContain(
      '<span data-testid="mention" class="font-semibold text-brand-text">@Ana Ruiz</span>',
    );
    expect(html).toContain(
      '<span data-testid="mention-you" class="font-semibold text-brand-text rounded-kbd bg-brand-soft px-1 box-decoration-clone">@Ben Ito</span>',
    );
    expect(html).toContain(", over to ");
  });

  it("leaves a renamed member's old name, and anyone not mentioned, as plain words (R7)", () => {
    const html = renderToStaticMarkup(
      inViewer(
        createElement(MentionText, { text: "@Ana and @Cleo Park", mentions: ["k-ana"] }),
        "owner",
        [{ ...PEOPLE[0]!, name: "Ana Ruiz-Lee" }, ...PEOPLE.slice(1)],
      ),
    );
    expect(html).toBe("@Ana and @Cleo Park");
  });

  it("nests a search's lime mark inside the token, for the letters it matched (U7)", () => {
    const html = render({
      text: "Ask @Ana Ruiz",
      mentions: ["k-ana"],
      ranges: [{ start: 5, end: 8 }],
    });
    expect(html).toBe(
      'Ask <span data-testid="mention" class="font-semibold text-brand-text">@<mark class="rounded-kbd bg-highlight text-on-highlight">Ana</mark> Ruiz</span>',
    );
  });

  it("keeps a search's marks outside tokens where they are", () => {
    const html = render({
      text: "see @Ana Ruiz now",
      mentions: ["k-ana"],
      ranges: [
        { start: 0, end: 3 },
        { start: 14, end: 17 },
      ],
    });
    expect(html.match(/<mark/g)).toHaveLength(2);
    expect(
      html.startsWith('<mark class="rounded-kbd bg-highlight text-on-highlight">see</mark>'),
    ).toBe(true);
  });

  it("shows a guest the words as written (D23)", () => {
    expect(render({ text: "@Ana Ruiz", mentions: ["k-ana"] }, "client")).toBe("@Ana Ruiz");
  });
});
