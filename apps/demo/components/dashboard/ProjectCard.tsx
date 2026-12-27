"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useId } from "react";
import { hoverGrow, usePopVariants, useRevealVariants } from "@/lib/motion";
import { relativeTime } from "@/lib/relative-time";
import { projectHref } from "@/lib/routes";
import { isArchived } from "@/lib/store/archive";
import type { ProjectSummary } from "@/lib/store/selectors";
import type { Project, ProjectStage } from "@/lib/store/types";
import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import { useSiteAccessOffer } from "@/lib/workspace-client/use-site-access-offer";
import { useCan } from "@/lib/workspace-client/use-workspace-access";
import { shortDate } from "../ui/deletion-when";
import { Icon } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { BADGE_SHELL, NEUTRAL_BADGE, StatusChip } from "../ui/StatusChip";
import { ArchivedChip } from "./ArchivedChip";
import { FOLDER_SHARE_COPY } from "./folder-share/folder-share-copy";
import { LabelChip } from "./LabelChip";
import { sourceLabel } from "./project-source";
import { ProjectThumbnail } from "./ProjectThumbnail";
import { ProjectTypeTag } from "./ProjectTypeTag";
import { StageChip } from "./StageChip";
import { stageMenuItems } from "./stage-menu-items";

export interface ProjectCardActions {
  onRename: (project: Project) => void;
  onMove: (project: Project) => void;
  onLabel: (project: Project) => void;
  /** Opens the project's site access (W28): https website projects, for members (D37). */
  onSiteAccess: (project: Project) => void;
  /** Sets the project's stage, or clears it (null), from the menu's Stage group (U3). */
  onStage: (project: Project, stage: ProjectStage | null) => void;
  /** Archives the project, or unarchives an archived one. */
  onArchive: (project: Project) => void;
  onDelete: (project: Project) => void;
}

interface ProjectCardProps extends ProjectCardActions {
  summary: ProjectSummary;
  canMove: boolean;
  now: number;
  /** In a folder with a guest link, the project isn't on it: the card says so (U42). */
  offLink?: boolean;
}

/**
 * The card's menu: its actions, Edit site access after the label where it's offered (W28), the
 * Stage group, then archiving; Delete only for whoever may move projects to the trash.
 */
function menuItems(
  project: Project,
  { canMove, canTrash, siteAccess }: { canMove: boolean; canTrash: boolean; siteAccess: boolean },
  { onRename, onMove, onLabel, onSiteAccess, onStage, onArchive, onDelete }: ProjectCardActions,
): MenuItem[] {
  const archived = isArchived(project);
  const items: MenuItem[] = [
    { label: "Rename", icon: "pencil", onSelect: () => onRename(project) },
    {
      label: "Move to folder",
      icon: "folder",
      onSelect: () => onMove(project),
      disabled: !canMove,
    },
    {
      label: project.label ? "Change label" : "Add label",
      icon: "tag",
      onSelect: () => onLabel(project),
    },
    ...(siteAccess
      ? [
          {
            label: SITE_ACCESS_COPY.edit,
            icon: "lock",
            onSelect: () => onSiteAccess(project),
          } satisfies MenuItem,
        ]
      : []),
    ...stageMenuItems(project.stage ?? null, (stage) => onStage(project, stage)),
    {
      label: archived ? "Unarchive" : "Archive",
      icon: archived ? "archiveRestore" : "archive",
      onSelect: () => onArchive(project),
    },
  ];
  return canTrash
    ? [
        ...items,
        { label: "Delete", icon: "trash", onSelect: () => onDelete(project), danger: true },
      ]
    : items;
}

/**
 * Project tile. The whole card opens the viewer, its type tag included; the overflow menu sits
 * above the link. An archived project's card says so in place of its status, and when it's
 * deleted for good.
 */
