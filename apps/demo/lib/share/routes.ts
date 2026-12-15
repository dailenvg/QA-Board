import { apiAccount } from "../auth/guards";
import { findMembership } from "../auth/memberships";
import { refusalFor, type Permission } from "../auth/permissions";
import { refuseForeignWrite } from "../auth/same-origin";
import {
  clientAccess,
  folderAccess,
  type ClientAccess,
  folderUnlocked,
  guestBrandOwner,
  isPausedAccess,
  isPausedFolder,
  isPausedGuestToken,
  standingLock,
  type BrandOwner,
} from "./folder-access";
import {
  guardStorage,
  notFound,
  passwordRequired,
  paused,
  rateLimit,
  type LimitName,
} from "./http";
import { OWNER_KEY_HEADER } from "./http-headers";
import { shareServices, type ShareServices } from "./server";
import { ownerShare } from "./service";
import type { FolderLinkRecord, ShareRecord } from "./types";

export interface ShareContext {
  services: ShareServices;
  share: ShareRecord;
  /** The folder link a guest opened the share through (4b-4); null on its own link, and for owners. */
  folder: FolderLinkRecord | null;
}

type Handler = (context: ShareContext) => Promise<Response>;

/**
 * For a workspace's share, the key isn't enough: every member's browser holds
 * it, so a member who has left could keep one. The session (the cookie, sent
 * same-origin) must be a member of the share's workspace, a 404 otherwise,
 * and allow `permission` when there is one (403 `not-allowed` or
 * `owner-only`). An anonymous share has no workspace: its key is enough.
 */
async function memberRefusal(
  request: Request,
  share: ShareRecord,
  permission: Permission | undefined,
): Promise<Response | null> {
  if (!share.workspaceId) return null;
  const account = await apiAccount(request);
  if (!account.ok) return notFound();
  const membership = await findMembership(account.db, account.user.id, share.workspaceId);
  if (!membership) return notFound();
  return permission ? refusalFor(membership, permission) : null;
}

/**
 * A write not sent by the app's own pages (403 `cross-site`, `refuseForeignWrite`), then the rate
 * limit, then the owner key from `x-squint-owner-key`, then for a
 * workspace's share the session's membership of it (`memberRefusal`, with
 * `permission` when the route names one); anything wrong (expired share
 * included) is a plain 404, and a storage failure a JSON 500.
 */
export async function asOwner(
  request: Request,
  shareId: string,
  limit: LimitName,
  run: Handler,
  { permission }: { permission?: Permission } = {},
): Promise<Response> {
  const refused = refuseForeignWrite(request);
  if (refused) return refused;
  const limited = rateLimit(request, limit);
  if (limited) return limited;
  return guardStorage(async () => {
    const services = await shareServices();
    const key = request.headers.get(OWNER_KEY_HEADER);
    const share = await ownerShare(services.store, shareId, key, Date.now());
    if (!share) return notFound();
    return (
      (await memberRefusal(request, share, permission)) ?? run({ services, share, folder: null })
    );
  });
}

/**
 * A write not sent by the app's own pages (403 `cross-site`, `refuseForeignWrite`: a live
 * website's script must not write as the guest), then the rate limit, then the token from the
 * path (`clientAccess`: a review link's, or a project's on a
 * folder link); unknown, revoked, expired or off its folder link is a plain 404, paused (its
 * workspace suspended) a 404 `paused`, and a storage failure a JSON 500. Then the password gates,
 * the folder link's first, then the project link's own (`standingLock`, B3): without a valid
 * guest pass, 401 `password-required`. What a locked link may still show has its own wrapper:
 * the company's logo (`asBrandGuest`) and the unlock route (`asGuestLock`).
 */
export async function asClient(
  request: Request,
  token: string,
  limit: LimitName,
  run: Handler,
): Promise<Response> {
  const refused = refuseForeignWrite(request);
  if (refused) return refused;
  const limited = rateLimit(request, limit);
  if (limited) return limited;
  return guardStorage(async () => {
    const services = await shareServices();
    const now = Date.now();
    const access = await clientAccess(services.store, token, now);
    if (!access) return (await isPausedAccess(services.store, token, now)) ? paused() : notFound();
    if (standingLock(request.headers.get("cookie"), access, now)) return passwordRequired();
    return run({ services, ...access });
  });
}

/**
 * Which password a guest's unlock is for, in the gates' order (B3): the folder link's, while it
 * stands, for its own token or a project's on it (`access`); else the review link's own.
 */
export type GuestLock =
  | { kind: "folder"; folder: FolderLinkRecord; access: ClientAccess | null }
  | { kind: "share"; access: ClientAccess };

/**
 * `asClient` for the unlock route: any guest token, a bare folder token included, resolved to the
 * password that stands first (`standingLock`): a project's token behind its folder link's
 * password unlocks the folder link, and only then the project's own. Unknown answers 404, paused
 * 404 `paused`.
 */
export async function asGuestLock(
  request: Request,
  token: string,
  limit: LimitName,
  run: (context: { services: ShareServices; lock: GuestLock }) => Promise<Response>,
): Promise<Response> {
  const limited = rateLimit(request, limit);
  if (limited) return limited;
  return guardStorage(async () => {
    const services = await shareServices();
    const now = Date.now();
    const access = await clientAccess(services.store, token, now);
    if (access) {
      const { folder } = access;
      if (folder && standingLock(request.headers.get("cookie"), access, now) === "folder") {
        return run({ services, lock: { kind: "folder", folder, access } });
      }
      return run({ services, lock: { kind: "share", access } });
    }
    const folder = await folderAccess(services.store, token);
    if (folder) return run({ services, lock: { kind: "folder", folder, access: null } });
    return (await isPausedGuestToken(services.store, token, now)) ? paused() : notFound();
  });
}

export interface FolderContext {
  services: ShareServices;
  link: FolderLinkRecord;
}

/**
 * `asClient` for a folder link's own routes, by its bare token (`folderAccess`): a project's
 * token, a review link's or an unknown one is a plain 404, a paused link a 404 `paused`. Then the
 * folder link's password gate (401 `password-required` without its pass).
 */
export async function asFolderGuest(
  request: Request,
  token: string,
  limit: LimitName,
  run: (context: FolderContext) => Promise<Response>,
): Promise<Response> {
  const limited = rateLimit(request, limit);
  if (limited) return limited;
  return guardStorage(async () => {
    const services = await shareServices();
    const now = Date.now();
    const link = await folderAccess(services.store, token);
    if (!link) return (await isPausedFolder(services.store, token)) ? paused() : notFound();
    if (!folderUnlocked(request.headers.get("cookie"), link, now)) return passwordRequired();
    return run({ services, link });
  });
}

/**
 * A company's brand through any guest token, password or not (the brand is all a locked link
 * shows): a review link's, a folder project's, or a bare folder token (`guestBrandOwner`).
 * Unknown answers 404, paused 404 `paused`.
 */
export async function asBrandGuest(
  request: Request,
  token: string,
  run: (context: { services: ShareServices; owner: BrandOwner }) => Promise<Response>,
): Promise<Response> {
  const limited = rateLimit(request, "clientRead");
  if (limited) return limited;
  return guardStorage(async () => {
    const services = await shareServices();
    const now = Date.now();
    const owner = await guestBrandOwner(services.store, token, now);
    if (owner) return run({ services, owner });
    return (await isPausedGuestToken(services.store, token, now)) ? paused() : notFound();
  });
}
