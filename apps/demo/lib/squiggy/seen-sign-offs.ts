import type { SignOff } from "../share/types";

/** Where this browser keeps the client sign-offs it has already seen, by id. */
export const SEEN_SIGN_OFFS_KEY = "squint:seen-sign-offs";

/** Ids kept at most: the newest, so the list never grows without end. */
const KEPT = 50;

type Store = Pick<Storage, "getItem" | "setItem">;

function read(storage: Store): string[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(SEEN_SIGN_OFFS_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The newest of `signOffs` this browser hasn't seen before, marking every
 * one of them seen; null when it has seen them all. With storage blocked,
 * nothing is remembered and nothing is new, so Squiggy never repeats itself.
 */
export function firstSighting<T extends Pick<SignOff, "id" | "at">>(
  signOffs: readonly T[],
  storage: () => Store = () => localStorage,
): T | null {
  if (signOffs.length === 0) return null;
  try {
    const store = storage();
    const seen = read(store);
    const fresh = signOffs.filter((signOff) => !seen.includes(signOff.id));
    if (fresh.length === 0) return null;
    const kept = [...seen, ...fresh.map((signOff) => signOff.id)].slice(-KEPT);
    store.setItem(SEEN_SIGN_OFFS_KEY, JSON.stringify(kept));
    return fresh.reduce((newest, signOff) => (signOff.at > newest.at ? signOff : newest));
  } catch {
    return null;
  }
}
