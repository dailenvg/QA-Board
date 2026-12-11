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
  metaLine,
  oneLine,
  paragraph,
  preheader,
  textLink,
  type CommentItemContent,
  type EmailBrand,
} from "../email/branded-html";
import type { ReactionId } from "../reactions/reaction-set";
import { itemText, type NotifyEmail, type NotifyItem, type RecipientLinks } from "./email";
import {
  BODY_MAX,
  cleanName,
  commentMeta,
  COPY,
  cut,
  DIGEST_MAX_ITEMS,
  DIGEST_MAX_PROJECTS,
  digestPreheader,
  digestProjectCounts,
  digestReactionLine,
  digestSubject,
  replyMeta,
  type DigestCounts,
} from "./email-copy";

/**
 * A member's daily digest (plan §5.5, U14, W6): a day of client activity in
 * one workspace, project by project, as text and HTML that say the same. Up
 * to `DIGEST_MAX_PROJECTS` projects, each with its counts and up to
 * `DIGEST_MAX_ITEMS` items and as many comments with guests' reactions, words
 * only (no screenshots, no item links).
 * Client words are cut and escaped, never linked, as in every client
 * activity email.
 */

/**
 * Guests' reactions on one comment, or on one of its replies (`onReply`), in the span: `comment`
 * is the comment's first line, raw. No link: the line sits in its project's block.
 */
export interface DigestReactions {
  comment: string;
  onReply: boolean;
  /** Each reaction with someone on it, in set order. */
  counts: ReadonlyArray<readonly [ReactionId, number]>;
}

/** One project's day: its items in the order they became visible, its reactions and sign-offs. */
export interface DigestProject {
  name: string;
  /** The project in Squint, absolute. */
  href: string;
  items: readonly NotifyItem[];
  reactions: readonly DigestReactions[];
  /** The latest sign-off's guest name (raw), or null with none. */
  signedOffBy: string | null;
  /** Sign-offs in the span, for the preview's count. */
  signOffs: number;
}

/** Everything one digest says. */
export interface DigestMessage {
  workspace: string;
  /** The Overview, absolute. */
  overviewHref: string;
  /** Account → Notifications, absolute. */
  settingsHref: string;
  brand: EmailBrand;
  /** Every project with something to say, in the order they're listed. */
  projects: readonly DigestProject[];
}

const reactionTotal = (reactions: readonly DigestReactions[]) =>
  reactions.reduce(
    (sum, { counts: each }) => sum + each.reduce((inner, [, count]) => inner + count, 0),
    0,
  );

function counts(items: readonly NotifyItem[], { reactions = 0, signOffs = 0 } = {}): DigestCounts {
  const replies = items.filter((item) => item.kind === "reply").length;
  return { comments: items.length - replies, replies, reactions, signOffs };
}

function totals(projects: readonly DigestProject[]): DigestCounts {
  return counts(
    projects.flatMap((project) => project.items),
    {
      reactions: projects.reduce((sum, project) => sum + reactionTotal(project.reactions), 0),
      signOffs: projects.reduce((sum, project) => sum + project.signOffs, 0),
    },
  );
}

/** An item as text only: its meta line, the name and the words. */
function itemContent(item: NotifyItem): CommentItemContent {
  return {
    meta:
      item.kind === "reply"
        ? replyMeta(item.number)
        : commentMeta(item.number, item.priority, item.place),
    quoted: null,
    name: cleanName(item.name),
    body: cut(item.body, BODY_MAX),
    link: null,
    crop: null,
  };
}

/** The comments with reactions, the most reactions first (those with as many keep their order). */
const mostReacted = (reactions: readonly DigestReactions[]) =>
  [...reactions].sort((a, b) => reactionTotal([b]) - reactionTotal([a]));

/**
 * A project as listed: its counts line, the items shown and what the rest are, if any, then the
 * reaction lines shown and what the rest are, if any.
 */
function section(project: DigestProject) {
  const signedOffBy = project.signedOffBy === null ? null : cleanName(project.signedOffBy);
  const hidden = project.items.slice(DIGEST_MAX_ITEMS);
  const rest = counts(hidden);
  const reacted = mostReacted(project.reactions);
  const reactionsHidden = reacted.length - DIGEST_MAX_ITEMS;
  const countsLine = digestProjectCounts(
    counts(project.items, { reactions: reactionTotal(project.reactions) }),
    signedOffBy,
  );
  return {
    countsLine,
    shown: project.items.slice(0, DIGEST_MAX_ITEMS).map(itemContent),
    more: hidden.length ? COPY.more(rest.comments, rest.replies) : null,
    reactionLines: reacted
      .slice(0, DIGEST_MAX_ITEMS)
      .map(({ counts: each, comment, onReply }) => digestReactionLine(each, comment, onReply)),
    moreReactions: reactionsHidden > 0 ? COPY.moreReactions(reactionsHidden) : null,
  };
}

