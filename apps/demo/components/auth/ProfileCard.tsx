"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ACCOUNT_HREF, ADMIN_HREF, isAccountPath, isAdminPath } from "@/lib/routes";
import { applyTheme } from "@/lib/theme";
import { useTheme } from "@/lib/use-theme";
import { useCompanyBadge } from "@/lib/workspace-client/use-company-badge";
import { Menu, type MenuItem } from "../ui/Menu";
import { PersonAvatar } from "../ui/PersonAvatar";

interface ProfileCardProps {
  /** Who is signed in. */
  email: string;
  /** Their name, shown over the email and used for their initials; null uses the email. */
  name: string | null;
  /** Their photo's URL; null without one. */
  avatarSrc?: string | null;
  /** The Squint admin: their own default mark without a photo. */
  admin?: boolean;
  /** No card behind it: for the sidebar's foot, where a separator sets it apart instead. */
  bare?: boolean;
}

/** Tinted while an account page is open, so the way back there shows where you are. */
const CURRENT_TRIGGER_CLASS =
  "grid size-11 place-items-center rounded-pill bg-brand-soft text-brand-text transition-colors hover:bg-hover pointer-fine:active:bg-seg active:press-tint aria-expanded:bg-hover";

/**
 * Shows who is signed in (photo or default mark, with the company badge in a workspace, name and
 * email), with a menu for the admin panel (the admin only), account settings, dark mode and Sign out. Sign out is a plain form
 * post to the logout route, which redirects to /login.
 */
export function ProfileCard({
  email,
  name,
  avatarSrc = null,
  admin = false,
  bare = false,
}: ProfileCardProps) {
  const [pending, setPending] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const theme = useTheme();
  const pathname = usePathname();
  const onAccount = isAccountPath(pathname);
  const badge = useCompanyBadge();

  // Back from /login, the browser may restore this page from its cache with Sign out still
  // "Signing out…" and inert. Reset it so it works again.
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(false);
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  const submit = (event: FormEvent) => {
    if (pending) event.preventDefault();
    else setPending(true);
  };

  const items: MenuItem[] = [
    ...(admin
      ? [
          {
            label: "Admin",
            icon: "shield",
            href: ADMIN_HREF,
            current: isAdminPath(pathname),
            testId: "admin-link",
          } satisfies MenuItem,
        ]
      : []),
    { label: "Account", icon: "user", href: ACCOUNT_HREF, current: onAccount },
    {
      label: "Dark mode",
      icon: "moon",
      kind: "checkbox",
      checked: theme === "dark",
      onSelect: () => applyTheme(theme === "dark" ? "light" : "dark"),
    },
    {
      id: "sign-out",
      label: pending ? "Signing out…" : "Sign out",
      icon: "logOut",
      danger: true,
      separatorBefore: true,
      // Open while it works, so the pending label shows until /login replaces the page.
      keepOpen: true,
      busy: pending,
      testId: "sign-out",
      onSelect: () => form.current?.requestSubmit(),
    },
  ];

  return (
    <div
      className={`flex min-w-0 items-center gap-3 text-left ${bare ? "py-1 pl-2" : "rounded-card bg-card py-2 pr-2 pl-4 app:flex-wrap"}`}
    >
      <PersonAvatar
        src={avatarSrc}
        person={admin ? "admin" : "member"}
        badge={badge}
        surface={bare ? "panel" : "card"}
        photoTestId="account-avatar"
        initialsTestId="account-initials"
      />
      {/* In the app layout the whole of it shows, wrapped; with large text the menu drops below. */}
      <span className="flex min-w-0 flex-1 flex-col app:basis-20 app:wrap-anywhere">
        <span className="sr-only">Signed in as </span>
        {name ? (
          <span className="text-body font-medium desktop:truncate" title={name}>
            {name}
          </span>
        ) : null}
        {/* Without a name, the email is the first line: it takes the name's weight. */}
        <span
          className={`desktop:truncate ${name ? "text-meta text-muted" : "text-body font-medium"}`}
          title={email}
        >
          {email}
        </span>
      </span>
      <Menu
        label="Account menu"
        icon="moreVertical"
        items={items}
        placement="above"
        testId="account-menu"
        triggerClassName={onAccount ? CURRENT_TRIGGER_CLASS : undefined}
        className="ml-auto shrink-0"
      />
      <form ref={form} action="/api/auth/logout" method="post" onSubmit={submit} hidden />
    </div>
  );
}
