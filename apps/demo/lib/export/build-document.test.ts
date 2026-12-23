import { describe, expect, it } from "vitest";
import {
  IMAGE_EXPORT,
  LIVE_EXPORT,
  PAGES_EXPORT,
  REACTIONS_EXPORT,
  URL_EXPORT,
} from "@/test/export-fixture";
import { buildExportDocument } from "./build-document";

describe("buildExportDocument", () => {
  const document = buildExportDocument(URL_EXPORT);

  it("lists active comments first, each in pin order", () => {
    expect(document.comments.map((comment) => [comment.number, comment.status])).toEqual([
      [1, "active"],
      [3, "active"],
      [2, "resolved"],
    ]);
  });

  it("locates pins in page px on their snapshot, and leaves frame pins in percent", () => {
    const [legacy, latest] = document.comments;
    expect(legacy?.location).toMatchObject({ surface: "frame", x: null, surfaceWidth: null });
    expect(latest?.location).toEqual({
      surface: "snapshot",
      snapshotId: "snap-new",
      page: null,
      xPercent: 33.33,
      yPercent: 75.5,
      x: 427,
      y: 3020,
      surfaceWidth: 1280,
      surfaceHeight: 4000,
      live: null,
    });
    expect(latest?.pageUrl).toBe("https://acme.example/pricing?plan=pro");
  });

  it("locates a pin on the live site by its page, breakpoint, window and element (W19)", () => {
    const live = buildExportDocument(LIVE_EXPORT).comments.find(
      (comment) => comment.id === "aaaa1111-legacy",
    );
    expect(live?.location).toEqual({
      surface: "live",
      snapshotId: null,
      page: null,
      xPercent: 10,
      yPercent: 20,
      x: 77,
      y: 205,
      surfaceWidth: 768,
      surfaceHeight: 1024,
      live: {
        route: "/pricing?plan=pro#faq",
        breakpoint: "tablet",
        viewport: { width: 768, height: 1024 },
        element: "Pro *plan*",
      },
    });
    expect(live?.pageUrl).toBe("https://acme.example/pricing?plan=pro#faq");
  });

  it("links screenshots that are stored, and only the snapshots comments use", () => {
    expect(document.comments.map((comment) => comment.screenshot?.file ?? null)).toEqual([
      null,
      "screenshots/03-cccc3333.jpg",
      "screenshots/02-bbbb2222.png",
    ]);
    expect(document.snapshots.map(({ id, file, omitted }) => ({ id, file, omitted }))).toEqual([
      { id: "snap-old", file: null, omitted: "too-large" },
      { id: "snap-new", file: "snapshots/snap-new.jpg", omitted: null },
    ]);
  });

  it("puts each reply under its comment, oldest first, and none under a comment without", () => {
    expect(document.comments.map((comment) => comment.replies.map((reply) => reply.id))).toEqual([
      [],
      ["r-team", "r-client"],
      ["r-resolved"],
    ]);
    expect(document.comments[1]?.replies[1]).toEqual({
      id: "r-client",
      author: "Cleo [client]",
      body: "Still broken on mobile.\n\n```\n## Not a heading either\n```",
      createdAt: Date.UTC(2026, 9, 24, 9, 0, 48),
      editedAt: null,
      fromClient: true,
      teamOnly: false,
      clientInfo: null,
      reactions: {},
    });
  });

  describe("with team-only comments (D13, D14, D39)", () => {
    const [legacy, old, latest] = URL_EXPORT.comments;
    if (!legacy || !old || !latest) throw new Error("fixture");
    const clientInfo = { userAgent: "Mozilla/5.0", dpr: 2 };
    const input = {
      ...URL_EXPORT,
      comments: [{ ...legacy, teamOnly: true as const }, { ...old, clientInfo }, latest],
      replies: URL_EXPORT.replies.map((reply) =>
        reply.id === "r-team" ? { ...reply, teamOnly: true as const, clientInfo } : reply,
      ),
    };

    it("numbers the team's T1.. apart, marks them, and names their screenshots T01-", () => {
      const team = buildExportDocument({
        ...input,
        comments: [
          { ...legacy, teamOnly: true as const },
          { ...old, teamOnly: true as const },
          latest,
        ],
      });
      expect(team.audience).toBe("team");
      expect(team.comments.map((comment) => [comment.label, comment.teamOnly])).toEqual([
        ["T1", true],
        ["1", false],
        ["T2", true],
      ]);
      expect(team.comments.map((comment) => comment.screenshot?.file ?? null)).toEqual([
        null,
        "screenshots/01-cccc3333.jpg",
        "screenshots/T02-bbbb2222.png",
      ]);
      const thread = team.comments.find((comment) => comment.id === latest.id)?.replies;
      expect(thread?.map((reply) => [reply.id, reply.teamOnly])).toEqual([
        ["r-team", true],
        ["r-client", false],
      ]);
    });

    it("leaves team-only comments and replies, and every browser's details, out of a client's", () => {
      const client = buildExportDocument({ ...input, audience: "client" });
      expect(client.audience).toBe("client");
      expect(client.comments.map((comment) => comment.label)).toEqual(["2", "1"]);
      expect(client.comments.every((comment) => !comment.teamOnly)).toBe(true);
      expect(client.comments.every((comment) => comment.clientInfo === null)).toBe(true);
      const thread = client.comments.find((comment) => comment.id === latest.id)?.replies;
      expect(thread?.map((reply) => reply.id)).toEqual(["r-client"]);
      expect(JSON.stringify(client)).not.toContain(legacy.body);
      expect(JSON.stringify(client)).not.toContain("Mozilla");
    });
  });

  it("drops the screenshot link when the crop isn't stored", () => {
    const missing = buildExportDocument({
      ...URL_EXPORT,
      assets: { ...URL_EXPORT.assets, crops: new Map() },
    });
    expect(missing.comments.every((comment) => comment.screenshot === null)).toBe(true);
  });

  it("locates image pins on the page's natural size, read from the image when not recorded", () => {
    const image = buildExportDocument(IMAGE_EXPORT);
    expect(image.comments[0]?.location).toMatchObject({
      surface: "page",
      page: { id: "page-1", number: 1, name: "checkout.png" },
      x: 300,
      y: 450,
      surfaceWidth: 1200,
    });
    expect(image.project.source).toEqual({
      kind: "pages",
      origin: "image",
      fileName: "checkout.png",
      referenceUrl: null,
      pages: [
        {
          id: "page-1",
          number: 1,
          name: "checkout.png",
          width: 1200,
          height: 900,
          file: "pages/01.png",
          omitted: null,
        },
      ],
    });
    expect(image.comments[0]?.pageUrl).toBeNull();
  });

  it("numbers pages in reading order and names each screenshot's page", () => {
    const deck = buildExportDocument(PAGES_EXPORT);
    expect(
      deck.comments.map((comment) => [
        comment.number,
        comment.location.page?.number,
        comment.location.x,
        comment.location.y,
        comment.screenshot?.file,
      ]),
    ).toEqual([
      [1, 3, 800, 90, "screenshots/01-p03-eeee5555.jpg"],
      [2, 2, 800, 90, "screenshots/02-p02-ffff6666.jpg"],
    ]);
    const source = deck.project.source;
    expect(
      source.kind === "pages" &&
        source.pages.map(({ number, file, omitted }) => [number, file, omitted]),
    ).toEqual([
      [1, null, "too-large"],
      [2, "pages/02.webp", null],
      [3, "pages/03.webp", null],
    ]);
  });
});

