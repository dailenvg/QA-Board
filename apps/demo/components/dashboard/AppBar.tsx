"use client";

import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { instant, press, spring } from "@/lib/motion";
import { ACCOUNT_HREF, FOLDERS_HREF, OVERVIEW_HREF } from "@/lib/routes";
import { useAttentionReporter } from "@/lib/squiggy/attention";
import { Icon, type IconName } from "../ui/Icon";

const MotionLink = motion.create(Link);

/*
 * One line per label, always, or the bar would outgrow `--app-bar-space`. "New project" just fits
 * its quarter of a 320px screen, so the label's size is capped by the screen's width: larger text
 * settings grow it (and the icons) only until the labels would run into each other.
 */
const ITEM =
  "relative flex min-h-12 w-full flex-col items-center justify-center gap-1 rounded-card text-center text-[length:min(var(--text-label),3.75vw)] leading-[1.3] whitespace-nowrap transition-colors";
const IDLE = "font-medium text-ink-2 hover:bg-hover active:bg-seg";

/** `page`: the item's own page is open; `true`: one inside its section is (a folder's page). */
type Current = "page" | "true" | undefined;

interface BarLinkProps {
  href: string;
  icon: IconName;
  label: string;
  current: Current;
}

/** One place in the bar. The current one's tint is a shared element, so it glides between them. */
function BarLink({ href, icon, label, current }: BarLinkProps) {
  const reduce = useReducedMotion();
  return (
    <MotionLink
      href={href}
      aria-current={current}
      className={`${ITEM} ${current ? "font-semibold text-brand-text" : IDLE}`}
      {...(reduce ? {} : { whileTap: press.whileTap, transition: press.transition })}
    >
      {current ? (
        <motion.span
          layoutId="app-bar-indicator"
          transition={reduce ? instant : spring.snappy}
          className="absolute inset-0 rounded-card bg-brand-soft"
        />
      ) : null}
      <span className="relative grid h-7 place-items-center">
        <Icon name={icon} className="size-6" />
      </span>
      <span className="relative">{label}</span>
    </MotionLink>
  );
}

interface AppBarProps {
  overview: Current;
  folders: Current;
  account: Current;
  /** Null while the workspace loads: the links already work, New project waits for it. */
  onNewProject: (() => void) | null;
}

/**
 * The app layout's navigation (phones and tablets): a bar floating at the bottom of every
 * workspace page. It comes before the page in the document, so keyboards reach it first, as they
 * do the sidebar, and a menu opened on the page lies over it. `data-app-bar` is what makes room
 * for it at the bottom of the page and under toasts (`--app-bar-space`, globals.css), so its
 * height and bottom padding are set there too. `layoutRoot`: it's fixed, so the gliding tint
 * mustn't count the page's scrolling as movement.
 */
export function AppBar({ overview, folders, account, onNewProject }: AppBarProps) {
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
      <ul className="pointer-events-auto mx-auto grid min-h-16 w-full max-w-md grid-cols-4 items-center gap-1 rounded-panel bg-card p-2 shadow-pop ring-1 ring-line">
        <li>
          <BarLink href={OVERVIEW_HREF} icon="layoutGrid" label="Overview" current={overview} />
        </li>
        <li>
          <BarLink href={FOLDERS_HREF} icon="folder" label="Folders" current={folders} />
        </li>
        <li>
          <motion.button
            type="button"
            aria-disabled={onNewProject === null || undefined}
            onClick={() => onNewProject?.()}
            data-testid="app-bar-new-project"
            className={`${ITEM} ${IDLE} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
            {...(reduce || !onNewProject
              ? {}
              : { whileTap: press.whileTap, transition: press.transition })}
            {...attention}
          >
            <span className="grid h-7 w-11 max-w-full place-items-center rounded-pill bg-brand text-on-brand">
              <Icon name="plus" className="size-5" />
            </span>
            New project
          </motion.button>
        </li>
        <li>
          <BarLink href={ACCOUNT_HREF} icon="user" label="Account" current={account} />
        </li>
      </ul>
    </motion.nav>
  );
}
