"use client";

import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import type { ReactNode } from "react";
import { arrowNudge, rowPress } from "@/lib/motion";
import { Icon } from "../../ui/Icon";

const MotionLink = motion.create(Link);

interface TileRowProps {
  href: string;
  /** The picture at the start: a project thumbnail. */
  thumb: ReactNode;
  /** The row's lines of text. */
  children: ReactNode;
  testId: string;
  /** `data-new` and such, for tests. */
  data?: Record<`data-${string}`, string | undefined>;
}

/**
 * One row of a tile's list, a link: a thumbnail, its text, and an arrow that
 * nudges forward as the row tints on hover or keyboard focus; it gives on
 * press. The tint and pressed fill stay with reduced motion, which drops the
 * nudge and the give. The focus ring sits inside the row, so a tile's edge
 * never clips it. With large text in a narrow tile, the text goes under the
 * thumbnail and arrow, as wide as the tile.
 */
export function TileRow({ href, thumb, children, testId, data }: TileRowProps) {
  const reduce = useReducedMotion() ?? false;
  const motionProps = reduce
    ? {}
    : {
        variants: rowPress,
        initial: "rest",
        animate: "rest",
        whileHover: "hover",
        whileFocus: "hover",
        whileTap: "press",
      };
  return (
    <li>
      <MotionLink
        href={href}
        data-testid={testId}
        {...data}
        {...motionProps}
        className="flex min-h-11 items-center gap-3 rounded-row px-3 py-2 app:@max-[14.5rem]:flex-wrap app:@max-[14.5rem]:justify-between transition-colors hover:bg-hover focus-visible:-outline-offset-2 active:bg-press"
      >
        {thumb}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 app:@max-[14.5rem]:order-last app:@max-[14.5rem]:basis-full">
          {children}
        </span>
        <motion.span variants={reduce ? undefined : arrowNudge} className="shrink-0 text-muted">
          <Icon name="chevronRight" className="size-4" />
        </motion.span>
      </MotionLink>
    </li>
  );
}
