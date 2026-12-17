import {
  clientAddress,
  createRateLimiter,
  rateLimitAddress,
  type RateLimitConfig,
} from "../capture/rate-limit";

/**
 * The live proxy's brakes (D22, §4.11): per ticket and per address, in
 * memory, so per server instance. A page and its assets make many requests;
 * these stop one ticket, or one address with many tickets, from turning the
 * proxy into a firehose.
 */
export const LIVE_PROXY_RATE_LIMITS = {
  ticket: { limit: 900, windowMs: 60_000 },
  address: { limit: 1800, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitConfig>;

const perTicket = createRateLimiter(LIVE_PROXY_RATE_LIMITS.ticket);
const perAddress = createRateLimiter(LIVE_PROXY_RATE_LIMITS.address);

/**
 * Seconds to wait before retrying when the request's address (its /64 for
 * IPv6) or its ticket (by the label's hash) is over its limit; null when it
 * may go ahead.
 */
export function proxyRetryAfter(headers: Headers, labelHash: string, now: number): number | null {
  const address = perAddress(rateLimitAddress(clientAddress(headers)), now);
  if (!address.ok) return address.retryAfterSeconds;
  const ticket = perTicket(labelHash, now);
  return ticket.ok ? null : ticket.retryAfterSeconds;
}
