import { describe, expect, it } from "vitest";
import { digestCutoff } from "./digest-cutoff";

/** The cutoff for `now`, both as ISO strings in UTC. */
const cutoff = (now: string) => digestCutoff(new Date(now)).toISOString();

describe("digestCutoff: the most recent 7:00 New York time", () => {
  it("in summer (EDT, UTC−4) is 11:00 UTC", () => {
    expect(cutoff("2026-07-15T15:30:00Z")).toBe("2026-07-15T11:00:00.000Z");
    // 06:00 New York, the 11:00 firing's twin an hour early: still yesterday's.
    expect(cutoff("2026-07-15T10:00:00Z")).toBe("2026-07-14T11:00:00.000Z");
    // The 12:00 UTC firing is 08:00 New York: today's, the same as 11:00's.
    expect(cutoff("2026-07-15T12:00:00Z")).toBe("2026-07-15T11:00:00.000Z");
  });

  it("in winter (EST, UTC−5) is 12:00 UTC", () => {
    expect(cutoff("2026-01-15T18:00:00Z")).toBe("2026-01-15T12:00:00.000Z");
    // The 11:00 UTC firing is 06:00 New York: still yesterday's, so nobody is due again.
    expect(cutoff("2026-01-15T11:00:00Z")).toBe("2026-01-14T12:00:00.000Z");
    expect(cutoff("2026-01-15T12:00:00Z")).toBe("2026-01-15T12:00:00.000Z");
  });

  it("goes over at 07:00 New York, not a second before", () => {
    expect(cutoff("2026-07-15T10:59:59Z")).toBe("2026-07-14T11:00:00.000Z");
    expect(cutoff("2026-07-15T11:00:00Z")).toBe("2026-07-15T11:00:00.000Z");
    expect(cutoff("2026-01-15T11:59:00Z")).toBe("2026-01-14T12:00:00.000Z");
    expect(cutoff("2026-01-15T12:00:00Z")).toBe("2026-01-15T12:00:00.000Z");
  });

  it("on the day clocks go forward (March 8, 2026) is 7:00 EDT, after a 23-hour day", () => {
    // 02:00 EST became 03:00 EDT at 07:00 UTC.
    expect(cutoff("2026-03-08T06:59:59Z")).toBe("2026-03-07T12:00:00.000Z");
    expect(cutoff("2026-03-08T07:30:00Z")).toBe("2026-03-07T12:00:00.000Z");
    expect(cutoff("2026-03-08T10:59:59Z")).toBe("2026-03-07T12:00:00.000Z");
    expect(cutoff("2026-03-08T11:00:00Z")).toBe("2026-03-08T11:00:00.000Z");
    expect(cutoff("2026-03-08T12:00:00Z")).toBe("2026-03-08T11:00:00.000Z");
  });

  it("on the day clocks go back (November 1, 2026) is 7:00 EST, after a 25-hour day", () => {
    // 02:00 EDT became 01:00 EST at 06:00 UTC; 01:00-02:00 New York happens twice.
    expect(cutoff("2026-11-01T05:30:00Z")).toBe("2026-10-31T11:00:00.000Z");
    expect(cutoff("2026-11-01T06:30:00Z")).toBe("2026-10-31T11:00:00.000Z");
    expect(cutoff("2026-11-01T11:00:00Z")).toBe("2026-10-31T11:00:00.000Z");
    expect(cutoff("2026-11-01T11:59:59Z")).toBe("2026-10-31T11:00:00.000Z");
    expect(cutoff("2026-11-01T12:00:00Z")).toBe("2026-11-01T12:00:00.000Z");
  });

  it("the day after each change keeps the new offset", () => {
    expect(cutoff("2026-03-09T11:00:00Z")).toBe("2026-03-09T11:00:00.000Z");
    expect(cutoff("2026-11-02T11:00:00Z")).toBe("2026-11-01T12:00:00.000Z");
    expect(cutoff("2026-11-02T12:00:00Z")).toBe("2026-11-02T12:00:00.000Z");
  });

  it("crosses months and years", () => {
    expect(cutoff("2026-03-01T05:00:00Z")).toBe("2026-02-28T12:00:00.000Z");
    expect(cutoff("2027-01-01T03:00:00Z")).toBe("2026-12-31T12:00:00.000Z");
  });

  it("is never after now, and never more than a day before it", () => {
    for (let hour = 0; hour < 24 * 400; hour += 7) {
      const now = Date.UTC(2026, 0, 1) + hour * 60 * 60 * 1000 + 1234;
      const gap = now - digestCutoff(new Date(now)).getTime();
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(25 * 60 * 60 * 1000);
    }
  });
});
