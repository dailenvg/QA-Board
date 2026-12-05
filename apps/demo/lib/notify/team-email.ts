import {
  brandHeader,
  button,
  commentItem,
  emailAccent,
  fallbackLink,
  footerLinks,
  footerNote,
  headline,
  linkHeading,
  oneLine,
  preheader,
  textLink,
  type CommentItemContent,
  type EmailBrand,
} from "../email/branded-html";
import type { CommentPriority } from "../store/types";
import { itemText, type NotifyEmail, type RecipientLinks } from "./email";
import { BODY_MAX, COPY, cut, replyMeta } from "./email-copy";
import {
  TEAM_COPY,
  TEAM_MAX_ITEMS,
  teamCommentMeta,
  teamPreheader,
  teamSubject,
  type TeamSummary,
} from "./team-email-copy";
import type { MemberItemKind } from "./member-outbox";

/**
 * A member's email about their mentions and assignments (plan §4.4, U24,
 * §8.6): items grouped by project under the project's name, up to
 * `TEAM_MAX_ITEMS` in all, as text and HTML that say the same. Words only,
 * no screenshots (D36). Names and words are cut and escaped, never linked:
 * Squint's own links are the only anchors.
 */

/** One mention or assignment, as it reads in the email. Text is raw here. */
export interface TeamItem {
  kind: MemberItemKind;
  projectId: string;
  /** The project's name. */
  project: string;
  /** The project in Squint, absolute. */
  projectHref: string;
  /** The comment's number as the team sees it: "4", or "T2" for a team-only one. */
  label: string;
  teamOnly: boolean;
  priority: CommentPriority | null;
  /** A mention in a reply's words. */
  inReply: boolean;
  /** Who mentioned or assigned, cleaned (`memberName`). */
  actor: string;
  /** The reply's words for a mention in one, else the comment's. */
  body: string;
  /** Opens the comment in the project, absolute. */
  href: string;
}

/** Everything one team email says. */
export interface TeamMessage {
  workspace: string;
  /** The Overview, absolute: where several projects' button goes. */
  overviewHref: string;
  /** Account → Notifications, absolute. */
  settingsHref: string;
  brand: EmailBrand;
  /** In the order they were queued. */
  items: readonly TeamItem[];
}

/** One project's items: those shown, and how many more it has. */
interface Group {
  project: string;
  href: string;
  shown: TeamItem[];
  hidden: number;
}

/** The items by project, in the order each project first comes, the first `TEAM_MAX_ITEMS` shown. */
function groups(items: readonly TeamItem[]): Group[] {
  const byProject = new Map<string, TeamItem[]>();
  for (const item of items) {
    const group = byProject.get(item.projectId);
    if (group) group.push(item);
    else byProject.set(item.projectId, [item]);
  }
  let room = TEAM_MAX_ITEMS;
  return [...byProject.values()].map((group) => {
    const shown = group.slice(0, room);
    room -= shown.length;
    const first = group[0] as TeamItem;
    return {
      project: first.project,
      href: first.projectHref,
      shown,
      hidden: group.length - shown.length,
    };
  });
}

function summarize(message: TeamMessage): TeamSummary {
  const { items } = message;
  const mentions = items.filter((item) => item.kind === "mention").length;
  return {
    projects: [...new Map(items.map((item) => [item.projectId, item.project])).values()],
    mentions,
    assignments: items.length - mentions,
    actors: [...new Set(items.map((item) => item.actor))],
    onlyBody: items.length === 1 ? (items[0]?.body ?? null) : null,
  };
}

/** Where the button goes: a lone item's comment, else its one project, else Squint. */
function primaryLink(message: TeamMessage): { href: string; label: string } {
  const [first] = message.items;
  if (message.items.length === 1 && first) return { href: first.href, label: COPY.openComment };
  const projects = new Set(message.items.map((item) => item.projectId));
  return projects.size === 1 && first
    ? { href: first.projectHref, label: COPY.openProject }
    : { href: message.overviewHref, label: COPY.openSquint };
}

