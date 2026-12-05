/**
 * What a frozen send is (061, 064): a project's batch of client activity, a
 * member's daily digest of it, or a member's email about their mentions and
 * assignments (`team`). Client emails (`batch`, `digest`) and team emails
 * each have their own daily cap (D33), so neither ever holds the other back.
 */
export type NotifyKind = "batch" | "digest" | "team";

/** The sends counted against `NOTIFY_DAILY_EMAIL_CAP`. */
export const CLIENT_KINDS: readonly NotifyKind[] = ["batch", "digest"];

/** The sends counted against `NOTIFY_TEAM_DAILY_EMAIL_CAP`. */
export const TEAM_KINDS: readonly NotifyKind[] = ["team"];

/** The kinds that share a cap with `kind`. */
export const capKinds = (kind: NotifyKind): readonly NotifyKind[] =>
  kind === "team" ? TEAM_KINDS : CLIENT_KINDS;

/** The cap a send of `kind` counts against. */
export const capFor = (kind: NotifyKind, caps: { cap: number; teamCap: number }): number =>
  kind === "team" ? caps.teamCap : caps.cap;
