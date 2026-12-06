import { NextResponse } from "next/server";
import { clientAddress } from "@/lib/capture/rate-limit";
import { crossSiteRefusal, isCrossSite, LoggableError } from "@/lib/auth/http";
import { database } from "@/lib/db/database";
import { folderUnlocked, standingLock } from "@/lib/share/folder-access";
import { guestPassCookieOptions, verifyGuestPass } from "@/lib/share/guest-pass";
import { lockedAnswer, lockedFolder } from "@/lib/share/guest-share";
import { json, readJson } from "@/lib/share/http";
import { asGuestLock, type GuestLock } from "@/lib/share/routes";
import { unlockSchema } from "@/lib/share/schemas";
import type { ShareStore } from "@/lib/share/store";
import type { LockedShare } from "@/lib/share/types";
import { unlockFolder, unlockShare } from "@/lib/share/unlock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

const NO_STORE = { "cache-control": "no-store" };

/** Only a link in Postgres can have a password, so a protected one always has a database. */
function requireDatabase() {
  const pending = database();
  if (!pending) throw new LoggableError("A protected share without a database");
  return pending;
}

/**
 * After a folder link's password on a project's token: the project's own lock when its link has
 * a password the request holds no pass for (D8), so the guest is asked for it next; else null.
 */
async function nextLock(
  store: ShareStore,
  lock: GuestLock,
  cookieHeader: string | null,
  now: number,
): Promise<LockedShare | null> {
  if (lock.kind !== "folder" || !lock.access) return null;
  if (verifyGuestPass(cookieHeader, lock.access.share, now)) return null;
  return lockedAnswer(store, lock.access, "share");
}

/**
 * `POST { password }`: a guest unlocks a password-protected link. The password that stands first
 * is the one checked (B3): a folder link's, for its own token or a project's on it while the
 * request holds no pass for it, else the review link's own. The right password sets its guest
 * pass (an HttpOnly cookie, 12 hours) and answers `{ passExpiresAt, locked }`, where `locked` is
 * the project's own lock still to come after a folder link's password (D8), or null; a link
 * without a password answers `{ passExpiresAt: null, locked: null }` and sets nothing. 401
 * `wrong-password` (counted); 429 `rate-limited` with `Retry-After` (and `retryAfterSeconds`)
 * after 5 wrong passwords for the link, or 30 for any links, review and folder links together,
 * from one address in 15 minutes; 404 like any unknown link; 403 `cross-site` from another site.
 */
export async function POST(request: Request, { params }: Params) {
  const { token } = await params;
  if (isCrossSite(request)) return crossSiteRefusal();
  return asGuestLock(request, token, "clientUnlock", async ({ services, lock }) => {
    const body = await readJson(request, unlockSchema);
    if (!body.ok) return body.response;
    const now = Date.now();
    const attempt = { password: body.value.password, ip: clientAddress(request.headers) };
    const result =
      lock.kind === "folder"
        ? await unlockFolder(requireDatabase, lock.folder, attempt, now)
        : await unlockShare(requireDatabase, lock.access.share, attempt, now);
    if (result.ok) {
      const { pass } = result;
      const locked = await nextLock(services.store, lock, request.headers.get("cookie"), now);
      const response = NextResponse.json(
        { passExpiresAt: pass?.expiresAt ?? null, locked },
        { headers: NO_STORE },
      );
      if (pass) {
        response.cookies.set(
          pass.name,
          pass.value,
          guestPassCookieOptions(new URL(request.url), pass),
        );
      }
      return response;
    }
    if (result.reason === "wrong-password") return json({ error: "wrong-password" }, 401);
    return Response.json(
      { error: "rate-limited", retryAfterSeconds: result.retryAfterSeconds },
      { headers: { ...NO_STORE, "retry-after": String(result.retryAfterSeconds) }, status: 429 },
    );
  });
}

/**
 * The lock that stands first for a guest holding `cookieHeader` (`standingLock`, B3), as its
 * password screen names it, or null: a bare folder token's is the folder link's own.
 */
async function firstLock(
  store: ShareStore,
  lock: GuestLock,
  cookieHeader: string | null,
  now: number,
): Promise<LockedShare | null> {
  const { access } = lock;
  if (!access) {
    if (lock.kind !== "folder" || folderUnlocked(cookieHeader, lock.folder, now)) return null;
    return lockedFolder(store, lock.folder);
  }
  const standing = standingLock(cookieHeader, access, now);
  return standing && lockedAnswer(store, access, standing);
}

/**
 * `GET`: the lock that stands first for this request now (B3), as its password screen names it:
 * `{ locked }`, the folder link's while a project's token, or the folder link's own, has no pass
 * for it, else the review link's own while there's none for that, else null. For a review that
 * asked for its password again: a new folder password locks a project opened through the folder
 * link behind the folder's lock, never the project's. Ungated, as the lock screen is; any guest
 * token the unlock `POST` takes, a bare folder token included; 404 like any unknown link.
 */
export async function GET(request: Request, { params }: Params) {
  const { token } = await params;
  return asGuestLock(request, token, "clientRead", async ({ services, lock }) => {
    const cookieHeader = request.headers.get("cookie");
    return json({ locked: await firstLock(services.store, lock, cookieHeader, Date.now()) });
  });
}
