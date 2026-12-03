import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Composer } from "./Composer";
import { CommentEditor } from "./CommentEditor";
import { inViewer, PEOPLE } from "@/test/viewer-people";
import { mentionOptions } from "./mention-query";
import { MentionPicker } from "./MentionPicker";
import { ReplyComposer } from "./ReplyComposer";
import type { Draft } from "./types";
import type { MentionPickerState } from "./use-mention-query";

const noop = () => {};

function picker(overrides: Partial<MentionPickerState> = {}): MentionPickerState {
  return {
    open: true,
    listboxId: "list",
    optionId: (index) => `list-${index}`,
    options: mentionOptions(PEOPLE, ""),
    active: 1,
    empty: null,
    onChoose: noop,
    onHover: noop,
    ...overrides,
  };
}

const renderPicker = (state: MentionPickerState) =>
  renderToStaticMarkup(
    createElement(MentionPicker, { picker: state, anchorRef: { current: null } }),
  );

describe("the mention picker's list (U20)", () => {
  it("is a labelled listbox of options, the active one selected", () => {
    const html = renderPicker(picker());
    expect(html).toMatch(/<div id="list" role="listbox" aria-label="People to mention"/);
    const options = [
      ...html.matchAll(/id="(list-\d)" role="option" aria-selected="(true|false)"/g),
    ];
    expect(options.map((match) => [match[1], match[2]])).toEqual([
      ["list-0", "false"],
      ["list-1", "true"],
    ]);
    // The viewer isn't offered (D21).
    expect(html).toContain("Ana Ruiz");
    expect(html).toContain("Cleo Park");
    expect(html).not.toContain("Ben Ito");
  });

  it("says why it's empty in one disabled option", () => {
    const html = renderPicker(picker({ options: [], empty: "Nobody matches “Zed”." }));
    expect(html).toMatch(
      /role="option" aria-disabled="true" aria-selected="false"[^>]*>Nobody matches “Zed”\.</,
    );
  });

  it("renders nothing while shut", () => {
    expect(renderPicker(picker({ open: false }))).toBe("");
  });
});

const DRAFT: Draft = {
  x: 10,
  y: 20,
  body: "Hi @Ana",
  surfaceKey: "page:p1",
  snapshotId: null,
  pageId: "p1",
  commentId: "c-1",
  sending: false,
  error: null,
  crop: null,
};

const composer = () =>
  createElement(Composer, {
    draft: DRAFT,
    authorName: "Ben Ito",
    textareaRef: { current: null },
    onChange: noop,
    onAuthorChange: noop,
    onPriorityChange: noop,
    onSubmit: noop,
    onCancel: noop,
  });
const replyBox = () =>
  createElement(ReplyComposer, {
    authorName: "Ben Ito",
    onSend: () => Promise.resolve({ ok: true as const, value: null }),
  });
const editor = () =>
  createElement(CommentEditor, { initialBody: "Hi", onSave: noop, onCancel: noop });

/** The opening tag of the field that takes the words. */
const field = (html: string) => /<textarea[^>]*>/.exec(html)?.[0] ?? "";

describe("the fields the picker serves (U20, C3)", () => {
  for (const [name, make] of [
    ["the composer", composer],
    ["the reply box", replyBox],
    ["the editor", editor],
  ] as const) {
    it(`keeps ${name}'s textbox role, with list autocomplete and nothing controlled while shut`, () => {
      const textarea = field(renderToStaticMarkup(inViewer(make())));
      expect(textarea).toContain('aria-autocomplete="list"');
      expect(textarea).not.toContain("role=");
      expect(textarea).not.toContain("aria-expanded");
      expect(textarea).not.toContain("aria-controls");
      expect(textarea).not.toContain("aria-activedescendant");
    });

    it(`gives ${name} no picker for a guest, or outside a workspace (D21)`, () => {
      for (const html of [
        renderToStaticMarkup(inViewer(make(), "client")),
        renderToStaticMarkup(inViewer(make(), "owner", null)),
      ]) {
        expect(field(html)).not.toContain("aria-autocomplete");
        expect(html).not.toContain('data-testid="mention-status"');
      }
    });
  }
});
