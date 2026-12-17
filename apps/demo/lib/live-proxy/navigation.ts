/**
 * Whether a request on a ticket host loads a page (a frame's or a tab's
 * document) rather than something a page uses: only pages get an
 * interstitial, as only they show one. Read from Fetch Metadata, which page
 * script can't set. A browser that sends none (Safari before 16.4) is taken to
 * be navigating, the safer reading: it gets a page, never a redirect off the
 * proxy.
 */

/** `Sec-Fetch-Dest` values for documents (and plugin documents, which navigate too). */
const DOCUMENT_DESTINATIONS = new Set(["document", "iframe", "frame", "embed", "object"]);

export function isNavigation(headers: Headers): boolean {
  const mode = headers.get("sec-fetch-mode");
  const destination = headers.get("sec-fetch-dest");
  if (mode === null && destination === null) return true;
  return mode === "navigate" || DOCUMENT_DESTINATIONS.has(destination ?? "");
}
