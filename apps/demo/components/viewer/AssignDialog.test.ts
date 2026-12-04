import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PEOPLE } from "@/test/viewer-people";
import { assignOptions } from "./AssignDialog";
import { AssignLeading } from "./AssignLeading";
import { ClickUpPicker } from "./ClickUpPicker";

describe("AssignDialog's people (U19)", () => {
  it("lists everyone with a name, in order, the viewer marked (you)", () => {
    const nameless = { key: "k-x", name: null, avatarSrc: null, you: false };
    expect(assignOptions([...PEOPLE, nameless])).toEqual([
      { id: "k-ana", label: "Ana Ruiz" },
      { id: "k-ben", label: "Ben Ito (you)" },
      { id: "k-cleo", label: "Cleo Park" },
    ]);
  });
});

describe("ClickUpPicker without its search, with a leading slot", () => {
  const picker = (value: string | null, searchable: boolean) =>
    renderToStaticMarkup(
      createElement(ClickUpPicker, {
        label: "Assign to",
        searchPlaceholder: "Search people",
        options: assignOptions(PEOPLE),
        value,
        onChange: () => {},
        noneLabel: "Unassigned",
        leading: (option) =>
          createElement(AssignLeading, {
            person: PEOPLE.find((person) => person.key === option.id) ?? null,
          }),
        searchable,
        autoFocus: true,
        empty: "",
        noMatch: (query) => `Nobody matches “${query}”.`,
        testId: "assign-picker",
      }),
    );

  it("labels the group without a field, and starts focus on the checked radio", () => {
    const html = picker("k-cleo", false);
    expect(html).not.toContain('type="search"');
    expect(html).toMatch(/<span id="([^"]+)" class="text-body font-semibold">Assign to<\/span>/);
    const radios = html.match(/<input type="radio"[^>]*>/g) ?? [];
    expect(radios).toHaveLength(4);
    expect(radios.filter((radio) => radio.includes("data-autofocus"))).toEqual([
      expect.stringContaining('value="k-cleo"'),
    ]);
    // The avatar slot is decorative, before each name; Unassigned's is an empty circle.
    expect(html.match(/<span aria-hidden="true" class="relative flex shrink-0">/g)).toHaveLength(4);
    expect(html).toContain("border-dashed");
  });

  it("starts focus on the filter field when there is one", () => {
    const html = picker(null, true);
    expect(html).toMatch(/<input[^>]*type="search"[^>]*data-autofocus="true"/);
    expect(html.match(/<input type="radio"[^>]*data-autofocus/g)).toBeNull();
  });
});
