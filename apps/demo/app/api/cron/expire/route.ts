import { cronRefusal } from "@/lib/cron/cron-auth";
import { runExpiry } from "@/lib/cron/run-expiry";
import { json } from "@/lib/share/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The work stops starting new deletes at `EXPIRY_BUDGET_MS`; the rest is headroom to finish. */
export const maxDuration = 60;

/**
 * `GET /api/cron/expire`, daily: the cleanup (`runExpiry`), behind the
 * cron's bearer secret (`cronRefusal`). Answers each step's count (null when
 * skipped or failed), `done` (false when the time budget ran out or a step
 * failed; the next run continues) and `failed` per step, with a 500 when any
 * step failed; a 409 `running`, with nothing run, while another run (the
 * admin's Run sweep) is under way.
 */
export async function GET(request: Request) {
  const refused = await cronRefusal(request);
  if (refused) return refused;
  const run = await runExpiry({ trigger: "schedule" });
  if (run.running) return json({ error: "running" }, 409);
  return json(run.report, run.anyFailed ? 500 : 200);
}
