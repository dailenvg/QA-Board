import { Button } from "../ui/Button";
import { SHOW_ALL, shownOfTotal } from "./comment-search-copy";

interface CommentFilterSummaryProps {
  /** The tab's comments that search and the filters leave. */
  shown: number;
  /** The tab's comments before search and the filters (after the page or breakpoint scope). */
  total: number;
  /** Clears search and the filters together; the sort stays. */
  onShowAll: () => void;
}

/**
 * Under the search field while search or a filter narrows the list (U11): "3 of 12 comments"
 * and Show all, so a narrowed list never looks like the whole of it. Not a live region: the
 * viewer's status line speaks.
 */
export function CommentFilterSummary({ shown, total, onShowAll }: CommentFilterSummaryProps) {
  return (
    <div
      data-testid="comments-summary"
      className="flex min-h-11 items-center justify-between gap-2 px-4 text-label text-muted"
    >
      <p>{shownOfTotal(shown, total)}</p>
      <Button variant="ghost" size="sm" onClick={onShowAll} data-testid="comments-summary-show-all">
        {SHOW_ALL}
      </Button>
    </div>
  );
}
