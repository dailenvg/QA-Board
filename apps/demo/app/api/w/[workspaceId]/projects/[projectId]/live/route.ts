import { mintTicket } from "@/lib/live-proxy/mint";
import { json, rateLimit } from "@/lib/share/http";
import { notFound, param } from "@/lib/workspace/http";
import { idSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The site check takes 6 s at most (`PROBE_MS`); the rest covers a cold start. */
export const maxDuration = 60;

type Params = { workspaceId: string; projectId: string };

/**
 * `POST {}`: a live website session for the project (a ticket), as
 * `{ src, expiresAt }`: the frame's address on its own ticket host, and when
 * it ends (epoch ms). Or `{ reason }` when the site can't show live (W7):
 * `off`, `unavailable`, `unreachable`, `private-host`, `protected`,
 * `timeout`, `too-large` or `left-site`. Any member may, read-only members
 * included (N11).
 */
export const POST = withMember<Params>(
  async (request, { db, user, workspaceId, now }, params) => {
    const limited = rateLimit(request, "memberLive");
    if (limited) return limited;
    const projectId = param(idSchema, params.projectId);
    if (!projectId) return notFound();
    const result = await mintTicket(
      db,
      { kind: "member", userId: user.id, workspaceId, projectId },
      { headers: request.headers, now },
    );
    if (result.kind === "not-found") return notFound();
    if (result.kind === "refused") return json({ reason: result.reason });
    return json({ src: result.src, expiresAt: result.expiresAt });
  },
  { permission: "workspace.read" },
);
