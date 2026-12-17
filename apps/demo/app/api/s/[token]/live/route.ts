import { database } from "@/lib/db/database";
import { guestReason, mintTicket } from "@/lib/live-proxy/mint";
import { json } from "@/lib/share/http";
import { asClient } from "@/lib/share/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The site check takes 6 s at most (`PROBE_MS`); the rest covers a cold start. */
export const maxDuration = 60;

type Params = { params: Promise<{ token: string }> };

/**
 * `POST`: a guest's live website session for the link's project, through
 * every gate a guest's request passes (`asClient`: the app's own origin,
 * the rate limit, the token, a paused workspace, and the link's password,
 * 401 `password-required` without its pass). `{ src, expiresAt }`, or
 * `{ reason }` collapsed to `unavailable` or `retry` (D41): whether the site
 * is protected, private or unset never reaches a guest. Nothing else comes
 * back, no ids included.
 */
export async function POST(request: Request, { params }: Params) {
  const { token } = await params;
  return asClient(request, token, "clientLive", async ({ share, folder }) => {
    const db = await database();
    if (!db) return json({ reason: "unavailable" });
    const result = await mintTicket(
      db,
      { kind: "guest", shareId: share.id, folderLinkId: folder?.id ?? null },
      { headers: request.headers, now: Date.now() },
    );
    if (result.kind === "minted") return json({ src: result.src, expiresAt: result.expiresAt });
    return json({ reason: result.kind === "refused" ? guestReason(result.reason) : "unavailable" });
  });
}
