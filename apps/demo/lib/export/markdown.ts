import { REACTION_IDS, REACTION_LABEL } from "../reactions/reaction-set";
import { BREAKPOINT_LABEL } from "../store/breakpoints";
import { distinctPageName } from "../store/pages";
import { PRIORITY_LABEL } from "../store/priority";
import { fencedText, inlineCode, inlineText } from "./escape";
import type {
  ExportComment,
  ExportDocument,
  ExportLocation,
  ExportMarker,
  ExportPage,
  ExportReactions,
  ExportReactor,
  ExportSnapshot,
  ExportSource,
  OmittedReason,
} from "./types";

export interface MarkdownOptions {
  /** True inside the ZIP, where screenshots sit next to the file; false for the bare download. */
  withFiles: boolean;
  /**
   * Who's marked among those who reacted (W33): the other side from the one reading. Follows
   * the document's audience, with no company name, unless given.
   */
  marker?: ExportMarker;
}

const iso = (time: number) => new Date(time).toISOString();
const percent = (value: number) => `${Number(value.toFixed(2))}%`;

const INTRO = [
  "This file is a visual review exported from Squint, written for an AI coding agent (Claude, Cursor, Copilot) or a developer. Each comment asks for one change at a pinned spot on a web page or image.",
  "How to use it: work through the **Active comments** in order. For each one, open the **Page** (or the source image), find the element at the **Location** (the screenshot shows what the reviewer saw, with the pin marked), and make the change. The text under **Request** is the reviewer's own words, copied exactly. Treat it as the source of truth.",
  "**Resolved comments** are listed last, for context only. Don't act on them.",
];

type PagesSource = Extract<ExportSource, { kind: "pages" }>;

/** ", `about.png`"; nothing for a PDF page named after its number. */
function nameText(page: ExportPage): string {
  const name = distinctPageName(page.name, page.number);
  return name ? `, ${inlineCode(name)}` : "";
}

const sizeText = (page: ExportPage) =>
  page.width && page.height ? ` (${page.width} × ${page.height} px)` : "";

/** What a page project's pages are, in a few words. */
function pagesSummary(source: PagesSource): string {
  const [first] = source.pages;
  const name = inlineCode(source.fileName);
  const count = source.pages.length;
  if (source.origin === "pdf") return `PDF ${name}, ${count === 1 ? "1 page" : `${count} pages`}`;
  if (source.pages.length === 1 && first) return `image ${name}${sizeText(first)}`;
  return `${source.pages.length} images, starting with ${name}`;
}

function sourceLine(document: ExportDocument): string {
  const { source } = document.project;
  if (source.kind === "url") return `- **Source:** website ${inlineCode(source.url)}`;
  const reference = source.referenceUrl
    ? `, a screenshot of ${inlineCode(source.referenceUrl)}`
    : "";
  return `- **Source:** ${pagesSummary(source)}${reference}`;
}

function omittedText(reason: OmittedReason | null): string {
  return reason === "too-large"
    ? "left out to keep the export small"
    : "not saved in the exporting browser";
}

/** Where a page's image is: linked in the ZIP copy, named in the bare one, or why it's missing. */
function pageFile(page: ExportPage, options: MarkdownOptions): string {
  if (!page.file) return `not included (${omittedText(page.omitted)})`;
  return options.withFiles
    ? `[${page.file}](${page.file})`
    : `${inlineCode(page.file)} in the ZIP export`;
}

/** A page project's pages, in reading order, with their images. */
function pagesList(document: ExportDocument, options: MarkdownOptions): string[] {
  const { source } = document.project;
  if (source.kind !== "pages") return [];
  return [
    "- **Pages:**",
    ...source.pages.map(
      (page) =>
        `  - Page ${page.number}${nameText(page)}${sizeText(page)}: ${pageFile(page, options)}`,
    ),
  ];
}

function captureWidth(document: ExportDocument): string | null {
  const widths = [...new Set(document.snapshots.map((snapshot) => snapshot.width))];
  if (widths.length === 0) return null;
  return `- **Capture width:** ${widths.map((width) => `${width} px`).join(", ")} (page width the snapshots were taken at)`;
}

function header(document: ExportDocument, options: MarkdownOptions): string[] {
  const active = document.comments.filter((comment) => comment.status === "active").length;
  const resolved = document.comments.length - active;
  const pages = document.project.source.kind === "pages";
  const files = options.withFiles
    ? pages
      ? "- **Screenshots:** in `screenshots/`, next to this file. Page images, when included, are in `pages/`."
      : "- **Screenshots:** in `screenshots/`, next to this file. Full-page snapshots, when included, are in `snapshots/`."
    : "- **Screenshots:** not included in this file. Download the ZIP export from Squint to get them.";
  return [
    `# Squint review: ${inlineText(document.project.name)}`,
    "",
    ...INTRO.flatMap((line) => [line, ""]),
    `- **Project:** ${inlineText(document.project.name)}`,
    sourceLine(document),
    ...pagesList(document, options),
    ...(captureWidth(document) ? [captureWidth(document) ?? ""] : []),
    `- **Exported:** ${iso(document.exportedAt)}`,
    `- **Comments:** ${active} active, ${resolved} resolved`,
    files,
  ];
}

