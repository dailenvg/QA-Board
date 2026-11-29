import { describe, expect, it } from "vitest";
import { renderNotifyEmail, type NotifyItem, type NotifyMessage } from "./email";
import { cleanName } from "./email-copy";

const SITE = "https://squint.test";

function item(fields: Partial<NotifyItem> = {}): NotifyItem {
  return {
    kind: "comment",
    number: 3,
    priority: "must",
    place: "Desktop",
    name: "Cleo Park",
    body: "The hero image is cropped on mobile.",
    parentBody: null,
    href: `${SITE}/p/p1?comment=c-3`,
    cropUrl: `${SITE}/api/notify/crops/abc.def`,
    ...fields,
  };
}

function message(fields: Partial<NotifyMessage> = {}): NotifyMessage {
  return {
    workspace: "Acme Studio",
    project: "Home page",
    projectHref: `${SITE}/p/p1`,
    settingsHref: `${SITE}/account/notifications`,
    brand: { iconUrl: `${SITE}/api/c/key/brand/icon?v=1`, color: "#0c54cc" },
    items: [item()],
    signOff: null,
    ...fields,
  };
}

const UNSUBSCRIBE = `${SITE}/notifications/unsubscribe?t=payload.signature`;

/** The email as one recipient gets it. */
const render = (fields: NotifyMessage) =>
  renderNotifyEmail(fields, { unsubscribeHref: UNSUBSCRIBE });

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

