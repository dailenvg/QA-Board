import { Skeleton } from "../ui/Skeleton";

interface SettingsCardSkeletonProps {
  /** How many lines of content follow the header. */
  rows: number;
  /**
   * Each line as a list row (a 40px circle, then two lines of text), as in Members;
   * or, for `choice`, a legend and then each line as a radio card (a title and its line).
   */
  variant?: "line" | "row" | "choice";
  /** Lines of description under the title, for a card whose description runs long. */
  descriptionLines?: number;
}

/**
 * A radio card's placeholder, as tall as one: its title, its line, and the radio mark. The
 * line wraps to two on a phone's narrow card, so the placeholder draws two there.
 */
function ChoiceSkeleton() {
  return (
    <div className="relative flex min-h-11 flex-col gap-1 rounded-tile px-4 py-3 pr-12 ring-1 ring-line ring-inset">
      <div className="py-0.5">
        <Skeleton className="h-4 w-28" />
      </div>
      <div className="flex flex-col">
        <div className="py-1">
          <Skeleton className="h-3 w-full max-w-xs" />
        </div>
        <div className="py-1 sm:hidden">
          <Skeleton className="h-3 w-2/3" />
        </div>
      </div>
      <Skeleton className="absolute top-1/2 right-4 size-5 -translate-y-1/2 rounded-pill" />
    </div>
  );
}

/** A group of radio cards: the legend's line, then `rows` cards. */
function ChoiceGroupSkeleton({ rows }: { rows: number }) {
  return (
    <div className="flex flex-col">
      <div className="mb-3 py-0.5">
        <Skeleton className="h-4 w-20" />
      </div>
      <div className="flex flex-col gap-2">
        {Array.from({ length: rows }, (_, index) => (
          <ChoiceSkeleton key={index} />
        ))}
      </div>
    </div>
  );
}

/** A row's placeholder: its avatar, then a name and a line under it. */
function RowSkeleton() {
  return (
    <div className="flex min-h-11 items-center gap-3 px-3 py-2">
      <Skeleton className="size-10 shrink-0 rounded-pill" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton className="h-4 w-40 max-w-full" />
        <Skeleton className="h-3 w-56 max-w-full" />
      </div>
    </div>
  );
}

/** A settings card's placeholder: icon, title and description, then `rows` of content. */
export function SettingsCardSkeleton({
  rows,
  variant = "line",
  descriptionLines = 1,
}: SettingsCardSkeletonProps) {
  /** A description of more than one line ends on a shorter one, as a paragraph does. */
  const lastLine = descriptionLines > 1 ? descriptionLines - 1 : -1;
  const content =
    variant === "choice"
      ? [<ChoiceGroupSkeleton key="choices" rows={rows} />]
      : Array.from({ length: rows }, (_, index) =>
          variant === "row" ? (
            <RowSkeleton key={index} />
          ) : (
            <Skeleton key={index} className="h-10 w-full" />
          ),
        );
  return (
    <div className="flex flex-col gap-5 rounded-card bg-card p-5 shadow-seg sm:p-6">
      <div className="flex items-start gap-3">
        <Skeleton className="size-10 shrink-0 rounded-pill" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-4 w-32" />
          {Array.from({ length: descriptionLines }, (_, index) => (
            <Skeleton
              key={index}
              className={`h-3 max-w-sm ${index === lastLine ? "w-2/3" : "w-full"}`}
            />
          ))}
        </div>
      </div>
      {content}
    </div>
  );
}
