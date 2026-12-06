import type { ReactNode } from "react";
import { Icon, type IconName } from "../ui/Icon";

interface ShareSettingRowProps {
  icon: IconName;
  /** Id for the title, so a control can be named by it. */
  titleId: string;
  title: string;
  /** What the setting does now; its id describes the control. */
  summary: ReactNode;
  summaryId: string;
  /** Beside the title, right: a status ("Saving…") or a switch. */
  aside?: ReactNode;
  /** Under the row: the setting's own controls. */
  children?: ReactNode;
  testId?: string;
}

/**
 * An aside that pairs a status ("Saving…", "Password saved") with a switch. From `sm` up the two
 * sit side by side. On a phone the wrapper steps out of the layout (`contents`), so the status
 * wraps onto its own line under the summary and the summary keeps its width. The status's
 * element stays the same at every width, so its live region announces as before.
 */
export const STATUS_ASIDE = "flex shrink-0 items-center gap-2 max-sm:contents";

/**
 * The status inside a `STATUS_ASIDE`. On a phone it goes last and takes a full line, indented by
 * the icon plus the row's gap (size-10 + gap-3 = 13) to line up under the summary. While empty it
 * is sr-only, so it adds no blank line but stays in the accessibility tree.
 */
export const ASIDE_STATUS =
  "text-meta text-muted max-sm:order-last max-sm:basis-full max-sm:pl-13 max-sm:empty:sr-only";

/** One of the Share window's settings, as a row: its icon, name, what it does now, and its controls. */
export function ShareSettingRow({
  icon,
  titleId,
  title,
  summary,
  summaryId,
  aside,
  children,
  testId,
}: ShareSettingRowProps) {
  return (
    <div
      className="flex flex-col gap-3 rounded-tile bg-card p-3 ring-1 ring-line ring-inset"
      data-testid={testId}
    >
      {/* Wraps on a phone only for a STATUS_ASIDE's status line; the summary's flex-1 with a
          zero minimum keeps everything else on one line. */}
      <div className="flex items-center gap-3 max-sm:flex-wrap">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-row bg-panel text-ink-2"
        >
          <Icon name={icon} className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p id={titleId} className="text-body font-semibold text-ink">
            {title}
          </p>
          {/* Pretty wrapping: no lone last word ("…can open / it") on a phone. */}
          <div id={summaryId} className="text-meta text-pretty text-muted">
            {summary}
          </div>
        </div>
        {aside}
      </div>
      {children}
    </div>
  );
}
