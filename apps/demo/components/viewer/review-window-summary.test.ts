import { describe, expect, it } from "vitest";
import {
  closesExtensionNote,
  extendedStatus,
  pauseSummary,
  replaceExtensionNote,
  reviewWindowSummary,
} from "./review-window-summary";

const HOUR = 3_600_000;
const NOW = new Date(2026, 10, 12, 9, 0).getTime();
const OPEN = { extended: false, paused: false };

describe("a review window's summary", () => {
  it("says when it closes, in local time, and how long is left", () => {
    expect(reviewWindowSummary({ ...OPEN, endsAt: NOW + 54 * HOUR + 30 * 60_000 }, NOW)).toBe(
      "Open until Sat, Nov 14 · 3:30 PM. Clients can comment for 2 days, 6 hours and 30 minutes more.",
    );
  });

  it("counts the minutes left to the minute shown, so the time and the minutes left agree", () => {
    const end = NOW + 6 * HOUR + 30 * 60_000 + 45_000;
    expect(reviewWindowSummary({ ...OPEN, endsAt: end }, NOW + 10_000)).toBe(
      "Open until Thu, Nov 12 · 3:30 PM. Clients can comment for 6 hours and 30 minutes more.",
    );
  });

  it("says there's no limit, or that Extend reopens a closed one", () => {
    expect(reviewWindowSummary({ ...OPEN, endsAt: null }, NOW)).toMatch(/^No time limit\./);
    expect(reviewWindowSummary({ ...OPEN, endsAt: NOW - 1 }, NOW)).toBe(
      "Review window closed. Clients can still read comments but can't add new ones. Extend it to reopen, or choose No limit.",
    );
  });

  it("says Extended until once an Extend moved the end", () => {
    const end = NOW + 54 * HOUR + 30 * 60_000;
    expect(reviewWindowSummary({ endsAt: end, extended: true, paused: false }, NOW)).toBe(
      "Extended until Sat, Nov 14 · 3:30 PM. Clients can comment for 2 days, 6 hours and 30 minutes more.",
    );
  });

  it("keeps only the date while paused, and says comments stay paused", () => {
    const end = NOW + 54 * HOUR + 30 * 60_000;
    expect(reviewWindowSummary({ endsAt: end, extended: false, paused: true }, NOW)).toBe(
      "Open until Sat, Nov 14 · 3:30 PM. Comments stay paused until you resume them.",
    );
    expect(reviewWindowSummary({ endsAt: end, extended: true, paused: true }, NOW)).toBe(
      "Extended until Sat, Nov 14 · 3:30 PM. Comments stay paused until you resume them.",
    );
    expect(reviewWindowSummary({ endsAt: NOW - 1, extended: false, paused: true }, NOW)).toBe(
      "Review window closed. Comments stay paused until you resume them.",
    );
    expect(reviewWindowSummary({ endsAt: null, extended: false, paused: true }, NOW)).toBe(
      "No time limit. Comments stay paused until you resume them.",
    );
  });

  it("says who finished first, then only the date, paused or not (W12)", () => {
    const end = NOW + 54 * HOUR + 30 * 60_000;
    const finished = { endsAt: end, extended: true, paused: true, finishedBy: "Ana" };
    expect(reviewWindowSummary(finished, NOW)).toBe(
      "Finished by Ana. It stays finished until you reopen it. Extended until Sat, Nov 14 · 3:30 PM.",
    );
    expect(reviewWindowSummary({ ...finished, endsAt: NOW - 1, paused: false }, NOW)).toBe(
      "Finished by Ana. It stays finished until you reopen it. Review window closed.",
    );
  });
});

describe("the review controls' words", () => {
  const end = NOW + 54 * HOUR + 30 * 60_000;

  it("says where an Extend moved the end, and that a pause holds", () => {
    expect(extendedStatus(end, false)).toBe("Extended until Sat, Nov 14 · 3:30 PM.");
    expect(extendedStatus(end, true)).toBe(
      "Extended until Sat, Nov 14 · 3:30 PM. Comments are still paused.",
    );
    expect(extendedStatus(end, true, true)).toBe(
      "Extended until Sat, Nov 14 · 3:30 PM. The review stays finished until you reopen it.",
    );
  });

  it("warns before a window replaces an extension", () => {
    expect(replaceExtensionNote("3 days", end)).toBe(
      "Choosing 3 days replaces the extension until Sat, Nov 14 · 3:30 PM, which you can't restore.",
    );
    expect(closesExtensionNote(end)).toBe(
      "It also replaces the extension until Sat, Nov 14 · 3:30 PM, which you can't restore.",
    );
  });

  it("says whether clients can comment, and since when they can't", () => {
    expect(pauseSummary(undefined)).toBe("Clients can comment and reply.");
    expect(pauseSummary(end)).toBe(
      "Paused since Sat, Nov 14 · 3:30 PM. Clients can read but can't comment or reply.",
    );
    expect(pauseSummary(undefined, true)).toBe(
      "The review is finished, so there's nothing to pause. Reopen it first.",
    );
    expect(pauseSummary(end, true)).toBe("Paused. Reopening the review resumes comments.");
  });
});
