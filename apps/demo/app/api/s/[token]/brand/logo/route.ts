import { brandLogoResponse, readOwnerBrandLogo } from "@/lib/share/brand-logo";
import { notFound } from "@/lib/share/http";
import { asBrandGuest } from "@/lib/share/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

/**
 * `GET ?v=<logoVersion>`: the logo of the company that shared the link,
 * through the token: a review link's, a project's on a folder link, or a
 * folder link's own. 404 like an unknown link when there's no logo, and for
 * an unknown, revoked or expired link, or one whose project is in the trash or
 * whose workspace is archived or waiting to be deleted. Open on a
 * password-protected link too: the brand is all a locked link shows.
 */
export async function GET(request: Request, { params }: Params) {
  const { token } = await params;
  return asBrandGuest(request, token, async ({ services, owner }) => {
    const logo = await readOwnerBrandLogo(services.store, owner);
    if (!logo) return notFound();
    return brandLogoResponse(logo, new URL(request.url).searchParams.get("v"));
  });
}
