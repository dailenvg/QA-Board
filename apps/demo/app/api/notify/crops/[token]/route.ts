import { verifyCropToken } from "@/lib/notify/crop-url";
import { guardStorage, imageResponse, notFound, rateLimit } from "@/lib/share/http";
import { shareServices } from "@/lib/share/server";
import { readBlob } from "@/lib/share/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

/**
 * `GET /api/notify/crops/<payload>.<sig>`: a comment's screenshot in a
 * client activity email (`crop-url.ts`), by a signed, 30-day URL instead of
 * the link's token. Served only while the link answers and the comment is
 * still on it with a crop (`readBlob`); a 404 otherwise, for a bad or
 * expired signature alike. Per-IP limit (`notifyCrop`).
 */
export async function GET(request: Request, { params }: Params) {
  const limited = rateLimit(request, "notifyCrop");
  if (limited) return limited;
  const { token } = await params;
  return guardStorage(async () => {
    const target = verifyCropToken(token, Date.now());
    if (!target) return notFound();
    const services = await shareServices();
    const share = await services.store.byId(target.shareId);
    if (!share?.workspaceId) return notFound();
    const blob = await readBlob(services, share, `crop:${target.commentId}`);
    if (!blob) return notFound();
    return imageResponse(blob.bytes, blob.contentType, request.headers.get("range"));
  });
}
