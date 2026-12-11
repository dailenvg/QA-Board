import { markerChipWord, markerWords, type ReactionMarker } from "./reaction-copy";

interface ReactorMarkChipProps {
  marker: ReactionMarker;
}

/**
 * The marker after a name in Who reacted (U22, W33): a word, never colour alone, on the side the
 * viewer isn't on. In the workspace it's the Client chip's look; on a review link, the team's,
 * with the company name (cut with "…" when long) or "Team". The chip is hidden from reading,
 * and its W3 suffix sits beside it as sr-only text, so a row reads like the chip's name.
 */
export function ReactorMarkChip({ marker }: ReactorMarkChipProps) {
  const team = marker.audience === "team";
  return (
    <>
      <span className="sr-only"> ({markerWords(marker)})</span>
      <span
        aria-hidden="true"
        data-testid="reactor-mark"
        className={`ml-1 inline-block max-w-36 truncate rounded-pill px-2 align-middle text-label font-semibold ${
          team
            ? "bg-brand text-on-brand dark:ring-1 dark:ring-on-brand/20 dark:ring-inset"
            : "bg-seg text-ink-2"
        }`}
      >
        {markerChipWord(marker)}
      </span>
    </>
  );
}
