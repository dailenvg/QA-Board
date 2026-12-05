import { splitFolderToken } from "./folder-token";
import { verifyGuestPass } from "./guest-pass";
import { clientShare, isPausedShare, live } from "./service";
import type { ShareStore } from "./store";
import { hashSecret, isSecretShape, secretMatches } from "./tokens";
import type { ShareBrand } from "./brand";
import type { ClientBrand, FolderLinkRecord, LockedShare, ShareRecord, StoredBlob } from "./types";

/**
 * THE one guest access point for review links and folder links (4b-4 §5.1, R4). Every guest
 * route (`asClient`, `asFolderGuest`), the shared page and its metadata (`openGuestShare`,
 * `openGuestFolder`), the paused check and the preview card (`invitationCard`) resolve a token
 * here, never with `clientShare` directly (a source test keeps it so). A project on a folder link
 * opens only by the entry rule (`folder-entries.ts`), checked on every request; anything else
 * answers as an unknown token does.
 */

/** What a guest's token opens: a share, and the folder link it was opened through, if any. */
export interface ClientAccess {
  share: ShareRecord;
  folder: FolderLinkRecord | null;
}

/**
 * What a guest's token opens at `now`: a review link's token, its share; a project's token on a
 * folder link (`<folderToken>.<entryKey>`), that project's share by the entry rule, with the
 * folder link. Unknown, revoked, expired, closed and every way off a folder link all look the
 * same: null. A bare folder token opens nothing here (`folderAccess` opens its list).
 */
export async function clientAccess(
  store: ShareStore,
  token: string,
  now: number,
): Promise<ClientAccess | null> {
  const composite = splitFolderToken(token);
  if (!composite) {
    const share = await clientShare(store, token, now);
    return share && { share, folder: null };
  }
  const { folderToken, entryKey } = composite;
  const found = await store.folderEntry(hashSecret(folderToken), entryKey);
  if (!found || !secretMatches(folderToken, found.link.tokenHash)) return null;
  const share = live(found.share, now);
  return share && { share, folder: found.link };
}

/**
 * Whether a token that opens nothing (`clientAccess` is null) is only paused: its workspace is
 * suspended. A project's token on a folder link is paused with its folder link.
 */
export async function isPausedAccess(
  store: ShareStore,
  token: string,
  now: number,
): Promise<boolean> {
  const composite = splitFolderToken(token);
  return composite
    ? isPausedFolder(store, composite.folderToken)
    : isPausedShare(store, token, now);
}

/** The folder link behind a bare folder token while it answers; null otherwise. */
export async function folderAccess(
  store: ShareStore,
  token: string,
): Promise<FolderLinkRecord | null> {
  if (!isSecretShape(token)) return null;
  const link = await store.folderLink(hashSecret(token));
  return link && secretMatches(token, link.tokenHash) ? link : null;
}

/** Whether a bare folder token's link that doesn't answer is only paused. */
export async function isPausedFolder(store: ShareStore, token: string): Promise<boolean> {
  if (!isSecretShape(token)) return false;
  const link = await store.pausedFolderLink(hashSecret(token));
  return link !== null && secretMatches(token, link.tokenHash);
}

/** A folder link's guest pass id: its own namespace, apart from every share's (A7). */
export const folderPassId = (linkId: string) => `folder:${linkId}`;

/** Whether a request carrying `cookieHeader` holds the folder link's pass (true without a password). */
export function folderUnlocked(
  cookieHeader: string | null,
  folder: FolderLinkRecord,
  now: number,
): boolean {
  return verifyGuestPass(
    cookieHeader,
    { id: folderPassId(folder.id), password: folder.password },
    now,
  );
}

/**
 * Which password still stands between a request and what its token opens, in order (B3): the
 * folder link's first, then the project's own (D8); null once neither does.
 */
export function standingLock(
  cookieHeader: string | null,
  { share, folder }: ClientAccess,
  now: number,
): "folder" | "share" | null {
  if (folder && !folderUnlocked(cookieHeader, folder, now)) return "folder";
  return verifyGuestPass(cookieHeader, share, now) ? null : "share";
}

/**
 * What a locked token shows: the folder's lock names the folder, a project's names the project;
 * through a folder link, both name the folder link's client, never the project link's (D9).
 */
export function lockedShare(
  { share, folder }: ClientAccess,
  lock: "folder" | "share",
  brand: ClientBrand,
): LockedShare {
  return {
    brand,
    projectName: lock === "folder" && folder ? folder.folderName : share.project.name,
    clientName: folder ? folder.clientName : share.clientName,
  };
}

/** Whose brand a guest token shows, locked or not: the share it opens, or a folder link's. */
export type BrandOwner = { kind: "share"; id: string } | { kind: "folder"; id: string };

/**
 * The brand behind any guest token, password or not (the brand is all a locked link shows): the
 * share a review link's or a folder project's token opens, else a bare folder token's link.
 */
export async function guestBrandOwner(
  store: ShareStore,
  token: string,
  now: number,
): Promise<BrandOwner | null> {
  const access = await clientAccess(store, token, now);
  if (access) return { kind: "share", id: access.share.id };
  const link = await folderAccess(store, token);
  return link && { kind: "folder", id: link.id };
}

/** Whether a guest token that opens nothing, a bare folder token included, is only paused. */
export async function isPausedGuestToken(
  store: ShareStore,
  token: string,
  now: number,
): Promise<boolean> {
  if (await isPausedAccess(store, token, now)) return true;
  return !splitFolderToken(token) && isPausedFolder(store, token);
}

/** The brand of a guest token's owner (`guestBrandOwner`). */
export function ownerBrand(store: ShareStore, owner: BrandOwner): Promise<ShareBrand> {
  return owner.kind === "share" ? store.brandOf(owner.id) : store.folderBrand(owner.id);
}

/** The logo file of a guest token's owner, as `ShareStore.brandLogo`. */
export function ownerBrandLogo(store: ShareStore, owner: BrandOwner): Promise<StoredBlob | null> {
  return owner.kind === "share" ? store.brandLogo(owner.id) : store.folderBrandLogo(owner.id);
}
