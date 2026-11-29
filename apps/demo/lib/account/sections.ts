import type { IconName } from "@/components/ui/Icon";
import {
  ACCOUNT_MEMBERS_HREF,
  ACCOUNT_NOTIFICATIONS_HREF,
  ACCOUNT_PROFILE_HREF,
  ACCOUNT_STORAGE_HREF,
  ACCOUNT_WORKSPACE_HREF,
} from "../routes";

/**
 * The account settings' sections, in nav order. The workspace's need one, so
 * an account without one (the admin) sees only what's about the account itself.
 */
export interface AccountSection {
  href: string;
  label: string;
  icon: IconName;
  /** Shown only to an account that belongs to a workspace. */
  needsWorkspace: boolean;
}

export const ACCOUNT_SECTIONS: readonly AccountSection[] = [
  { href: ACCOUNT_PROFILE_HREF, label: "Profile", icon: "user", needsWorkspace: false },
  { href: ACCOUNT_NOTIFICATIONS_HREF, label: "Notifications", icon: "mail", needsWorkspace: true },
  { href: ACCOUNT_WORKSPACE_HREF, label: "Workspace", icon: "layers", needsWorkspace: true },
  { href: ACCOUNT_MEMBERS_HREF, label: "Members", icon: "users", needsWorkspace: true },
  { href: ACCOUNT_STORAGE_HREF, label: "Storage", icon: "database", needsWorkspace: true },
];

/** The sections an account sees: all of them in a workspace, the account's own otherwise. */
export function sectionsFor(hasWorkspace: boolean): AccountSection[] {
  return ACCOUNT_SECTIONS.filter((section) => hasWorkspace || !section.needsWorkspace);
}
