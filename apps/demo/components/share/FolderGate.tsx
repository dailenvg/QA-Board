"use client";

import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { useScreenVariants } from "@/lib/motion";
import { unlockFolder } from "@/lib/share-client/unlock";
import type { FolderClientView, LockedShare } from "@/lib/share/types";
import { focusTitle } from "./focus-title";
import { SharedFolder } from "./SharedFolder";
import { ShareLocked } from "./ShareLocked";
import { ShareUnavailable } from "./ShareUnavailable";

interface FolderGateProps {
  /** The folder link's own token. */
  token: string;
  /** Its lock: the company, the folder's name in the project's place, and its client (U35). */
  locked: LockedShare;
}

type Screen = { kind: "locked" } | { kind: "list"; view: FolderClientView } | { kind: "gone" };

/**
 * A folder link behind its own password: its lock, then its list in place (no reload), read with
 * the pass the right password earned, and focus on the folder's name. A link that stops working
 * meanwhile gives way to the unavailable page. A list that asks for the password again reloads
 * to this lock (`useFolderListing`).
 */
export function FolderGate({ token, locked }: FolderGateProps) {
  const variants = useScreenVariants();
  const [screen, setScreen] = useState<Screen>({ kind: "locked" });
  const listRoot = useRef<HTMLDivElement>(null);

  return (
    <AnimatePresence mode="wait">
      {screen.kind === "list" ? (
        <motion.div
          key="list"
          ref={listRoot}
          variants={variants}
          initial="hidden"
          animate="visible"
          exit="exit"
          onAnimationComplete={(definition) => {
            if (definition === "visible") focusTitle(listRoot.current);
          }}
        >
          <SharedFolder token={token} initial={screen.view} />
        </motion.div>
      ) : screen.kind === "gone" ? (
        <motion.div key="gone" variants={variants} initial="hidden" animate="visible" exit="exit">
          <ShareUnavailable />
        </motion.div>
      ) : (
        // Brings its own entrance; this only fades it out for what replaces it.
        <motion.div key="locked" variants={variants} initial={false} animate="visible" exit="exit">
          <ShareLocked
            token={token}
            {...locked}
            notice={null}
            unlock={(password) => unlockFolder(token, password)}
            onUnlocked={({ view }) => setScreen({ kind: "list", view })}
            onGone={() => setScreen({ kind: "gone" })}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