describe("buildExportDocument's reactions (W30)", () => {
  const comment = (id: string, input = REACTIONS_EXPORT, audience?: "team" | "client") =>
    buildExportDocument({ ...input, ...(audience ? { audience } : {}) }).comments.find(
      (entry) => entry.id === id,
    );

  it("gives counts and names oldest first with the team flag, and nothing else about who", () => {
    expect(comment("cccc3333-new")?.reactions).toEqual({
      love: {
        count: 3,
        actors: [
          { name: "Ana", team: true },
          { name: "Luis *L*", team: true },
          { name: "Guest 2", team: false },
        ],
      },
      hmm: { count: 1, actors: [{ name: "Dana", team: false }] },
    });
    expect(JSON.stringify(comment("cccc3333-new")?.reactions)).not.toMatch(/k-ana|you|"at"|mine/);
  });

  it("lists reaction ids in set order, whatever order they were stored in", () => {
    expect(Object.keys(comment("cccc3333-new")?.reactions ?? {})).toEqual(["love", "hmm"]);
  });

  it("is {} for none, on every comment and reply, so the key is stable", () => {
    expect(comment("bbbb2222-old")?.reactions).toEqual({});
    const replies = buildExportDocument(REACTIONS_EXPORT).comments.flatMap(
      (entry) => entry.replies,
    );
    expect(replies.find((reply) => reply.id === "r-team")?.reactions).toEqual({});
    expect(replies.find((reply) => reply.id === "r-resolved")?.reactions).toEqual({});
  });

  it("puts a reply's reactions on the reply, not its comment's", () => {
    const [team, client] = comment("cccc3333-new")?.replies ?? [];
    expect(team?.reactions).toEqual({});
    expect(client?.reactions).toEqual({
      agree: { count: 1, actors: [{ name: "Ana", team: true }] },
    });
  });

  it("names a member who has no name Team member", () => {
    expect(comment("aaaa1111-legacy")?.reactions).toEqual({
      wow: { count: 1, actors: [{ name: "Team member", team: true }] },
    });
  });

  it("keeps reactions in a client's export too (D25)", () => {
    const client = comment("cccc3333-new", REACTIONS_EXPORT, "client");
    expect(client?.reactions).toEqual(comment("cccc3333-new")?.reactions);
    expect(client?.replies[1]?.reactions.agree?.count).toBe(1);
  });
});
