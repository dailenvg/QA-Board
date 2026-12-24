import { describe, expect, it } from "vitest";
import { reduce } from "../store/reducer";
import type { WorkspaceData, WorkspaceProject } from "../workspace/types";
import {
  fileOrphans,
  projectsMissingLinks,
  RESTORED_FOLDER_ID,
  RESTORED_FOLDER_NAME,
  toSquintData,
} from "./workspace-data";

/** The server's window: 24 hours from the link's creation. */
const WINDOW = { reviewWindowHours: 24, reviewEndsAt: 3 + 24 * 3_600_000 };
const NO_PASSWORD = { hasPassword: false, passwordSetAt: null };
const NO_CONTROLS = { extendedUntil: null, commentsPausedAt: null };
const NO_INVITES = { clientName: null, invitedCount: 0 };
const NO_SIGN_OFF = { signOff: null, signOffCount: 0 };

const project = (id: string, folderId: string | null, share = false): WorkspaceProject => ({
  id,
  folderId,
  name: id,
  source: { kind: "url", url: "https://acme.example/" },
  createdAt: 1,
  updatedAt: 2,
  label: null,
  stage: null,
  stageChangedAt: null,
  archivedAt: null,
  deleteAfter: null,
  ...(share
    ? {
        share: {
          id: `share-${id}`,
          createdAt: 3,
          cursor: 4,
          lastSyncedAt: 5,
          ...WINDOW,
          ...NO_PASSWORD,
          ...NO_CONTROLS,
          ...NO_INVITES,
          ...NO_SIGN_OFF,
        },
      }
    : {}),
});

function workspace(projects: WorkspaceProject[], folders = true): WorkspaceData {
  return {
    workspace: {
      id: "w1",
      slug: "acme",
      name: "Acme",
      fromEmailName: null,
      brandColor: null,
      hasLogo: false,
      iconVersion: "0123456789abcdef",
      role: "owner",
      permissions: ["review_links", "trash", "import"],
      ownerName: null,
      avatarSrc: null,
      liveProxy: false,
      siteAccess: false,
      captureUsesSiteAccess: false,
      siteAccessLocalOrigin: null,
    },
    folders: folders
      ? [
          { id: "newer", name: "Newer", createdAt: 9, parentId: null },
          { id: "older", name: "Older", createdAt: 1, parentId: null },
        ]
      : [],
    projects,
    snapshots: [],
    comments: [],
    replies: [],
    clientActivity: [],
    storage: { bytes: 0, blobCount: 0, quotaBytes: 1 },
    authorName: "Ana",
    people: [],
  };
}

const LINK = {
  id: "share-p2",
  token: "token",
  ownerKey: "owner",
  createdAt: 3,
  cursor: 0,
  reviewWindowHours: 72,
  reviewEndsAt: 3 + 72 * 3_600_000,
};

describe("toSquintData", () => {
  it("shows a review link once its secrets are known, with the server's sync position and window", () => {
    const data = workspace([project("p1", "older"), project("p2", "older", true)]);
    expect(toSquintData(data, new Map()).projects[1]).not.toHaveProperty("share");
    expect(projectsMissingLinks(data, new Map())).toEqual(["p2"]);

    const links = new Map([[LINK.id, LINK]]);
    expect(toSquintData(data, links).projects[1]?.share).toEqual({
      id: "share-p2",
      token: "token",
      ownerKey: "owner",
      createdAt: 3,
      cursor: 4,
      lastSyncedAt: 5,
      ...WINDOW,
    });
    expect(projectsMissingLinks(data, links)).toEqual([]);
    expect(toSquintData(data, links)).toMatchObject({ authorName: "Ana" });
  });

  it("says since when a link asks for a password, and nothing of a link without one", () => {
    const shared = project("p2", "older", true);
    const share = shared.share && { ...shared.share, hasPassword: true, passwordSetAt: 9 };
    const links = new Map([[LINK.id, LINK]]);
    const locked = toSquintData(workspace([{ ...shared, share }]), links);
    expect(locked.projects[0]?.share).toMatchObject({ passwordSetAt: 9 });
    const open = toSquintData(workspace([shared]), links);
    expect(open.projects[0]?.share).not.toHaveProperty("passwordSetAt");
  });

  it("carries the link's open sign-off and the project's count, and nothing before the first", () => {
    const shared = project("p2", "older", true);
    const signOff = { id: "s1", name: "Ana", at: 9, note: null, commentCount: 3, openCount: 1 };
    const share = shared.share && { ...shared.share, signOff, signOffCount: 2 };
    const links = new Map([[LINK.id, LINK]]);
    const finished = toSquintData(workspace([{ ...shared, share }]), links);
    expect(finished.projects[0]?.share).toMatchObject({ signOff, signOffCount: 2 });
    const none = toSquintData(workspace([shared]), links).projects[0]?.share;
    expect(none).not.toHaveProperty("signOff");
    expect(none).not.toHaveProperty("signOffCount");
  });
});

describe("fileOrphans", () => {
  it("files a project without a folder into the oldest folder", () => {
    const data = toSquintData(workspace([project("p1", null)]), new Map());
    const actions = fileOrphans(data, 50);
    expect(actions).toEqual([{ type: "project/move", id: "p1", folderId: "older", at: 50 }]);
    const filed = actions.reduce(reduce, data);
    expect(filed.projects[0]?.folderId).toBe("older");
  });

  it("makes a folder for them when the workspace has none", () => {
    const data = toSquintData(workspace([project("p1", null)], false), new Map());
    const filed = fileOrphans(data, 50).reduce(reduce, data);
    expect(filed.folders).toEqual([
      { id: RESTORED_FOLDER_ID, name: RESTORED_FOLDER_NAME, createdAt: 50, parentId: null },
    ]);
    expect(filed.projects[0]?.folderId).toBe(RESTORED_FOLDER_ID);
  });

  it("does nothing when every project has a folder", () => {
    const data = toSquintData(workspace([project("p1", "newer")]), new Map());
    expect(fileOrphans(data, 50)).toEqual([]);
  });
});
