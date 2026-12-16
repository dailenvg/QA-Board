/**
 * Ticket hosts never install a service worker (D26): one could outlive its
 * ticket, keep answering for the host after expiry, and it shares a site
 * with the app. Browsers fetch every worker script, first install and
 * updates alike, with a `Service-Worker: script` header; refusing that
 * request (any value of the header, to be safe) refuses the registration.
 */
export function refuseServiceWorker(headers: Headers): Response | null {
  if (!headers.has("service-worker")) return null;
  return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
}
