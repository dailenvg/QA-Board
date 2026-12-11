import { useEffect } from "react";
import { PULL_INTERVAL_MS } from "./use-share-sync";
import { clientApi } from "./api";
import type { ClientStore } from "./client-store";
import { isPasswordRequired, isPaused } from "./unlock";

/**
 * Keeps a shared link current: every 15 seconds while visible, and on focus.
 * A link that's gone says so; one that asks for its password again locks.
 */
export function useClientRefresh(token: string, store: ClientStore): void {
  useEffect(() => {
    const api = clientApi(token);
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      // Ticketed when it begins: a view read before a reaction settled can't undo it (R6).
      const read = store.beginViewRead();
      const result = await api.view();
      if (result.ok) store.setView(result.value, read);
      else if (result.status === 404) store.markGone(isPaused(result));
      else if (isPasswordRequired(result)) store.markLocked();
    };
    const timer = setInterval(() => void refresh(), PULL_INTERVAL_MS);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [token, store]);
}
