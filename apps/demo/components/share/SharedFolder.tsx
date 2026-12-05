"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { duration, staggerGroup, usePopVariants, useRevealVariants } from "@/lib/motion";
import { rememberOpened, takeOpened } from "@/lib/share-client/folder-return";
import { useFolderListing } from "@/lib/share-client/use-folder-listing";
import type { ClientBrand, FolderClientView } from "@/lib/share/types";
import { useNow } from "@/lib/use-now";
import { Button } from "../ui/Button";
import { StateArt } from "../ui/line-art/StateArt";
import { Skeleton } from "../ui/Skeleton";
import { accentStyle } from "./brand-accent";
import { FOLDER_COPY, folderInvitation, projectCount } from "./folder-copy";
import { FolderTile } from "./FolderTile";
import { FolderTopBar } from "./FolderTopBar";
import { SharedFolderSkeleton } from "./SharedFolderSkeleton";
import { ShareUnavailable } from "./ShareUnavailable";

interface SharedFolderProps {
  /** The folder link's own token. */
  token: string;
  /** The list as the server read it; null when that read failed (it's read again here). */
  initial: FolderClientView | null;
}

const stagger = staggerGroup();

/** Puts focus on the tile of the project the guest came back from, when it's still listed. */
function focusOpenedTile(): void {
  const key = takeOpened();
  if (!key) return;
  const link = document.querySelector<HTMLElement>(`li[data-entry-key="${CSS.escape(key)}"] h2 a`);
  link?.focus();
}

/**
 * A folder link's guest page (4b-4 §5.4, U32-U35): the company's top bar, the folder's name with
 * who's invited and how many projects, and a tile for each project on the link, kept current
 * every 15 seconds. Loading, empty, a failed first load and a failed refresh each say so; a link
 * that stops answering gives way to the unavailable page.
 */
export function SharedFolder({ token, initial }: SharedFolderProps) {
  const { listing, retry } = useFolderListing(token, initial);
  const now = useNow();
  const reveal = useRevealVariants();
  const pop = usePopVariants();
  // Tiles in the first list stagger in; tiles a refresh brings pop in.
  const [firstKeys] = useState(() => new Set(initial?.entries.map((entry) => entry.key)));
  const ready = listing.status === "ready";
  useEffect(() => {
    if (ready) focusOpenedTile();
  }, [ready]);
  // A failed refresh's Try again is busy until the list answers (any answer replaces `listing`,
  // a failure too), so the press shows at once and can't be stacked.
  const [retrying, setRetrying] = useState(false);
  const [answered, setAnswered] = useState(listing);
  if (answered !== listing) {
    setAnswered(listing);
    setRetrying(false);
  }
  const retryStale = () => {
    if (retrying) return;
    setRetrying(true);
    retry();
  };

  if (listing.status === "gone") return <ShareUnavailable paused={listing.paused} />;
  const view = listing.status === "ready" ? listing.view : null;
  return (
    <div
      className="flex min-h-dvh flex-col"
      style={view ? accentStyle(view.brand.color) : undefined}
      data-testid="shared-folder"
    >
      <div className="p-3 sm:p-4">
        {view ? (
          <FolderTopBar token={token} brand={view.brand} />
        ) : (
          <Skeleton className="h-15 rounded-panel" />
        )}
      </div>
      <main
        id="main"
        className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pt-6 pb-[calc(env(safe-area-inset-bottom)+32px)] sm:px-6 lg:px-8"
      >
        {view ? (
          <FolderHeader view={view} />
        ) : listing.status === "loading" ? (
          // FolderHeader's shape: the name, the invitation line, the project count chip.
          <div className="flex flex-col items-start">
            <Skeleton className="h-8 w-56 max-w-full" />
            <Skeleton className="mt-1 h-5 w-96 max-w-full" />
            <Skeleton className="mt-2 h-6 w-24 rounded-pill" />
          </div>
        ) : null}
        <AnimatePresence initial={false}>
          {listing.status === "ready" && listing.stale ? (
            <motion.div
              key="stale"
              variants={reveal}
              initial="hidden"
              animate="visible"
              exit="exit"
              role="alert"
              data-testid="shared-folder-stale"
              className="flex flex-wrap items-center justify-between gap-3 rounded-tile bg-tile p-3"
            >
              <p className="text-body text-ink-2">{FOLDER_COPY.refreshFailed}</p>
              <Button
                variant="secondary"
                size="sm"
                onClick={retryStale}
                aria-disabled={retrying || undefined}
                aria-busy={retrying || undefined}
              >
                {FOLDER_COPY.tryAgain}
              </Button>
            </motion.div>
          ) : null}
        </AnimatePresence>
        {listing.status === "loading" ? <SharedFolderSkeleton /> : null}
        {listing.status === "failed" ? <LoadFailed onRetry={retry} /> : null}
        {/*
          One at a time (FolderView's way): when the last tile leaves, the list fades out with it
          before the empty state comes in, and the other way round, rather than vanishing.
        */}
        <AnimatePresence mode="wait">
          {view && view.entries.length === 0 ? (
            <FolderEmpty key="empty" brand={view.brand} />
          ) : null}
          {view && view.entries.length > 0 ? (
            <motion.ul
              key="list"
              variants={stagger}
              initial="hidden"
              animate="visible"
              exit={{ opacity: 0, transition: { duration: duration.micro } }}
              aria-label="Projects"
              // `relative`: popLayout positions leaving tiles against this list.
              className="relative grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4"
            >
              <AnimatePresence mode="popLayout">
                {view.entries.map((entry) => (
                  <FolderTile
                    key={entry.key}
                    entry={entry}
                    folderToken={token}
                    now={now}
                    variants={firstKeys.has(entry.key) ? reveal : pop}
                    onOpen={rememberOpened}
                  />
                ))}
              </AnimatePresence>
            </motion.ul>
          ) : null}
        </AnimatePresence>
      </main>
    </div>
  );
}

