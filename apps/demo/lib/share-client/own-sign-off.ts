/**
 * When this browser finished a review link's review (client sign-off), so its
 * page says "You finished" rather than the name, here only. Kept in
 * localStorage per link, next to its edit keys; another browser, or cleared or
 * blocked storage, reads the name instead. The guest's view never carries a
 * sign-off's id, so the moment it was signed (`ClientSignOff.at`) tells it
 * apart from a later one.
 */
export interface SignOffMemory {
  /** When this browser last finished the link's review; null when it never did here. */
  at: () => number | null;
  save: (at: number) => void;
}

/** Where a link's own sign-off is kept, as `squint:edit-keys:<token>` keeps its keys. */
export const signOffName = (token: string) => `squint:sign-off:${token}`;

/** The link `token`'s own sign-off in `storage` (localStorage by default, read when used). */
export function linkSignOffs(
  token: string,
  storage: () => Pick<Storage, "getItem" | "setItem"> = () => localStorage,
): SignOffMemory {
  const name = signOffName(token);
  return {
    at() {
      try {
        const at = Number(storage().getItem(name));
        return Number.isSafeInteger(at) && at > 0 ? at : null;
      } catch {
        // Storage blocked: the page names who finished, as for any other guest.
        return null;
      }
    },
    save(at) {
      try {
        storage().setItem(name, String(at));
      } catch {
        // Storage blocked or full: finished all the same, just not said as "you" after a reload.
      }
    },
  };
}
