import { cache } from "react";
import type { Invitation } from "../link-preview";
import { toClientBrand } from "./brand";
import { cardLogoUri, readOwnerBrandLogo } from "./brand-logo";
import {
  clientAccess,
  folderAccess,
  type ClientAccess,
  folderUnlocked,
  isPausedGuestToken,
  lockedShare,
  ownerBrand,
  standingLock,
  type BrandOwner,
} from "./folder-access";
import { folderClientView } from "./folder-listing";
import { reactorKeyOf } from "./reactor-cookie";
import { shareServices } from "./server";
import { clientView } from "./service";
import type { ShareStore } from "./store";
import type {
  ClientBrand,
  ClientView,
  FolderClientView,
  FolderLinkRecord,
  LockedShare,
} from "./types";

/**
 * What a guest's link opens to: the review, or, on a password-protected link
 * without a valid guest pass, only that it's locked, whose it is (the brand)
 * and the project's name (the folder's, behind a folder link's own password).
 */
export type GuestShare = { locked: false; view: ClientView } | ({ locked: true } & LockedShare);

/** What a folder link's own token opens to: its list, or its password screen. */
export type GuestFolder =
  { locked: false; view: FolderClientView } | ({ locked: true } & LockedShare);

/**
 * What a guest's link opens at this moment, for a request carrying
 * `cookieHeader`, or null when its token is unknown, revoked or expired, or
 * its project is in the trash, or its workspace is archived, waiting to be
 * deleted or suspended, or it's a project's token on a folder link it's no
 * longer on. Read once per request: the page and its metadata both ask.
 */
export const openGuestShare = cache(
  async (token: string, cookieHeader: string | null): Promise<GuestShare | null> => {
    const { store } = await shareServices();
    const now = Date.now();
    const access = await clientAccess(store, token, now);
    if (!access) return null;
    const lock = standingLock(cookieHeader, access, now);
    if (lock) return { locked: true, ...(await lockedAnswer(store, access, lock)) };
    const { share, folder } = access;
    const reactor = reactorKeyOf(cookieHeader, share.id);
    return { locked: false, view: await clientView(store, share, token, folder, reactor) };
  },
);

/** What a token's standing `lock` shows (`lockedShare`), with the share's company. */
export async function lockedAnswer(
  store: ShareStore,
  access: ClientAccess,
  lock: "folder" | "share",
): Promise<LockedShare> {
  return lockedShare(access, lock, toClientBrand(await store.brandOf(access.share.id)));
}

/**
 * What a folder link's own token opens at this moment: its list of projects, or, behind its own
 * password, its lock with the folder's name and the folder link's client name. Null when
 * it's no folder link's token, or the link doesn't answer.
 */
export const openGuestFolder = cache(
  async (token: string, cookieHeader: string | null): Promise<GuestFolder | null> => {
    const { store } = await shareServices();
    const now = Date.now();
    const link = await folderAccess(store, token);
    if (!link) return null;
    if (!folderUnlocked(cookieHeader, link, now)) {
      return { locked: true, ...(await lockedFolder(store, link)) };
    }
    return { locked: false, view: await folderClientView(store, link, token, now) };
  },
);

/** What a folder link's own token shows behind its password: the folder and its link's client. */
export async function lockedFolder(
  store: ShareStore,
  link: FolderLinkRecord,
): Promise<LockedShare> {
  const brand = toClientBrand(await store.folderBrand(link.id));
  return { brand, projectName: link.folderName, clientName: link.clientName };
}

/**
 * Whether a link that doesn't open (`openGuestShare` and `openGuestFolder`
 * are null) is only paused, its workspace suspended by the Squint admin: the
 * page then says the review isn't available right now. Its metadata and
 * preview card stay generic, as for any link that doesn't open, so a preview
 * never tells.
 */
export const isGuestSharePaused = cache(async (token: string): Promise<boolean> => {
  const { store } = await shareServices();
  return isPausedGuestToken(store, token, Date.now());
});

/** The company behind a guest's link, locked or not. */
export function guestBrand(guest: GuestShare | GuestFolder): ClientBrand {
  return guest.locked ? guest.brand : guest.view.brand;
}

/**
 * Who invites whom to review what; null on an anonymous share, which keeps the
 * generic preview. Password-protected or not, locked or not, the same.
 */
export function invitationOf(guest: GuestShare | null): Invitation | null {
  if (!guest) return null;
  const brand = guestBrand(guest);
  if (!brand.custom) return null;
  const project = guest.locked ? guest.projectName : guest.view.project.name;
  const client = guest.locked ? guest.clientName : guest.view.clientName;
  return { company: brand.name, project, client };
}

/** A folder link's invitation: the company, the folder link's client, and the folder's name. */
export function folderInvitationOf(guest: GuestFolder | null): Invitation | null {
  if (!guest) return null;
  const brand = guestBrand(guest);
  if (!brand.custom) return null;
  const project = guest.locked ? guest.projectName : guest.view.folderName;
  const client = guest.locked ? guest.clientName : guest.view.clientName;
  return { company: brand.name, project, client, folder: true };
}

export interface InvitationCard extends Invitation {
  color: string | null;
  /** The logo as a data URI the card can draw; null when there's none or it can't. */
  logoUri: string | null;
}

/**
 * Who a guest token invites to review what, without its password: a review link's project, a
 * folder project's (naming the folder link's client, never the project link's, D9; and the
 * folder, not the project, behind the folder link's own password, B3), or a folder link's
 * folder. Null when it opens nothing.
 */
async function invitationSubject(
  token: string,
): Promise<{ owner: BrandOwner; project: string; client: string | null } | null> {
  const { store } = await shareServices();
  const access = await clientAccess(store, token, Date.now());
  if (access) {
    const { share, folder } = access;
    const client = folder ? folder.clientName : share.clientName;
    const project = folder?.password ? folder.folderName : share.project.name;
    return { owner: { kind: "share", id: share.id }, project, client };
  }
  const link = await folderAccess(store, token);
  if (!link) return null;
  return {
    owner: { kind: "folder", id: link.id },
    project: link.folderName,
    client: link.clientName,
  };
}

/**
 * The link preview card of a workspace's link (a folder link's included),
 * password-protected or not; null for an anonymous one or one that doesn't
 * open (a paused one included).
 */
export async function invitationCard(token: string): Promise<InvitationCard | null> {
  const subject = await invitationSubject(token);
  if (!subject) return null;
  const { store } = await shareServices();
  const brand = await ownerBrand(store, subject.owner);
  if (!brand.custom) return null;
  const logo = brand.logoKey ? await readOwnerBrandLogo(store, subject.owner) : null;
  return {
    company: brand.name,
    project: subject.project,
    client: subject.client,
    color: brand.color,
    logoUri: logo && cardLogoUri(logo),
  };
}
