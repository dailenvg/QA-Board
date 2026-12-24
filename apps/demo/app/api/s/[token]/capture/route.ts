import { capture } from "@/lib/capture/capture";
import { CaptureError } from "@/lib/capture/capture-error";
import { captureFailure } from "@/lib/capture/http";
import { clampWidth } from "@/lib/capture/types";
import { database } from "@/lib/db/database";
import { failure, json, readJson } from "@/lib/share/http";
import { asClient } from "@/lib/share/routes";
import { captureSchema } from "@/lib/share/schemas";
import { captureForClient } from "@/lib/share/service";
import { shareCaptureAccess } from "@/lib/workspace/site-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** As `/api/capture`: the capture answers within 45 s; the rest covers a cold start and storing the image. */
export const maxDuration = 60;

type Params = { params: Promise<{ token: string }> };

/**
 * `POST { width }`: snapshots the shared project's own address (the client
 * never sends one) through the guarded capture, and adds it to the share.
 * The project's site access is used for its own origin when it applies
 * (D38), server-side: the guest never sees it. The snapshot comes back with
 * `partial: true` when only the top of a long page was shot in time.
 */
export async function POST(request: Request, { params }: Params) {
  const { token } = await params;
  return asClient(request, token, "clientCapture", async ({ services, share }) => {
    const body = await readJson(request, captureSchema);
    if (!body.ok) return body.response;
    try {
      const width = clampWidth(body.value.width);
      const db = await database();
      const withAccess = async (url: URL, at: number) =>
        capture(url, at, db ? await shareCaptureAccess(db, share.id, url) : null);
      const added = await captureForClient(services, share, width, withAccess, Date.now());
      return added.ok ? json(added.value, 201) : failure(added);
    } catch (error) {
      return captureFailure(error instanceof CaptureError ? error.code : "failed");
    }
  });
}
