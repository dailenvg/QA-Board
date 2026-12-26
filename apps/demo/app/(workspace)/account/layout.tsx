import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AccountLayout } from "@/components/account/AccountLayout";
import { AccountShell } from "@/components/account/AccountShell";
import { BackToAdmin } from "@/components/admin/BackToAdmin";
import { ProfileCard } from "@/components/auth/ProfileCard";
import { sectionsFor } from "@/lib/account/sections";
import { sessionAvatarSrc } from "@/lib/account/session-settings";
import { loadSessionWorkspace } from "@/lib/workspace/session-workspace";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Account settings. In a workspace they sit in its sidebar shell (the parent
 * layout's), with the account card on top where the app layout has no sidebar
 * to hold it; an account in none (the admin) gets a slim shell of its own,
 * with only the sections about the account itself, and for the admin a way
 * back to the admin panel.
 */
export default async function AccountSettingsLayout({ children }: { children: ReactNode }) {
  const session = await loadSessionWorkspace();
  const profile = (
    <ProfileCard
      email={session.user.email}
      name={session.user.name}
      avatarSrc={await sessionAvatarSrc(session.user.id)}
      admin={session.user.role === "admin"}
    />
  );
  if (session.kind !== "none") {
    return (
      <AccountLayout sections={sectionsFor(true)} profile={profile}>
        {children}
      </AccountLayout>
    );
  }
  return (
    <AccountShell>
      <AccountLayout
        sections={sectionsFor(false)}
        back={session.user.role === "admin" ? <BackToAdmin /> : null}
        aside={profile}
      >
        {children}
      </AccountLayout>
    </AccountShell>
  );
}
