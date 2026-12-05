import { oneLine } from "../email/branded-html";
import { cleanClientName } from "../share/client-name";
import { PRIORITY_LABEL } from "../store/priority";
import type { CommentPriority } from "../store/types";
import { cut, NAME_MAX, PREHEADER_QUOTE_MAX } from "./email-copy";

/**
 * The words of mention and assignment emails (plan §8.6), in one place for
 * Writer. Members' names and words arrive here raw: names are cleaned
 * (`memberName`), words cut (`cut`); escaping is the template's
 * (`branded-html.ts`). Shared pieces (the buttons, the footer links, "Open
 * comment {n}") are client activity emails' `COPY`.
 */

/** Most items one team email lists, across its projects; the rest are "And {k} more in {Project}". */
export const TEAM_MAX_ITEMS = 5;

const curly = (text: string) => `“${text}”`;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * A member's name for a subject, a preview or the email, cleaned as a
 * client's name is (`cleanClientName`: no line breaks, control or bidi
 * characters) and capped at `NAME_MAX`; `fallback` (their address) when
 * nothing is left.
 */
export function memberName(name: string, fallback: string): string {
  const cleaned = Array.from(cleanClientName(name)).slice(0, NAME_MAX).join("").trim();
  return cleaned || fallback;
}

/** What one team email is about: who and how many, for its subject and preview. */
export interface TeamSummary {
  /** Each project's name, in the order the email lists them. */
  projects: readonly string[];
  mentions: number;
  assignments: number;
  /** Actors in the order of each one's first item, cleaned. */
  actors: readonly string[];
  /** The lone item's words, when there's exactly one. */
  onlyBody: string | null;
}

/** "2 mentions and 1 assignment", zero parts left out. */
function counts(mentions: number, assignments: number): string {
  return [
    mentions ? plural(mentions, "mention", "mentions") : null,
    assignments ? plural(assignments, "assignment", "assignments") : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" and ");
}

export function teamSubject({ projects, mentions, assignments, actors }: TeamSummary): string {
  const [project = "", ...others] = projects;
  if (mentions + assignments === 1) {
    const actor = actors[0] ?? "";
    return mentions === 1
      ? `${actor} mentioned you in ${project}`
      : `${actor} assigned you a comment in ${project}`;
  }
  const where = others.length ? `${projects.length} projects` : project;
  return `${counts(mentions, assignments)} in ${where}`;
}

/** "From Ana.", "From Ana and Ben.", "From Ana, Ben and 2 others." */
function fromNames(names: readonly string[]): string {
  const [first = "", second] = names;
  if (second === undefined) return `From ${first}.`;
  if (names.length === 2) return `From ${first} and ${second}.`;
  return `From ${first}, ${second} and ${plural(names.length - 2, "other", "others")}.`;
}

/** The inbox's preview line (`preheader`): the lone item's words, else who it's from. */
export function teamPreheader({ onlyBody, actors }: TeamSummary): string {
  if (onlyBody !== null) return curly(cut(oneLine(onlyBody), PREHEADER_QUOTE_MAX));
  return fromNames(actors);
}

/**
 * The meta line above an item, by the number the team sees: "Comment 4 ·
 * Must fix"; a team-only one "Comment T2 · Team only · Must fix", as the
 * Markdown export marks it.
 */
export function teamCommentMeta(
  label: string,
  teamOnly: boolean,
  priority: CommentPriority | null,
): string {
  return [
    `Comment ${label}`,
    teamOnly ? "Team only" : null,
    priority ? PRIORITY_LABEL[priority] : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

export const TEAM_COPY = {
  mentioned: (actor: string) => `${actor} mentioned you`,
  assigned: (actor: string) => `${actor} assigned it to you`,
  /** A project's items that didn't fit under `TEAM_MAX_ITEMS`. */
  more: (count: number, project: string) => `And ${count} more in ${project}`,
  footer: (workspace: string) =>
    `You got this email because you get mention and assignment emails for ${workspace} as they come.`,
} as const;
