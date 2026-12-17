export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Any name on the live domain that isn't a ticket host (its apex, `www.`, a
 * malformed label), every path and method, rewritten here by next.config's
 * host rewrite (`liveHostRewrites`): a plain 404, so those hosts never reach
 * the app's pages or files (B4).
 */
function notFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

export {
  notFound as DELETE,
  notFound as GET,
  notFound as HEAD,
  notFound as OPTIONS,
  notFound as PATCH,
  notFound as POST,
  notFound as PUT,
};
