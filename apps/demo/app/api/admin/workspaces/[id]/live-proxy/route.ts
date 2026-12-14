import { withAdminWorkspace } from "@/lib/admin/with-admin";
import { setLiveProxy } from "@/lib/admin/workspace-actions";
import { workspaceAnswer } from "@/lib/admin/workspace-answer";
import { liveProxySchema } from "@/lib/admin/workspace-schemas";
import { liveDomain } from "@/lib/live/live-config";
import { json } from "@/lib/share/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `PUT { enabled }`: the admin turns live websites on or off for the
 * workspace (`setLiveProxy`). Turning them on needs a live domain here
 * (`liveDomain`), else 409 `not-configured` and nothing changes; turning them
 * off always works. Answers `{ workspace }`; 404 for an unknown workspace.
 */
export const PUT = withAdminWorkspace(liveProxySchema, async ({ db, target, body, now }) => {
  if (body.enabled && !liveDomain()) return json({ error: "not-configured" }, 409);
  return workspaceAnswer(db, target, await setLiveProxy(db, target, body.enabled, now));
});