/** An item's content for `commentItem`; `linked` false when the button opens it. */
function itemContent(item: TeamItem, linked: boolean): CommentItemContent {
  return {
    meta: item.inReply
      ? replyMeta(item.label)
      : teamCommentMeta(item.label, item.teamOnly, item.priority),
    quoted: null,
    name:
      item.kind === "mention" ? TEAM_COPY.mentioned(item.actor) : TEAM_COPY.assigned(item.actor),
    body: cut(item.body, BODY_MAX),
    link: linked ? { href: item.href, label: COPY.openCommentNumber(item.label) } : null,
    crop: null,
  };
}

const moreLine = (group: Group) =>
  group.hidden ? TEAM_COPY.more(group.hidden, group.project) : null;

function groupText(group: Group, linked: boolean): string {
  const more = moreLine(group);
  return [
    ...(group.shown.length ? [`${oneLine(group.project)}: ${group.href}`] : []),
    ...group.shown.map((item) => itemText(itemContent(item, linked))),
    ...(more ? [`${more}: ${group.href}`] : []),
  ].join("\n\n");
}

function renderText(message: TeamMessage, links: RecipientLinks, title: string): string {
  const primary = primaryLink(message);
  const linked = message.items.length > 1;
  return [
    title,
    ...groups(message.items).map((group) => groupText(group, linked)),
    `${primary.label}: ${primary.href}`,
    [
      "-- ",
      TEAM_COPY.footer(message.workspace),
      `${COPY.changeSettings}: ${message.settingsHref}`,
      `${COPY.unsubscribe}: ${links.unsubscribeHref}`,
    ].join("\n"),
  ].join("\n\n");
}

function groupHtml(group: Group, accent: string, divided: boolean, linked: boolean): string {
  const more = moreLine(group);
  return [
    ...(group.shown.length ? [linkHeading(group.href, group.project, accent, divided)] : []),
    ...group.shown.map((item, index) => commentItem(itemContent(item, linked), accent, index > 0)),
    ...(more ? [textLink(group.href, more, accent)] : []),
  ].join("\n");
}

function renderHtml(
  message: TeamMessage,
  links: RecipientLinks,
  title: string,
  preview: string,
): string {
  const accent = emailAccent(message.brand.color);
  const primary = primaryLink(message);
  const linked = message.items.length > 1;
  // The same frame as `renderNotifyEmail`'s: a 560 px table for Outlook for Windows, and a
  // wrapper naming the language and direction that lets long words break on a phone.
  return `<!--[if mso]><table role="presentation" align="center" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<div lang="en" dir="ltr" style="max-width:560px;margin:0 auto;padding:24px;word-wrap:break-word;overflow-wrap:break-word;word-break:break-word">
${[
  preheader(preview),
  brandHeader(message.workspace, message.brand.iconUrl),
  headline(title),
  ...groups(message.items).map((group, index) => groupHtml(group, accent, index > 0, linked)),
  button(primary.href, primary.label, accent),
  fallbackLink(primary.href, accent),
  footerNote(TEAM_COPY.footer(message.workspace)),
  footerLinks([
    { href: message.settingsHref, label: COPY.changeSettings },
    { href: links.unsubscribeHref, label: COPY.unsubscribe },
  ]),
].join("\n")}
</div>
<!--[if mso]></td></tr></table><![endif]-->`;
}

/**
 * One member's team email for `message` (at least one item: an empty one is
 * never sent): its subject on one line, repeated as the headline, and text
 * and HTML saying the same, with their own `links` in the footer.
 */
export function renderTeamEmail(message: TeamMessage, links: RecipientLinks): NotifyEmail {
  const summary = summarize(message);
  const title = oneLine(teamSubject(summary));
  return {
    subject: title,
    text: renderText(message, links, title),
    html: renderHtml(message, links, title, teamPreheader(summary)),
  };
}
