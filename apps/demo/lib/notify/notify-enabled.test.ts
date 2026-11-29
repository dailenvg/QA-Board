import { describe, expect, it } from "vitest";
import { dailyEmailCap, DEFAULT_DAILY_EMAIL_CAP, notifyEnabled } from "./notify-enabled";

const EMAIL = { RESEND_API_KEY: "re_x", EMAIL_FROM: "Squint <hello@squint.test>" };
const ON = { ...EMAIL, NOTIFY_EMAILS: "on" };

describe("notifyEnabled: production only, plus an explicit local opt-in", () => {
  it.each([
    ["production", { ...ON, VERCEL_ENV: "production" }, true],
    ["a preview", { ...ON, VERCEL_ENV: "preview" }, false],
    ["development", { ...ON, VERCEL_ENV: "development" }, false],
    ["local without the opt-in", ON, false],
    ["local with NOTIFY_LOCAL_SEND=1", { ...ON, NOTIFY_LOCAL_SEND: "1" }, true],
    [
      "a preview with the local opt-in",
      { ...ON, VERCEL_ENV: "preview", NOTIFY_LOCAL_SEND: "1" },
      false,
    ],
    ["local with NOTIFY_LOCAL_SEND=true", { ...ON, NOTIFY_LOCAL_SEND: "true" }, false],
    [
      "vercel dev (development) with the local opt-in",
      { ...ON, VERCEL_ENV: "development", NOTIFY_LOCAL_SEND: "1" },
      false,
    ],
  ])("%s → %s", (_where, env, expected) => {
    expect(notifyEnabled(env)).toBe(expected);
  });

  it("stays off without the flag set to exactly on, even in production", () => {
    const production = { ...EMAIL, VERCEL_ENV: "production" };
    expect(notifyEnabled(production)).toBe(false);
    expect(notifyEnabled({ ...production, NOTIFY_EMAILS: "1" })).toBe(false);
    expect(notifyEnabled({ ...production, NOTIFY_EMAILS: "ON" })).toBe(false);
  });

  it("stays off without Resend set up", () => {
    const env = { NOTIFY_EMAILS: "on", VERCEL_ENV: "production" };
    expect(notifyEnabled(env)).toBe(false);
    expect(notifyEnabled({ ...env, RESEND_API_KEY: "re_x" })).toBe(false);
    expect(notifyEnabled({ ...env, EMAIL_FROM: "a@b.test", RESEND_API_KEY: " " })).toBe(false);
  });
});

describe("dailyEmailCap", () => {
  it("reads a whole number of at least 1, else the default of 40", () => {
    expect(DEFAULT_DAILY_EMAIL_CAP).toBe(40);
    expect(dailyEmailCap({})).toBe(40);
    expect(dailyEmailCap({ NOTIFY_DAILY_EMAIL_CAP: "500" })).toBe(500);
    for (const value of ["0", "-3", "2.5", "lots", ""]) {
      expect(dailyEmailCap({ NOTIFY_DAILY_EMAIL_CAP: value })).toBe(40);
    }
  });
});
