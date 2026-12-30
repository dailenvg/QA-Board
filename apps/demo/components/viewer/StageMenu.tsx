"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { firstShown } from "@/lib/first-shown";
import { usePopVariants } from "@/lib/motion";
import { STAGE_LABEL } from "@/lib/store/stage";
import type { Project } from "@/lib/store/types";
import { STAGE_ICON, StageChip } from "../dashboard/StageChip";
import { stageMenuItems } from "../dashboard/stage-menu-items";
import { useStageChange } from "../dashboard/use-stage-change";
import { Icon } from "../ui/Icon";
import { Menu, type MenuHandle } from "../ui/Menu";
import { useTopBarItem, useTopBarItems, type TopBarItems } from "./top-bar-items";

/** A 44px target around the 24px chip (the pin pattern), with the ghost trigger's states. */
const TRIGGER =
  "inline-flex min-h-11 shrink-0 items-center rounded-pill px-1 transition-colors hover:bg-hover active:bg-press aria-expanded:bg-hover";

/** "Set stage" while there's none: a dashed ghost pill, quieter than a stage someone set. */
const SET_STAGE = `inline-flex h-6 items-center gap-1 rounded-pill border border-dashed border-line-strong pl-2 pr-3 text-label font-medium whitespace-nowrap text-ink-2`;

/**
 * Turning the phone moves the stage between the title and the actions (`ViewerTopBar`), as a new
 * menu, and the old one's open sheet goes with it. The focus that was in either goes to the new
 * trigger, or to the "..." button that stands in for it, instead of being lost.
 */
function useFocusAcrossMove(box: RefObject<HTMLElement | null>, bar: TopBarItems | null) {
  useLayoutEffect(() => {
    const header = box.current?.closest("header");
    return () => {
      const held = document.activeElement;
      if (!held || held === document.body) return;
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        const trigger = header?.querySelector<HTMLElement>(
          '[data-stage-menu] [aria-haspopup="menu"]',
        );
        firstShown(trigger, bar?.trigger())?.focus();
      });
    };
  }, [box, bar]);
}

/**
 * The team's stage in the viewer's top bar (U4): the stage chip with a caret, which opens the
 * same Stage choices as a card's Actions menu, or "Set stage" without one. Guests never get it
 * (D3). A change shows at once, with the stage toast's Undo. On a phone held sideways, the bar's
 * "..." menu opens it.
 */
export function StageMenu({ project }: { project: Project }) {
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<MenuHandle>(null);
  const bar = useTopBarItems();
  useFocusAcrossMove(box, bar);
  // After the toast's Undo or Retry, focus comes back to the trigger as the toast leaves
  // (as a card's does), unless it has gone somewhere else since.
  const refocus = useCallback(() => {
    requestAnimationFrame(() => {
      const active = document.activeElement;
      const adrift =
        !active || active === document.body || active.closest('[role="status"], [role="alert"]');
      const trigger = box.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]');
      if (adrift) firstShown(trigger, bar?.trigger())?.focus();
    });
  }, [bar]);
  const change = useStageChange({ onUndo: refocus });
  const pop = usePopVariants();
  const stage = project.stage ?? null;
  useTopBarItem("stage", {
    label: stage ? `Stage: ${STAGE_LABEL[stage]}` : "Set stage",
    icon: stage ? STAGE_ICON[stage] : "plus",
    onSelect: () => menu.current?.open(bar?.trigger()),
    testId: "top-bar-stage",
  });
  return (
    // `contents`: the menu stays the top bar's flex item; the box only finds its trigger.
    <div ref={box} data-stage-menu className="contents">
      <Menu
        label={stage ? `Stage: ${STAGE_LABEL[stage]}, change stage` : "Set stage"}
        sheetTitle="Stage"
        testId="stage-menu"
        handle={menu}
        className="sideways-phone:hidden"
        triggerClassName={TRIGGER}
        items={stageMenuItems(stage, (next) => change(project, next))}
        triggerContent={
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={stage ? "stage" : "none"}
              variants={pop}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="inline-flex items-center gap-1"
            >
              {stage ? (
                <>
                  <StageChip stage={stage} />
                  <Icon name="chevronDown" className="size-3.5 text-ink-2" />
                </>
              ) : (
                <span className={SET_STAGE}>
                  <Icon name="plus" className="size-4 shrink-0" />
                  Set stage
                </span>
              )}
            </motion.span>
          </AnimatePresence>
        }
      />
    </div>
  );
}
