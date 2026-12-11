import type { ReactionId } from "@/lib/reactions/reaction-set";
import { shortProjectName, type ReactionSpeech } from "@/lib/squiggy/speech";

type ReactionsArrived = Extract<ReactionSpeech, { kind: "reactions-arrived" }>;

/** What was reacted to: its first line, cut and in curly quotes, or "a comment" with no words. */
function quoted(subject: string): string {
  const words = subject.trim();
  return words ? `“${shortProjectName(words)}”` : "a comment";
}

/** Each reaction's line (W28): for one person, then for `n` of them. */
const LINES: Record<ReactionId, (s: string, n: number) => [one: string, many: string]> = {
  love: (s, n) => [`Someone loves ${s}.`, `${n} people love ${s}.`],
  agree: (s, n) => [`Someone agrees with ${s}.`, `${n} people agree with ${s}.`],
  hmm: (s, n) => [`Someone's not sure about ${s}.`, `${n} people aren't sure about ${s}.`],
  wow: (s, n) => [`Someone's surprised by ${s}.`, `${n} people are surprised by ${s}.`],
  good: (s, n) => [`Someone thinks ${s} looks good.`, `${n} people think ${s} looks good.`],
  dislike: (s, n) => [`Someone dislikes ${s}.`, `${n} people dislike ${s}.`],
};

/**
 * Squiggy's line for others' new reactions (W28): "Someone loves “Make the hero bigger”." or
 * "3 people love …". Never names anyone (P8).
 */
export function reactionsArrivedLine({ reaction, count, subject }: ReactionsArrived): string {
  const [one, many] = LINES[reaction](quoted(subject), count);
  return count === 1 ? one : many;
}
