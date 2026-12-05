import { Skeleton } from "../ui/Skeleton";
import { FOLDER_COPY } from "./folder-copy";

const TILES = 3;

/** A folder link's list while it loads: three tiles in its grid's shape (U35). */
export function SharedFolderSkeleton() {
  return (
    <div role="status" aria-busy="true" data-testid="shared-folder-loading">
      <span className="sr-only">{FOLDER_COPY.loading}</span>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4">
        {Array.from({ length: TILES }, (_, index) => (
          <div key={index} className="flex flex-col gap-3 rounded-panel bg-tile p-3 pb-4">
            <Skeleton className="aspect-[16/10]" />
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-6 w-1/3 rounded-pill" />
          </div>
        ))}
      </div>
    </div>
  );
}
