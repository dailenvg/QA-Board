"use client";

import { motion, useReducedMotion, type Variants } from "motion/react";
import Link from "next/link";
import { hoverGrow } from "@/lib/motion";
import { reviewLinkPath } from "@/lib/share-client/reviewer-name";
import { folderEntryToken } from "@/lib/share/folder-token";
import type { FolderClientEntry } from "@/lib/share/types";
import { kindNamed } from "../dashboard/project-source";
import { TypeTag } from "../dashboard/TypeTag";
import { Icon } from "../ui/Icon";
import { commentCounts, entryChip } from "./folder-copy";
import { FolderEntryChip, spokenChip } from "./FolderEntryChip";
import { FolderTileThumb } from "./FolderTileThumb";

interface FolderTileProps {
  entry: FolderClientEntry;
  folderToken: string;
  now: number;
  /** How it comes in: with the list's stagger, or popping in on a refresh that brought it. */
  variants: Variants;
  /** Before the project opens, so coming back to the list can focus this tile again. */
  onOpen: (entryKey: string) => void;
}

/**
 * One project on a folder link (U33), in the team card's shell: one link (its name, stretched
 * over the tile) to the project through the folder link, its picture and type, its state chip
 * and its comment counts. A protected project shows a lock, its name and its kind only.
 */
export function FolderTile({ entry, folderToken, now, variants, onOpen }: FolderTileProps) {
  const reduce = useReducedMotion();
  // `now` is 0 until the browser's clock is read (the server's render and hydration): a chip
  // that counts down waits for it, rather than saying thousands of days are left.
  const found = entryChip(entry, now);
  const chip = !now && found?.kind === "open" ? null : found;
  const counts = entry.locked ? null : commentCounts(entry.counts);
  const thumb = entry.locked ? null : entry.thumb;
  return (
    <motion.li
      layout={reduce ? false : "position"}
      variants={variants}
      exit="exit"
      {...(reduce ? {} : hoverGrow)}
      data-testid="folder-entry"
      data-entry-key={entry.key}
      data-locked={entry.locked || undefined}
      // Forced colors drop the fill and the box-shadow rings: a CanvasText edge keeps the tile's
      // shape, and a system-coloured outline stands in for the focus ring.
      // overflow-clip: the link's sr-only words (type, state) are placed against this li, after
      // the full name, past the h2's truncation; clipped here they can't widen a phone's page.
      // It clips only what's inside: the li's own rings, shadow, edge and outline still show.
      className="group relative flex min-w-0 flex-col gap-3 overflow-clip rounded-panel bg-tile p-3 pb-4 ring-2 ring-transparent transition-shadow duration-200 ease-out hover:shadow-float hover:ring-brand-text has-[a:active]:press-tint has-[a:focus-visible]:ring-focus has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-bg forced-colors:border forced-colors:border-[CanvasText] forced-colors:has-[a:focus-visible]:outline-2 forced-colors:has-[a:focus-visible]:outline-offset-2 forced-colors:has-[a:focus-visible]:outline-[Highlight]"
    >
      {/* Keyed by its picture: a new one (a refresh) loads afresh, not stuck as "broken". */}
      <FolderTileThumb key={thumb ?? "none"} src={thumb} locked={entry.locked} />
      <h2 className="truncate px-2 pt-1 text-heading font-semibold" title={entry.name}>
        <Link
          href={reviewLinkPath(folderEntryToken(folderToken, entry.key))}
          onClick={() => onOpen(entry.key)}
          className="after:absolute after:inset-0 after:rounded-panel focus-visible:outline-none"
        >
          {entry.name}
          <TypeTag kind={kindNamed(entry.kind)} />
          {/* The state is part of the link's name ("Brand guide, PDF, Password needed"), so it's
              heard before opening, in a links list too; the chip below is then hidden from AT. */}
          {chip ? <span className="sr-only">, {spokenChip(chip)}</span> : null}
        </Link>
      </h2>
      {/* min-h-6: a chip's height, so tiles with and without one keep the same rhythm. */}
      <div className="flex min-h-6 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-2">
        {chip ? <FolderEntryChip chip={chip} spokenElsewhere /> : <span />}
        {counts ? (
          <p
            className="inline-flex items-center gap-1 text-meta text-muted tabular-nums"
            data-testid="folder-entry-counts"
          >
            <Icon name="message" className="size-3.5 shrink-0" />
            {counts.shown === counts.spoken ? (
              counts.shown
            ) : (
              <>
                <span aria-hidden="true">{counts.shown}</span>
                <span className="sr-only">{counts.spoken}</span>
              </>
            )}
          </p>
        ) : null}
      </div>
    </motion.li>
  );
}
