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
          // FolderTile's shape: the picture, the name (inset as its h2), then the state row with
          // its chip on the left and the comment counts on the right.
          <div key={index} className="flex flex-col gap-3 rounded-panel bg-tile p-3 pb-4">
            <Skeleton className="aspect-[16/10]" />
            <Skeleton className="mx-2 mt-1 h-5 w-2/3" />
            <div className="flex items-center justify-between gap-3 px-2">
              <Skeleton className="h-6 w-28 rounded-pill" />
              <Skeleton className="h-4 w-24" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
