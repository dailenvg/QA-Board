import { describe, expect, it } from "vitest";
import type { Folder } from "@/lib/store/types";
import { appPage } from "./app-page";

function folder(id: string, name: string, parentId: string | null): Folder {
  return { id, name, parentId, createdAt: 0 };
}

const FOLDERS = [folder("a", "Client work", null), folder("b", "Q4", "a")];

describe("appPage", () => {
  it("names the bar's own pages, with no way back", () => {
    expect(appPage("/", null, FOLDERS)).toEqual({ title: "Overview", back: null });
    expect(appPage("/folders", null, FOLDERS)).toEqual({ title: "Folders", back: null });
    expect(appPage("/account/members", null, FOLDERS)).toEqual({ title: "Account", back: null });
  });

  it("names a folder's page after it, and goes back to its parent, else to Folders", () => {
    expect(appPage("/f/b", "b", FOLDERS)).toEqual({
      title: "Q4",
      back: { href: "/f/a", name: "Client work" },
    });
    expect(appPage("/f/a", "a", FOLDERS)).toEqual({
      title: "Client work",
      back: { href: "/folders", name: "Folders" },
    });
  });

  it("has no name for a folder until the workspace loads, and the section's for an unknown one", () => {
    const back = { href: "/folders", name: "Folders" };
    expect(appPage("/f/b", "b", null)).toEqual({ title: null, back });
    expect(appPage("/f/gone", "gone", FOLDERS)).toEqual({ title: "Folders", back });
  });
});
