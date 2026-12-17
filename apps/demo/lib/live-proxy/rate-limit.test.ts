import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { LIVE_PROXY_RATE_LIMITS, proxyRetryAfter } from "./rate-limit";

const from = (address: string) => new Headers({ "x-forwarded-for": address });

describe("proxyRetryAfter", () => {
  it("lets a ticket make its limit's requests in a minute, then slows it", () => {
    const now = Date.now();
    const ticket = randomUUID();
    for (let index = 0; index < LIVE_PROXY_RATE_LIMITS.ticket.limit; index += 1) {
      // A fresh address each time: only the ticket's count grows.
      expect(proxyRetryAfter(from(`198.51.100.${index % 250}`), ticket, now)).toBeNull();
    }
    const wait = proxyRetryAfter(from("203.0.113.1"), ticket, now);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60);
    expect(proxyRetryAfter(from("203.0.113.1"), randomUUID(), now)).toBeNull();
    expect(proxyRetryAfter(from("203.0.113.1"), ticket, now + 60_000)).toBeNull();
  });

  it("slows an address with many tickets, counting an IPv6 /64 as one", () => {
    const now = Date.now();
    for (let index = 0; index < LIVE_PROXY_RATE_LIMITS.address.limit; index += 1) {
      expect(
        proxyRetryAfter(from(`2001:db8:1:2::${index.toString(16)}`), randomUUID(), now),
      ).toBeNull();
    }
    expect(proxyRetryAfter(from("2001:db8:1:2::ffff"), randomUUID(), now)).toBeGreaterThan(0);
    expect(proxyRetryAfter(from("2001:db8:1:3::1"), randomUUID(), now)).toBeNull();
  });
});
