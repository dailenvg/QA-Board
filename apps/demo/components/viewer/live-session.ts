import type { LiveTicketOutcome } from "@/lib/live/live-outcome";

/**
 * Live website tickets this tab holds, one per project (M9): switching
 * breakpoint or mode, or leaving the project and coming back, reuses its
 * ticket rather than asking for another. A ticket is dropped once it's
 * expired, or when the proxy says it has (`forgetTicket`).
 */

export interface HeldTicket {
  src: string;
  expiresAt: number;
}

/** A ticket this close to its end isn't reused: a fresh one costs less than an expired page. */
export const TICKET_MARGIN_MS = 30_000;

const held = new Map<string, HeldTicket>();

/** The project's ticket, if this tab holds one with time left. */
export function heldTicket(projectId: string, now: number): HeldTicket | null {
  const ticket = held.get(projectId);
  if (!ticket) return null;
  if (ticket.expiresAt - now > TICKET_MARGIN_MS) return ticket;
  held.delete(projectId);
  return null;
}

export function holdTicket(projectId: string, ticket: HeldTicket): void {
  held.set(projectId, ticket);
}

export function forgetTicket(projectId: string): void {
  held.delete(projectId);
}

/**
 * The project's ticket: the one held, or a new one from `mint`, which then
 * is held. Null when the ask was aborted.
 */
export async function ticketFor(
  projectId: string,
  mint: (signal: AbortSignal) => Promise<LiveTicketOutcome | null>,
  signal: AbortSignal,
  now: () => number = Date.now,
): Promise<LiveTicketOutcome | null> {
  const kept = heldTicket(projectId, now());
  if (kept) return { kind: "ticket", ...kept };
  const outcome = await mint(signal);
  if (outcome?.kind === "ticket") {
    holdTicket(projectId, { src: outcome.src, expiresAt: outcome.expiresAt });
  }
  return outcome;
}
