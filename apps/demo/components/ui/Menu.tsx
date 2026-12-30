"use client";

import { AnimatePresence, motion } from "motion/react";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { DESKTOP_LAYOUT_QUERY } from "@/lib/app-layout";
import { focusHeadingNow } from "@/lib/focus-heading";
import { usePopVariants } from "@/lib/motion";
import { useMediaQuery } from "@/lib/use-media-query";
import { Icon, type IconName } from "./Icon";
import { closesOnSelect, ITEM_SELECTOR, type MenuItem } from "./menu-item";
import { fittingAlign, fittingSide, type MenuAlign } from "./menu-fit";
import { MenuItems } from "./MenuItems";
import { MenuPanel, PLACEMENT_CLASS } from "./MenuPanel";
import { MenuSheet } from "./MenuSheet";
import type { MenuPlacement } from "./menu-side";

export type { MenuItem } from "./menu-item";

/** Opens a menu from elsewhere, such as a context-menu key on a tree row, or closes it. */
export interface MenuHandle {
  /** `from`: the control that asked, which gets focus back when the menu closes. */
  open: (from?: HTMLElement | null) => void;
  /** Closes it, focus back as on Escape: once a `keepOpen` item's work is done. */
  close: () => void;
}

const ENABLED_ITEM = `${ITEM_SELECTOR}:not([aria-disabled="true"])`;

const PLACEMENT_ORIGIN: Record<MenuPlacement, string> = {
  below: "top right",
  above: "bottom right",
};

interface MenuProps {
  /** Accessible name of the trigger, such as "Project actions". */
  label: string;
  /**
   * The title of the menu's sheet in the app layout, which is also the menu's name there. Where
   * `label` says the current choice ("Sort: Date"), this says what the menu holds ("Sort by").
   * `label` by default.
   */
  sheetTitle?: string;
  items: readonly MenuItem[];
  className?: string;
  testId?: string;
  /** Trigger icon; `more` (···) by default, null for a trigger with only its `text`. */
  icon?: IconName | null;
  /**
   * A dot on the trigger's corner, for a menu whose choice is changed from its default (a
   * filter that's on). Visual only: say what changed elsewhere (a live region, the label).
   */
  indicator?: boolean;
  /** Visible trigger text, hidden on phones. Without it the trigger is icon-only. */
  text?: string;
  /** Replaces the trigger text's default classes (`max-sm:sr-only`), e.g. to keep it on phones. */
  textClassName?: string;
  /** Replaces the default (ghost) trigger styling. */
  triggerClassName?: string;
  /**
   * What the trigger shows in place of its icon and text, such as a chip that opens its own
   * menu (the viewer's stage). Visual only: `label` stays the trigger's name.
   */
  triggerContent?: ReactNode;
  /** Unavailable right now: the trigger stays focusable and explains why. */
  disabledReason?: string | null;
  /**
   * A line after the items that isn't one of them, such as why a list is empty: read at full
   * strength, skipped by arrow keys, and the open menu's description.
   */
  note?: string;
  /**
   * What stands above the items and isn't one of them, such as a status: skipped by arrow keys,
   * and part of the open menu's description, like `note`.
   */
  lead?: ReactNode;
  /**
   * -1 keeps the trigger out of the Tab order, for menus inside a widget with
   * its own keyboard model (a tree row); its actions must be reachable elsewhere.
   */
  triggerTabIndex?: number;
  /** Opens the menu without its trigger (`MenuHandle.open`). */
  handle?: Ref<MenuHandle>;
  /** Where focus goes when the menu closes or an item is chosen; the trigger by default. */
  returnFocus?: () => HTMLElement | null;
  /**
   * Which side of the trigger the menu opens on (below by default), aligned to the trigger's
   * right edge. It flips to the other side when only that side has room on screen. Desktop only:
   * the app layout's sheet is always at the bottom.
   */
  placement?: MenuPlacement;
}

/**
 * The default (ghost) trigger, for a caller that adds to it: pressed by touch, it's tinted over
 * its fill, so one given a fill of its own (the folder page's) shows it too.
 */
export const MENU_TRIGGER_CLASS =
  "grid size-11 place-items-center rounded-pill text-muted transition-colors hover:bg-hover hover:text-ink active:bg-seg active:press-tint aria-expanded:bg-hover aria-expanded:text-ink";

