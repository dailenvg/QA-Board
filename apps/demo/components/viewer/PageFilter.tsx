"use client";

import { SegmentedControl } from "../ui/SegmentedControl";

/** Which comments the panel lists on a project with several pages, or a live site's pages. */
export type PageScope = "all" | "page";

/** The page "This page" means: an image project's page, or the live site's page on the stage (U4). */
export interface PageFilterScope {
  /** For the list's live region: "page 2", "/pricing". */
  spoken: string;
  /** The "This page" option's tooltip: "Page 2", "/pricing". */
  title: string;
}

interface PageFilterProps {
  value: PageScope;
  onChange: (value: PageScope) => void;
  /** The "This page" option's tooltip. */
  title: string;
}

/** "All pages" (each card says its page) or just the page on the stage. */
export function PageFilter({ value, onChange, title }: PageFilterProps) {
  return (
    <div className="px-3">
      <SegmentedControl
        label="Comments from"
        layoutId="comment-page-scope"
        stretch
        value={value}
        onChange={onChange}
        options={[
          { value: "all", label: "All pages", testId: "scope-all" },
          { value: "page", label: "This page", title, testId: "scope-page" },
        ]}
      />
    </div>
  );
}
