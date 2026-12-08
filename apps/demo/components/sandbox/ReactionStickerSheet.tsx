import { SquiggyAddIcon } from "@/components/brand/mascot/SquiggyAddIcon";
import { SquiggySticker, type SquiggyStickerProps } from "@/components/brand/mascot/SquiggySticker";
import { REACTION_IDS, REACTION_LABEL } from "@/lib/reactions/reaction-set";

const THEMES = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
] as const;

/** Where stickers sit: a chip at rest, your own chip (its tint over a card) and the picker. */
const SURFACES = [
  { id: "seg", label: "On seg, a chip at rest", className: "bg-seg" },
  { id: "brand-soft", label: "On brand-soft, your own chip", className: "bg-brand-soft" },
  { id: "card", label: "On card, the picker", className: "bg-card" },
] as const;

const SIZES: SquiggyStickerProps["size"][] = [20, 32];

/**
 * The reaction stickers' proof sheet (U4): all six in set order, at both sizes, on each surface
 * they sit on, in light and dark side by side.
 */
export function ReactionStickerSheet() {
  return (
    <div className="mt-6 grid gap-6 xl:grid-cols-2">
      {THEMES.map((theme) => (
        <div
          key={theme.id}
          data-theme={theme.id}
          data-testid={`sticker-sheet-${theme.id}`}
          className="grid gap-4 rounded-panel bg-panel p-4 text-ink sm:p-6"
        >
          <h3 className="text-heading font-bold">{theme.label}</h3>
          {SURFACES.map((surface) => (
            <SurfaceTable
              key={surface.id}
              theme={theme.label}
              label={surface.label}
              className={surface.className}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** One surface: a column per reaction, a row per size, then the Add icon. */
function SurfaceTable({
  theme,
  label,
  className,
}: {
  theme: string;
  label: string;
  className: string;
}) {
  return (
    // The card under the surface: brand-soft is a tint, laid over a card as a chip's is. At
    // 375px the table scrolls sideways, so the box takes focus to scroll by keyboard (2.1.1).
    // Both themes show the same surfaces, so the region's name leads with the theme, so landmark
    // names stay unique.
    <div
      role="region"
      aria-label={`${theme}: ${label}`}
      tabIndex={0}
      className="overflow-x-auto rounded-card bg-card focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
    >
      <table className={`w-full rounded-card ${className}`}>
        <caption className="px-4 pt-3 text-left text-meta font-semibold text-muted">
          {label}
        </caption>
        <thead>
          <tr>
            <td />
            {REACTION_IDS.map((id) => (
              <th
                key={id}
                scope="col"
                className="px-2 pt-2 text-label font-semibold whitespace-nowrap"
              >
                {REACTION_LABEL[id]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {SIZES.map((size) => (
            <tr key={size}>
              <th
                scope="row"
                className="px-4 py-2 text-left text-label font-normal whitespace-nowrap text-muted"
              >
                {size} px
              </th>
              {REACTION_IDS.map((id) => (
                <td key={id} className="px-2 py-2 text-center">
                  <SquiggySticker reaction={id} size={size} className="inline-block" />
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <th
              scope="row"
              className="px-4 pt-2 pb-4 text-left text-label font-normal whitespace-nowrap text-muted"
            >
              Add, 16 px
            </th>
            <td colSpan={REACTION_IDS.length} className="px-2 pt-2 pb-4 text-muted">
              <SquiggyAddIcon className="inline-block" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
