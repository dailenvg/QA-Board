import { Logo } from "../brand/Logo";
import { Skeleton } from "../ui/Skeleton";

interface SidebarSkeletonProps {
  /** Hold the folder tree's place: it opens under Folders in the Folders section. */
  tree?: boolean;
}

/**
 * Sidebar placeholder while the workspace loads, in the Sidebar's one block. The page beside
 * it announces the loading. The app layout needs none: its header and bar show themselves, the
 * bar's links already working.
 */
export function SidebarSkeleton({ tree = false }: SidebarSkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className="sticky top-safe-4 flex h-[calc(100dvh-max(1rem,var(--safe-top))-max(1rem,var(--safe-bottom)))] w-sidebar shrink-0 flex-col rounded-panel bg-panel p-4 app:hidden"
    >
      {/* The brand as it loads in: it needs no data; unlinked, as this is hidden from assistive tech. */}
      <div className="mb-5 flex shrink-0 rounded-card border border-highlight-line bg-highlight p-3">
        <Logo
          caption="Visual review"
          size="large"
          tone="on-highlight"
          mark="inverse"
          linked={false}
        />
      </div>
      {/* Overview and Folders, then (in the Folders section) the open tree. */}
      <div className="flex min-h-0 flex-1 flex-col gap-1 pt-1 pb-4">
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
        {tree ? (
          <div className="flex flex-col gap-1 pt-1 pl-2">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : null}
      </div>
      {/* The profile, below its separator. */}
      <div className="shrink-0 border-t border-line pt-3">
        <Skeleton className="h-13 w-full rounded-card" />
      </div>
    </div>
  );
}