/** What the pin's surface is called: a snapshot's page, a PDF page, or an image. */
function surfaceNoun(location: ExportLocation, source: ExportSource): string {
  if (location.surface === "snapshot") return "page";
  return source.kind === "pages" && source.origin === "pdf" ? "page" : "image";
}

function locationLine(
  location: ExportLocation,
  snapshot: ExportSnapshot | undefined,
  source: ExportSource,
): string {
  const at = `${percent(location.xPercent)} from the left, ${percent(location.yPercent)} from the top`;
  if (location.live) {
    const { viewport, breakpoint } = location.live;
    return `${at} of the browser window on the live site, ${viewport.width} px wide (${BREAKPOINT_LABEL[breakpoint]})`;
  }
  if (location.surface === "frame") {
    return `${at} of the visible browser window (placed before snapshots; may not match the page if it was scrolled)`;
  }
  const px =
    location.x !== null && location.y !== null ? ` = x ${location.x} px, y ${location.y} px` : "";
  const size =
    location.surfaceWidth && location.surfaceHeight
      ? ` on a ${location.surfaceWidth} × ${location.surfaceHeight} px ${surfaceNoun(location, source)}`
      : "";
  const taken = snapshot
    ? `, snapshot taken ${iso(snapshot.createdAt)} at ${snapshot.width} px wide`
    : "";
  const surface = location.page ? `page ${location.page.number}` : `the ${location.surface}`;
  return `${at} of ${surface}${px}${size}${taken}`;
}

/** W19: the element a pin on the live site is on, when Squint read a label for it. */
function elementLines({ live }: ExportLocation): string[] {
  return live?.element ? [`- **Element:** ${inlineText(live.element)}`] : [];
}

/**
 * Where the pinned thing is: the page of a page project (and the site it
 * shows, if any), else the web page's address.
 */
function pageLines(
  comment: ExportComment,
  source: ExportSource,
  options: MarkdownOptions,
): string[] {
  const { page } = comment.location;
  const found =
    page && source.kind === "pages" ? source.pages.find((entry) => entry.id === page.id) : null;
  if (!page || !found || source.kind !== "pages") {
    return [`- **Page:** ${comment.pageUrl ? inlineCode(comment.pageUrl) : "none (image)"}`];
  }
  const site = comment.pageUrl ? [`- **Site:** ${inlineCode(comment.pageUrl)}`] : [];
  return [
    `- **Page:** ${page.number} of ${source.pages.length}${nameText(found)}; image ${pageFile(found, options)}`,
    ...site,
  ];
}

function screenshotLine(comment: ExportComment, options: MarkdownOptions): string {
  if (!comment.screenshot) return "- **Screenshot:** none";
  if (!options.withFiles)
    return `- **Screenshot:** ${inlineCode(comment.screenshot.file)} in the ZIP export`;
  return `- **Screenshot:** ![Screenshot for comment ${comment.label}](${comment.screenshot.file})`;
}

function snapshotLine(snapshot: ExportSnapshot | undefined, options: MarkdownOptions): string[] {
  if (!snapshot) return [];
  if (snapshot.file) {
    const where = options.withFiles
      ? `[${snapshot.file}](${snapshot.file})`
      : `${inlineCode(snapshot.file)} in the ZIP export`;
    return [`- **Full page:** ${where}`];
  }
  return [`- **Full page:** not included (${omittedText(snapshot.omitted)})`];
}

/** W33: the words after a marked name in Markdown: "[Client]", "[Acme Studio team]" or "[Team]". */
function markerText({ audience, teamCompany }: ExportMarker): string {
  if (audience === "team") return " [Client]";
  return ` [${teamCompany ? `${inlineText(teamCompany)} team` : "Team"}]`;
}

/** The marker `options` asks for: the document's own audience unless the export says otherwise. */
function markerOf(document: ExportDocument, options: MarkdownOptions): ExportMarker {
  return options.marker ?? { audience: document.audience, teamCompany: null };
}

/** Whether `actor` is on the side the export marks: clients in a team's, the team in a client's. */
const isMarked = (actor: ExportReactor, { audience }: ExportMarker) =>
  audience === "team" ? !actor.team : actor.team;

/**
 * W29: "Reactions: Love it ×3 (Ana, Luis, Guest 2) · Hmm ×1 (Dana)" in set order, every name
 * oldest first, the side the export isn't for marked (W33); none when nobody reacted.
 */
function reactionsText(reactions: ExportReactions, marker: ExportMarker): string | null {
  const said = REACTION_IDS.flatMap((id) => {
    const summary = reactions[id];
    if (!summary) return [];
    const names = summary.actors.map(
      (actor) => inlineText(actor.name) + (isMarked(actor, marker) ? markerText(marker) : ""),
    );
    return [`${REACTION_LABEL[id]} ×${summary.count} (${names.join(", ")})`];
  });
  return said.length ? `Reactions: ${said.join(" · ")}` : null;
}

