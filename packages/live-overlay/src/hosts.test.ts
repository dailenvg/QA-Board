import { describe, expect, it } from "vitest";
import { hostKey, isOnDomain, isSameOrigin } from "./hosts";

describe("hosts", () => {
  it("drops trailing dots and lower-cases", () => {
    expect(hostKey("T1.Live.Localhost.")).toBe("t1.live.localhost");
    expect(hostKey("t1.live.localhost..")).toBe("t1.live.localhost");
  });

  it("treats a trailing dot as the same origin", () => {
    const here = new URL("http://t1.live.localhost:3100/");
    expect(isSameOrigin(new URL("http://t1.live.localhost.:3100/x"), here)).toBe(true);
    expect(isSameOrigin(new URL("http://t1.live.localhost:3101/x"), here)).toBe(false);
    expect(isSameOrigin(new URL("https://t1.live.localhost:3100/x"), here)).toBe(false);
  });

  it("knows a host on a domain, dotted or not", () => {
    expect(isOnDomain("t2.live.localhost.", "live.localhost")).toBe(true);
    expect(isOnDomain("live.localhost.", "live.localhost")).toBe(true);
    expect(isOnDomain("notlive.localhost", "live.localhost")).toBe(false);
  });
});
