import { describe, expect, it } from "vitest";
import { renderTeamEmail, type TeamItem, type TeamMessage } from "./team-email";
import { memberName } from "./team-email-copy";

const SITE = "https://squint.test";

/**
 * An item on comment `c-<label>` of its project, so each item in an email links to its own
 * comment unless it says otherwise.
 */
function item(fields: Partial<TeamItem> = {}): TeamItem {
  const projectId = fields.projectId ?? "p1";
  const label = fields.label ?? "4";
  return {
    kind: "mention",
    projectId: "p1",
    project: "Home page",
    projectHref: `${SITE}/p/p1`,
    label: "4",
    teamOnly: false,
    priority: "must",
    inReply: false,
    actor: "Ana Ruiz",
    body: "@Ben Ito can you check the hero on mobile?",
    href: `${SITE}/p/${projectId}?comment=c-${label.toLowerCase()}`,
    ...fields,
  };
}

function message(fields: Partial<TeamMessage> = {}): TeamMessage {
  return {
    workspace: "Acme Studio",
    overviewHref: `${SITE}/`,
    settingsHref: `${SITE}/account/notifications`,
    brand: { iconUrl: `${SITE}/api/c/key/brand/icon?v=1`, color: "#0c54cc" },
    items: [item()],
    ...fields,
  };
}

const UNSUBSCRIBE = `${SITE}/notifications/unsubscribe?t=payload.signature`;

const render = (fields: TeamMessage) => renderTeamEmail(fields, { unsubscribeHref: UNSUBSCRIBE });

const pricing = (fields: Partial<TeamItem> = {}) =>
  item({
    projectId: "p2",
    project: "Pricing",
    projectHref: `${SITE}/p/p2`,
    label: "1",
    ...fields,
  });

describe("mention and assignment emails", () => {
  it("one mention: who and where, the comment's words, and a button that opens it", async () => {
    const email = render(message());
    expect(email.subject).toBe("Ana Ruiz mentioned you in Home page");
    expect(email.html).toContain("“@Ben Ito can you check the hero on mobile?”");
    expect(email.text).toContain("Comment 4 · Must fix\nAna Ruiz mentioned you\n@Ben Ito");
    await expect(email.text).toMatchFileSnapshot("__snapshots__/team-one-mention.txt");
    await expect(email.html).toMatchFileSnapshot("__snapshots__/team-one-mention.html");
    // A one-item email has no item link: its button is the way in.
    expect(email.html.match(/>Open comment</g)).toHaveLength(1);
    expect(email.html).not.toContain("Open comment 4");
    expect(email.html).not.toContain('<img src="https://squint.test/api/notify/crops');
  });

  it("one assignment of a team-only comment: its T number and marker", () => {
    const email = render(
      message({ items: [item({ kind: "assigned", label: "T2", teamOnly: true, priority: null })] }),
    );
    expect(email.subject).toBe("Ana Ruiz assigned you a comment in Home page");
    expect(email.text).toContain("Comment T2 · Team only\nAna Ruiz assigned it to you");
  });

  it("a mention in a reply: the reply's words under its comment's number", () => {
    const email = render(
      message({ items: [item({ inReply: true, label: "T3", body: "@Ben Ito over to you" })] }),
    );
    expect(email.text).toContain(
      "Reply to comment T3\nAna Ruiz mentioned you\n@Ben Ito over to you",
    );
  });

  it("several in one project: counts each kind, links each item, and opens the project", async () => {
    const items = [
      item(),
      item({ kind: "assigned", label: "5", actor: "Cleo Park", priority: null }),
      item({ label: "6", actor: "Dev Shah" }),
    ];
    const email = render(message({ items }));
    expect(email.subject).toBe("2 mentions and 1 assignment in Home page");
    expect(email.html).toContain("From Ana Ruiz, Cleo Park and 1 other.");
    expect(email.text).toContain("Open comment 5: https://squint.test/p/p1?comment=c-5");
    expect(email.text).toContain("Open project: https://squint.test/p/p1");
    await expect(email.text).toMatchFileSnapshot("__snapshots__/team-several.txt");
    await expect(email.html).toMatchFileSnapshot("__snapshots__/team-several.html");
  });

  it("several projects: grouped under each name, at most 5 items, then And {k} more in {Project}", async () => {
    const logo = item({
      projectId: "p3",
      project: "Logo",
      projectHref: `${SITE}/p/p3`,
      label: "9",
    });
    const items = [
      item(),
      pricing({ kind: "assigned", actor: "Cleo Park" }),
      item({ label: "6" }),
      pricing({ label: "2" }),
      item({ label: "7", actor: "Cleo Park" }),
      logo,
      pricing({ label: "3" }),
      pricing({ label: "4", kind: "assigned" }),
      item({ label: "8" }),
    ];
    const email = render(message({ items }));
    expect(email.subject).toBe("7 mentions and 2 assignments in 3 projects");
    expect(email.html).toContain("From Ana Ruiz and Cleo Park.");
    // Home page's four come first (it came first), then the first of Pricing's four; Logo's one
    // shows only as its own "more" line, with no heading of its own.
    expect(email.text.match(/^Open comment \d+:/gm)).toHaveLength(5);
    expect(email.text).not.toContain("more in Home page");
    expect(email.text).toContain("And 3 more in Pricing: https://squint.test/p/p2");
    expect(email.text).toContain("And 1 more in Logo: https://squint.test/p/p3");
    expect(email.text).not.toMatch(/^Logo: /m);
    expect(email.text).toContain("Open Squint: https://squint.test/");
    expect(email.text.indexOf("Home page: https://squint.test/p/p1")).toBeLessThan(
      email.text.indexOf("Pricing: https://squint.test/p/p2"),
    );
    await expect(email.text).toMatchFileSnapshot("__snapshots__/team-projects.txt");
    await expect(email.html).toMatchFileSnapshot("__snapshots__/team-projects.html");
  });

  it("names singular counts, and leaves out a kind with none", () => {
    const one = (kind: TeamItem["kind"], label: string) => item({ kind, label });
    expect(render(message({ items: [one("assigned", "1"), one("assigned", "2")] })).subject).toBe(
      "2 assignments in Home page",
    );
    expect(render(message({ items: [one("mention", "1"), one("assigned", "2")] })).subject).toBe(
      "1 mention and 1 assignment in Home page",
    );
  });

  it("escapes names and words, cuts long words, and keeps the subject on one line", () => {
    const email = render(
      message({
        workspace: "Acme <b>",
        items: [
          item({
            actor: memberName("Ana\n<script>", "ana@acme.test"),
            project: "Home\npage <i>",
            body: `<img src=x onerror=alert(1)> ${"word ".repeat(80)}`,
          }),
        ],
      }),
    );
    expect(email.subject).toBe("Ana <script> mentioned you in Home page <i>");
    expect(email.html).not.toContain("<script>");
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).not.toContain("<i>");
    expect(email.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(email.text).toContain("…");
    expect(email.html).toContain("Acme &lt;b&gt;");
  });

  it("a member's name falls back to their address once cleaned to nothing", () => {
    expect(memberName("‮​ ", "ana@acme.test")).toBe("ana@acme.test");
    expect(memberName("  Ana  Ruiz ", "ana@acme.test")).toBe("Ana Ruiz");
  });

  it("the footer says why, in the shipped footer's words", () => {
    const email = render(message());
    expect(email.text).toContain(
      "-- \nYou got this email because you get mention and assignment emails for Acme Studio as they come.\nChange email settings: https://squint.test/account/notifications\nUnsubscribe: " +
        UNSUBSCRIBE,
    );
  });
});
