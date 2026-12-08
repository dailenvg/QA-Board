import { crossSiteRefusal, isCrossSite } from "@/lib/auth/http";
import { deleteGuestReaction, putGuestReaction } from "@/lib/share/guest-reactions";
import { asClient } from "@/lib/share/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string; commentId: string; reaction: string }> };

/**
 * `PUT { name? }`: a guest puts a reaction on a comment of the link, under the name they give,
 * else the one they last reacted under here, else "Guest N". 200 `{ reactions }`, the comment's
 * reactions as the guest now sees them, with their reactor cookie (HttpOnly, 90 days from now).
 * 404 for an unknown comment, one still being posted, or an unknown reaction; 409 `locked` once
 * the team has resolved it; 413 `share-full` past 10,000 reactions on the link; 403
 * `review-closed`, `comments-paused` or `signed-off` while the link takes no comments; 403
 * `cross-site` from another site; 429 past the `clientReact` limit. Never emails anyone.
 */
export async function PUT(request: Request, { params }: Params) {
  const { token, commentId, reaction } = await params;
  if (isCrossSite(request)) return crossSiteRefusal();
  return asClient(request, token, "clientReact", (context) =>
    putGuestReaction(request, context, { commentId, reaction }),
  );
}

/**
 * `DELETE {}`: a guest takes their reaction off a comment of the link, refused as `PUT` is.
 * 200 `{ reactions }`; 204 without the guest's reactor cookie, which leaves nothing to take back.
 */
export async function DELETE(request: Request, { params }: Params) {
  const { token, commentId, reaction } = await params;
  if (isCrossSite(request)) return crossSiteRefusal();
  return asClient(request, token, "clientReact", (context) =>
    deleteGuestReaction(request, context, { commentId, reaction }),
  );
}
