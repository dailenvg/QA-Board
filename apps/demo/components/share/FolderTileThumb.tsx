"use client";

import Image from "next/image";
import { useState } from "react";
import { Icon } from "../ui/Icon";
import { Skeleton } from "../ui/Skeleton";

const SIZES = "(min-width: 1024px) 25vw, 100vw";

interface FolderTileThumbProps {
  /** The picture's address on its project's review link; null without one. */
  src: string | null;
  /** The project's own link has a password: a lock in place of any picture. */
  locked: boolean;
}

/**
 * A folder link tile's picture, as the team's card frames it: a page project's first page, or a
 * website's latest snapshot, read through its own link. A skeleton while it loads, the image
 * icon without one (or when it won't load), and a lock on a protected project.
 */
export function FolderTileThumb({ src, locked }: FolderTileThumbProps) {
  const [state, setState] = useState<"loading" | "loaded" | "broken">("loading");
  const shown = src && !locked && state !== "broken";
  return (
    <div className="relative aspect-[16/10] overflow-hidden rounded-tile bg-card">
      {shown ? (
        <>
          {state === "loading" ? <Skeleton className="absolute inset-0 size-full" /> : null}
          <Image
            src={src}
            alt=""
            fill
            unoptimized
            sizes={SIZES}
            className="object-cover object-top"
            onLoad={() => setState("loaded")}
            onError={() => setState("broken")}
          />
        </>
      ) : (
        <span className="grid h-full place-items-center text-muted">
          <Icon name={locked ? "lock" : "image"} className="size-6" />
        </span>
      )}
    </div>
  );
}
