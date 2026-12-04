import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PEOPLE } from "@/test/viewer-people";
import { assignOptions, failureMessage, submitLabel } from "./AssignDialog";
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

  it("starts focus on the first radio when none is checked (an assignee the list doesn't have)", () => {
    const html = picker("k-gone", false);
    const radios = html.match(/<input type="radio"[^>]*>/g) ?? [];
    expect(radios.filter((radio) => radio.includes("checked"))).toEqual([]);
    expect(radios.filter((radio) => radio.includes("data-autofocus"))).toEqual([
      expect.stringContaining('value=""'),
    ]);
  });

  it("starts focus on the filter field when there is one", () => {
    const html = picker(null, true);
    expect(html).toMatch(/<input[^>]*type="search"[^>]*data-autofocus="true"/);
    expect(html.match(/<input type="radio"[^>]*data-autofocus/g)).toBeNull();
  });
});

describe("AssignDialog's words (§8.5)", () => {
  it("says what the save does, as it was sent, whatever the store shows meanwhile", () => {
    expect(submitLabel(null, false, null)).toBe("Assign");
    expect(submitLabel(null, true, null)).toBe("Unassign");
    // Unassigning shows at once, so the comment no longer looks assigned while it's sent.
    expect(submitLabel({ unassigning: true }, false, null)).toBe("Unassigning…");
    expect(submitLabel({ unassigning: false }, true, null)).toBe("Assigning…");
    expect(submitLabel(null, true, { kind: "failed", unassigning: true })).toBe("Try again");
    expect(submitLabel(null, false, { kind: "not-a-member", name: "Ben" })).toBe("Assign");
  });

  it("says which failed, and names who left", () => {
    expect(failureMessage(null)).toBeNull();
    expect(failureMessage({ kind: "failed", unassigning: false })).toBe(
      "The comment wasn't assigned. Check your connection and try again.",
    );
    expect(failureMessage({ kind: "failed", unassigning: true })).toBe(
      "The comment wasn't unassigned. Check your connection and try again.",
    );
    expect(failureMessage({ kind: "not-a-member", name: "Ben Ito" })).toBe(
      "Ben Ito isn't in this workspace any more. The list is up to date now, so pick someone else.",
    );
  });
});
