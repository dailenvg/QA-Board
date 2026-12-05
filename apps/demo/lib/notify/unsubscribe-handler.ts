import { z } from "zod";
import { seeOther } from "../auth/form-post";
import { crossSiteRefusal, describeError, isCrossSite } from "../auth/http";
import { database } from "../db/database";
import { UNSUBSCRIBE_PAGE, unsubscribePageHref } from "../routes";
import { json, rateLimit, readBytes, readJson } from "../share/http";
import { isJsonRequest } from "../workspace/http";
import { unsubscribe } from "./unsubscribe";

/**
 * The unsubscribe endpoint that emails' `List-Unsubscribe` header names.
 * Two callers POST to it, and neither has a session: a mail provider's
 * one-click (RFC 8058, the token in `?t=`), and the unsubscribe page's
 * button. A GET (a person or a scanner opening the link) only goes on to the
 * page, so following a link never unsubscribes anyone.
 */

/** The one-click body RFC 8058 has providers send, as `List-Unsubscribe-Post` says. */
const ONE_CLICK = { key: "List-Unsubscribe", value: "One-Click" } as const;

/** The form's one field fits in far less. */
const MAX_FORM_BYTES = 4 * 1024;

/** The page's button: the link's token. A real one is under 200 characters. */
const pageSchema = z.object({ token: z.string().min(1).max(512) });

const FORM_TYPES = ["application/x-www-form-urlencoded", "multipart/form-data"];

function contentType(request: Request): string {
  return request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
}

/** Whether the body is RFC 8058's `List-Unsubscribe=One-Click`, in either form encoding. */
async function isOneClick(request: Request): Promise<boolean> {
  const bytes = await readBytes(request, MAX_FORM_BYTES);
  if (!bytes) return false;
  const type = request.headers.get("content-type") ?? "";
  try {
    const form = await new Response(new Uint8Array(bytes), {
      headers: { "content-type": type },
    }).formData();
    return form.get(ONE_CLICK.key) === ONE_CLICK.value;
  } catch {
    return false;
  }
}

type TokenRead =
  { ok: true; token: string; via: "one-click" | "page" } | { ok: false; response: Response };

/**
 * The token, by who's asking: a form post must be the one-click body, with
 * the token in `?t=` (providers post from anywhere, so no Origin check: the
 * token is the proof); JSON `{ token }` comes from the page, so only from
 * this site. Anything else is 415.
 */
async function readToken(request: Request): Promise<TokenRead> {
  if (FORM_TYPES.includes(contentType(request))) {
    if (!(await isOneClick(request))) {
      return { ok: false, response: json({ error: "invalid", field: ONE_CLICK.key }, 400) };
    }
    const token = new URL(request.url).searchParams.get("t") ?? "";
    return { ok: true, token, via: "one-click" };
  }
  if (!isJsonRequest(request)) {
    return { ok: false, response: json({ error: "unsupported-media-type" }, 415) };
  }
  if (isCrossSite(request)) return { ok: false, response: crossSiteRefusal() };
  const body = await readJson(request, pageSchema);
  return body.ok ? { ok: true, token: body.value.token, via: "page" } : body;
}

/**
 * `POST /api/notify/unsubscribe`: turns the token's emails Off (client
 * activity, or mentions and assignments, by its kind) and takes the person
 * out of that kind's untried sends (`unsubscribe`). Idempotent. The
 * one-click answers `{ ok: true }`; the page gets `{ workspaceName, kind }`.
 * 404 `invalid` for a token that doesn't verify or whose workspace is gone,
 * 503 without a database, 500 if storage fails (logged by kind only), and a
 * per-address limit (`notifyUnsubscribe`).
 */
export async function handleUnsubscribe(request: Request): Promise<Response> {
  const limited = rateLimit(request, "notifyUnsubscribe");
  if (limited) return limited;
  const read = await readToken(request);
  if (!read.ok) return read.response;
  const pending = database();
  if (!pending) return json({ error: "not-configured" }, 503);
  try {
    const done = await unsubscribe(await pending, read.token);
    if (!done) return json({ error: "invalid" }, 404);
    return json(read.via === "one-click" ? { ok: true } : done);
  } catch (error) {
    console.error(`squint notify: unsubscribe failed (${describeError(error)})`);
    return json({ error: "storage" }, 500);
  }
}

/**
 * `GET /api/notify/unsubscribe?t=`: a 303 to the unsubscribe page with the
 * same token, which asks before changing anything. Same per-address limit.
 */
export function unsubscribeRedirect(request: Request): Response {
  const limited = rateLimit(request, "notifyUnsubscribe");
  if (limited) return limited;
  const token = new URL(request.url).searchParams.get("t");
  return seeOther(token ? unsubscribePageHref(token) : UNSUBSCRIBE_PAGE);
}
