import { crossSiteRefusal, isCrossSite } from "@/lib/auth/http";
import { notifyAfterGuestWrite } from "@/lib/notify/after-guest-write";
import { failure, json, readJson } from "@/lib/share/http";
import { asClient } from "@/lib/share/routes";
import { signOffSchema } from "@/lib/share/schemas";
import { signOffReview } from "@/lib/share/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

/**
 * `POST { id, name, note? }`: a guest finishes the review (client sign-off).
 * `id` is a uuid their browser makes for each press of Finish, sent again
 * only when retrying that press. 201 with the sign-off (who, when, the note
 * and the link's comment counts, never an id); 200 with it when `id` is
 * already this link's open sign-off (the retry's first try got through); 409
 * `signed-off` with the link's open sign-off (`signOff`, null when the id
 * belongs to another or a reopened one) when it's finished already. Allowed
 * after the review window and while comments are paused (D19). 404 on an
 * anonymous link; 401 on a locked one; 403 `cross-site` from another site;
 * 429 past the `clientSignOff` limit. A new sign-off's client activity
 * email goes after the response (`notifyAfterGuestWrite`).
 */
export async function POST(request: Request, { params }: Params) {
  const { token } = await params;
  if (isCrossSite(request)) return crossSiteRefusal();
  return asClient(request, token, "clientSignOff", async ({ services, share }) => {
    const input = await readJson(request, signOffSchema);
    if (!input.ok) return input.response;
    const signed = await signOffReview(services, share, input.value, Date.now());
    if (signed.ok) {
      if (signed.value.status === 201) notifyAfterGuestWrite(share.id);
      return json(signed.value.signOff, signed.value.status);
    }
    if ("signOff" in signed) return json({ error: signed.error, signOff: signed.signOff }, 409);
    return failure(signed);
  });
}
