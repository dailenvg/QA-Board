/**
 * Host comparisons as DNS sees them: `t1.live.squintreview.app.` (a trailing
 * dot, the fully qualified form) is the same host as `t1.live.squintreview.app`
 * but a different origin to the URL parser, so every host check in the overlay
 * goes through `hostKey` first.
 */

/** The host lower-cased, without its trailing dots. */
export function hostKey(host: string): string {
  return host.toLowerCase().replace(/\.+$/, "");
}

/** Whether `url` is on `origin`, a trailing dot on either host notwithstanding. */
export function isSameOrigin(url: URL, origin: URL | Location): boolean {
  return (
    url.protocol === origin.protocol &&
    url.port === origin.port &&
    hostKey(url.hostname) === hostKey(origin.hostname)
  );
}

/** Whether `host` is `domain` or a host under it. */
export function isOnDomain(host: string, domain: string): boolean {
  const key = hostKey(host);
  const parent = hostKey(domain);
  return key === parent || key.slice(-(parent.length + 1)) === `.${parent}`;
}
