import type { APIRequestContext } from "@playwright/test";
import { E2E_BASE_URL } from "./e2e-env";

type Write = "post" | "put" | "patch" | "delete";
type Options = Parameters<APIRequestContext["post"]>[1];

/**
 * `request`'s writes as the app's own pages send them: with the e2e server's
 * `Origin`, which middleware requires of every write (`refuseForeignWrite`).
 * Browsers add it themselves; Playwright's API requests (`page.request`,
 * `context.request`) don't. Only API calls go through this, so the browser's
 * own requests keep the Origin it really sends. A call's own `origin` wins.
 */
export function asApp(request: APIRequestContext): Pick<APIRequestContext, Write> {
  const withOrigin = (options: Options = {}): Options => ({
    ...options,
    headers: { origin: E2E_BASE_URL, ...options.headers },
  });
  return {
    post: (url, options) => request.post(url, withOrigin(options)),
    put: (url, options) => request.put(url, withOrigin(options)),
    patch: (url, options) => request.patch(url, withOrigin(options)),
    delete: (url, options) => request.delete(url, withOrigin(options)),
  };
}