export function ProjectCard({ summary, canMove, now, offLink, ...actions }: ProjectCardProps) {
  const { project, counts, status, previewKey } = summary;
  const reduce = useReducedMotion();
  const variants = useRevealVariants();
  const pop = usePopVariants();
  const canTrash = useCan("projects.trash");
  const siteAccess = useSiteAccessOffer(project.source).editable;
  const offLinkId = useId();
  // Dates wait for the browser's clock and locale (`now` is 0 on the server).
  const deletesOn = project.deleteAfter !== undefined && now ? project.deleteAfter : null;

  return (
    <motion.li
      layout={reduce ? false : "position"}
      variants={variants}
      exit="exit"
      {...(reduce ? {} : hoverGrow)}
      data-testid="project-card"
      data-project-id={project.id}
      data-archived={isArchived(project) || undefined}
      // Hover draws a 2px brand line (pointers only: Tailwind's hover skips touch). brand-text is
      // the brand blue as each theme draws lines and text: cobalt in light; in dark the lighter
      // brand blue, 9:1 on the page where cobalt is under 3:1. Keyboard focus wins over it (higher
      // specificity) and stays distinct: set off from the card by a 2px gap.
      className="group relative flex flex-col gap-3 rounded-panel bg-tile p-3 pb-4 ring-2 ring-transparent transition-shadow duration-200 ease-out hover:shadow-float hover:ring-brand-text has-[a:active]:press-tint has-[a:focus-visible]:ring-focus has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-bg has-[[aria-expanded=true]]:z-20"
    >
      <ProjectThumbnail source={project.source} previewKey={previewKey} />
      <div className="flex items-start justify-between gap-2 pl-2">
        <div className="min-w-0 pt-1">
          {/* h2: card titles sit directly under the folder's h1 (no level skipped). */}
          <h2 className="truncate text-heading font-semibold">
            <Link
              href={projectHref(project.id)}
              aria-describedby={offLink ? offLinkId : undefined}
              className="after:absolute after:inset-0 after:rounded-panel focus-visible:outline-none"
            >
              {project.name}
              <ProjectTypeTag source={project.source} />
            </Link>
          </h2>
          <p className="truncate text-meta text-muted">{sourceLabel(project)}</p>
        </div>
        <Menu
          className="relative z-10 -mr-1"
          label={`Actions for ${project.name}`}
          testId="project-menu"
          items={menuItems(project, { canMove, canTrash, siteAccess }, actions)}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-2">
        <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
          {isArchived(project) ? <ArchivedChip /> : <StatusChip status={status} />}
          {/* Display only, so the card stays one link: it's set from the menu's Stage group. */}
          <AnimatePresence initial={false}>
            {project.stage ? (
              <motion.span
                key="stage"
                variants={pop}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="inline-flex"
              >
                <StageChip stage={project.stage} />
              </motion.span>
            ) : null}
          </AnimatePresence>
          {project.label ? <LabelChip label={project.label} /> : null}
          {/* Display only, read through the card link: the exception, never every card. */}
          <AnimatePresence initial={false}>
            {offLink ? (
              <motion.span
                key="off-link"
                id={offLinkId}
                variants={pop}
                initial="hidden"
                animate="visible"
                exit="exit"
                className={`${BADGE_SHELL} font-medium ${NEUTRAL_BADGE}`}
                data-testid="project-card-off-link"
              >
                {FOLDER_SHARE_COPY.cardChip}
              </motion.span>
            ) : null}
          </AnimatePresence>
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
          {project.share?.signOff ? <FinishedMeta at={project.share.signOff.at} now={now} /> : null}
          <span
            className="inline-flex items-center gap-1"
            title="Active and resolved comments"
            data-testid="project-card-comments"
          >
            <Icon name="message" className="size-3.5" />
            <span className="tabular-nums">
              {counts.active}
              <span className="sr-only"> active,</span>
              {counts.resolved > 0 ? (
                <>
                  <span aria-hidden="true"> · </span>
                  {counts.resolved}
                  <span className="sr-only"> resolved</span>
                </>
              ) : null}
            </span>
          </span>
          <span>{relativeTime(project.updatedAt, now)}</span>
        </p>
      </div>
      {deletesOn !== null ? (
        <p
          data-testid="archived-deletes"
          className="flex items-start gap-1 px-2 text-meta text-muted"
        >
          {/* Top-aligned (nudged to the first line's middle), so a wrapped line keeps its icon. */}
          <Icon name="clock" className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Deletes for good on{" "}
            <time dateTime={new Date(deletesOn).toISOString()}>{shortDate(deletesOn, now)}</time>
          </span>
        </p>
      ) : null}
    </motion.li>
  );
}

/**
 * While a client's sign-off is open (U18): when they finished, first in the
 * meta line, as a line rather than a fourth chip. Read out as who did what.
 */
function FinishedMeta({ at, now }: { at: number; now: number }) {
  const ago = now ? relativeTime(at, now) : "";
  return (
    <span className="inline-flex items-center gap-1" data-testid="project-card-finished">
      <Icon name="finish" className="size-3.5" />
      <span aria-hidden="true">Finished {ago}</span>
      <span className="sr-only">Client finished the review {ago}</span>
    </span>
  );
}