describe("client activity emails", () => {
  it("one comment: the subject names who and where, the button opens the comment", async () => {
    const email = render(message());
    expect(email.subject).toBe("Cleo Park commented on Home page");
    await expect(email.text).toMatchFileSnapshot("__snapshots__/one-comment.txt");
    await expect(email.html).toMatchFileSnapshot("__snapshots__/one-comment.html");
    // A one-item email has no item link: its button is the way in.
    expect(email.html.match(/>Open comment</g)).toHaveLength(1);
  });

  it("one reply: the preview quotes it, and the meta line names its comment", async () => {
    const email = render(message({ items: [reply()] }));
    expect(email.subject).toBe("Dev replied on Home page");
    expect(email.html).toContain("“Same on tablet.”");
    expect(email.text).toContain("Reply to comment 3\n> The hero image is cropped on mobile.\nDev");
    await expect(email.text).toMatchFileSnapshot("__snapshots__/one-reply.txt");
  });

  it("several: counts them, lists at most 5, then And {n} more", async () => {
    const items = [
      item({ name: "Ana", number: 1 }),
      reply({ name: "Ben" }),
      item({ name: "Ana", number: 4, cropUrl: null, priority: null, place: "Page 2" }),
      item({ name: "Cleo", number: 5 }),
      reply({ name: "Dev" }),
      item({ name: "Eve", number: 6 }),
      item({ name: "Ana", number: 7 }),
    ];
    const email = render(message({ items }));
    expect(email.subject).toBe("5 new comments and 2 replies on Home page");
    expect(email.html).toContain("From Ana, Ben and 3 others.");
    expect(email.html.match(/<table role="presentation" width="100%"/g)).toHaveLength(5);
    expect(email.html).toContain(">And 2 more comments</a>");
    expect(email.text).toContain(`And 2 more comments: ${SITE}/p/p1`);
    expect(email.text.match(/^Open comment \d+: /gm)).toHaveLength(5);
    await expect(email.text).toMatchFileSnapshot("__snapshots__/several.txt");
    await expect(email.html).toMatchFileSnapshot("__snapshots__/several.html");
  });

  it.each([
    [[item(), item()], "2 new comments on Home page", "From Cleo Park."],
    [[reply(), reply({ name: "Eve" })], "2 new replies on Home page", "From Dev and Eve."],
    [[item(), reply()], "1 new comment and 1 reply on Home page", "From Cleo Park and Dev."],
  ])("names a batch by what's in it", (items, expected, preview) => {
    const email = render(message({ items }));
    expect(email.subject).toBe(expected);
    expect(email.html).toContain(preview);
  });

  it("a sign-off: its counts, the note quoted, then what came with it", async () => {
    const email = render(
      message({
        items: [item()],
        signOff: {
          name: "Cleo Park",
          note: "Looks good.\nShip it!",
          commentCount: 4,
          openCount: 1,
        },
      }),
    );
    expect(email.subject).toBe("Cleo Park finished reviewing Home page");
    expect(email.html).toContain("4 comments, 1 open. “Looks good. Ship it!”");
    expect(email.text).toContain("This review has 4 client comments, 1 still open.");
    expect(email.text).toContain("Also new");
    await expect(email.text).toMatchFileSnapshot("__snapshots__/sign-off.txt");
    await expect(email.html).toMatchFileSnapshot("__snapshots__/sign-off.html");
  });

  it.each([
    [0, 0, "This review has no client comments.", "No client comments."],
    [2, 0, "This review has 2 client comments, all resolved.", "2 comments, all resolved."],
    [1, 0, "This review has 1 client comment, resolved.", "1 comment, resolved."],
    [1, 1, "This review has 1 client comment, still open.", "1 comment, still open."],
    [3, 1, "This review has 3 client comments, 1 still open.", "3 comments, 1 open."],
  ])("words a sign-off's %i comments, %i open", (commentCount, openCount, counts, preview) => {
    const signOff = { name: "Cleo", note: null, commentCount, openCount };
    const email = render(message({ items: [], signOff }));
    expect(email.text).toContain(counts);
    expect(email.html).toContain(preview);
    expect(email.text).not.toContain("Also new");
  });

  it("labels each item's link with the number its meta line shows; a lone item's button stays Open comment", () => {
    const several = render(
      message({ items: [item({ number: 1 }), reply({ number: 1 }), item({ number: 4 })] }),
    );
    expect(several.html.match(/>Open comment (\d+)</g)).toEqual([
      ">Open comment 1<",
      ">Open comment 1<",
      ">Open comment 4<",
    ]);
    expect(several.text).toContain(`Open comment 4: ${SITE}/p/p1?comment=c-3`);
    const lone = render(message());
    expect(lone.html).not.toMatch(/Open comment \d/);
    expect(lone.text).toContain(`Open comment: ${SITE}/p/p1?comment=c-3`);
  });

  it.each<[string, NotifyItem[], string]>([
    ["comments", [item()], "And 1 more comment"],
    ["comments", [item(), item()], "And 2 more comments"],
    ["replies", [reply()], "And 1 more reply"],
    ["replies", [reply(), reply()], "And 2 more replies"],
    ["both", [item(), reply(), item()], "And 2 more comments and 1 reply"],
    ["both", [reply(), item(), reply()], "And 1 more comment and 2 replies"],
  ])("names the hidden %s after the first 5", (_kind, hidden, expected) => {
    const shown = Array.from({ length: 5 }, (_, index) => item({ number: index + 1 }));
    const email = render(message({ items: [...shown, ...hidden] }));
    expect(email.html).toContain(`>${expected}</a>`);
    expect(email.text).toContain(`${expected}: ${SITE}/p/p1`);
  });

  it("calls a client with no name A client to start a sentence, and a client inside one", () => {
    expect(render(message({ items: [item({ name: " " })] })).subject).toBe(
      "A client commented on Home page",
    );
    const names = ["\u0007", "Ben", "Cy", "Dee"].map((name) => item({ name }));
    expect(render(message({ items: names })).html).toContain("From a client, Ben and 2 others.");
    const unnamed = [item({ name: "" }), reply({ name: "" })];
    expect(render(message({ items: unnamed })).html).toContain("From a client.");
  });

  it("escapes client words and leaves their links as text", () => {
    const email = render(
      message({
        items: [
          item({
            name: '<img src=x onerror="alert(1)">',
            body: 'See <a href="https://evil.test">here</a> & https://evil.test/login',
          }),
        ],
      }),
    );
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).not.toContain('<a href="https://evil.test"');
    expect(email.html).toContain(
      "&lt;a href=&quot;https://evil.test&quot;&gt;here&lt;/a&gt; &amp;",
    );
    const anchors = [...email.html.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]);
    expect(anchors.every((href) => href?.startsWith(SITE))).toBe(true);
  });

  it("keeps a name with line breaks to one line, capped at 80, in the subject and preview", () => {
    const name = `Cleo\r\nBcc: everyone@acme.test\u0007${"x".repeat(100)}`;
    const email = render(message({ items: [item({ name })] }));
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.subject).not.toContain("\u0007");
    expect(email.subject.startsWith("Cleo Bcc: everyone@acme.test ")).toBe(true);
    const shown = email.subject.replace(" commented on Home page", "");
    expect(Array.from(shown)).toHaveLength(80);
    expect(email.text.split("\n")).toContain(shown);
  });

  it("strips bidi overrides, isolates and zero-width characters from a name", () => {
    const name = "\u202EkcilC\u202C \u200BAna\u2066\u2069\uFEFF\u200F";
    const email = render(
      message({ items: [item({ name }), item({ name: "Ben\u200E" }), item({ name: "Cy" })] }),
    );
    expect(email.html).toContain("From kcilC Ana, Ben and 1 other.");
    const lone = render(message({ items: [item({ name })] }));
    expect(lone.subject).toBe("kcilC Ana commented on Home page");
    expect(lone.subject).not.toMatch(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/);
    // The joiners emoji sequences need stay.
    expect(cleanName("Ana \u{1F469}\u200D\u{1F4BB}")).toBe("Ana \u{1F469}\u200D\u{1F4BB}");
  });

  it("cuts long words at 280 characters, and a preview at 90", () => {
    const body = "a".repeat(300);
    const email = render(message({ items: [item({ body })] }));
    expect(email.text).toContain(`${"a".repeat(280)}…`);
    expect(email.text).not.toContain("a".repeat(281));
    expect(email.html).toContain(`“${"a".repeat(90)}…”`);
  });

  it("runs the words full width without a screenshot", () => {
    const email = render(message({ items: [item({ cropUrl: null })] }));
    expect(email.html).not.toContain('<img src="https://squint.test/api/notify');
    expect(email.html).not.toContain("Screenshot at comment");
  });

  it("names the setting that sent it, links to change it, and the recipient's own unsubscribe", () => {
    const email = render(message());
    expect(email.text).toContain(
      "You got this email because you get client activity emails for Acme Studio as they come.",
    );
    expect(email.text).toContain(
      `Change email settings: ${SITE}/account/notifications\nUnsubscribe: ${UNSUBSCRIBE}`,
    );
    expect(email.html).toContain(
      `<a href="${UNSUBSCRIBE}" style="display:inline-block;padding:12px 0;color:#62626b;text-decoration:underline">Unsubscribe</a>`,
    );
    const other = renderNotifyEmail(message(), { unsubscribeHref: `${SITE}/other` });
    expect(other.html).toContain(`${SITE}/other`);
    expect(other.html).not.toContain(UNSUBSCRIBE);
  });
});
