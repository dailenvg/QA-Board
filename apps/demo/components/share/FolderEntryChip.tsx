import { shortTimeLeft, spokenTimeLeft } from "@/lib/share/review-window";
import { Icon } from "../ui/Icon";
import type { EntryChip } from "./folder-copy";

/**
 * The review countdown's tones at chip size (U34): its lime while open, the danger fill on the
 * last day, neutral once it isn't taking comments or needs its password.
 */
const TONE = {
  open: "bg-highlight text-on-highlight",
  lastDay: "bg-danger text-card",
  neutral: "bg-seg text-ink",
} as const;

const ICON = { closed: "clock", paused: "pause", finished: "finish", password: "lock" } as const;

// Forced colors drop the fills: a CanvasText edge keeps each chip's pill shape readable.
const CHIP =
  "inline-flex h-6 items-center gap-1 rounded-pill px-3 text-label font-semibold forced-colors:border forced-colors:border-[CanvasText]";

/** What a chip says to a screen reader: the time left in full while open, else its words. */
export function spokenChip(chip: EntryChip): string {
  return chip.kind === "open" ? `${spokenTimeLeft(chip.left)} left to comment` : chip.label;
}

interface FolderEntryChipProps {
  chip: EntryChip;
  /**
   * Its words are already read out elsewhere, such as in the tile link's name (`spokenChip`),
   * so the chip itself is hidden from screen readers rather than heard twice.
   */
  spokenElsewhere?: boolean;
}

/**
 * A folder link tile's state, in the countdown's own words (W16): "{time left} left" while open
 * with a deadline (read out in full), else why it isn't taking comments, or that its own
 * password is needed.
 */
export function FolderEntryChip({ chip, spokenElsewhere = false }: FolderEntryChipProps) {
  const hidden = spokenElsewhere ? true : undefined;
  if (chip.kind === "open") {
    return (
      <span
        data-testid="folder-entry-chip"
        data-state={chip.lastDay ? "last-day" : "open"}
        aria-hidden={hidden}
        className={`${CHIP} whitespace-nowrap tabular-nums ${chip.lastDay ? TONE.lastDay : TONE.open}`}
      >
        <Icon name="clock" className="size-4 shrink-0" />
        <span aria-hidden="true">{shortTimeLeft(chip.left)} left</span>
        <span className="sr-only">{spokenChip(chip)}</span>
      </span>
    );
  }
  return (
    <span
      data-testid="folder-entry-chip"
      data-state={chip.kind}
      aria-hidden={hidden}
      className={`${CHIP} max-w-full min-w-0 ${TONE.neutral}`}
    >
      <Icon name={ICON[chip.kind]} className="size-4 shrink-0" />
      <span className="truncate">{chip.label}</span>
    </span>
  );
}