/** The projects listed, and the line for the rest, if any. */
function listed(message: DigestMessage) {
  const hidden = message.projects.length - DIGEST_MAX_PROJECTS;
  return {
    projects: message.projects.slice(0, DIGEST_MAX_PROJECTS),
    moreProjects: hidden > 0 ? COPY.moreProjects(hidden) : null,
  };
}

function projectText(project: DigestProject): string {
  const { countsLine, shown, more, reactionLines, moreReactions } = section(project);
  return [
    `${oneLine(project.name)}: ${project.href}\n${countsLine}`,
    ...shown.map(itemText),
    ...(more ? [`${more}: ${project.href}`] : []),
    ...(reactionLines.length ? [reactionLines.join("\n")] : []),
    ...(moreReactions ? [`${moreReactions}: ${project.href}`] : []),
  ].join("\n\n");
}

function renderText(message: DigestMessage, links: RecipientLinks, title: string): string {
  const { projects, moreProjects } = listed(message);
  return [
    title,
    ...projects.map(projectText),
    ...(moreProjects ? [`${moreProjects}: ${message.overviewHref}`] : []),
    `${COPY.openSquint}: ${message.overviewHref}`,
    [
      "-- ",
      COPY.digestFooter(message.workspace),
      `${COPY.changeSettings}: ${message.settingsHref}`,
      `${COPY.unsubscribe}: ${links.unsubscribeHref}`,
    ].join("\n"),
  ].join("\n\n");
}

function projectHtml(project: DigestProject, accent: string, divided: boolean): string {
  const { countsLine, shown, more, reactionLines, moreReactions } = section(project);
  return [
    linkHeading(project.href, project.name, accent, divided),
    metaLine(countsLine),
    ...shown.map((content, index) => commentItem(content, accent, index > 0)),
    ...(more ? [textLink(project.href, more, accent)] : []),
    ...reactionLines.map((line) => paragraph(line)),
    ...(moreReactions ? [textLink(project.href, moreReactions, accent)] : []),
  ].join("\n");
}

function renderHtml(
  message: DigestMessage,
  links: RecipientLinks,
  title: string,
  preview: string,
): string {
  const accent = emailAccent(message.brand.color);
  const { projects, moreProjects } = listed(message);
  // The same frame as `renderNotifyEmail`'s: a 560 px table for Outlook for Windows, and a
  // wrapper naming the language and direction that lets long words break on a phone.
  return `<!--[if mso]><table role="presentation" align="center" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<div lang="en" dir="ltr" style="max-width:560px;margin:0 auto;padding:24px;word-wrap:break-word;overflow-wrap:break-word;word-break:break-word">
${[
  preheader(preview),
  brandHeader(message.workspace, message.brand.iconUrl),
  headline(title),
  ...projects.map((project, index) => projectHtml(project, accent, index > 0)),
  ...(moreProjects ? [textLink(message.overviewHref, moreProjects, accent)] : []),
  button(message.overviewHref, COPY.openSquint, accent),
  fallbackLink(message.overviewHref, accent),
  footerNote(COPY.digestFooter(message.workspace)),
  footerLinks([
    { href: message.settingsHref, label: COPY.changeSettings },
    { href: links.unsubscribeHref, label: COPY.unsubscribe },
  ]),
].join("\n")}
</div>
<!--[if mso]></td></tr></table><![endif]-->`;
}

/**
 * One recipient's copy of the digest for `message` (which has at least one
 * project: an empty digest is never sent): its subject on one line, and
 * text and HTML saying the same, with their own `links` in the footer.
 */
export function renderDigestEmail(message: DigestMessage, links: RecipientLinks): NotifyEmail {
  const title = oneLine(COPY.digestHeadline(message.workspace));
  return {
    subject: oneLine(digestSubject(message.projects.map((project) => project.name))),
    text: renderText(message, links, title),
    html: renderHtml(message, links, title, digestPreheader(totals(message.projects))),
  };
}
