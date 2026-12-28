import Link from "next/link";
import type { ReactNode } from "react";
import { OVERVIEW_HREF } from "@/lib/routes";
import { SquintMark } from "../brand/SquintMark";
import { Icon } from "../ui/Icon";
import { Skeleton } from "../ui/Skeleton";
import { SUMMARY_ITEM, SUMMARY_LIST } from "../ui/summary-text";
import type { AppPage } from "./app-page";

interface AppHeaderProps {
  page: AppPage;
  /** The counts under Folders' name; null while they load, undefined on pages with none. */
  summary?: { label: string; items: readonly string[] } | null;
  /** The workspace search; null while it isn't ready, undefined where there's none (account). */
  search?: ReactNode;
}

/**
 * The top of the app layout (phones and tablets): the way back on a folder's page, Squint's
 * mark (home), the page's name and search. It stays put while the page scrolls under it, and
 * its background reaches up under a phone's status bar. The
 * name isn't a heading: each page keeps its own `h1`, visually hidden where it only repeats
 * this name. Its height is `--app-header-space` (globals.css), and `data-app-header` is what
 * menus on the page measure to open below it (`menu-fit.ts`).
 */
export function AppHeader({ page: { title, back }, summary, search }: AppHeaderProps) {
  return (
    // z-30: the open search results lie over the page and the bar.
    <header
      data-testid="app-header"
      data-app-header=""
      className="sticky top-0 z-30 -mx-safe-4 bg-bg/90 px-safe-4 pt-(--safe-top) backdrop-blur-md desktop:hidden"
    >
      {/*
        relative: a phone's open search field fills this row. While it does, what it covers is
        hidden (visibility), so Tab and screen readers can't reach controls under the field.
      */}
      <div className="@container relative flex h-14 items-center gap-2 [&:has([data-search-open])_[data-search-covered]]:invisible">
        <div data-search-covered="" className="mr-auto flex min-w-0 items-center gap-2">
          {back ? (
            <Link
              href={back.href}
              aria-label={`Back to ${back.name}`}
              data-testid="app-back"
              className="-ml-3 grid size-11 shrink-0 place-items-center rounded-pill text-ink transition-colors hover:bg-hover active:bg-press"
            >
              <Icon name="chevronLeft" className="size-5" />
            </Link>
          ) : null}
          <Link
            href={OVERVIEW_HREF}
            aria-label="Squint (home)"
            // With text at 200% on a phone, the page's name needs its room.
            className="grid size-11 shrink-0 place-items-center rounded-pill hover:opacity-85 active:opacity-70 @max-[18rem]:hidden"
          >
            <span className="grid size-10 place-items-center rounded-pill bg-brand shadow-seg">
              <SquintMark className="size-7" inverse />
            </span>
          </Link>
          {title === null ? (
            <Skeleton className="h-6 w-32" />
          ) : (
            <div className="min-w-0">
              <p title={title} data-testid="app-title" className="truncate text-title font-bold">
                {title}
              </p>
              {summary === null ? <Skeleton className="h-4.5 w-32 large-text:hidden" /> : null}
              {summary && summary.items.length > 0 ? (
                // One line: the row's height is fixed (`--app-header-space`). Large text leaves it no
                // room, so the page shows it instead (FoldersView).
                <ul
                  aria-label={summary.label}
                  className={`${SUMMARY_LIST} h-[1lh] overflow-hidden large-text:hidden`}
                >
                  {summary.items.map((item) => (
                    <li key={item} className={SUMMARY_ITEM}>
                      {item}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
        </div>
        {search === null ? (
          <Skeleton className="size-11 shrink-0 rounded-pill sm:w-(--app-search-width) sm:rounded-field" />
        ) : (
          search
        )}
      </div>
    </header>
  );
}
