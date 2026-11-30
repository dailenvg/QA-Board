/**
 * When the daily digest goes (D28, D49): 7:00 in New York, following
 * daylight saving. Vercel Cron runs in UTC, so the digest cron fires at both
 * 11:00 and 12:00 UTC (7:00 EDT and 7:00 EST). The firing at 7:00 New York
 * time finds people due; the other (6:00 in winter, 8:00 in summer) finds
 * nobody, as everyone was already claimed or isn't due yet.
 */

/** The digest's time zone (US Eastern). */
export const DIGEST_TIME_ZONE = "America/New_York";

/** The digest's hour, on the clock in `DIGEST_TIME_ZONE`. */
export const DIGEST_HOUR = 7;

const WALL_CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: DIGEST_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

/** The clock in `DIGEST_TIME_ZONE` at `instant`, as if it were UTC (epoch ms, whole seconds). */
function wallClock(instant: number): number {
  const parts = Object.fromEntries(
    WALL_CLOCK.formatToParts(instant).map((part) => [part.type, Number(part.value)]),
  ) as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** How far `DIGEST_TIME_ZONE` is from UTC at `instant`, in ms (−4 h in summer, −5 h in winter). */
const offsetAt = (instant: number) => wallClock(instant) - Math.floor(instant / 1000) * 1000;

/**
 * The most recent 7:00 New York time at or before `now`. A member is due a
 * digest when their last one's span (or their switch to it) ended before
 * this, less the digest's settle lag (`SETTLE` in `digest.ts`). 7:00 is
 * never skipped or repeated by a daylight saving change (those happen at
 * 2:00), so each day has exactly one.
 */
export function digestCutoff(now: Date): Date {
  const wall = new Date(wallClock(now.getTime()));
  const daysBack = wall.getUTCHours() < DIGEST_HOUR ? 1 : 0;
  const localSeven = Date.UTC(
    wall.getUTCFullYear(),
    wall.getUTCMonth(),
    wall.getUTCDate() - daysBack,
    DIGEST_HOUR,
  );
  // Its offset: a first guess from 7:00 UTC that day, then the offset at the instant guessed.
  const guess = localSeven - offsetAt(localSeven);
  return new Date(localSeven - offsetAt(guess));
}
