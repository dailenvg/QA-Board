import { crossSiteRefusal, isCrossSite } from "@/lib/auth/http";
import { deleteGuestReaction, putGuestReaction } from "@/lib/share/guest-reactions";
import { asClient } from "@/lib/share/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = {
  params: Promise<{ token: string; commentId: string; replyId: string; reaction: string }>;
};

/**
 * `PUT { name? }`: a guest puts a reaction on a reply of the link, as on a comment
 * (`…/comments/:commentId/reactions/:reaction`): 404 unless the reply is under that comment,
 * and 409 `locked` once the team has resolved the comment.
 */
export async function PUT(request: Request, { params }: Params) {
  const { token, commentId, replyId, reaction } = await params;
  if (isCrossSite(request)) return crossSiteRefusal();
  return asClient(request, token, "clientReact", (context) =>
    putGuestReaction(request, context, { commentId, replyId, reaction }),
  );
}

/** `DELETE {}`: a guest takes their reaction off a reply of the link, as on a comment. */
export async function DELETE(request: Request, { params }: Params) {
  const { token, commentId, replyId, reaction } = await params;
  if (isCrossSite(request)) return crossSiteRefusal();
  return asClient(request, token, "clientReact", (context) =>
    deleteGuestReaction(request, context, { commentId, replyId, reaction }),
  );
}
