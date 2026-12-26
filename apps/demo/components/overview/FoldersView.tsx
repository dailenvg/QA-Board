"use client";

import { motion } from "motion/react";
import { childFolders } from "@/lib/store/folders";
import { staggerGroup, useRevealVariants } from "@/lib/motion";
import { NewFolderButton } from "../dashboard/NewFolderButton";
import { useWorkspace } from "../dashboard/workspace-context";
import { FolderGrid } from "./FolderGrid";
import { FoldersSkeleton } from "./FoldersSkeleton";
import { OverviewEmpty } from "./OverviewEmpty";
import { OverviewFolders } from "./OverviewFolders";

const stagger = staggerGroup(0.07, 0.05);

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * `/folders`: every top-level folder as a glass folder (its count includes its
 * subfolders' projects, archived ones aside), in the order chosen above them.
 * With no projects at all, archived or not, the short guide the Overview shows
 * replaces the grid; the app layout, with no folder tree beside it, still lists
 * the folders above the guide, or there'd be no way to them.
 */
export function FoldersView() {
  const workspace = useWorkspace();
  const reveal = useRevealVariants();
  if (!workspace) return <FoldersSkeleton />;
  const { data, allData, folders } = workspace;
  // Only archived projects: the grid stays, so its Archived filter can show them.
  const empty = allData.projects.length === 0;
  const topLevel = childFolders(folders, null);
  const chips = [plural(topLevel.length, "folder"), plural(data.projects.length, "project")];
  return (
    <>
      <motion.header
        variants={stagger}
        initial="hidden"
        animate="visible"
        data-testid="folders-header"
        className="flex flex-col gap-1 pt-2 app:flex-row app:flex-wrap app:items-center app:justify-between app:gap-3"
      >
        <motion.h1
          id="folders-heading"
          variants={reveal}
          className="text-title font-bold app:sr-only"
        >
          Folders
        </motion.h1>
        {empty ? null : (
          <motion.ul
            variants={reveal}
            className="flex flex-wrap gap-2 app:min-w-0 app:flex-1 app:basis-24"
            aria-label="Folders summary"
          >
            {chips.map((chip) => (
              <li
                key={chip}
                className="rounded-pill bg-panel px-3 py-1 text-label font-medium text-ink-2"
              >
                {chip}
              </li>
            ))}
          </motion.ul>
        )}
        <motion.div variants={reveal} className="ml-auto desktop:hidden">
          <NewFolderButton inside={null} onClick={() => workspace.newFolder(null)} />
        </motion.div>
      </motion.header>
      {empty && topLevel.length ? (
        <section
          aria-labelledby="folders-heading"
          className="desktop:hidden [@media(hover:none)]:pt-10"
        >
          <FolderGrid workspace={workspace} folders={topLevel} labelledBy="folders-heading" />
        </section>
      ) : null}
      {empty ? <OverviewEmpty workspace={workspace} /> : <OverviewFolders workspace={workspace} />}
    </>
  );
}
