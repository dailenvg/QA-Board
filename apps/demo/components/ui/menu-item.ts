import type { IconName } from "./Icon";

interface MenuItemBase {
  label: string;
  /** Leading icon. Radio items (`checked` set) show their check there instead. */
  icon?: IconName;
  danger?: boolean;
  /** Stays focusable (aria-disabled), so a label that explains why is still read out. */
  disabled?: boolean;
  /** A line above this item, to set it apart from the ones before. */
  separatorBefore?: boolean;
  /**
   * The named set it belongs to, such as "Sort by": items in a row with the same name
   * are one labelled group under that heading, set apart by a line (`menuSections`).
   */
  group?: string;
  /** A count after the label, such as a page's comments; visual only, so say it in `name`. */
  count?: number;
  /** The item's accessible name, when it says more than the visible label and count. */
  name?: string;
  /** Identifies the item when its label changes (a pending label); the label by default. */
  id?: string;
  testId?: string;
}

/** An action, a radio option or a checkbox. */
export interface MenuActionItem extends MenuItemBase {
  onSelect: () => void;
  /**
   * Radio items (the default kind): true for the current option of the set.
   * Checkbox items: whether the setting is on.
   */
  checked?: boolean;
  /** A setting that toggles in place (menuitemcheckbox) and leaves the menu open. */
  kind?: "checkbox";
  /**
   * Closes the menu on select even as a checkbox: a setting that asks first, so its dialog
   * takes the menu's place (and focus goes back to the trigger behind it).
   */
  closes?: boolean;
  /** Leaves the menu open on select, for an action whose label shows its progress. */
  keepOpen?: boolean;
  /**
   * Working (its label says so): unavailable like `disabled`, but not dimmed, so the progress
   * label stays readable.
   */
  busy?: boolean;
  /** The page or place shown now (`aria-current`), such as the live site's page in its route menu. */
  current?: boolean;
  href?: never;
}

/** A link to another page. */
export interface MenuLinkItem extends MenuItemBase {
  href: string;
  /** That page is open: marked current, and still a link. */
  current?: boolean;
  /** Another site, opened in a new tab; say so in `name`. */
  external?: boolean;
  onSelect?: never;
  checked?: never;
  kind?: never;
  closes?: never;
  keepOpen?: never;
  busy?: never;
}

export type MenuItem = MenuActionItem | MenuLinkItem;

export type MenuItemRole = "menuitem" | "menuitemradio" | "menuitemcheckbox";

/** Every item role; separators and other children aren't items, so arrow keys skip them. */
export const ITEM_SELECTOR = '[role^="menuitem"]';

export function itemRole(item: MenuItem): MenuItemRole {
  if (item.kind === "checkbox") return "menuitemcheckbox";
  return item.checked === undefined ? "menuitem" : "menuitemradio";
}

/** A run of items: a labelled group (`label`, from `MenuItem.group`), or ungrouped ones. */
export interface MenuSection {
  label: string | null;
  items: MenuItem[];
}

/** Splits items into sections wherever their `group` changes, keeping their order. */
export function menuSections(items: readonly MenuItem[]): MenuSection[] {
  const sections: MenuSection[] = [];
  for (const item of items) {
    const label = item.group ?? null;
    const last = sections[sections.length - 1];
    if (last && last.label === label) last.items.push(item);
    else sections.push({ label, items: [item] });
  }
  return sections;
}

/**
 * Choosing an item closes the menu, except a checkbox (toggled in place) or a `keepOpen` action,
 * unless it `closes`.
 */
export function closesOnSelect(item: MenuItem): boolean {
  if (item.closes) return true;
  return item.kind !== "checkbox" && !item.keepOpen;
}
