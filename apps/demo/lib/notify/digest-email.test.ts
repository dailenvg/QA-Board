import { describe, expect, expectTypeOf, it } from "vitest";
import {
  renderDigestEmail,
  type DigestMessage,
  type DigestProject,
  type DigestReactions,
} from "./digest-email";
import type { NotifyItem } from "./email";
import { digestPreheader, digestProjectCounts } from "./email-copy";

const SITE = "https://squint.test";
const UNSUBSCRIBE = `${SITE}/notifications/unsubscribe?t=payload.signature`;

function item(fields: Partial<NotifyItem> = {}): NotifyItem {
  return {
    kind: "comment",
    number: 1,
    priority: "must",
    place: "Desktop",
    name: "Cleo Park",
    body: "The hero image is cropped on mobile.",
    parentBody: null,
    href: `${SITE}/p/p1?comment=c-1`,
    cropUrl: `${SITE}/api/notify/crops/abc.def`,
    ...fields,
  };
}

const reply = (fields: Partial<NotifyItem> = {}) =>
  item({
    kind: "reply",
    priority: null,
    place: null,
    name: "Dev",
    body: "Same on tablet.",
    parentBody: "The hero image is cropped on mobile.",
    ...fields,
  });

function project(index: number, fields: Partial<DigestProject> = {}): DigestProject {
  return {
    name: `Project ${index}`,
    href: `${SITE}/p/p${index}`,
    items: [item()],
    reactions: [],
    signedOffBy: null,
    signOffs: 0,
    ...fields,
  };
}

function message(projects: DigestProject[], fields: Partial<DigestMessage> = {}): DigestMessage {
  return {
    workspace: "Acme Studio",
    overviewHref: `${SITE}/`,
    settingsHref: `${SITE}/account/notifications`,
    brand: { iconUrl: `${SITE}/api/c/key/brand/icon?v=1`, color: "#0c54cc" },
    projects,
    ...fields,
  };
}

const render = (digest: DigestMessage) =>
  renderDigestEmail(digest, { unsubscribeHref: UNSUBSCRIBE });

