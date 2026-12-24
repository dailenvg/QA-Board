import { apiMember, apiSession } from "@/lib/auth/guards";
import { refuseForeignWrite } from "@/lib/auth/same-origin";
import { capture } from "@/lib/capture/capture";
import type { CaptureAccess } from "@/lib/capture/capture-access";
import { CaptureError } from "@/lib/capture/capture-error";
import { CAPTURE_RATE_LIMIT, captureFailure } from "@/lib/capture/http";
import { parseCaptureInput, type CaptureProject } from "@/lib/capture/input";
import { clientAddress, createRateLimiter } from "@/lib/capture/rate-limit";
import { CAPTURE_HEADERS } from "@/lib/capture/types";
import { memberCaptureAccess } from "@/lib/workspace/site-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/**
 * The capture answers within 45 s (`CAPTURE_TIMEOUT_MS`), or a few seconds
 * more while a timed-out browser closes; the rest is headroom for a cold start.
 */
export const maxDuration = 60;

const MAX_BODY_CHARS = 4096;
const NO_STORE = { "cache-control": "no-store" };

const limit = createRateLimiter(CAPTURE_RATE_LIMIT);

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * The project's site access for this capture (D38), when the body names a
 * project of a workspace the session is a member of; else none. A workspace
 * it isn't a member of answers as `apiMember` does.
 */
async function accessFor(
  request: Request,
  project: CaptureProject | null,
  url: URL,
): Promise<{ ok: true; access: CaptureAccess | null } | { ok: false; response: Response }> {
  if (!project) return { ok: true, access: null };
  const member = await apiMember(request, project.workspaceId);
  if (!member.ok) return member;
  const { db, membership } = member;
  const access = await memberCaptureAccess(db, membership.workspaceId, project.projectId, url);
  return { ok: true, access };
}

/**
 * `POST /api/capture` `{ url, width, workspaceId?, projectId? }`: a full-page
 * JPEG of a public website, with its page size in CSS px in the
 * `x-capture-width` / `x-capture-height` headers, and `x-capture-partial: 1`
 * when only the top of a long page was shot in time. Errors are `{ error: <code> }`. Signed-in users only: 401
 * `{ error: "unauthenticated" }` without a valid session, whatever the cookie
 * says, and 403 `{ error: "cross-site" }` unless the app's own pages sent it
 * (`refuseForeignWrite`). With a workspace's project named, the session must
 * be a member of it, and the project's site access is used for its own origin
 * when it applies (D38). Guests capture through their share's own route
 * (`/api/s/[token]/capture`).
 */
export async function POST(request: Request) {
  const refused = refuseForeignWrite(request);
  if (refused) return refused;
  const session = await apiSession();
  if (!session.ok) return session.response;
  const decision = limit(clientAddress(request.headers), Date.now());
  if (!decision.ok) {
    return captureFailure("rate-limited", { "retry-after": String(decision.retryAfterSeconds) });
  }
  const input = parseCaptureInput(await readBody(request));
  if (!input.ok) return captureFailure("invalid-request");
  try {
    const access = await accessFor(request, input.project, input.url);
    if (!access.ok) return access.response;
    const image = await capture(input.url, input.width, access.access);
    return new Response(image.body, {
      headers: {
        ...NO_STORE,
        "content-type": image.contentType,
        "x-content-type-options": "nosniff",
        [CAPTURE_HEADERS.width]: String(image.width),
        [CAPTURE_HEADERS.height]: String(image.height),
        [CAPTURE_HEADERS.scale]: String(image.scale),
        ...(image.partial ? { [CAPTURE_HEADERS.partial]: "1" } : {}),
      },
    });
  } catch (error) {
    return captureFailure(error instanceof CaptureError ? error.code : "failed");
  }
}
