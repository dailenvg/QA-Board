import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import type { MenuItem } from "../ui/menu-item";

/** What the top bar's "..." menu can hold, in its order: what stands above the items, then them. */
const NOTE_SLOTS = ["status", "countdown"] as const;
const ITEM_SLOTS = ["stage", "screen-size", "export", "clickup", "original", "guide"] as const;

export type NoteSlot = (typeof NOTE_SLOTS)[number];
export type ItemSlot = (typeof ITEM_SLOTS)[number];

interface TopBarEntries {
  notes: Partial<Record<NoteSlot, ReactNode>>;
  items: Partial<Record<ItemSlot, MenuItem>>;
}

const EMPTY: TopBarEntries = { notes: {}, items: {} };

export interface TopBarItems {
  subscribe: (onChange: () => void) => () => void;
  read: () => TopBarEntries;
  setNote: (slot: NoteSlot, note: ReactNode) => void;
  setItem: (slot: ItemSlot, item: MenuItem | null) => void;
  /** Tells it the element the menu is in, so `trigger` finds its button; returns its release. */
  attach: (node: HTMLElement | null) => () => void;
  /** The "..." button, which what's opened from the menu gives focus back to. */
  trigger: () => HTMLElement | null;
}

/**
 * What the top bar's controls put in its "..." menu (`TopBarMenu`), which stands in for them on a
 * phone held sideways. Each control keeps its own state, words and dialogs, and hands over an item
 * that does what its button does. A store, so the menu hears of a change without the bar
 * rendering again.
 */
export function createTopBarItems(): TopBarItems {
  let entries = EMPTY;
  let menu: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  const update = (next: TopBarEntries) => {
    entries = next;
    for (const listener of listeners) listener();
  };
  return {
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    read: () => entries,
    setNote: (slot, note) => update({ ...entries, notes: { ...entries.notes, [slot]: note } }),
    setItem: (slot, item) =>
      update({ ...entries, items: { ...entries.items, [slot]: item ?? undefined } }),
    attach: (node) => {
      menu = node;
      return () => {
        menu = null;
      };
    },
    trigger: () => menu?.querySelector<HTMLElement>('[aria-haspopup="menu"]') ?? null,
  };
}

/** The bar's items; null outside a top bar. */
export const TopBarItemsContext = createContext<TopBarItems | null>(null);

export function useTopBarItems(): TopBarItems | null {
  return useContext(TopBarItemsContext);
}

/** Keeps a control's item in the menu, as it last rendered; null for none now. */
export function useTopBarItem(slot: ItemSlot, item: MenuItem | null): void {
  const bar = useTopBarItems();
  useEffect(() => bar?.setItem(slot, item));
  useEffect(() => () => bar?.setItem(slot, null), [bar, slot]);
}

/** The same for what isn't an action, such as the project's status, shown above the items. */
export function useTopBarNote(slot: NoteSlot, note: ReactNode): void {
  const bar = useTopBarItems();
  useEffect(() => bar?.setNote(slot, note));
  useEffect(() => () => bar?.setNote(slot, null), [bar, slot]);
}

/** Everything in the menu now, in its order. */
export function useTopBarEntries(bar: TopBarItems) {
  const { notes, items } = useSyncExternalStore(bar.subscribe, bar.read, () => EMPTY);
  return {
    notes: NOTE_SLOTS.flatMap((slot) => (notes[slot] ? [{ slot, note: notes[slot] }] : [])),
    items: ITEM_SLOTS.flatMap((slot) => items[slot] ?? []),
  };
}
