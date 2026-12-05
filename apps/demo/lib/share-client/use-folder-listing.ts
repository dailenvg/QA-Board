import { useCallback, useEffect, useRef, useState } from "react";
import type { FolderClientView } from "../share/types";
import { clientApi } from "./api";
import { isPasswordRequired, isPaused } from "./unlock";
import { PULL_INTERVAL_MS } from "./use-share-sync";

/**
 * A folder link's list as its guest's page shows it: the server's render, kept current (every
 * 15 seconds while visible, and on focus, as a review link's view is). A refresh that fails
 * keeps what's shown and says it may be out of date (`stale`), and never wipes it; a first load
 * that fails says so, with a way to try again.
 */
export type FolderListing =
  | { status: "loading" }
  | { status: "ready"; view: FolderClientView; stale: boolean }
  | { status: "failed" }
  | { status: "gone"; paused: boolean };

export function useFolderListing(token: string, initial: FolderClientView | null) {
  const [listing, setListing] = useState<FolderListing>(() =>
    initial ? { status: "ready", view: initial, stale: false } : { status: "loading" },
  );
  const reading = useRef(false);

  const read = useCallback(() => {
    if (reading.current) return;
    reading.current = true;
    void clientApi(token)
      .folder()
      .then((result) => {
        reading.current = false;
        if (result.ok) {
          setListing({ status: "ready", view: result.value, stale: false });
        } else if (result.status === 404) {
          setListing({ status: "gone", paused: isPaused(result) });
        } else if (isPasswordRequired(result)) {
          // Locked since it was shown: the page itself shows the lock.
          window.location.reload();
        } else {
          setListing((current) =>
            current.status === "ready" ? { ...current, stale: true } : { status: "failed" },
          );
        }
      });
  }, [token]);

  useEffect(() => {
    if (!initial) read();
    const refresh = () => {
      if (document.visibilityState === "visible") read();
    };
    const timer = setInterval(refresh, PULL_INTERVAL_MS);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [initial, read]);

  /** Try again, from a failed first load (back to loading) or a failed refresh. */
  const retry = useCallback(() => {
    setListing((current) => (current.status === "failed" ? { status: "loading" } : current));
    read();
  }, [read]);

  return { listing, retry };
}
