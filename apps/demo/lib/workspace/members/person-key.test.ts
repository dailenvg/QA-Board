import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { serverKey } from "../../share/server-key";
import { personKey, PERSON_KEY } from "./person-key";

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("personKey", () => {
  it("keys a member by an HMAC of the workspace and the user, from AUTH_SECRET as ever", () => {
    const expected = createHmac("sha256", serverKey("squint/person/v1", "a-real-secret"))
      .update(`${WORKSPACE}:${USER}`)
      .digest("base64url")
      .slice(0, 22);
    expect(personKey(WORKSPACE, USER, "a-real-secret")).toBe(expected);
    expect(personKey(WORKSPACE, USER, "a-real-secret")).toMatch(PERSON_KEY);
  });

  it("stands in sign-in's development key without one, outside production only", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AUTH_SECRET", "");
    const dev = personKey(WORKSPACE, USER);
    expect(dev).toMatch(PERSON_KEY);
    expect(personKey(WORKSPACE, USER, undefined)).toBe(dev);
    expect(dev).not.toBe(personKey(WORKSPACE, USER, "a-real-secret"));
  });

  it("refuses in production without one, as before", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SECRET", "");
    expect(() => personKey(WORKSPACE, USER)).toThrow("AUTH_SECRET is not set");
    expect(() => personKey(WORKSPACE, USER, "  ")).toThrow("AUTH_SECRET is not set");
  });
});
