"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useState, type ReactNode } from "react";
import { useSwapVariants } from "@/lib/motion";
import { panelId, SHARE_TABS, ShareTabs, tabId, type ShareTab } from "./ShareTabs";

/** A Share window's tab on a phone, and which way the last switch went (for the slide). */
export interface ShareTabState {
  value: ShareTab;
  direction: number;
}

/** The phone's tab, starting on Invite; `choose` slides toward the one picked. */
export function useShareTab() {
  const [tab, setTab] = useState<ShareTabState>({ value: "invite", direction: 1 });
  const choose = (value: ShareTab) =>
    setTab((current) => {
      const from = SHARE_TABS.findIndex((item) => item.value === current.value);
      const to = SHARE_TABS.findIndex((item) => item.value === value);
      return { value, direction: to >= from ? 1 : -1 };
    });
  return { tab, choose };
}

interface ShareTabPanelsProps {
  tab: ShareTabState;
  onChange: (tab: ShareTab) => void;
  /** The Invite tab's panel: who's reviewing. */
  invite: ReactNode;
  settings: ReactNode;
}

/** A Share window's steps on a phone: Invite and Settings tabs, each panel sliding in its way. */
export function ShareTabPanels({ tab, onChange, invite, settings }: ShareTabPanelsProps) {
  const swap = useSwapVariants();
  const tabsId = useId();
  return (
    <div className="flex flex-col gap-4">
      <ShareTabs value={tab.value} onChange={onChange} panelIdPrefix={tabsId} />
      <AnimatePresence mode="wait" initial={false} custom={tab.direction}>
        <motion.div
          key={tab.value}
          role="tabpanel"
          id={panelId(tabsId, tab.value)}
          aria-labelledby={tabId(tabsId, tab.value)}
          custom={tab.direction}
          variants={swap}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="flex flex-col gap-4"
        >
          {tab.value === "invite" ? invite : settings}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
