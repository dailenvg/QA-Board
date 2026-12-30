"use client";

import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { Fragment } from "react";
import { instant, spring } from "@/lib/motion";
import { Icon } from "./Icon";
import { itemRole, menuSections, type MenuItem, type MenuSection } from "./menu-item";

interface MenuItemsProps {
  items: readonly MenuItem[];
  /** The menu's id, which its groups' headings take theirs from. */
  menuId: string;
  onChoose: (item: MenuItem) => void;
}

/** What an open menu lists, in its popup or its sheet: the sections, a line between them. */
export function MenuItems({ items, menuId, onChoose }: MenuItemsProps) {
  return menuSections(items).map((section, index) => (
    <Fragment key={`section-${index}`}>
      {index > 0 ? <Separator /> : null}
      <MenuSectionItems
        section={section}
        headingId={`${menuId}-group-${index}`}
        onChoose={onChoose}
      />
    </Fragment>
  ));
}

function Separator() {
  return <div role="separator" className="mx-1 my-1 h-px shrink-0 bg-line" />;
}

/**
 * A section's items: a labelled group under its heading (the heading names the group; it's
 * hidden from reading on its own, so it isn't heard twice), or ungrouped ones, each with its
 * own line above when it asks for one.
 */
function MenuSectionItems({
  section,
  headingId,
  onChoose,
}: {
  section: MenuSection;
  headingId: string;
  onChoose: (item: MenuItem) => void;
}) {
  const entries = section.items.map((item, index) => (
    <Fragment key={item.id ?? item.label}>
      {item.separatorBefore && index > 0 ? <Separator /> : null}
      <MenuEntry item={item} onChoose={() => onChoose(item)} />
    </Fragment>
  ));
  if (section.label === null) return entries;
  return (
    <div role="group" aria-labelledby={headingId} className="flex flex-col">
      <div
        id={headingId}
        aria-hidden="true"
        className="px-3 pt-1 pb-1 text-label font-semibold text-muted"
      >
        {section.label}
      </div>
      {entries}
    </div>
  );
}

/** Disabled or busy: it stays focusable (aria-disabled) but does nothing. */
function unavailable(item: MenuItem): boolean {
  return Boolean(item.disabled || item.busy);
}

function itemClass(item: MenuItem): string {
  // Busy keeps full strength: its label is the progress, and it has to stay readable.
  const state = item.disabled
    ? "cursor-not-allowed opacity-50"
    : item.busy
      ? "cursor-wait"
      : "hover:bg-hover active:bg-press";
  return `flex min-h-11 items-center gap-3 rounded-row px-3 text-left text-body font-medium transition-colors focus-visible:bg-hover ${state} ${itemTone(item)}`;
}

/** Danger in red; a link to the open page tinted, like the sidebar's current row. */
function itemTone(item: MenuItem): string {
  if (item.danger) return "text-danger";
  return item.current ? "bg-brand-soft text-brand-text" : "text-ink";
}

/** One item: a link to another page, or a button for an action, option or setting. */
function MenuEntry({ item, onChoose }: { item: MenuItem; onChoose: () => void }) {
  const content = (
    <>
      <ItemIcon item={item} />
      <span className="min-w-0 flex-1 break-words">{item.label}</span>
      {item.count !== undefined ? (
        <span aria-hidden="true" className="shrink-0 text-meta text-muted tabular-nums">
          {item.count}
        </span>
      ) : null}
      {item.kind === "checkbox" ? <ItemSwitch on={Boolean(item.checked)} /> : null}
    </>
  );
  if (item.href !== undefined) {
    return (
      <Link
        href={item.href}
        {...(item.external ? { target: "_blank", rel: "noreferrer" } : {})}
        role="menuitem"
        aria-label={item.name}
        aria-current={item.current ? "page" : undefined}
        aria-disabled={unavailable(item) || undefined}
        data-testid={item.testId}
        onClick={(event) => {
          if (unavailable(item)) event.preventDefault();
          else onChoose();
        }}
        className={itemClass(item)}
      >
        {content}
      </Link>
    );
  }
  return (
    <button
      type="button"
      role={itemRole(item)}
      aria-label={item.name}
      aria-current={item.current ? "page" : undefined}
      aria-checked={item.kind === "checkbox" ? Boolean(item.checked) : item.checked}
      aria-disabled={unavailable(item) || undefined}
      data-testid={item.testId}
      onClick={() => {
        if (!unavailable(item)) onChoose();
      }}
      className={itemClass(item)}
    >
      {content}
    </button>
  );
}

/** A checkbox item's on/off track; the item itself carries the state for assistive tech. */
function ItemSwitch({ on }: { on: boolean }) {
  const reduce = useReducedMotion();
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-9 shrink-0 rounded-pill p-0.5 transition-colors ${
        on ? "bg-brand-text" : "bg-muted"
      }`}
    >
      {/*
        Slid by transform across the track's inner width less the knob (2.25 - 0.25 - 1 = 1rem),
        not by `layout`: a layout animation would also chase the menu itself when it moves.
      */}
      <motion.span
        initial={false}
        animate={{ x: on ? "1rem" : "0rem" }}
        transition={reduce ? instant : spring.snappy}
        className="size-4 rounded-pill bg-card"
      />
    </span>
  );
}

/** An item's icon, or for a radio item the check that marks the current option. */
function ItemIcon({ item }: { item: MenuItem }) {
  if (itemRole(item) === "menuitemradio") {
    return (
      <Icon
        name="check"
        className={`size-4 shrink-0 text-brand-text ${item.checked ? "" : "invisible"}`}
      />
    );
  }
  return item.icon ? <Icon name={item.icon} className="size-4 shrink-0" /> : null;
}
