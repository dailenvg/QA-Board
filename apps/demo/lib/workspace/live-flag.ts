import { liveDomain, type LiveEnv } from "../live/live-config";
import type { Queryable } from "../share/migrate";

/** Whether live websites are on for the workspace (069). */
export async function liveProxyOf(db: Queryable, workspaceId: string): Promise<boolean> {
  const { rows } = await db.query<{ live_proxy_enabled: boolean }>(
    "SELECT live_proxy_enabled FROM workspaces WHERE id = $1",
    [workspaceId],
  );
  return rows[0]?.live_proxy_enabled === true;
}

/**
 * Whether the workspace takes comments placed on the live site now (D43, F5): live websites on
 * for it, and a live domain to serve them from, as a mint needs.
 */
export async function takesLiveComments(
  db: Queryable,
  workspaceId: string,
  env: LiveEnv = process.env,
): Promise<boolean> {
  return liveDomain(env) !== null && (await liveProxyOf(db, workspaceId));
}
