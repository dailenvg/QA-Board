import { tokensMatch } from "@pinpoint/server";
import { json } from "../share/http";

/**
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET` to every cron
 * route. Fails closed: without a secret nothing runs (503), so a cron route
 * can't be called unauthenticated; a missing or wrong header is a 401. Null
 * when the call may go on.
 */
export async function cronRefusal(
  request: Request,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<Response | null> {
  const secret = env.CRON_SECRET;
  if (!secret?.trim()) return json({ error: "not-configured" }, 503);
  const presented = request.headers.get("authorization") ?? "";
  const allowed = await tokensMatch(presented, `Bearer ${secret}`);
  return allowed ? null : json({ error: "unauthorized" }, 401);
}
