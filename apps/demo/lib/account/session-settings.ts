import { cache } from "react";
import { requireMember, requireSession } from "../auth/guards";
import { describeError } from "../auth/http";
import { findOwnWorkspace, type Membership } from "../auth/memberships";
import type { SessionUser } from "../auth/users";
import { database, type Database } from "../db/database";
import { loadClickUpSection, type ClickUpSection } from "../integrations/clickup/section";
import {
  loadNotificationSettings,
  type NotificationSettings,
} from "../notify/notification-settings";
import { avatarSrc, workspaceLogoSrc } from "../routes";
import { loadMembersData, type MembersData } from "../workspace/members/members-data";
import { sessionDeletionConfirm } from "./account-deletion";
import { avatarVersion } from "./avatar";
import type { SessionDeletion } from "./field-rules";
import type { StorageReport } from "./schemas";
import { loadStorageReport } from "./storage";
import { loadWorkspaceSettings, type WorkspaceSettings } from "./workspace-settings";

/**
 * What the account pages and the workspace shell read on the server for the
 * signed-in user, beyond the session itself.
 */

/**
 * The signed-in user's avatar's `?v=`, or null without one, without a
 * database, or when reading it fails (logged by kind only): the shell shows
 * the email alone then. One read per request.
 */
export const sessionAvatarVersion = cache(async (userId: string): Promise<string | null> => {
  const pending = database();
  if (!pending) return null;
  try {
    return await avatarVersion(await pending, userId);
  } catch (error) {
    console.error(`squint account: avatar read failed (${describeError(error)})`);
    return null;
  }
});

/**
 * What deleting the signed-in account asks to be typed, and for an owner
 * whether others still work in the workspace and how many invites it would
 * cancel (4.7); null when it can't be deleted from its settings (the admin's,
 * or one without an open workspace), without a database, or when reading it
 * fails (logged by kind only): the page leaves the card out then.
 */
export async function sessionDeletion(user: SessionUser): Promise<SessionDeletion | null> {
  const pending = database();
  if (!pending || user.role === "admin") return null;
  try {
    return await sessionDeletionConfirm(await pending, user, Date.now());
  } catch (error) {
    console.error(`squint account: deletion read failed (${describeError(error)})`);
    return null;
  }
}

/**
 * The profile's ClickUp card for the signed-in user, in the workspace they
 * work in; null outside one (the admin), without a database, or when reading
 * it fails (logged by kind only): the page leaves the card out then.
 */
export async function sessionClickUpSection(userId: string): Promise<ClickUpSection | null> {
  const pending = database();
  if (!pending) return null;
  try {
    const db = await pending;
    const membership = await findOwnWorkspace(db, userId);
    if (!membership) return null;
    return await loadClickUpSection(db, { userId, workspaceId: membership.workspaceId });
  } catch (error) {
    console.error(`squint account: clickup read failed (${describeError(error)})`);
    return null;
  }
}

/** `sessionAvatarVersion`, as the avatar's URL. */
export async function sessionAvatarSrc(userId: string): Promise<string | null> {
  const version = await sessionAvatarVersion(userId);
  return version && avatarSrc(version);
}

/** What the Overview's header shows of the workspace. */
export interface WorkspaceIdentity {
  name: string;
  /** `#rrggbb`, or null: the default mark takes magenta. */
  brandColor: string | null;
  /** The logo's URL, versioned so a new logo is a new URL; null without one. */
  logoSrc: string | null;
}

/**
 * The name, brand color and logo of a workspace the session's user is
 * already known to belong to (`loadSessionWorkspace` checked). If reading
 * them fails (logged by kind only), `name` alone: the header shows its default mark.
 */
export const sessionWorkspaceIdentity = cache(
  async (workspaceId: string, name: string): Promise<WorkspaceIdentity> => {
    const plain = { name, brandColor: null, logoSrc: null };
    const pending = database();
    if (!pending) return plain;
    try {
      const settings = await loadWorkspaceSettings(await pending, workspaceId);
      if (!settings) return plain;
      return {
        name: settings.name,
        brandColor: settings.brandColor,
        logoSrc: settings.logoVersion && workspaceLogoSrc(settings.logoVersion),
      };
    } catch (error) {
      console.error(`squint account: workspace identity read failed (${describeError(error)})`);
      return plain;
    }
  },
);

/** A settings page's data: ready; none (the admin, in no workspace); or unavailable, when reading failed. */
type PageRead<T> = ({ kind: "ready" } & T) | { kind: "none" } | { kind: "unavailable" };

/**
 * Reads a workspace settings page for the signed-in user: `read` gets the
 * workspace they belong to, once `requireMember` has checked it (outside the
 * try, so its redirect isn't taken for a failure). `read` answers null when
 * the workspace has gone. A failure is logged by kind only, with `what`.
 */
async function readOwnWorkspacePage<T>(
  what: string,
  read: (db: Database, membership: Membership, user: SessionUser) => Promise<T | null>,
): Promise<PageRead<T>> {
  const user = await requireSession();
  const pending = database();
  if (!pending) return { kind: "unavailable" };
  let membership;
  try {
    membership = await findOwnWorkspace(await pending, user.id);
  } catch (error) {
    console.error(`squint account: ${what} read failed (${describeError(error)})`);
    return { kind: "unavailable" };
  }
  if (!membership) return { kind: "none" };
  await requireMember(membership.workspaceId);
  try {
    const value = await read(await pending, membership, user);
    return value ? { kind: "ready", ...value } : { kind: "none" };
  } catch (error) {
    console.error(`squint account: ${what} read failed (${describeError(error)})`);
    return { kind: "unavailable" };
  }
}

/** The workspace settings page: the settings of the signed-in user's workspace, and whether they own it. */
export type WorkspaceSettingsPage = PageRead<{ settings: WorkspaceSettings; isOwner: boolean }>;

export function loadWorkspaceSettingsPage(): Promise<WorkspaceSettingsPage> {
  return readOwnWorkspacePage("workspace settings", async (db, membership) => {
    const settings = await loadWorkspaceSettings(db, membership.workspaceId);
    return settings && { settings, isOwner: membership.role === "owner" };
  });
}

/** The Storage page: the report on the signed-in user's workspace, for any member. */
export type StoragePage = PageRead<{ report: StorageReport }>;

export function loadStoragePage(): Promise<StoragePage> {
  return readOwnWorkspacePage("storage", async (db, membership) => ({
    report: await loadStorageReport(db, membership.workspaceId),
  }));
}

/**
 * The Members page: the signed-in user's workspace's people, as
 * `loadMembersData` shows them to this user. Read fresh on every render, with
 * invite links only for those who may manage invites.
 */
export type MembersPage = PageRead<{
  members: MembersData;
  /** When it was read (epoch ms): "Expires in" counts from it until the browser's clock takes over. */
  readAt: number;
}>;

export function loadMembersPage(): Promise<MembersPage> {
  return readOwnWorkspacePage("members", async (db, membership, user) => {
    const readAt = Date.now();
    return { members: await loadMembersData(db, user.id, membership, readAt), readAt };
  });
}

/** Account → Notifications: the signed-in member's own client activity emails in their workspace. */
export type NotificationsPage = PageRead<{ settings: NotificationSettings }>;

export function loadNotificationsPage(): Promise<NotificationsPage> {
  return readOwnWorkspacePage("notifications", async (db, membership, user) => {
    const member = { userId: user.id, workspaceId: membership.workspaceId };
    const settings = await loadNotificationSettings(db, member);
    return settings && { settings };
  });
}
