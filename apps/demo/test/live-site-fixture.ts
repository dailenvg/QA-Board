import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { forgetCheckedTickets } from "@/lib/live-proxy/tickets";
import type { LiveEnv } from "@/lib/live/live-config";
import { migratedPglite } from "./pglite";
import {
  addProject,
  folderWorld,
  linkProject,
  type FolderWorld,
  type Linked,
} from "./folder-link-fixture";

/**
 * A live website for the live proxy's tests: a local server on 127.0.0.1 standing in for the
 * project's site, reached through the Playwright-only escape (`liveLocalUpstream`) as the e2e
 * suite reaches its stub, and a workspace whose project `p1` points at it with live websites on.
 */

export type SiteHandler = (request: IncomingMessage, response: ServerResponse) => void;

export interface LiveSite {
  /** `http://127.0.0.1:<port>`. */
  origin: string;
  /** What the site answers; each test sets its own. */
  handle: (handler: SiteHandler) => void;
  /** Every request the site received, in order. */
  requests: IncomingMessage[];
  close: () => Promise<void>;
}

export async function startLiveSite(): Promise<LiveSite> {
  let handler: SiteHandler = (_request, response) => response.end("ok");
  const requests: IncomingMessage[] = [];
  const server = http.createServer((request, response) => {
    requests.push(request);
    handler(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    handle: (next) => {
      handler = next;
    },
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** The app's origin in these tests: what `authOrigin()` answers, never a request's. */
export const LIVE_APP_ORIGIN = "http://127.0.0.1:3100";
export const LIVE_TEST_DOMAIN = "live.localhost:3100";

/** The e2e suite's environment, with the site's origin as the one local upstream. */
export function liveEnv(site: Pick<LiveSite, "origin">, extra: LiveEnv = {}): LiveEnv {
  return {
    NODE_ENV: "test",
    AUTH_URL: LIVE_APP_ORIGIN,
    NEXT_PUBLIC_SITE_URL: LIVE_APP_ORIGIN,
    SQUINT_LIVE_DOMAIN: LIVE_TEST_DOMAIN,
    SQUINT_LIVE_ALLOW_LOCAL: site.origin,
    ...extra,
  };
}

export interface LiveWorld extends FolderWorld {
  linked: Linked;
}

/**
 * A workspace with live websites on and website project `p1` at `siteUrl`, linked. Call
 * `vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET)` first, as for `folderWorld`.
 */
export async function liveWorld(siteUrl: string): Promise<LiveWorld> {
  forgetCheckedTickets();
  const world = await folderWorld(await migratedPglite(), "acme");
  await addProject(world, "p1");
  await setSiteUrl(world, siteUrl);
  await world.db.query("UPDATE workspaces SET live_proxy_enabled = true");
  return { ...world, linked: await linkProject(world, "p1") };
}

export function setSiteUrl(world: FolderWorld, url: string) {
  return world.db.query(
    `UPDATE projects SET source = jsonb_build_object('kind', 'url', 'url', $1::text) WHERE id = 'p1'`,
    [url],
  );
}