/** The folder's name, who's invited to review it, and how many projects are on the link. */
function FolderHeader({ view }: { view: FolderClientView }) {
  const reveal = useRevealVariants();
  return (
    <motion.header variants={stagger} initial="hidden" animate="visible" className="min-w-0">
      <motion.h1 variants={reveal} className="text-title font-bold wrap-break-word">
        {view.folderName}
      </motion.h1>
      <motion.p variants={reveal} className="mt-1 text-body text-ink-2 wrap-break-word">
        {folderInvitation(view.brand, view.clientName)}
      </motion.p>
      <motion.p
        variants={reveal}
        data-testid="shared-folder-count"
        className="mt-2 inline-flex rounded-pill bg-panel px-3 py-1 text-label font-medium text-ink-2"
      >
        {projectCount(view.entries.length)}
      </motion.p>
    </motion.header>
  );
}

/** No project on the link yet: guests can't add any, so there's nothing to do but wait. */
function FolderEmpty({ brand }: { brand: ClientBrand }) {
  const reveal = useRevealVariants();
  return (
    <motion.section
      variants={reveal}
      initial="hidden"
      animate="visible"
      exit={{ opacity: 0, transition: { duration: duration.micro } }}
      data-testid="shared-folder-empty"
      className="flex flex-col items-center gap-4 rounded-panel bg-panel px-6 py-12 text-center"
    >
      <StateArt scene="folder" size="md" />
      <div>
        <h2 className="text-heading font-semibold">{FOLDER_COPY.emptyTitle}</h2>
        <p className="mt-2 text-body text-muted">{FOLDER_COPY.emptyBody(brand.name)}</p>
      </div>
    </motion.section>
  );
}

/** The first read of the list failed: say so, with a way to try again. */
function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const reveal = useRevealVariants();
  return (
    <motion.section
      variants={reveal}
      initial="hidden"
      animate="visible"
      role="alert"
      data-testid="shared-folder-failed"
      className="flex flex-col items-center gap-4 rounded-panel bg-panel px-6 py-12 text-center"
    >
      <StateArt scene="unplugged" size="md" />
      <div>
        <h2 className="text-heading font-semibold">{FOLDER_COPY.loadFailedTitle}</h2>
        <p className="mt-2 text-body text-muted">{FOLDER_COPY.loadFailedBody}</p>
      </div>
      <Button variant="secondary" onClick={onRetry}>
        {FOLDER_COPY.tryAgain}
      </Button>
    </motion.section>
  );
}
