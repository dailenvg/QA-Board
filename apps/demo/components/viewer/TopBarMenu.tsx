"use client";

import { Fragment, useEffect, useRef } from "react";
import { Menu } from "../ui/Menu";
import { useTopBarEntries, type TopBarItems } from "./top-bar-items";

/**
 * The top bar's "..." menu, only on a phone held sideways, where the bar is one row: the controls
 * it has no room for, each with the item it hands over (`useTopBarItem`), under the project's
 * status and a review link's countdown. By CSS, so the server's page already has the right bar.
 */
export function TopBarMenu({ bar }: { bar: TopBarItems }) {
  const { notes, items } = useTopBarEntries(bar);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => bar.attach(box.current), [bar]);
  return (
    <div ref={box} className="hidden sideways-phone:block">
      <Menu
        label="More options"
        testId="top-bar-menu"
        items={items}
        lead={
          notes.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              {notes.map(({ slot, note }, index) => (
                <Fragment key={slot}>
                  {/* Read as one description: without it, their words run together. */}
                  {index > 0 ? <span className="sr-only">, </span> : null}
                  {note}
                </Fragment>
              ))}
            </div>
          ) : undefined
        }
      />
    </div>
  );
}
