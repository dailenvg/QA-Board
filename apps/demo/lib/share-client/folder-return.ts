/**
 * Which project a guest opened from a folder link's list, kept for this tab only, so coming
 * back to the list (its back link or the browser's) puts focus on that project's tile again.
 * Only the entry key is kept: it's opaque, and no other list has a tile with it.
 */

const KEY = "squint:folder-opened";

/** Remembers the entry opened from a folder link's list. */
export function rememberOpened(entryKey: string): void {
  try {
    sessionStorage.setItem(KEY, entryKey);
  } catch {
    // Storage blocked: focus starts at the top of the list instead.
  }
}

/** The entry last opened from a list, once: it's forgotten as it's read. */
export function takeOpened(): string | null {
  try {
    const entryKey = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return entryKey;
  } catch {
    return null;
  }
}
