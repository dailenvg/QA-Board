"use client";

import { COMMENT_PRIORITIES, PRIORITY_LABEL } from "@/lib/store/priority";
import type { CommentPriority } from "@/lib/store/types";
import { Menu, type MenuItem } from "../ui/Menu";
import { ASSIGN_COPY } from "./assign-copy";
import { PIN_MOVE_COPY } from "./pin-move-copy";
import { TEAM_ONLY_COPY } from "./team-only-copy";

interface CommentMoreMenuProps {
  /** The comment's pin number as shown ("4", "T1"), for the trigger's name. */
  number: string;
  /**
   * Copies the comment's project link (D14): first on the card's menu (U6). The pin popover
   * has its own button for it, so its menu leaves it out.
   */
  onCopyLink?: () => void;
  /** The comment's priority now; null for none. */
  priority: CommentPriority | null;
  /** Sets or clears (null) the comment's priority (any member, D10). */
  onSetPriority: (priority: CommentPriority | null) => void;
  /** Opens "Browser details" for the comment (`GetInfoDialog`). */
  onGetInfo: () => void;
  /**
   * "Move pin" (U13): puts its pin in move mode, for its team author or the owner, on a pin
   * that can move (`canMove`). Missing for anyone else.
   */
  onMove?: () => void;
  /**
   * Who it's assigned to (U18): "Assign to me" and "Assign…" / "Reassign…", for any member in
   * a workspace. Missing outside one (no people to assign).
   */
  assign?: AssignItems;
  /**
   * Who sees it (057): "Make team only" or "Show to client", for its author or the owner (D9).
   * Missing for anyone else.
   */
  visibility?: TeamOnlyToggle;
}

/** A comment's assignment as its More menu offers to change it. */
export interface AssignItems {
  /** It's assigned to someone (anyone, the viewer included): "Reassign…". */
  assigned: boolean;
  /** It's assigned to the viewer: no "Assign to me". */
  toYou: boolean;
  onAssignToMe: () => void;
  /** Opens AssignDialog. */
  onAssign: () => void;
}

/** "Assign to me" while it isn't the viewer's, then "Assign…" or "Reassign…" (U18, W7). */
function assignItems(
  { assigned, toYou, onAssignToMe, onAssign }: AssignItems,
  separated: boolean,
): MenuItem[] {
  const toMe: MenuItem[] = toYou
    ? []
    : [
        {
          label: ASSIGN_COPY.assignToMe,
          icon: "assign",
          onSelect: onAssignToMe,
          testId: "comment-assign-to-me",
        },
      ];
  const dialog: MenuItem = {
    id: "assign",
    label: assigned ? ASSIGN_COPY.reassign : ASSIGN_COPY.assign,
    icon: "assign",
    onSelect: onAssign,
    testId: "comment-assign",
  };
  return [...toMe, dialog].map((item, index) =>
    index === 0 ? { ...item, separatorBefore: separated } : item,
  );
}

/** A comment's or reply's team-only state, and the change its menu item asks for. */
export interface TeamOnlyToggle {
  teamOnly: boolean;
  onChange: (teamOnly: boolean) => void;
}

/** "Make team only" (lock) or "Show to client" (eye), for a comment's or reply's More menu. */
export function teamOnlyItem({ teamOnly, onChange }: TeamOnlyToggle, separated: boolean): MenuItem {
  return {
    id: "team-only",
    label: teamOnly ? TEAM_ONLY_COPY.show : TEAM_ONLY_COPY.make,
    icon: teamOnly ? "eye" : "lock",
    separatorBefore: separated,
    onSelect: () => onChange(!teamOnly),
    testId: "team-only-toggle",
  };
}

/** None, then Must fix, Should fix and Nit: the composer's choices, the current one checked. */
function priorityItems(
  priority: CommentPriority | null,
  onSetPriority: (priority: CommentPriority | null) => void,
): MenuItem[] {
  const choices: Array<CommentPriority | null> = [null, ...COMMENT_PRIORITIES];
  return choices.map((choice) => ({
    id: `priority-${choice ?? "none"}`,
    label: choice ? PRIORITY_LABEL[choice] : "None",
    group: "Priority",
    checked: choice === priority,
    onSelect: () => onSetPriority(choice),
    testId: `comment-priority-${choice ?? "none"}`,
  }));
}

/**
 * The items in their menu's order (U6, U13, U18): Copy link (the card's), Priority, then, set
 * apart after the Priority group, Move pin, the assign items and who sees it, then Get info.
 */
function commentMenuItems({
  onCopyLink,
  priority,
  onSetPriority,
  onGetInfo,
  onMove,
  assign,
  visibility,
}: Omit<CommentMoreMenuProps, "number">): MenuItem[] {
  const copy: MenuItem[] = onCopyLink
    ? [{ label: "Copy link", icon: "link", onSelect: onCopyLink, testId: "comment-copy-link" }]
    : [];
  const move: MenuItem[] = onMove
    ? [{ label: PIN_MOVE_COPY.item, icon: "move", onSelect: onMove, testId: "comment-move-pin" }]
    : [];
  return [
    ...copy,
    ...priorityItems(priority, onSetPriority),
    ...move,
    ...(assign ? assignItems(assign, !onMove) : []),
    ...(visibility ? [teamOnlyItem(visibility, !onMove && !assign)] : []),
    { label: "Get info", icon: "info", onSelect: onGetInfo, testId: "comment-get-info" },
  ];
}

/**
 * The team's "More" button (···) for a comment, on its card and in its pin's
 * popover, right of Edit. Delete stays its own button; guests get none (a
 * guest's card has a Copy link button instead).
 */
export function CommentMoreMenu({ number, ...props }: CommentMoreMenuProps) {
  return (
    <Menu
      label={`Actions for comment ${number}`}
      items={commentMenuItems(props)}
      testId="comment-more"
    />
  );
}
