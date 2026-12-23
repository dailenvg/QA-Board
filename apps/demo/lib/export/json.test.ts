import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ASSIGNED_EXPORT, PAGES_EXPORT, REACTIONS_EXPORT, URL_EXPORT } from "@/test/export-fixture";
import { buildExportDocument } from "./build-document";
import { JSON_SCHEMA, toJson } from "./json";

describe("toJson's assignees and mentions", () => {
  const commentsOf = (json: string) =>
    (JSON.parse(json) as { comments: Array<Record<string, unknown>> }).comments;

  it("names them in a team export: null and empty for none, a key nobody has left unnamed", () => {
    const team = commentsOf(toJson(buildExportDocument(ASSIGNED_EXPORT), { withFiles: false }));
    expect(team.map(({ id, assignee, mentions }) => ({ id, assignee, mentions }))).toEqual([
      { id: "aaaa1111-legacy", assignee: null, mentions: [] },
      { id: "cccc3333-new", assignee: "Ben *Ito*", mentions: ["Ben *Ito*"] },
      { id: "bbbb2222-old", assignee: null, mentions: [] },
    ]);
    expect(JSON.stringify(team)).not.toContain("k-ben");
  });

  it("leaves both keys out of a client's export (D28)", () => {
    const document = buildExportDocument({ ...ASSIGNED_EXPORT, audience: "client" });
    const client = toJson(document, { withFiles: false });
    for (const comment of commentsOf(client)) {
      expect(comment).not.toHaveProperty("assignee");
      expect(comment).not.toHaveProperty("mentions");
    }
    expect(client).not.toMatch(/Ben|k-ben/);
  });
});

describe("toJson", () => {
  const json = toJson(buildExportDocument(URL_EXPORT), { withFiles: true });
  const parsed = JSON.parse(json) as Record<string, unknown> & {
    comments: Array<Record<string, unknown>>;
  };

  it("is versioned, with ISO dates and counts", () => {
    expect(JSON_SCHEMA).toBe("squint.comments/3");
    expect(parsed.audience).toBe("team");
    expect(parsed.schema).toBe(JSON_SCHEMA);
    expect(parsed.exportedAt).toBe("2026-10-24T12:30:00.000Z");
    expect(parsed.filesIncluded).toBe(true);
    expect(parsed.counts).toEqual({ active: 2, resolved: 1 });
  });

  it("keeps user text exactly as written", () => {
    const hostile = URL_EXPORT.comments[2];
    expect(parsed.comments[1]).toMatchObject({
      number: 3,
      id: hostile?.id,
      author: hostile?.author,
      body: hostile?.body,
      edited: true,
      resolvedAt: null,
      screenshot: { file: "screenshots/03-cccc3333.jpg" },
    });
    expect(parsed.comments[2]?.resolvedAt).toBe("2026-10-24T09:00:40.000Z");
  });

  it("has stable field names", () => {
    expect(Object.keys(parsed)).toEqual([
      "schema",
      "audience",
      "exportedAt",
      "filesIncluded",
      "project",
      "counts",
      "snapshots",
      "comments",
    ]);
    expect(Object.keys(parsed.comments[0] ?? {})).toEqual([
      "number",
      "label",
      "teamOnly",
      "id",
      "status",
      "priority",
      "assignee",
      "mentions",
      "author",
      "body",
      "createdAt",
      "updatedAt",
      "resolvedAt",
      "location",
      "pageUrl",
      "screenshot",
      "clientInfo",
      "reactions",
      "replies",
      "edited",
    ]);
  });

  it("gives each comment's replies oldest first, with ISO dates and browser details", () => {
    const clientInfo = { userAgent: "Mozilla/5.0", dpr: 2 };
    const replies = URL_EXPORT.replies.map((reply) =>
      reply.id === "r-team" ? { ...reply, clientInfo } : reply,
    );
    const withInfo = JSON.parse(
      toJson(buildExportDocument({ ...URL_EXPORT, replies }), { withFiles: true }),
    ) as { comments: Array<{ id: string; replies: unknown[] }> };
    const thread = withInfo.comments.find((comment) => comment.id === "cccc3333-new")?.replies;
    expect(thread).toEqual([
      {
        id: "r-team",
        author: "Leo",
        body: "Escaped it in the next build.",
        createdAt: "2026-10-24T09:00:46.000Z",
        editedAt: "2026-10-24T09:00:47.000Z",
        fromClient: false,
        teamOnly: false,
        clientInfo,
        reactions: {},
      },
      {
        id: "r-client",
        author: "Cleo [client]",
        body: "Still broken on mobile.\n\n```\n## Not a heading either\n```",
        createdAt: "2026-10-24T09:00:48.000Z",
        editedAt: null,
        fromClient: true,
        teamOnly: false,
        clientInfo: null,
        reactions: {},
      },
    ]);
    expect(parsed.comments[0]?.replies).toEqual([]);
  });

  it("gives each comment's priority by its stored name, or null for none", () => {
    const priorities = Object.fromEntries(
      parsed.comments.map((comment) => [String(comment.id), comment.priority]),
    );
    expect(priorities).toEqual({
      "aaaa1111-legacy": null,
      "bbbb2222-old": "nit",
      "cccc3333-new": "must",
    });
  });

  it("gives each comment's browser details as recorded, or null", () => {
    const clientInfo = { userAgent: "Mozilla/5.0", viewport: { width: 1440, height: 900 }, dpr: 2 };
    const [first, ...rest] = URL_EXPORT.comments;
    if (!first) throw new Error("fixture");
    const input = { ...URL_EXPORT, comments: [{ ...first, clientInfo }, ...rest] };
    const withInfo = JSON.parse(toJson(buildExportDocument(input), { withFiles: true })) as {
      comments: Array<{ id: string; clientInfo: unknown }>;
    };
    expect(withInfo.comments.find((comment) => comment.id === first.id)?.clientInfo).toEqual(
      clientInfo,
    );
    expect(parsed.comments.every((comment) => comment.clientInfo === null)).toBe(true);
  });

  it("says which page each pin is on, in page px", () => {
    const deck = JSON.parse(toJson(buildExportDocument(PAGES_EXPORT), { withFiles: true })) as {
      project: { source: { kind: string; pages: Array<{ number: number; file: string | null }> } };
      comments: Array<{ location: Record<string, unknown> }>;
    };
    expect(deck.project.source.kind).toBe("pages");
    expect(deck.project.source.pages.map((page) => page.file)).toEqual([
      null,
      "pages/02.webp",
      "pages/03.webp",
    ]);
    expect(deck.comments[0]?.location).toEqual({
      surface: "page",
      snapshotId: null,
      page: { id: "c3", number: 3, name: "Page 3" },
      xPercent: 50,
      yPercent: 10,
      x: 800,
      y: 90,
      surfaceWidth: 1600,
      surfaceHeight: 900,
      live: null,
    });
  });
});

