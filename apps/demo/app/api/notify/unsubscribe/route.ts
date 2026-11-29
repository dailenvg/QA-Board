import { handleUnsubscribe, unsubscribeRedirect } from "@/lib/notify/unsubscribe-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `POST /api/notify/unsubscribe`: see `handleUnsubscribe`. */
export function POST(request: Request) {
  return handleUnsubscribe(request);
}

/** `GET /api/notify/unsubscribe?t=`: see `unsubscribeRedirect`. */
export function GET(request: Request) {
  return unsubscribeRedirect(request);
}
