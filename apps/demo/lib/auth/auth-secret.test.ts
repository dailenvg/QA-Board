import { describe, expect, it } from "vitest";
import { authSecret, secretOrDevelopment } from "./auth-secret";

describe("secretOrDevelopment", () => {
  it("keeps a configured secret as it is, in any build", () => {
    expect(secretOrDevelopment(" real ", { NODE_ENV: "production" })).toBe(" real ");
    expect(secretOrDevelopment("real", { NODE_ENV: "development" })).toBe("real");
  });

  it("stands in the development key outside production only", () => {
    const dev = secretOrDevelopment(undefined, { NODE_ENV: "development" });
    expect(dev).toBeTruthy();
    expect(secretOrDevelopment("  ", { NODE_ENV: "test" })).toBe(dev);
    expect(secretOrDevelopment(undefined, { NODE_ENV: "production" })).toBeUndefined();
    expect(secretOrDevelopment("  ", { NODE_ENV: "production" })).toBeUndefined();
  });
});

describe("authSecret", () => {
  it("refuses in production without a secret, and signs with the stand-in in development", () => {
    expect(() => authSecret({ NODE_ENV: "production" })).toThrow("AUTH_SECRET is not set");
    expect(authSecret({ NODE_ENV: "development" })).toMatch(/^[0-9a-f]{64}$/);
    expect(authSecret({ NODE_ENV: "production", AUTH_SECRET: "real" })).not.toBe(
      authSecret({ NODE_ENV: "development" }),
    );
  });
});