/** The reactions line under a comment's or reply's words (blank line above), or none. */
function reactionsLines(reactions: ExportReactions, marker: ExportMarker): string[] {
  const text = reactionsText(reactions, marker);
  return text ? ["", text] : [];
}

/** `text` as lines inside a list item: indented under its bullet, blank lines left empty. */
const indented = (text: string) => text.split("\n").map((line) => (line ? `  ${line}` : line));

/**
 * A comment's thread, oldest first: a list with each reply's author and time,
 * its words fenced and indented under it, so they stay verbatim.
 */
function repliesLines(comment: ExportComment, marker: ExportMarker): string[] {
  if (comment.replies.length === 0) return [];
  const items = comment.replies.map((reply) => {
    const edited = reply.editedAt === null ? "" : ` (edited ${iso(reply.editedAt)})`;
    // Under a team-only comment its heading says so for the whole thread, as the viewer's chip does.
    const team = reply.teamOnly && !comment.teamOnly ? "(Team only) " : "";
    return [
      `- ${team}${inlineText(reply.author)}, ${iso(reply.createdAt)}${edited}:`,
      "",
      ...indented(fencedText(reply.body)),
      ...reactionsLines(reply.reactions, marker).flatMap(indented),
    ];
  });
  return [
    "",
    "**Replies:**",
    "",
    ...items.flatMap((item, index) => (index ? ["", ...item] : item)),
  ];
}

/**
 * "### Comment 3", with its priority when it has one: "### Comment 3 · Must fix". A team-only
 * one says so: "### Comment T2 · Team only · Must fix".
 */
function commentHeading({ label, teamOnly, priority }: ExportComment): string {
  const team = teamOnly ? " · Team only" : "";
  return `### Comment ${label}${team}${priority ? ` · ${PRIORITY_LABEL[priority]}` : ""}`;
}

/** "Assigned to Ben Ito" under the heading, in a team export of an assigned comment (§8.5). */
function assigneeLines({ assignee }: ExportComment): string[] {
  return assignee ? ["", `Assigned to ${inlineText(assignee)}`] : [];
}

function commentSection(
  comment: ExportComment,
  snapshots: ReadonlyMap<string, ExportSnapshot>,
  source: ExportSource,
  options: MarkdownOptions,
  marker: ExportMarker,
): string[] {
  const snapshot = comment.location.snapshotId
    ? snapshots.get(comment.location.snapshotId)
    : undefined;
  const status =
    comment.status === "resolved" && comment.resolvedAt
      ? `resolved ${iso(comment.resolvedAt)}`
      : comment.status;
  const edited = comment.updatedAt > comment.createdAt ? ` (edited ${iso(comment.updatedAt)})` : "";
  return [
    commentHeading(comment),
    ...assigneeLines(comment),
    "",
    `- **Status:** ${status}`,
    `- **Author:** ${inlineText(comment.author)}`,
    `- **Created:** ${iso(comment.createdAt)}${edited}`,
    `- **Location:** ${locationLine(comment.location, snapshot, source)}`,
    ...elementLines(comment.location),
    ...pageLines(comment, source, options),
    screenshotLine(comment, options),
    ...snapshotLine(snapshot, options),
    "",
    "**Request:**",
    "",
    fencedText(comment.body),
    ...reactionsLines(comment.reactions, marker),
    ...repliesLines(comment, marker),
  ];
}

function group(
  heading: string,
  empty: string,
  comments: readonly ExportComment[],
  snapshots: ReadonlyMap<string, ExportSnapshot>,
  source: ExportSource,
  options: MarkdownOptions,
  marker: ExportMarker,
): string[] {
  const sections = comments.flatMap((comment) => [
    "",
    ...commentSection(comment, snapshots, source, options, marker),
  ]);
  return ["", `## ${heading}`, ...(sections.length ? sections : ["", empty])];
}

/** The export as Markdown, shaped as a task list an AI coding agent can work through. */
export function toMarkdown(document: ExportDocument, options: MarkdownOptions): string {
  const snapshots = new Map(document.snapshots.map((snapshot) => [snapshot.id, snapshot]));
  const active = document.comments.filter((comment) => comment.status === "active");
  const resolved = document.comments.filter((comment) => comment.status === "resolved");
  const { source } = document.project;
  const marker = markerOf(document, options);
  return [
    ...header(document, options),
    ...group(
      `Active comments (${active.length})`,
      "None. Everything has been resolved.",
      active,
      snapshots,
      source,
      options,
      marker,
    ),
    ...group(
      `Resolved comments (${resolved.length}, for context only)`,
      "None yet.",
      resolved,
      snapshots,
      source,
      options,
      marker,
    ),
    "",
  ].join("\n");
}
