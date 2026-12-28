import type { ReactNode } from "react";

interface TileHeadingProps {
  /** Names the tile (`aria-labelledby`). */
  id: string;
  title: string;
  /** The tile's key figure, as a `TileTag`, at the far end of the row. */
  tag?: ReactNode;
}

/**
 * A tile's heading, the same on every tile: its title, and a tag on the right. In the app layout
 * the tag drops below a title it doesn't fit beside (large text), which wraps rather than being cut.
 */
export function TileHeading({ id, title, tag = null }: TileHeadingProps) {
  return (
    <div className="flex min-h-6 items-center gap-3 app:flex-wrap">
      <h2
        id={id}
        className="min-w-0 flex-1 truncate text-heading font-bold app:basis-auto app:wrap-anywhere app:whitespace-normal"
      >
        {title}
      </h2>
      {tag}
    </div>
  );
}
