import { useCallback, useSyncExternalStore } from "react";

const CHANGE = "squint-folder-link-notice-change";
const storageKey = (folderId: string) => `squint:folder-link-notice:${folderId}`;
const serverSnapshot = (): string | null => null;

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** The set a hidden notice was hidden for: its waiting projects, in one order. */
export const pendingKey = (projectIds: readonly string[]) => [...projectIds].sort().join(",");

/**
 * Whether the folder page's notice is hidden (U30), remembered in this browser for the folder
 * and the projects waiting when it was hidden: it comes back once another starts waiting. Shown
 * on the server and in the first client render, so hydration matches.
 */
export function useHiddenNotice(folderId: string, projectIds: readonly string[]) {
  const key = storageKey(folderId);
  const hiddenFor = useSyncExternalStore(subscribe, () => read(key), serverSnapshot);
  const current = pendingKey(projectIds);
  const hide = useCallback(() => {
    try {
      localStorage.setItem(key, current);
    } catch {
      // Not remembered: it shows again on the next visit.
    }
    window.dispatchEvent(new Event(CHANGE));
  }, [key, current]);
  return { hidden: hiddenFor === current, hide };
}
