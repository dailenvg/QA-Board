"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode, RefObject } from "react";
import { spring, useRevealVariants } from "@/lib/motion";
import type { Breakpoint } from "@/lib/store/breakpoints";
import { BreakpointFilter, type BreakpointScope } from "./BreakpointFilter";
import { CommentFilterSummary } from "./CommentFilterSummary";
import { CommentSearchField } from "./CommentSearchField";
import { PageFilter, type PageFilterScope, type PageScope } from "./PageFilter";

interface CommentsPanelContentProps {
  docked: boolean;
  /** Whether the search field shows: there's a comment to find. */
  searchable: boolean;
  query: string;
  onQuery: (query: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  /** Where focus goes when it leaves the search field backwards. */
  onLeaveSearch: () => void;
  /** Search or the priority filter narrows the list: the summary line shows. */
  narrowed: boolean;
  /** How many of the tab's comments search and the filters leave. */
  shown: number;
  /** How many the tab has before search and the filters. */
  total: number;
  onShowAll: () => void;
  /** Shown above the comment list on wide screens, such as what a client can do on a shared link. */
  panelNotice?: ReactNode;
  /** "This page / All pages", where comments are on several pages; null otherwise. */
  pageFilter: PageFilterScope | null;
  pageScope: PageScope;
  onPageScope: (scope: PageScope) => void;
  severalBreakpoints: boolean;
  breakpointScope: BreakpointScope;
  onBreakpointScope: (scope: BreakpointScope) => void;
  breakpoint: Breakpoint;
  /** The live region's settled line (`useListNarrowing`). */
  spokenListed: string;
  /** The comment list. */
  children: ReactNode;
}

/**
 * What the comments panel holds: the search row with its summary line, the page and breakpoint
 * filters, the live region that says how many comments show, and the list itself.
 */
export function CommentsPanelContent({
  docked,
  searchable,
  query,
  onQuery,
  searchRef,
  onLeaveSearch,
  narrowed,
  shown,
  total,
  onShowAll,
  panelNotice,
  pageFilter,
  pageScope,
  onPageScope,
  severalBreakpoints,
  breakpointScope,
  onBreakpointScope,
  breakpoint,
  spokenListed,
  children,
}: CommentsPanelContentProps) {
  const reduce = useReducedMotion();
  const reveal = useRevealVariants();
  return (
    /*
     * `relative`: popLayout positions the search row and its summary line as they leave.
     * 12px under the search row in the panel (its gap); 8px in the docked sheet (U4), where
     * the list's height is scarcer. The sheet's body clips (it animates its height), so 4px
     * on top keep Clear's focus ring whole, and the row 12px under the header, as on the panel.
     */
    <div className={`relative flex min-h-0 flex-1 flex-col ${docked ? "gap-2 pt-1" : "gap-3"}`}>
      <AnimatePresence initial={false} mode="popLayout">
        {searchable ? (
          <motion.div
            key="comment-search"
            variants={reveal}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="relative flex flex-col"
          >
            <CommentSearchField
              query={query}
              onQuery={onQuery}
              inputRef={searchRef}
              onLeave={onLeaveSearch}
            />
            <AnimatePresence initial={false} mode="popLayout">
              {narrowed ? (
                <motion.div
                  key="summary"
                  variants={reveal}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                >
                  <CommentFilterSummary shown={shown} total={total} onShowAll={onShowAll} />
                </motion.div>
              ) : null}
            </AnimatePresence>
          </motion.div>
        ) : null}
      </AnimatePresence>
      {/* Follows the search row as it, or its summary line, comes and goes. */}
      <motion.div
        layout={reduce ? false : "position"}
        layoutDependency={`${searchable}-${narrowed}`}
        transition={spring.soft}
        className="flex min-h-0 flex-1 flex-col gap-3"
      >
        {panelNotice && !docked ? panelNotice : null}
        {pageFilter ? (
          <PageFilter value={pageScope} onChange={onPageScope} title={pageFilter.title} />
        ) : null}
        {severalBreakpoints ? (
          <BreakpointFilter
            value={breakpointScope}
            onChange={onBreakpointScope}
            breakpoint={breakpoint}
          />
        ) : null}
        {/*
         * Like "n projects shown" on folder pages: what "This page", the one breakpoint,
         * the priority filter or the search leaves in the list. The "All" options leave
         * nothing out, so they stay quiet.
         */}
        <p aria-live="polite" className="sr-only" data-testid="comments-shown">
          {spokenListed}
        </p>
        {children}
      </motion.div>
    </div>
  );
}
