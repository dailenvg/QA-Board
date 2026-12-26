"use client";

import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { instant, press, spring } from "@/lib/motion";
import { ACCOUNT_HREF, FOLDERS_HREF, OVERVIEW_HREF } from "@/lib/routes";
import { useAttentionReporter } from "@/lib/squiggy/attention";
import { Icon, type IconName } from "../ui/Icon";

const MotionLink = motion.create(Link);

const ITEM = "relative grid min-h-12 w-full place-items-center rounded-card transition-colors";
const IDLE = "text-ink-2 hover:bg-hover active:bg-seg";
const ACTIVE = "text-brand-text";

/** `page`: the item's own page is open; `true`: one inside its section is (a folder's page). */
type Current = "page" | "true" | undefined;

interface BarLinkProps {
  href: string;
  icon: IconName;
  label: string;
  current: Current;
}

/** One place in the bar: a line icon, filled and blue while current. The tint behind it is a shared element, so it glides between them. */
function BarLink({ href, icon, label, current }: BarLinkProps) {
  const reduce = useReducedMotion();
  return (
    <MotionLink
      href={href}
      aria-label={label}
      title={label}
      aria-current={current}
      className={`${ITEM} ${current ? ACTIVE : IDLE}`}
      {...(reduce ? {} : { whileTap: press.whileTap, transition: press.transition })}
    >
      {current ? (
        <motion.span
          layoutId="app-bar-indicator"
          transition={reduce ? instant : spring.snappy}
          className="absolute inset-0 rounded-card bg-brand-soft"
        />
      ) : null}
      <Icon name={icon} className="relative size-7" filled={current !== undefined} />
    </MotionLink>
  );
}

interface AppBarProps {
  overview: Current;
  folders: Current;
  account: Current;
  /** Null while the workspace loads: the links already work, New project waits for it. */
  onNewProject: (() => void) | null;
  /** The New project sheet is up: its icon fills, as an open place's does. */
  newProjectOpen: boolean;
}

/**
 * The app layout's navigation (phones and tablets): a bar floating at the bottom of every
 * workspace page. Icons only, so each control carries its name. It comes before the page in the document, so keyboards reach it first, as they
 * do the sidebar, and a menu opened on the page lies over it. `data-app-bar` is what makes room
 * for it at the bottom of the page and under toasts (`--app-bar-space`, globals.css), so its
 * height and bottom padding are set there too. `layoutRoot`: it's fixed, so the gliding tint
 * mustn't count the page's scrolling as movement.
 */
export function AppBar({ overview, folders, account, onNewProject, newProjectOpen }: AppBarProps) {
  const reduce = useReducedMotion();
  const attention = useAttentionReporter("app-bar-button");
  return (
    <motion.nav
      layoutRoot
      aria-label="Workspace navigation"
      data-testid="app-bar"
      data-app-bar=""
      className="pointer-events-none fixed inset-x-0 bottom-0 z-20 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] desktop:hidden"
    >
      <ul className="pointer-events-auto mx-auto grid min-h-16 w-full max-w-sm grid-cols-4 items-center gap-1 rounded-panel bg-card p-2 shadow-pop ring-1 ring-line">
        <li>
          <BarLink href={OVERVIEW_HREF} icon="layoutGrid" label="Overview" current={overview} />
        </li>
        <li>
          <BarLink href={FOLDERS_HREF} icon="folder" label="Folders" current={folders} />
        </li>
        <li>
          <motion.button
            type="button"
            aria-label="New project"
            title="New project"
            aria-disabled={onNewProject === null || undefined}
            onClick={() => onNewProject?.()}
            data-testid="app-bar-new-project"
            className={`${ITEM} ${newProjectOpen ? ACTIVE : IDLE} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
            {...(reduce || !onNewProject
              ? {}
              : { whileTap: press.whileTap, transition: press.transition })}
            {...attention}
          >
            <Icon name="plusCircle" className="size-7" filled={newProjectOpen} />
          </motion.button>
        </li>
        <li>
          <BarLink href={ACCOUNT_HREF} icon="user" label="Account" current={account} />
        </li>
      </ul>
    </motion.nav>
  );
}
