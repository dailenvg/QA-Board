/**
 * The Overview's folder grid, shared with its skeleton: two columns on phones
 * and small tablets, then three to five once the sidebar sits beside it, each
 * folder at most FOLDER_MAX_WIDTH and centered in its column.
 *
 * A fan reaches about a ninth of a folder's width past each side and, with a
 * full stack, about 48px above its box. Each folder's own headroom (the empty
 * top of its box) takes most of that, so the grid adds only a little top
 * padding: at the very most a hovered back sheet reaches into the hero's
 * bottom padding, raised above it, never its content. Below lg, where folders
 * are drawn smaller and fan with a wider step, a keyboard-focused back sheet
 * rises further, so the grid adds a little more.
 *
 * On phones the grid reaches the page's own edges and the gaps close up, so two folders fit,
 * while each keeps 8rem: with large text (200%) they take a row each.
 *
 * Where nothing hovers (touch), files never fan from a pointer, so rows close
 * up: half the row gap, no top padding, and each card pulls its headroom back
 * (FolderCard).
 */
export const FOLDER_GRID =
  "grid grid-cols-2 justify-items-center gap-x-6 gap-y-12 px-4 pt-2 pb-4 max-sm:grid-cols-[repeat(auto-fill,minmax(min(100%,max(8rem,50%-0.4rem)),1fr))] max-sm:gap-x-3 max-sm:px-0 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 max-lg:[@media(hover:hover)]:pt-6 [@media(hover:none)]:gap-y-6 [@media(hover:none)]:pt-0";
