import { checkSiteAccess } from "@/lib/live-proxy/mint";
import { forgetTicketAccess } from "@/lib/live-proxy/ticket-access";
import { siteAccessPutSchema } from "@/lib/live/site-access-schema";
import { json, rateLimit } from "@/lib/share/http";
import { noContent, notFound, param, readBody } from "@/lib/workspace/http";
import { idSchema } from "@/lib/workspace/schemas";
import {
  applySiteAccess,
  listSiteAccess,
  openSiteAccess,
  removeSiteAccess,
  siteAccessTarget,
  type SiteAccessRefusal,
  type SiteAccessTarget,
} from "@/lib/workspace/site-access";
import { withMember, type Member } from "@/lib/workspace/with-member";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The check after a save takes 6 s at most (`PROBE_MS`); the rest covers a cold start. */
export const maxDuration = 60;

type Params = { workspaceId: string; projectId: string };

const REFUSALS: Record<Exclude<SiteAccessRefusal, "not-found">, number> = {
  "live-off": 403,
  "not-a-website": 422,
  "https-only": 422,
  unavailable: 503,
};

/** The project, if its site access can be read or changed now; else the refusal's answer. */
async function targetOf(
  { db, workspaceId }: Member,
  params: Params,
): Promise<SiteAccessTarget | Response> {
  const projectId = param(idSchema, params.projectId);
  if (!projectId) return notFound();
  const target = await siteAccessTarget(db, workspaceId, projectId);
  if (target === "not-found") return notFound();
  return typeof target === "string" ? json({ error: target }, REFUSALS[target]) : target;
}

/**
 * Site access for one of the workspace's website projects (D36): any member
 * who may change the workspace (`workspace.write`, D8), write-only. Only
 * while live websites are on (403 `live-off`, D37), for an https project
 * (422 `https-only`, F6), with a usable `PROJECT_AUTH_KEY` (503
 * `unavailable`). Turning live websites off keeps what's saved (F7).
 *
 * `GET`: `{ entries }`, each saved kind with when and by whom, whether it
 * still opens, and a custom header's name. Never a value.
 */
export const GET = withMember<Params>(
  async (_request, member, params) => {
    const target = await targetOf(member, params);
    if (target instanceof Response) return target;
    return json({ entries: await listSiteAccess(member.db, target) });
  },
  { permission: "workspace.write" },
);

/**
 * `PUT { vercel?, basic?, header? }`, each `{ set }` or `{ clear: true }`
 * (one dialog Save, D36): applied in one transaction, then the site is
 * checked with the access as it now stands. Answers `{ entries, check }`
 * (`loads`, `login` or `unknown`, W50); 422 `header-denied` or
 * `authorization-conflict` with nothing saved.
 */
export const PUT = withMember<Params>(async (request, member, params) => {
  const target = await targetOf(member, params);
  if (target instanceof Response) return target;
  const limited = rateLimit(request, "memberLive");
  if (limited) return limited;
  const body = await readBody(request, siteAccessPutSchema);
  if (!body.ok) return body.response;
  const { db, user, workspaceId, now } = member;
  const actor = { userId: user.id, workspaceId };
  const applied = await applySiteAccess(db, actor, target, body.value, now);
  if (typeof applied === "string") return json({ error: applied }, 422);
  forgetTicketAccess(target.projectId);
  const access = await openSiteAccess(db, target);
  const check = await checkSiteAccess(target.url, access, { headers: request.headers });
  return json({ entries: await listSiteAccess(db, target), check });
});

/** `DELETE {}`: Remove site access (W18), every kind. 204. */
export const DELETE = withMember<Params>(async (_request, member, params) => {
  const target = await targetOf(member, params);
  if (target instanceof Response) return target;
  const actor = { userId: member.user.id, workspaceId: member.workspaceId };
  await removeSiteAccess(member.db, actor, target.projectId, member.now);
  forgetTicketAccess(target.projectId);
  return noContent();
});
