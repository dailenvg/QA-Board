/**
 * Where Squint is served publicly: the app's own domain, which Vercel serves
 * directly (link unfurlers such as ClickUp often don't follow a redirect for a
 * preview image). Other Vercel deployments sit behind Vercel's login.
 */
export const PRODUCTION_SITE_URL = "https://squintreview.app";

/**
 * The public website's registrable domain. squintreview.com and every
 * subdomain of it belong to the website (its own repo and Vercel project),
 * never to the app, and nothing in this repo routes them. The website handles
 * old app links sent from squintreview.com, and proxies 11 paths back to the
 * app, which must keep serving them at the same URLs: unsubscribe, email
 * crops, the three brand icons, and the `/s` and `/p` link card images.
 */
export const WEBSITE_DOMAIN = "squintreview.com";

const LOCAL_SITE_URL = "http://localhost:3000";

/** Reads NEXT_PUBLIC_SITE_URL, VERCEL_ENV and VERCEL_URL. */
type SiteEnv = Readonly<Record<string, string | undefined>>;

/** `squint.example` or `https://squint.example`: hosts without a scheme get https. */
function withScheme(origin: string): URL {
  return new URL(/^https?:\/\//i.test(origin) ? origin : `https://${origin}`);
}

/**
 * The origin absolute links are built on (link preview images, Open Graph URLs):
 * `NEXT_PUBLIC_SITE_URL` when set, the custom domain on production builds, the
 * deployment's own host on other Vercel builds, and localhost everywhere else.
 */
export function siteUrl(env: SiteEnv = process.env): URL {
  const configured = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) return withScheme(configured);
  if (env.VERCEL_ENV === "production") return new URL(PRODUCTION_SITE_URL);
  const deployment = env.VERCEL_URL?.trim();
  if (deployment) return withScheme(deployment);
  return new URL(LOCAL_SITE_URL);
}