/**
 * Overflow menu: arrow keys move, Escape closes and returns focus to the trigger. A popup by its
 * trigger on desktop, a bottom sheet in the app layout (`MenuSheet`).
 */
export function Menu({
  label,
  sheetTitle = label,
  items,
  className = "",
  testId,
  icon = "more",
  indicator = false,
  text,
  textClassName = "max-sm:sr-only",
  triggerClassName = MENU_TRIGGER_CLASS,
  triggerContent,
  disabledReason = null,
  note,
  lead,
  triggerTabIndex,
  handle,
  returnFocus,
  placement = "below",
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const asSheet = !useMediaQuery(DESKTOP_LAYOUT_QUERY);
  /** A disabled trigger was clicked or tapped: show its reason, since touch has no tooltip. */
  const [explaining, setExplaining] = useState(false);
  const reasonId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const variants = usePopVariants();
  const showReason = explaining && Boolean(disabledReason);
  /** Set when `MenuHandle.open` came from another control; the trigger clears it. */
  const openedFrom = useRef<HTMLElement | null>(null);
  /**
   * The side the open menu is on: `placement`, unless only the other side has room on screen.
   * Null until it's measured for this opening (before paint). The first item waits for it, so
   * focusing it never scrolls the page toward the side the menu is about to leave.
   */
  const [placedSide, setPlacedSide] = useState<MenuPlacement | null>(null);
  const side = placedSide ?? placement;
  /** Which edge of the trigger the open menu lines up with, measured with its side. */
  const [align, setAlign] = useState<MenuAlign>("end");
  /** The open menu's cap where neither side has room for all of it (it scrolls); null: none. */
  const [maxHeight, setMaxHeight] = useState<number | null>(null);

  const openMenu = (from: HTMLElement | null = null) => {
    if (disabledReason) return;
    openedFrom.current = from;
    setExplaining(false);
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (!open || asSheet) return;
    const fit = fittingSide(placement, root.current, menu.current);
    setPlacedSide(fit.side);
    // The cap and the alignment are kept after closing (no reset), so the menu fades out as it
    // was; the next opening measures again before it paints.
    setMaxHeight(fit.maxHeight);
    setAlign(fittingAlign(root.current, menu.current));
    return () => setPlacedSide(null);
  }, [open, asSheet, placement]);

  // Desktop only: a sheet's scrim handles a tap outside it, and the sheet isn't inside `root`.
  useEffect(() => {
    if (!open || asSheet) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, asSheet]);

  useEffect(() => {
    if (!open || (!asSheet && !placedSide)) return;
    const scope = menu.current;
    const items = Array.from(scope?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []);
    // A menu of options only (Sort, Sort and filter) opens on the current one. One that mixes
    // actions in (a comment's More: Copy link, Priority, Get info) opens on its first available
    // item, as a menu button does (WAI-ARIA), so its order never depends on the priority set:
    // the check marks the current option, and arrow keys reach it.
    const optionsOnly =
      items.length > 0 && items.every((item) => item.getAttribute("role") === "menuitemradio");
    const first =
      (optionsOnly
        ? scope?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')
        : null) ??
      scope?.querySelector<HTMLElement>(ENABLED_ITEM) ??
      items[0];
    first?.focus();
  }, [open, asSheet, placedSide]);

  useEffect(() => {
    if (!showReason) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setExplaining(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [showReason]);

  const focusBack = () => {
    const from = openedFrom.current?.isConnected ? openedFrom.current : null;
    const target = from ?? returnFocus?.() ?? trigger.current;
    target?.focus();
    if (!asSheet || document.activeElement === target) return;
    // Hidden by then (the phone was turned under the sheet): this menu's own trigger, else the
    // page's heading, rather than nothing.
    trigger.current?.focus();
    if (document.activeElement !== trigger.current) focusHeadingNow();
  };

  const close = () => {
    setOpen(false);
    focusBack();
  };

  useImperativeHandle(handle, () => ({
    open: openMenu,
    close: () => {
      if (open) close();
    },
  }));

  const choose = (item: MenuItem) => {
    // Back on the trigger (or `returnFocus`) first, so a dialog opened by this item returns
    // focus there.
    if (closesOnSelect(item)) close();
    item.onSelect?.();
  };

  // Disabled items stay in the arrow-key order (WAI-ARIA menu pattern), so their reason is heard.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const entries = Array.from(menu.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []);
    const index = entries.indexOf(document.activeElement as HTMLElement);
    const focusAt = (next: number) => entries[(next + entries.length) % entries.length]?.focus();
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      focusAt(index + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusAt(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusAt(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusAt(entries.length - 1);
    } else if (event.key === "Tab") {
      if (!asSheet) {
        setOpen(false);
        return;
      }
      // The sheet sits at the end of the page, so Tab's own next stop would be far from the
      // trigger (or outside the dialog it's in): focus goes back there, for the next Tab.
      event.preventDefault();
      close();
    }
  };

  const noteId = note ? `${menuId}-note` : undefined;
  const leadId = lead ? `${menuId}-lead` : undefined;
  const describedBy = [leadId, noteId].filter(Boolean).join(" ") || undefined;
  const entries = <MenuItems items={items} menuId={menuId} onChoose={choose} />;

  return (
    <div
      ref={root}
      className={`relative ${className}`}
      onKeyDown={open && !asSheet ? onKeyDown : undefined}
    >
      <button
        ref={trigger}
        type="button"
        tabIndex={triggerTabIndex}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-disabled={disabledReason ? true : undefined}
        aria-describedby={disabledReason ? reasonId : undefined}
        title={disabledReason ?? undefined}
        data-testid={testId}
        onClick={() => {
          if (disabledReason) {
            setExplaining((value) => !value);
            return;
          }
          openedFrom.current = null;
          setExplaining(false);
          setOpen((value) => !value);
        }}
        onBlur={() => setExplaining(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && showReason) {
            event.stopPropagation();
            setExplaining(false);
            return;
          }
          // Menu-button pattern: arrow keys open the menu and move into it.
          if (disabledReason) return;
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            openedFrom.current = null;
            setOpen(true);
          }
        }}
        className={`${triggerClassName} ${indicator ? "relative" : ""}`}
      >
        {triggerContent ?? (icon ? <Icon name={icon} /> : null)}
        {indicator ? (
          <span
            aria-hidden="true"
            data-testid={testId ? `${testId}-indicator` : undefined}
            className="absolute top-2 right-2 size-2 rounded-pill bg-brand-text shadow-[0_0_0_2px_var(--color-panel)]"
          />
        ) : null}
        {text && !triggerContent ? <span className={textClassName}>{text}</span> : null}
        {disabledReason ? (
          <span id={reasonId} className="sr-only">
            {disabledReason}
          </span>
        ) : null}
      </button>
      <AnimatePresence>
        {showReason ? (
          // Visual only: screen readers already get the reason as the trigger's description.
          <motion.p
            key="reason"
            aria-hidden="true"
            data-testid={testId ? `${testId}-reason` : undefined}
            variants={variants}
            initial="hidden"
            animate="visible"
            exit="exit"
            style={{ transformOrigin: PLACEMENT_ORIGIN[placement] }}
            className={`absolute right-0 z-30 ${PLACEMENT_CLASS[placement]} w-max max-w-64 rounded-tile bg-inv px-4 py-2 text-meta font-medium text-on-inv shadow-pop`}
          >
            {disabledReason}
          </motion.p>
        ) : null}
      </AnimatePresence>
      <AnimatePresence>
        {open && !asSheet ? (
          <MenuPanel
            ref={menu}
            id={menuId}
            label={label}
            variants={variants}
            side={side}
            align={align}
            maxHeight={maxHeight}
            describedBy={describedBy}
          >
            {lead ? (
              <div id={leadId} className="px-3 py-2">
                {lead}
              </div>
            ) : null}
            {entries}
            {note ? (
              <p id={noteId} className="px-3 py-2 text-meta text-muted">
                {note}
              </p>
            ) : null}
          </MenuPanel>
        ) : null}
      </AnimatePresence>
      {asSheet ? (
        <MenuSheet
          ref={menu}
          id={menuId}
          title={sheetTitle}
          open={open}
          onClose={close}
          onKeyDown={onKeyDown}
          note={note}
          noteId={noteId}
          lead={lead}
          leadId={leadId}
          describedBy={describedBy}
        >
          {entries}
        </MenuSheet>
      ) : null}
    </div>
  );
}
