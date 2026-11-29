import { describeError } from "@/lib/auth/http";
import { cronRefusal } from "@/lib/cron/cron-auth";
import { database } from "@/lib/db/database";
import { runDigest } from "@/lib/notify/digest";
import { notifyDeps } from "@/lib/notify/notify-deps";
import { notifyEnabled } from "@/lib/notify/notify-enabled";
import { json, rateLimit } from "@/lib/share/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The run stops starting new work at `DIGEST_BUDGET_MS`; the rest is headroom to finish. */
export const maxDuration = 60;

/**
 * `GET /api/cron/digest`, at 11:00 and 12:00 UTC (`vercel.json`): the daily
 * digests that came due at 7:00 New York time (`runDigest`); the firing an
 * hour early finds nobody due. Per-IP limit, then the cron's bearer secret
 * (`cronRefusal`); then `{ skipped: true }`, with nothing read, while
 * `notifyEnabled` is false or there's no database. Answers the run's counts
 * (never ids or addresses); a 500 `storage` when the database fails.
 */
export async function GET(request: Request) {
  const limited = rateLimit(request, "notifyDigest");
  if (limited) return limited;
  const refused = await cronRefusal(request);
  if (refused) return refused;
  const pending = notifyEnabled() ? database() : null;
  if (!pending) return json({ skipped: true });
  try {
    const report = await runDigest(await pending, notifyDeps());
    // eslint-disable-next-line no-console -- counts only (never ids or addresses), for the function logs
    console.info(`squint notify: digest ${JSON.stringify(report)}`);
    return json(report);
  } catch (error) {
    console.error(`squint notify: the digest run failed (${describeError(error)})`);
    return json({ error: "storage" }, 500);
  }
}
