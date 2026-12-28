/**
 * A tile's surface: a soft panel on the page, as the hero and the folder pages' panels. Where
 * the bento fits one screen, the grid sets its height and anything past it is clipped.
 */
export const TILE_SURFACE =
  "flex h-full flex-col gap-4 rounded-panel bg-panel p-5 sm:p-6 bento-fit:min-h-0 bento-fit:gap-3 bento-fit:overflow-hidden bento-fit:p-4";

/**
 * The box a tile's list and its "+N more" link sit in: the tile's leftover height where the
 * bento fits one screen (`useFitRows` measures it), its content's elsewhere. Pulled out into
 * the tile's padding (-mx-3) so a row's hover fill reaches it and "+N more" lines its label up
 * with the tile's text. The box itself is pulled out, not the list inside it: where the box
 * clips, a list wider than the box would lose its rows' sides, focus ring included. Where it
 * clips it also keeps 4px above and below (-my-1 py-1), so a focused row keeps its ring's
 * top edge.
 */
export const TILE_LIST_BOX =
  "-mx-3 flex flex-col bento-fit:-my-1 bento-fit:min-h-0 bento-fit:flex-1 bento-fit:overflow-hidden bento-fit:py-1";

/**
 * A row's line of text: cut short to one line, but wrapping whole where large text leaves the
 * tile (its `@container`) no room for one (under 14.5rem, which a phone at the normal size never
 * is). There the rows stack (`TileRow`).
 */
export const TILE_TEXT =
  "min-w-0 truncate app:@max-[14.5rem]:wrap-anywhere app:@max-[14.5rem]:whitespace-normal";

/** A row's first line, its name and its mark or chip: the mark drops below a name that wraps. */
export const TILE_NAME_LINE = "flex min-w-0 items-center gap-2 app:@max-[14.5rem]:flex-wrap";

/** The list of `TileRow`s. */
export const TILE_LIST = "flex flex-col gap-1";
