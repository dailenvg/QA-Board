import { describe, expect, it } from "vitest";
import type { Project, ProjectShare, ProjectSource, SquintData } from "@/lib/store/types";
import type { FolderLinkPending } from "@/lib/workspace/types";
import {
  groupRows,
  idsOffLink,
  initialTicks,
  rowsFromPending,
  rowsFromWorkspace,
  tasksFor,
  viewAfterAddRead,
} from "./folder-share-rows";

const SOURCE: ProjectSource = { kind: "url", url: "https://example.com/" };

function share(id: string, extra: Partial<ProjectShare> = {}): ProjectShare {
  return {
    id,
    token: `token-${id}`,
    ownerKey: "key",
    createdAt: 1,
    cursor: 0,
    reviewWindowHours: 72,
    reviewEndsAt: null,
    ...extra,
  };
}

function project(id: string, extra: Partial<Project> = {}): Project {
  return { id, folderId: "f", name: id, source: SOURCE, createdAt: 0, updatedAt: 0, ...extra };
}

function data(projects: Project[]): SquintData {
  return {
    version: 3,
    folders: [{ id: "f", name: "Acme", parentId: null, createdAt: 0 }],
    projects,
    comments: [],
    replies: [],
    snapshots: [],
    authorName: null,
  };
}

const WORLD = data([
  project("Banner"),
  project("Archived", { archivedAt: 5 }),
  project("Elsewhere", { folderId: "g" }),
  project("Quiet", { share: share("s-quiet") }),
  project("Named", { share: share("s-named", { clientName: "Globex" }) }),
]);

describe("the rows before the folder has a link", () => {
  const rows = rowsFromWorkspace(WORLD, "f", []);

  it("lists the folder's live, unarchived projects directly in it, by name", () => {
    expect(rows.map((row) => row.projectId)).toEqual(["Banner", "Named", "Quiet"]);
  });

  it("ticks every project that needs a link and none already shared", () => {
    expect([...initialTicks(rows)]).toEqual(["Banner"]);
  });

  it("puts already-shared projects with something to know first", () => {
    const { needsLink, shared } = groupRows(rows);
    expect(needsLink.map((row) => row.projectId)).toEqual(["Banner"]);
    expect(shared.map((row) => row.projectId)).toEqual(["Named", "Quiet"]);
  });
});

describe("the work for the ticked rows", () => {
  const rows = rowsFromWorkspace(WORLD, "f", []);

  it("links what needs a link and adds what's shared, with the share it was seen with", () => {
    expect(tasksFor(rows, new Set(["Banner", "Quiet"]))).toEqual([
      { projectId: "Banner", step: "link" },
      { projectId: "Quiet", step: "add", shareId: "s-quiet" },
    ]);
  });

  it("is nothing at all with nothing ticked: an Add at 0 sends nothing", () => {
    expect(tasksFor(rows, new Set())).toEqual([]);
  });

  it("gives an unticked project no link", () => {
    expect(tasksFor(rows, new Set(["Quiet"])).some((task) => task.projectId === "Banner")).toBe(
      false,
    );
  });
});

describe("the Add view's rows", () => {
  const pending: FolderLinkPending[] = [
    { projectId: "Banner", reason: "unlinked" },
    {
      projectId: "Quiet",
      reason: "link-replaced",
      shareId: "s-new",
      clientName: null,
      clientComments: 0,
      hasPassword: false,
      finished: false,
    },
    { projectId: "Unknown", reason: "unlinked" },
  ];

  it("counts a replaced link as already shared, under its new share, and waits on unknown ones", () => {
    const rows = rowsFromPending(pending, WORLD);
    expect(rows.map((row) => [row.projectId, row.shared?.shareId ?? null])).toEqual([
      ["Banner", null],
      ["Quiet", "s-new"],
    ]);
    expect([...initialTicks(rows)]).toEqual(["Banner"]);
  });
});

describe("the Add view once its read lands", () => {
  it("stays while a project it can list waits", () => {
    const rows = rowsFromPending([{ projectId: "Banner", reason: "unlinked" }], WORLD);
    expect(viewAfterAddRead(rows)).toBe("add");
  });

  it("goes back to the link when nothing waits, or only projects this tab doesn't hold", () => {
    expect(viewAfterAddRead(rowsFromPending([], WORLD))).toBe("ready");
    const unknown = rowsFromPending([{ projectId: "Unknown", reason: "unlinked" }], WORLD);
    expect(viewAfterAddRead(unknown)).toBe("ready");
  });
});

describe("the folder page's projects off the link", () => {
  it("are the folder's live, unarchived projects not among its entries", () => {
    expect(idsOffLink(WORLD, "f", ["Quiet"])).toEqual(["Banner", "Named"]);
  });

  it("are none while the folder has no link", () => {
    expect(idsOffLink(WORLD, "f", null)).toEqual([]);
  });
});
