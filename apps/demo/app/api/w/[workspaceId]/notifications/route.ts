import { loadNotificationSettings } from "@/lib/notify/notification-settings";
import { saveGuestActivity } from "@/lib/notify/settings";
import { json } from "@/lib/share/http";
import { notFound, readBody } from "@/lib/workspace/http";
import { notificationsSchema } from "@/lib/workspace/schemas";
import { withMember } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { workspaceId: string };

/**
 * `GET`: the signed-in member's own client activity emails here
 * (`loadNotificationSettings`): the choice (saved, or the role's default),
 * the workspace's name, the address they go to, and why this copy never
 * sends them, if it doesn't. Only ever the session's own membership.
 */
export const GET = withMember<Params>(async (_request, { db, user, workspaceId }) => {
  const settings = await loadNotificationSettings(db, { userId: user.id, workspaceId });
  return settings ? json(settings) : notFound();
});

/**
 * `PUT { guestActivity }`: `off`, `immediate` or `daily` for the signed-in
 * member, in one transaction with taking them out of untried sends it no
 * longer covers (D44) and, on a switch to `daily`, starting its span (D48).
 * Answers the settings as `GET` does.
 */
export const PUT = withMember<Params>(async (request, { db, user, workspaceId }) => {
  const body = await readBody(request, notificationsSchema);
  if (!body.ok) return body.response;
  const member = { userId: user.id, workspaceId };
  const saved = await db.transaction((tx) =>
    saveGuestActivity(tx, member, body.value.guestActivity),
  );
  const settings = saved ? await loadNotificationSettings(db, member) : null;
  return settings ? json(settings) : notFound();
});
