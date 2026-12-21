import { describe, expect, it, vi } from "vitest";
import type { LiveTicketOutcome } from "@/lib/live/live-outcome";
import { forgetTicket, heldTicket, TICKET_MARGIN_MS, ticketFor } from "./live-session";

const NOW = 1_000_000;
const ticket = (expiresAt = NOW + 60 * 60_000): LiveTicketOutcome => ({
  kind: "ticket",
  src: "https://tabc.live.squintreview.app/",
  expiresAt,
});

describe("the tab's live tickets", () => {
  it("mints once per project, and reuses the ticket after that", async () => {
    const mint = vi.fn(() => Promise.resolve(ticket()));
    const signal = new AbortController().signal;
    await ticketFor("p-once", mint, signal, () => NOW);
    const again = await ticketFor("p-once", mint, signal, () => NOW + 1000);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(again).toEqual(ticket());
  });

  it("mints again once a ticket is near its end, or forgotten", async () => {
    const mint = vi.fn(() => Promise.resolve(ticket(NOW + TICKET_MARGIN_MS + 1000)));
    const signal = new AbortController().signal;
    await ticketFor("p-end", mint, signal, () => NOW);
    expect(heldTicket("p-end", NOW + 2000)).toBeNull();
    await ticketFor("p-end", mint, signal, () => NOW + 2000);
    forgetTicket("p-end");
    await ticketFor("p-end", mint, signal, () => NOW + 2000);
    expect(mint).toHaveBeenCalledTimes(3);
  });

  it("holds nothing for a refusal", async () => {
    const mint = vi.fn(() =>
      Promise.resolve<LiveTicketOutcome>({ kind: "refused", reason: "unreachable" }),
    );
    await ticketFor("p-refused", mint, new AbortController().signal, () => NOW);
    expect(heldTicket("p-refused", NOW)).toBeNull();
  });
});
