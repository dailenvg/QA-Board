import { describe, expect, it } from "vitest";
import { SERVICE_IDS, serviceStatuses } from "./services";

/** Every variable the summary reads, set to a value no answer may carry. */
const FULL = {
  DATABASE_URL: "postgres://user:hunter2@db.example/squint",
  BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_secret",
  RESEND_API_KEY: "re_secret",
  EMAIL_FROM: "Squint <hello@squint.example>",
  AUTH_SECRET: "auth-secret-value",
  PROJECT_AUTH_KEY: Buffer.alloc(32, 7).toString("base64"),
  SQUINT_LIVE_DOMAIN: "squint-live.example",
  CRON_SECRET: "cron-secret-value",
  AUTH_URL: "https://squint.example",
  SQUINT_CAPTURE_URL: "https://capture.example",
  GITHUB_TOKEN: "ghp_secret",
  GITHUB_REPO: "owner/repo",
  PINPOINT_REVIEW_TOKEN: "review-token-value",
};

const configured = (env: Record<string, string | undefined>) =>
  Object.fromEntries(serviceStatuses(env).map(({ id, configured: on }) => [id, on]));

describe("serviceStatuses", () => {
  it("says each service is configured, and nothing more about it", () => {
    const statuses = serviceStatuses(FULL);
    expect(statuses.map((status) => status.id)).toEqual(SERVICE_IDS);
    expect(statuses.every((status) => status.configured)).toBe(true);
    for (const status of statuses) {
      expect(Object.keys(status).sort()).toEqual(["configured", "id", "optional", "wrongFormat"]);
      expect(status.wrongFormat).toBe(false);
    }
    const said = JSON.stringify(statuses);
    for (const value of Object.values(FULL)) {
      expect(said).not.toContain(value);
      expect(said).not.toContain(value.slice(0, 8));
    }
  });

  it("says not configured when a variable is missing, empty or blank", () => {
    for (const value of [undefined, "", "   "]) {
      expect(
        Object.values(
          configured({ ...Object.fromEntries(Object.keys(FULL).map((key) => [key, value])) }),
        ),
      ).toEqual(SERVICE_IDS.map(() => false));
    }
  });

  it("needs both GitHub variables for pinpoint's GitHub storage, and the auth secret for ClickUp", () => {
    expect(configured({ ...FULL, GITHUB_REPO: "" })).toMatchObject({ pinpointGitHub: false });
    expect(configured({ ...FULL, AUTH_SECRET: "" })).toMatchObject({
      authSecret: false,
      clickUp: false,
    });
    expect(configured({ ...FULL, EMAIL_FROM: "" })).toMatchObject({
      resendKey: true,
      emailFrom: false,
    });
  });

  it("takes BETTER_AUTH_URL for the auth URL, but only AUTH_SECRET seals anything", () => {
    const env = { BETTER_AUTH_URL: "https://squint.example", BETTER_AUTH_SECRET: "secret" };
    expect(configured(env)).toMatchObject({ authUrl: true, authSecret: false });
  });

  it("marks only the services Squint works without as optional", () => {
    const optional = serviceStatuses({})
      .filter((status) => status.optional)
      .map((status) => status.id);
    expect(optional).toEqual([
      "projectAuthKey",
      "liveDomain",
      "authUrl",
      "captureService",
      "pinpointGitHub",
      "pinpointReviewToken",
    ]);
  });

  it("takes the project auth key only as 32 bytes of base64, and says when it's set in another form", () => {
    const key = (bytes: number) => Buffer.alloc(bytes, 7).toString("base64");
    const keyStatus = (value: string | undefined) =>
      serviceStatuses({ ...FULL, PROJECT_AUTH_KEY: value }).find(
        (status) => status.id === "projectAuthKey",
      );
    expect(keyStatus(key(32))).toMatchObject({ configured: true, wrongFormat: false });
    expect(keyStatus(` ${key(32).replace(/=$/, "")} `)).toMatchObject({ configured: true });
    for (const value of [
      key(31),
      key(33),
      "not base64 at all, but long enough to look like a key",
    ]) {
      expect(keyStatus(value), value).toMatchObject({ configured: false, wrongFormat: true });
    }
    expect(keyStatus(undefined)).toMatchObject({ configured: false, wrongFormat: false });
    const flags = serviceStatuses({ ...FULL, PROJECT_AUTH_KEY: key(31) }).filter(
      (status) => status.wrongFormat,
    );
    expect(flags.map((status) => status.id)).toEqual(["projectAuthKey"]);
  });

  it("takes the live domain only when it's usable, and says when it's set but refused", () => {
    const domainStatus = (env: Record<string, string | undefined>) =>
      serviceStatuses({ ...FULL, ...env }).find((status) => status.id === "liveDomain");
    for (const value of ["squint-live.example", "live.squint.example", "live.squintreview.app"]) {
      expect(domainStatus({ SQUINT_LIVE_DOMAIN: value }), value).toMatchObject({
        configured: true,
        wrongFormat: false,
      });
    }
    const refused = [
      { SQUINT_LIVE_DOMAIN: "https://squint-live.example" },
      { SQUINT_LIVE_DOMAIN: "squint-live.example/x" },
      // The app's own host (AUTH_URL), a parent of it, and its www space.
      { SQUINT_LIVE_DOMAIN: "squint.example" },
      { AUTH_URL: "https://review.squint.example", SQUINT_LIVE_DOMAIN: "squint.example" },
      { SQUINT_LIVE_DOMAIN: "squintreview.app" },
      { SQUINT_LIVE_DOMAIN: "www.squintreview.app" },
      { VERCEL_ENV: "production", SQUINT_LIVE_DOMAIN: "localhost:3000" },
      { VERCEL_ENV: "production", SQUINT_LIVE_DOMAIN: "live.localhost:3000" },
      // The website's domain and its subdomains, and public suffixes.
      { SQUINT_LIVE_DOMAIN: "squintreview.com" },
      { SQUINT_LIVE_DOMAIN: "www.squintreview.com" },
      { SQUINT_LIVE_DOMAIN: "live.squintreview.com" },
      { SQUINT_LIVE_DOMAIN: "squint-live.vercel.app" },
      { SQUINT_LIVE_DOMAIN: "co.uk" },
    ];
    for (const env of refused) {
      expect(domainStatus(env), JSON.stringify(env)).toMatchObject({
        configured: false,
        wrongFormat: true,
      });
    }
    for (const value of [undefined, "", "  "]) {
      expect(domainStatus({ SQUINT_LIVE_DOMAIN: value })).toMatchObject({
        configured: false,
        wrongFormat: false,
      });
    }
  });
});
