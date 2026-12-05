import { describe, expect, it } from "vitest";
import {
  dailyEmailCap,
  DEFAULT_DAILY_EMAIL_CAP,
  DEFAULT_TEAM_DAILY_EMAIL_CAP,
  notifyEnabled,
  notifySite,
  teamDailyEmailCap,
} from "./notify-enabled";

const EMAIL = { RESEND_API_KEY: "re_x", EMAIL_FROM: "Squint <hello@squint.test>" };

describe("notifyEnabled: production only, plus an explicit local opt-in", () => {
  it.each([
    ["production", { ...EMAIL, VERCEL_ENV: "production" }, true],
    ["a preview", { ...EMAIL, VERCEL_ENV: "preview" }, false],
    ["development", { ...EMAIL, VERCEL_ENV: "development" }, false],
    ["local without the opt-in", EMAIL, false],
    ["local with NOTIFY_LOCAL_SEND=1", { ...EMAIL, NOTIFY_LOCAL_SEND: "1" }, true],
    [
      "a preview with the local opt-in",
      { ...EMAIL, VERCEL_ENV: "preview", NOTIFY_LOCAL_SEND: "1" },
      false,
    ],
    ["local with NOTIFY_LOCAL_SEND=true", { ...EMAIL, NOTIFY_LOCAL_SEND: "true" }, false],
    [
      "vercel dev (development) with the local opt-in",
      { ...EMAIL, VERCEL_ENV: "development", NOTIFY_LOCAL_SEND: "1" },
      false,
    ],
  ])("%s → %s", (_where, env, expected) => {
    expect(notifyEnabled(env)).toBe(expected);
  });

  it("runs in production with the switch unset, empty, on or anything else", () => {
    const production = { ...EMAIL, VERCEL_ENV: "production" };
    expect(notifyEnabled(production)).toBe(true);
    for (const value of ["", " ", "on", "true", "1", "yes", "offline", "nope"]) {
      expect(notifyEnabled({ ...production, NOTIFY_EMAILS: value })).toBe(true);
    }
  });

  it("NOTIFY_EMAILS off, false, 0 or no is an emergency off switch, in any case, even in production", () => {
    const production = { ...EMAIL, VERCEL_ENV: "production" };
    for (const value of ["off", "OFF", " Off ", "false", "FALSE", "0", " 0 ", "no", "No"]) {
      expect(notifyEnabled({ ...production, NOTIFY_EMAILS: value })).toBe(false);
    }
    expect(notifyEnabled({ ...EMAIL, NOTIFY_LOCAL_SEND: "1", NOTIFY_EMAILS: "off" })).toBe(false);
  });

  it("stays off without Resend set up", () => {
    const env = { VERCEL_ENV: "production" };
    expect(notifyEnabled(env)).toBe(false);
    expect(notifyEnabled({ ...env, RESEND_API_KEY: "re_x" })).toBe(false);
    expect(notifyEnabled({ ...env, EMAIL_FROM: "a@b.test", RESEND_API_KEY: " " })).toBe(false);
  });
});

describe("notifySite: whether this copy of Squint ever sends", () => {
  it("is production, or a local copy with NOTIFY_LOCAL_SEND=1, whatever Resend or the switch say", () => {
    expect(notifySite({ VERCEL_ENV: "production" })).toBe(true);
    expect(notifySite({ NOTIFY_LOCAL_SEND: "1" })).toBe(true);
    expect(notifySite({ VERCEL_ENV: "preview" })).toBe(false);
    expect(notifySite({ VERCEL_ENV: "preview", NOTIFY_LOCAL_SEND: "1" })).toBe(false);
    expect(notifySite({})).toBe(false);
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

describe("teamDailyEmailCap", () => {
  it("reads its own variable, a whole number of at least 1, else the default of 20", () => {
    expect(DEFAULT_TEAM_DAILY_EMAIL_CAP).toBe(20);
    expect(teamDailyEmailCap({})).toBe(20);
    expect(teamDailyEmailCap({ NOTIFY_DAILY_EMAIL_CAP: "500" })).toBe(20);
    expect(teamDailyEmailCap({ NOTIFY_TEAM_DAILY_EMAIL_CAP: " 5 " })).toBe(5);
    for (const value of ["0", "-3", "2.5", "lots", ""]) {
      expect(teamDailyEmailCap({ NOTIFY_TEAM_DAILY_EMAIL_CAP: value })).toBe(20);
    }
  });
});
