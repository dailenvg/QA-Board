import {
  brandHeader,
  button,
  commentItem,
  emailAccent,
  fallbackLink,
  footerLinks,
  footerNote,
  headline,
  oneLine,
  paragraph,
  preheader,
  quote,
  subheading,
  textLink,
  type CommentItemContent,
  type EmailBrand,
} from "../email/branded-html";
import type { CommentPriority } from "../store/types";
import {
  BODY_MAX,
  cleanName,
  commentMeta,
  COPY,
  cropAlt,
  cut,
  MAX_ITEMS,
  PARENT_QUOTE_MAX,
  preheaderText,
  replyMeta,
  signOffCounts,
  subject,
  type EmailSummary,
} from "./email-copy";

/**
 * A client activity email (plan §5.5): a guest's comments and replies on one
 * project, or a sign-off carrying any that came with it, rendered as text and
 * HTML that say the same. Client words are cut and escaped, never linked:
 * Squint's own links are the only anchors.
 */

/** A client's comment or reply, as it reads in the email. Text is raw here. */
export interface NotifyItem {
  kind: "comment" | "reply";
  /** The comment's number as clients see it (a reply's: its comment's). */
  number: number;
  /** A comment's; null for none and on a reply. */
  priority: CommentPriority | null;
  /** "Page 2", "Desktop"; null when there's nothing to name. */
  place: string | null;
  name: string;
  body: string;
  /** A reply's comment's words. */
  parentBody: string | null;
  /** Opens the comment in the project, absolute. */
  href: string;
  /** The comment's screenshot (`crop-url.ts`), absolute; null without one. */
  cropUrl: string | null;
}

/** A guest's finished review, as the email reports it. */
export interface NotifySignOff {
  name: string;
  note: string | null;
  commentCount: number;
  openCount: number;
}

/** Everything one email says. */
export interface NotifyMessage {
  workspace: string;
  project: string;
  /** The project in Squint, absolute. */
  projectHref: string;
  /** Account → Notifications, absolute. */
  settingsHref: string;
  brand: EmailBrand;
  /** In the order they became visible. */
  items: readonly NotifyItem[];
  signOff: NotifySignOff | null;
}

export interface NotifyEmail {
  subject: string;
  text: string;
  html: string;
}

function summarize(message: NotifyMessage): EmailSummary {
  const { items, signOff } = message;
  const only = items.length === 1 ? items[0] : undefined;
  return {
    project: message.project,
    names: [...new Set(items.map((item) => cleanName(item.name)))],
    comments: items.filter((item) => item.kind === "comment").length,
    replies: items.filter((item) => item.kind === "reply").length,
    onlyBody: only ? only.body : null,
    signOff: signOff && { ...signOff, name: cleanName(signOff.name) },
  };
}

/** Where the button goes: a lone item's comment, else the project. */
function primaryLink(message: NotifyMessage): { href: string; label: string } {
  const lone = message.signOff === null && message.items.length === 1 ? message.items[0] : null;
  return lone
    ? { href: lone.href, label: COPY.openComment }
    : { href: message.projectHref, label: COPY.openProject };
}

/** An item's content for `commentItem`; `linked` false when the button opens it. */
function itemContent(item: NotifyItem, linked: boolean): CommentItemContent {
  const reply = item.kind === "reply";
  return {
    meta: reply ? replyMeta(item.number) : commentMeta(item.number, item.priority, item.place),
    quoted: reply && item.parentBody !== null ? cut(item.parentBody, PARENT_QUOTE_MAX) : null,
    name: cleanName(item.name),
    body: cut(item.body, BODY_MAX),
    link: linked ? { href: item.href, label: COPY.openCommentNumber(item.number) } : null,
    crop: item.cropUrl ? { src: item.cropUrl, alt: cropAlt(item.number) } : null,
  };
}

function itemText(content: CommentItemContent): string {
  return [
    content.meta,
    ...(content.quoted === null ? [] : [`> ${oneLine(content.quoted)}`]),
    content.name,
    content.body,
    ...(content.link ? [`${content.link.label}: ${content.link.href}`] : []),
  ].join("\n");
}

/** The items shown (at most `MAX_ITEMS`), and what the rest are ("And 2 more comments"), if any. */
function listed(message: NotifyMessage) {
  const linked = primaryLink(message).label !== COPY.openComment;
  const shown = message.items.slice(0, MAX_ITEMS).map((item) => itemContent(item, linked));
  const hidden = message.items.slice(MAX_ITEMS);
  const replies = hidden.filter((item) => item.kind === "reply").length;
  const more = hidden.length ? COPY.more(hidden.length - replies, replies) : null;
  return { shown, more };
}

function renderText(message: NotifyMessage, title: string): string {
  const { shown, more } = listed(message);
  const primary = primaryLink(message);
  const { signOff } = message;
  const items = [...shown.map(itemText), ...(more ? [`${more}: ${message.projectHref}`] : [])];
  const opening = signOff
    ? [
        signOffCounts(signOff.commentCount, signOff.openCount),
        ...(signOff.note
          ? [`${COPY.noteIntro(cleanName(signOff.name))}\n> ${oneLine(signOff.note)}`]
          : []),
        ...(items.length ? [COPY.alsoNew] : []),
      ]
    : [];
  return [
    title,
    ...opening,
    ...items,
    `${primary.label}: ${primary.href}`,
    ...(signOff ? [COPY.signOffNext] : []),
    `-- \n${COPY.footer(message.workspace)}\n${COPY.changeSettings}: ${message.settingsHref}`,
  ].join("\n\n");
}

function renderHtml(message: NotifyMessage, title: string, preview: string): string {
  const accent = emailAccent(message.brand.color);
  const { shown, more } = listed(message);
  const primary = primaryLink(message);
  const { signOff } = message;
  const items = [
    ...shown.map((content, index) => commentItem(content, accent, index > 0)),
    ...(more ? [textLink(message.projectHref, more, accent)] : []),
  ];
  const opening = signOff
    ? [
        paragraph(signOffCounts(signOff.commentCount, signOff.openCount)),
        ...(signOff.note
          ? [paragraph(COPY.noteIntro(cleanName(signOff.name))), quote(signOff.note, accent)]
          : []),
        ...(items.length ? [subheading(COPY.alsoNew)] : []),
      ]
    : [];
  // Outlook for Windows ignores max-width, so it gets a 560 px table instead.
  // The wrapper names the language and direction (there's no <html> to carry
  // them) and lets a long unbroken name or link break instead of overflowing
  // a phone's width; every piece inside inherits that.
  return `<!--[if mso]><table role="presentation" align="center" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<div lang="en" dir="ltr" style="max-width:560px;margin:0 auto;padding:24px;word-wrap:break-word;overflow-wrap:break-word;word-break:break-word">
${[
  preheader(preview),
  brandHeader(message.workspace, message.brand.iconUrl),
  headline(title),
  ...opening,
  ...items,
  button(primary.href, primary.label, accent),
  ...(signOff ? [paragraph(COPY.signOffNext)] : []),
  fallbackLink(primary.href, accent),
  footerNote(COPY.footer(message.workspace)),
  footerLinks([{ href: message.settingsHref, label: COPY.changeSettings }]),
].join("\n")}
</div>
<!--[if mso]></td></tr></table><![endif]-->`;
}

/** The email for `message`: its subject on one line, and text and HTML saying the same. */
export function renderNotifyEmail(message: NotifyMessage): NotifyEmail {
  const summary = summarize(message);
  const title = oneLine(subject(summary));
  return {
    subject: title,
    text: renderText(message, title),
    html: renderHtml(message, title, preheaderText(summary)),
  };
}