describe("the daily digest email", () => {
  it("one project: named in the subject, its counts, items and the Overview button", async () => {
    const home = project(1, {
      name: "Home page",
      items: [item(), reply(), item({ number: 2, name: "Ana", priority: null, place: "Page 2" })],
      signedOffBy: "Cleo Park",
      signOffs: 1,
    });
    const email = render(message([home]));
    expect(email.subject).toBe("Daily digest: client activity on Home page");
    expect(email.text).toContain(
      "Home page: https://squint.test/p/p1\n2 new comments · 1 reply · Cleo Park finished the review",
    );
    expect(email.html).toContain("2 comments, 1 reply and 1 sign-off in the last day.");
    await expect(email.text).toMatchFileSnapshot("__snapshots__/digest-one.txt");
    await expect(email.html).toMatchFileSnapshot("__snapshots__/digest-one.html");
  });

  it("text only: no screenshots and no item links, the button opens the Overview", () => {
    const email = render(message([project(1, { items: [item(), reply()] })]));
    expect(email.html).not.toContain('<img src="https://squint.test/api/notify/crops');
    expect(email.html).not.toContain("Open comment");
    expect(email.text).not.toContain("Open comment");
    expect(email.text).toContain("Open Squint: https://squint.test/");
    expect(email.html).toContain(">Open Squint</a>");
    // A reply in a digest is its meta line, name and words: no quote of its comment.
    expect(email.text).toContain("Reply to comment 1\nDev\nSame on tablet.");
    expect(email.html).not.toContain("<blockquote");
  });

  it("several: counts the projects, lists 10, each with up to 3 items, then And {n} more", async () => {
    const busy = project(1, {
      items: [
        item({ name: "Ana" }),
        reply({ name: "Ben" }),
        item({ name: "Cleo", number: 2 }),
        item({ name: "Dev", number: 3 }),
        reply({ name: "Eve" }),
      ],
    });
    const projects = [busy, ...Array.from({ length: 11 }, (_, index) => project(index + 2))];
    const email = render(message(projects));
    expect(email.subject).toBe("Daily digest: client activity on 12 projects");
    expect(email.text).toContain("And 1 more comment and 1 reply: https://squint.test/p/p1");
    expect(email.text).toContain("Project 10: ");
    expect(email.text).not.toContain("Project 11: ");
    expect(email.text).toContain("And 2 more projects: https://squint.test/");
    expect(email.html).toContain(">And 2 more projects</a>");
    expect(email.text).not.toContain("Comment 3 ·");
    expect(email.html).toContain("14 comments and 2 replies in the last day.");
    await expect(email.text).toMatchFileSnapshot("__snapshots__/digest-several.txt");
    await expect(email.html).toMatchFileSnapshot("__snapshots__/digest-several.html");
  });

  it("a project with only a sign-off says so, and one more project is singular", () => {
    const projects = [
      project(1, { items: [], signedOffBy: "Cleo", signOffs: 1 }),
      ...Array.from({ length: 10 }, (_, index) => project(index + 2)),
    ];
    const email = render(message(projects));
    expect(email.text).toContain(
      "Project 1: https://squint.test/p/p1\nCleo finished the review\n\n",
    );
    expect(email.text).toContain("And 1 more project: https://squint.test/");
  });

  it("escapes every client and team string, and keeps names on one line with nothing hidden", () => {
    const sneaky = project(1, {
      name: "<b>Launch</b> & co",
      items: [
        item({
          name: "Eve\r\nBcc: x@evil.test‮admin",
          body: "<script>alert(1)</script> see https://evil.test",
        }),
      ],
      signedOffBy: "Mal\n<i>lory</i>",
      signOffs: 1,
    });
    const email = render(message([sneaky], { workspace: "Acme <Studio>" }));
    expect(email.subject).toBe("Daily digest: client activity on <b>Launch</b> & co");
    expect(email.html).not.toMatch(/<script>|<b>Launch|<i>lory|<Studio>/);
    expect(email.html).toContain("&lt;b&gt;Launch&lt;/b&gt; &amp; co");
    expect(email.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(email.html).not.toContain('href="https://evil.test');
    expect(email.text).toContain("Eve Bcc: x@evil.testadmin\n");
    expect(email.text).toContain("Mal <i>lory</i> finished the review");
    expect(email.text).not.toMatch(/[\r‮]/);
    expect(email.html).not.toContain("‮");
  });

  it("a line break in a project's name never reaches the subject", () => {
    const email = render(message([project(1, { name: "Home\r\npage" })]));
    expect(email.subject).toBe("Daily digest: client activity on Home page");
    expect(email.text).toContain("Home page: https://squint.test/p/p1");
  });
});

const reacted = (
  comment: string,
  counts: DigestReactions["counts"],
  onReply = false,
): DigestReactions => ({ comment, onReply, counts });

describe("the daily digest email's reactions", () => {
  it("a mixed day: the line follows the items, in the same block, with a count and a preview", async () => {
    const home = project(1, {
      name: "Home page",
      items: [item(), reply()],
      reactions: [
        reacted("Hero copy needs another pass", [
          ["love", 3],
          ["hmm", 1],
        ]),
      ],
      signedOffBy: "Cleo Park",
      signOffs: 1,
    });
    const email = render(message([home]));
    expect(email.text).toContain(
      "Home page: https://squint.test/p/p1\n1 new comment · 1 reply · 4 reactions · Cleo Park finished the review",
    );
    expect(email.text).toContain("Love it ×3 · Hmm ×1 on “Hero copy needs another pass”");
    expect(email.html).toContain("1 comment, 1 reply, 4 reactions and 1 sign-off in the last day.");
    expect(email.text.indexOf("Same on tablet.")).toBeLessThan(email.text.indexOf("Love it ×3"));
    // The line sits in its project's block, which is the link: it has none of its own.
    expectTypeOf<DigestReactions>().not.toHaveProperty("href");
    expect(email.html).not.toMatch(/<a [^>]*>[^<]*Love it/);
    await expect(email.text).toMatchFileSnapshot("__snapshots__/digest-reactions-mixed.txt");
    await expect(email.html).toMatchFileSnapshot("__snapshots__/digest-reactions-mixed.html");
  });

  it("a project with only reactions forms its own block, and the preview says so", async () => {
    const email = render(
      message([
        project(1, {
          items: [],
          reactions: [
            reacted("Footer links", [
              ["agree", 2],
              ["wow", 3],
            ]),
          ],
        }),
      ]),
    );
    expect(email.text).toContain("Project 1: https://squint.test/p/p1\n5 reactions\n\n");
    expect(email.text).toContain("Agree ×2 · Wow ×3 on “Footer links”");
    expect(email.html).toContain("5 reactions in the last day.");
    expect(email.html).not.toContain("Open comment");
    await expect(email.text).toMatchFileSnapshot("__snapshots__/digest-reactions-only.txt");
    await expect(email.html).toMatchFileSnapshot("__snapshots__/digest-reactions-only.html");
  });

  it("lists 3 comments, most reactions first, then And reactions on {n} more comments, linked", async () => {
    const lines = ["a", "b", "c", "d", "e"].map((name, index) =>
      reacted(`Comment ${name}`, [["love", index + 1]]),
    );
    const email = render(message([project(1, { items: [], reactions: lines })]));
    expect(email.text).toContain("\n15 reactions\n");
    expect(email.text).toContain(
      "Love it ×5 on “Comment e”\nLove it ×4 on “Comment d”\nLove it ×3 on “Comment c”",
    );
    expect(email.text).not.toContain("Comment b");
    expect(email.text).toContain("And reactions on 2 more comments: https://squint.test/p/p1");
    expect(email.html).toContain(">And reactions on 2 more comments</a>");
    await expect(email.text).toMatchFileSnapshot("__snapshots__/digest-reactions-more.txt");
  });

  it("one more comment is singular, and a reply names the comment it's under", () => {
    const email = render(
      message([
        project(1, {
          items: [],
          reactions: [
            reacted("Hero copy needs another pass", [["agree", 1]], true),
            reacted("B", [["love", 1]]),
            reacted("C", [["love", 1]]),
            reacted("D", [["love", 1]]),
          ],
        }),
      ]),
    );
    expect(email.text).toContain("Agree ×1 on a reply to “Hero copy needs another pass”");
    expect(email.text).toContain("And reactions on 1 more comment: https://squint.test/p/p1");
    expect(email.text).toContain("\n4 reactions\n");
  });

  it("cuts the first line at 60 characters, and keeps client words escaped and on one line", () => {
    const long = "x".repeat(70);
    const email = render(
      message([
        project(1, {
          items: [],
          reactions: [reacted(long, [["love", 1]]), reacted("<b>hi</b>\r\nBcc: x", [["hmm", 1]])],
        }),
      ]),
    );
    expect(email.text).toContain(`on “${"x".repeat(60)}…”`);
    expect(email.html).toContain("&lt;b&gt;hi&lt;/b&gt; Bcc: x");
    expect(email.html).not.toContain("<b>hi");
  });
});

describe("digest copy", () => {
  it("the preview leaves out what's zero", () => {
    expect(digestPreheader({ comments: 3, replies: 1, reactions: 0, signOffs: 1 })).toBe(
      "3 comments, 1 reply and 1 sign-off in the last day.",
    );
    expect(digestPreheader({ comments: 1, replies: 0, reactions: 0, signOffs: 0 })).toBe(
      "1 comment in the last day.",
    );
    expect(digestPreheader({ comments: 0, replies: 2, reactions: 0, signOffs: 2 })).toBe(
      "2 replies and 2 sign-offs in the last day.",
    );
    expect(digestPreheader({ comments: 0, replies: 0, reactions: 0, signOffs: 1 })).toBe(
      "1 sign-off in the last day.",
    );
    expect(digestPreheader({ comments: 0, replies: 0, reactions: 0, signOffs: 0 })).toBe("");
    expect(digestPreheader({ comments: 3, replies: 1, reactions: 5, signOffs: 0 })).toBe(
      "3 comments, 1 reply and 5 reactions in the last day.",
    );
    expect(digestPreheader({ comments: 0, replies: 0, reactions: 1, signOffs: 0 })).toBe(
      "1 reaction in the last day.",
    );
  });

  it("a project's counts join what happened with a middle dot", () => {
    expect(digestProjectCounts({ comments: 1, replies: 0, reactions: 0 }, null)).toBe(
      "1 new comment",
    );
    expect(digestProjectCounts({ comments: 0, replies: 1, reactions: 0 }, "Ana")).toBe(
      "1 reply · Ana finished the review",
    );
    expect(digestProjectCounts({ comments: 4, replies: 2, reactions: 0 }, null)).toBe(
      "4 new comments · 2 replies",
    );
    expect(digestProjectCounts({ comments: 3, replies: 1, reactions: 5 }, "Cleo")).toBe(
      "3 new comments · 1 reply · 5 reactions · Cleo finished the review",
    );
    expect(digestProjectCounts({ comments: 0, replies: 0, reactions: 1 }, null)).toBe("1 reaction");
  });
});
