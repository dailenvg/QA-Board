"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";
import type { AccountSection } from "@/lib/account/sections";
import { staggerGroup, useRevealVariants } from "@/lib/motion";
import { AccountNav } from "./AccountNav";

interface AccountLayoutProps {
  sections: readonly AccountSection[];
  children: ReactNode;
  /** On top in the app layout: who is signed in and their menu, which the sidebar has on desktop. */
  profile?: ReactNode;
  /** Under the nav on wide screens (who is signed in, for an account with no sidebar). */
  aside?: ReactNode;
  /** Above the title: the way back to where this account works (the admin's panel). */
  back?: ReactNode;
}

const GROUP = staggerGroup();

/**
 * The account settings: title and section nav, then the open section. In a workspace the app
 * layout's header names the page, so the title is only read out there.
 */
export function AccountLayout({
  sections,
  children,
  profile = null,
  aside = null,
  back = null,
}: AccountLayoutProps) {
  const variants = useRevealVariants();
  const hasWorkspace = sections.some((section) => section.needsWorkspace);
  return (
    <motion.div
      variants={GROUP}
      initial="hidden"
      animate="visible"
      // overflow-anchor: on a reload Chrome puts back what it was anchored to, and there these
      // start lower than they end (the reveal's rise), which would leave the page scrolled a little.
      className="flex w-full flex-col gap-6 lg:flex-row lg:items-start lg:gap-8 app:[overflow-anchor:none]"
    >
      <motion.div
        variants={variants}
        className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-[calc(var(--app-header-space)+1rem)] lg:w-64 lg:shrink-0"
      >
        {back}
        {profile ? (
          <div data-testid="account-profile" className="desktop:hidden">
            {profile}
          </div>
        ) : null}
        <div className="flex flex-col gap-1 px-2">
          <h1 className={`text-display font-bold ${hasWorkspace ? "app:sr-only" : ""}`}>Account</h1>
          <p className="text-body text-muted" data-testid="account-summary">
            {hasWorkspace
              ? "Your profile, how you sign in, and your workspace and its people."
              : "Your profile and how you sign in."}
          </p>
        </div>
        <AccountNav sections={sections} />
        {aside}
      </motion.div>
      <motion.div variants={variants} className="flex max-w-2xl min-w-0 flex-1 flex-col">
        {children}
      </motion.div>
    </motion.div>
  );
}