describe("toJson's reactions (W30)", () => {
  type Row = { id: string; reactions: unknown; replies: Array<{ id: string; reactions: unknown }> };
  const rowsOf = (audience: "team" | "client") =>
    (
      JSON.parse(
        toJson(buildExportDocument({ ...REACTIONS_EXPORT, audience }), { withFiles: false }),
      ) as { comments: Row[] }
    ).comments;

  it("carries counts and { name, team } actors oldest first, {} for none, on comments and replies", () => {
    const rows = rowsOf("team");
    const latest = rows.find((row) => row.id === "cccc3333-new");
    expect(latest?.reactions).toEqual({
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
    expect(latest?.replies.map((reply) => reply.reactions)).toEqual([
      {},
      { agree: { count: 1, actors: [{ name: "Ana", team: true }] } },
    ]);
    expect(rows.find((row) => row.id === "bbbb2222-old")?.reactions).toEqual({});
  });

  it("is the same in a client's export, team flag included (no marker words in JSON)", () => {
    const team = rowsOf("team").find((row) => row.id === "cccc3333-new");
    const client = rowsOf("client").find((row) => row.id === "cccc3333-new");
    expect(client?.reactions).toEqual(team?.reactions);
    expect(JSON.stringify(client?.reactions)).not.toMatch(/Client|Team/);
  });

  it("is listed in squint.comments/2's added-since changelog, not under a new version", async () => {
    const source = await readFile(join(__dirname, "json.ts"), "utf8");
    const changelog = source
      .slice(0, source.indexOf("export const JSON_SCHEMA"))
      .replace(/\n \*\s*/g, " ");
    const at = (needle: string) => changelog.indexOf(needle);
    const added = changelog.slice(
      at("Added since, without a new version"),
      at("`squint.comments/1`"),
    );
    expect(added).toContain(
      'and its `reactions`, by reaction id ("love", "agree", "hmm", "wow", "good", "dislike": Love it, Agree, Hmm, Wow, Looks good, Dislike), each `{ count, actors }`, its actors oldest first as `{ name, team }` (`team` true for someone on the team), in both audiences (empty for none); each reply has its own.',
    );
    // Under /2, after the version's own line, and nowhere in /3's notes.
    expect(at("Added since, without a new version")).toBeGreaterThan(at("`squint.comments/2`"));
    expect(changelog.slice(0, at("`squint.comments/2`"))).not.toContain("reactions");
    expect(JSON_SCHEMA).toBe("squint.comments/3");
  });
});
