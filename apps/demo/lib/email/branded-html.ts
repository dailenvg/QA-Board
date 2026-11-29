import { contrast } from "../color";
import { escapeHtml } from "./resend";

/**
 * The pieces of a workspace's branded email (a review invitation, an invite
 * to join): the company's icon and name on top, paragraphs in one body type,
 * and one button in the company's color. Every value is escaped here.
 */

/** How the email shows the company. */
export interface EmailBrand {
  /** The company's icon (logo or default mark), absolute; null: the name alone. */
  iconUrl: string | null;
  /** `#rrggbb`, for the button and the link; null keeps Squint's blue. */
  color: string | null;
}

export const NO_BRAND: EmailBrand = { iconUrl: null, color: null };

const INK = "#18181b";
const MUTED = "#62626b";
const BRAND = "#0c54cc";
const FONT = "Helvetica, Arial, sans-serif";
/** WCAG AA for the button's white label, and for the link on white. */
const MIN_TEXT_CONTRAST = 4.5;

/** The company's color for the button and link when white text reads on it, else Squint's blue. */
export function emailAccent(color: string | null): string {
  return color && contrast(color, "#ffffff") >= MIN_TEXT_CONTRAST ? color : BRAND;
}

/** A subject can't break its header: line breaks and control characters become spaces. */
export function oneLine(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The company's icon beside its name: a table, which every inbox lays out. */
export function brandHeader(company: string, iconUrl: string | null): string {
  const icon = iconUrl
    ? `<td style="padding:0 12px 0 0;vertical-align:middle"><img src="${escapeHtml(iconUrl)}" width="40" height="40" alt="" style="display:block;width:40px;height:40px;border:0;border-radius:10px"></td>`
    : "";
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px"><tr>${icon}<td style="vertical-align:middle;font:700 16px/1.3 ${FONT};color:${INK}">${escapeHtml(company)}</td></tr></table>`;
}

/** A paragraph in the email's body type. */
export const paragraph = (text: string, color = INK) =>
  `<p style="margin:0 0 16px;font:15px/1.5 ${FONT};color:${color}">${escapeHtml(text)}</p>`;

/** The email's heading. */
export const headline = (text: string) =>
  `<h1 style="margin:0 0 24px;font:700 22px/1.3 ${FONT};color:${INK}">${escapeHtml(text)}</h1>`;

/** The one button, to `href`, in `accent`. */
export const button = (href: string, label: string, accent: string) =>
  `<p style="margin:0 0 24px"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:${accent};color:#ffffff;font:600 15px/1.2 ${FONT};text-decoration:none">${escapeHtml(label)}</a></p>`;

/** The link written out, for an inbox that doesn't show the button. */
export const fallbackLink = (href: string, accent: string) =>
  `<p style="margin:24px 0 0;font:13px/1.4 ${FONT};color:${MUTED}">If the button doesn't work, paste this link into your browser: <a href="${escapeHtml(href)}" style="color:${accent}">${escapeHtml(href)}</a></p>`;

/** Why it came, at the bottom. */
export const footerNote = (text: string) =>
  `<p style="margin:16px 0 0;font:13px/1.4 ${FONT};color:${MUTED}">${escapeHtml(text)}</p>`;

/** A thin rule between two parts, such as two comments. */
const RULE = "#e4e4e7";

/** Text with its line breaks kept, escaped. */
const multiline = (text: string) => escapeHtml(text).replaceAll("\n", "<br>");

/**
 * Invisible characters after the preview line. Enough of them (about 100
 * characters of blank) that a wide preview, like Gmail's on a desktop, runs
 * out before it reaches the email's first words.
 */
const PREHEADER_FILL = "&#847;&zwnj;&nbsp;".repeat(100);

/**
 * The inbox's preview line, hidden from the email itself (`display:none` for
 * most inboxes, `mso-hide` for Outlook, the rest as a fallback), padded with
 * `PREHEADER_FILL` so an inbox doesn't fill the rest of the preview with the
 * email's first words.
 */
export const preheader = (text: string) =>
  `<div style="display:none;visibility:hidden;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#ffffff">${escapeHtml(text)}${PREHEADER_FILL}</div>`;

/** A smaller heading inside the email, such as above a list. */
export const subheading = (text: string) =>
  `<h2 style="margin:24px 0 16px;font:700 17px/1.3 ${FONT};color:${INK}">${escapeHtml(text)}</h2>`;

/**
 * Someone's own words, set off by a bar in `accent`. `dir="auto"` so a client
 * writing in Arabic or Hebrew reads right to left.
 */
export const quote = (text: string, accent: string) =>
  `<blockquote dir="auto" style="margin:0 0 16px;padding:12px 16px;border-left:4px solid ${accent};font:15px/1.5 ${FONT};color:${INK}">${multiline(text)}</blockquote>`;

/** A link's style: accent, semibold, 20 px line + 12 px above and below = a 44 px target for a thumb. */
const thumbLink = (accent: string) =>
  `display:inline-block;padding:12px 0;color:${accent};font:600 15px/20px ${FONT};text-decoration:none`;

/** A link on its own line, in `accent`, tall enough for a thumb. */
export const textLink = (href: string, label: string, accent: string) =>
  `<p style="margin:0 0 24px;font:15px/20px ${FONT}"><a href="${escapeHtml(href)}" style="${thumbLink(accent)}">${escapeHtml(label)}</a></p>`;

/**
 * A section's title as a link, such as a project in a daily digest: 17 px
 * bold in `accent` and underlined, so it reads as a link and not a colored
 * heading. 48 px tall for a thumb (a 24 px line, which keeps a long name
 * that wraps readable, + 12 px above and below). After the first
 * (`divided`), a thin rule sets the section off from the one above, as
 * `commentItem` does: 12 px of cell padding + the link's 12 px puts the
 * title 24 px under the rule. The rule and spacing sit on a table cell,
 * since Outlook drops margins on tables; `table-layout:fixed` lets a long
 * unbroken name wrap instead of widening the table.
 */
export const linkHeading = (href: string, text: string, accent: string, divided: boolean) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed"><tr><td style="${divided ? `border-top:1px solid ${RULE};padding:12px 0 0` : "padding:0"}"><h2 dir="auto" style="margin:0;font:700 17px/24px ${FONT};color:${INK}"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 0;color:${accent};text-decoration:underline">${escapeHtml(text)}</a></h2></td></tr></table>`;

/**
 * A short muted line under a heading, such as a project's counts. 24 px
 * after it, as after each `commentItem`, so what follows (the first item,
 * or the next section's rule) keeps the list's rhythm.
 */
export const metaLine = (text: string) =>
  `<p style="margin:0 0 24px;font:13px/1.4 ${FONT};color:${MUTED}">${escapeHtml(text)}</p>`;

/** The footer's links, muted and underlined, on one line, each 44 px tall (20 px line + 12 px above and below). */
export const footerLinks = (links: ReadonlyArray<{ href: string; label: string }>) =>
  `<p style="margin:0;font:13px/20px ${FONT};color:${MUTED}">${links
    .map(
      ({ href, label }) =>
        `<a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 0;color:${MUTED};text-decoration:underline">${escapeHtml(label)}</a>`,
    )
    .join(" · ")}</p>`;

/** One comment or reply in a list of them, as `commentItem` shows it. */
export interface CommentItemContent {
  /** "Comment 3 · Must fix · Desktop", or "Reply to comment 3". */
  meta: string;
  /** Under the meta line, a reply's comment: its first words. */
  quoted: string | null;
  name: string;
  body: string;
  /** Its own link, with its label; null when the email's button opens it. */
  link: { href: string; label: string } | null;
  /** The screenshot at the comment, 128 px wide on the left; null runs the text full width. */
  crop: { src: string; alt: string } | null;
}

/** The crop's column: the 128 px screenshot and a 16 px gap after it. */
const CROP_COLUMN = 144;
/**
 * The words' column beside a crop, at most. The crop and the words (552) fit
 * the email's 560 px with room to spare; anything narrower, like a phone,
 * puts the words under the crop at full width.
 */
const TEXT_COLUMN_MAX = 408;

/**
 * A comment as a list item: its screenshot on the left (when it has one),
 * then the meta line, the name, the words and its link. After the first
 * (`divided`), a thin rule sets it off from the one above.
 *
 * With a crop, the two columns are inline blocks, so they sit side by side
 * where there's room and stack (crop on top) on a phone, with no media query.
 * Outlook for Windows ignores inline blocks, so it gets a two-cell table in
 * conditional comments instead. Spacing is padding on the cell, not margins,
 * since Outlook drops margins on tables.
 */
export function commentItem(item: CommentItemContent, accent: string, divided: boolean): string {
  const spacing = divided ? `border-top:1px solid ${RULE};padding:24px 0` : "padding:0 0 24px";
  const link = item.link
    ? `<a href="${escapeHtml(item.link.href)}" style="${thumbLink(accent)}">${escapeHtml(item.link.label)}</a>`
    : "";
  const words = `<p style="margin:0 0 8px;font:13px/1.4 ${FONT};color:${MUTED}">${escapeHtml(item.meta)}</p>
${item.quoted === null ? "" : quote(item.quoted, accent)}<p dir="auto" style="margin:0 0 4px;font:700 15px/1.4 ${FONT};color:${INK}">${escapeHtml(item.name)}</p>
<p dir="auto" style="margin:0;font:15px/1.5 ${FONT};color:${INK}">${multiline(item.body)}</p>
${link}`;
  const table = (cellStyle: string, content: string) =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed"><tr><td style="${spacing};vertical-align:top${cellStyle}">${content}</td></tr></table>`;
  if (!item.crop) return table("", `\n${words}`);
  const image = `<img src="${escapeHtml(item.crop.src)}" width="128" alt="${escapeHtml(item.crop.alt)}" style="display:block;width:128px;height:auto;border:1px solid ${RULE};border-radius:8px;font:13px/1.4 ${FONT};color:${MUTED}">`;
  return table(
    ";font-size:0",
    `<!--[if mso]><table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%"><tr><td width="${CROP_COLUMN}" valign="top"><![endif]-->` +
      `<div style="display:inline-block;width:${CROP_COLUMN}px;vertical-align:top;padding:0 0 16px">${image}</div>` +
      `<!--[if mso]></td><td valign="top"><![endif]-->` +
      `<div style="display:inline-block;width:100%;max-width:${TEXT_COLUMN_MAX}px;vertical-align:top;font:15px/1.5 ${FONT};color:${INK}">\n${words}</div>` +
      `<!--[if mso]></td></tr></table><![endif]-->`,
  );
}
