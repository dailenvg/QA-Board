import {
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefCallback,
} from "react";

/**
 * A toolbar with one Tab stop (WAI-ARIA toolbar): the item focused last, else the first. Arrow
 * keys move between its items, wrapping, and Home and End go to either end.
 */

/**
 * Where `key` moves focus from `index` among `count` items: Left and Right (Up and Down too,
 * with `aliases`, for a row with no rows), wrapping; Home and End. -1 for any other key.
 */
export function moveIndex(key: string, index: number, count: number, aliases = false): number {
  if (count === 0) return -1;
  const back = key === "ArrowLeft" || (aliases && key === "ArrowUp");
  const forward = key === "ArrowRight" || (aliases && key === "ArrowDown");
  if (back) return (index - 1 + count) % count;
  if (forward) return (index + 1) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return -1;
}

/**
 * The item focus goes to once the focused `removed` leaves (U12): the next of the items that
 * can leave (those not in `trailing`) after it, else the one before it, else the first of
 * `trailing` still there; null for none, so the caller's own fallback takes it.
 */
export function keyAfterRemoval(
  before: readonly string[],
  after: readonly string[],
  removed: string,
  trailing: readonly string[],
): string | null {
  const at = before.indexOf(removed);
  const stays = (key: string) => after.includes(key) && !trailing.includes(key);
  const next = before.slice(at + 1).find(stays);
  const previous = before.slice(0, Math.max(at, 0)).reverse().find(stays);
  return next ?? previous ?? trailing.find((key) => after.includes(key)) ?? null;
}

interface RovingItemProps {
  ref: RefCallback<HTMLElement>;
  tabIndex: number;
  onFocus: () => void;
  "data-roving-key": string;
}

interface RovingToolbarOptions {
  /** Items that never leave on their own, after the rest (Add). */
  trailing: readonly string[];
  /** Where focus goes when no item is left to take it (the card, the pin's popover). */
  fallback: () => HTMLElement | null;
}

/**
 * The toolbar's keyboard model over `keys`, in order. When the focused item leaves (its last
 * reaction taken back), focus moves on by `keyAfterRemoval`, never to the page.
 */
export function useRovingToolbar(keys: readonly string[], options: RovingToolbarOptions) {
  const [active, setActive] = useState<string | null>(null);
  const current = active !== null && keys.includes(active) ? active : (keys[0] ?? null);
  const items = useRef(new Map<string, HTMLElement>());
  /** The item holding focus now; null once focus left the toolbar. */
  const focused = useRef<string | null>(null);
  const previous = useRef(keys);
  const fallback = useRef(options.fallback);
  const trailing = useRef(options.trailing);
  useLayoutEffect(() => {
    fallback.current = options.fallback;
    trailing.current = options.trailing;
  });

  const focusKey = (key: string) => {
    setActive(key);
    items.current.get(key)?.focus();
  };

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = keys;
    const gone = focused.current;
    if (gone === null || keys.includes(gone) || !before.includes(gone)) return;
    // Only while focus is still on the leaving item (it fades out) or fell to the page.
    const owner = document.activeElement;
    const leaving = owner instanceof HTMLElement && owner.dataset.rovingKey === gone;
    if (!leaving && owner !== null && owner !== document.body) return;
    const next = keyAfterRemoval(before, keys, gone, trailing.current);
    if (next !== null) focusKey(next);
    else fallback.current()?.focus();
  }, [keys]);

  const register =
    (key: string): RefCallback<HTMLElement> =>
    (node) => {
      if (!node) return;
      items.current.set(key, node);
      return () => {
        if (items.current.get(key) === node) items.current.delete(key);
      };
    };

  return {
    itemProps: (key: string): RovingItemProps => ({
      ref: register(key),
      tabIndex: key === current ? 0 : -1,
      onFocus: () => {
        focused.current = key;
        setActive(key);
      },
      "data-roving-key": key,
    }),
    /** On the toolbar: arrows, Home and End, but not from inside a menu it holds (the picker). */
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
      const index = current === null ? -1 : keys.indexOf(current);
      const next = moveIndex(event.key, index, keys.length);
      const key = keys[next];
      if (key === undefined) return;
      event.preventDefault();
      focusKey(key);
    },
    /** On the toolbar: forgets the focused item once focus leaves it altogether. */
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) focused.current = null;
    },
  };
}
