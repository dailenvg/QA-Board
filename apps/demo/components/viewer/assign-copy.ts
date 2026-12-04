import { CLICKUP_SEND_COPY } from "./clickup-send-copy";

/**
 * What assigning a comment says (§8.5, W7, W8): More's items, AssignDialog, the chip, and the
 * results. The dialog's list reuses ClickUp's assignee picker's words.
 */
export const ASSIGN_COPY = {
  assignToMe: "Assign to me",
  assign: "Assign…",
  reassign: "Reassign…",
  title: (number: string) => `Assign comment ${number}`,
  group: CLICKUP_SEND_COPY.assignee.label,
  search: CLICKUP_SEND_COPY.assignee.search,
  noMatch: CLICKUP_SEND_COPY.assignee.noMatch,
  unassigned: "Unassigned",
  yourRow: (name: string) => `${name} (you)`,
  cancel: "Cancel",
  submit: {
    assign: "Assign",
    unassign: "Unassign",
    assigning: "Assigning…",
    unassigning: "Unassigning…",
    retry: "Try again",
  },
  failed: {
    assign: "The comment wasn't assigned. Check your connection and try again.",
    unassign: "The comment wasn't unassigned. Check your connection and try again.",
  },
  notMember: (name: string) =>
    `${name} isn't in this workspace any more. The list is up to date now, so pick someone else.`,
  chip: (name: string) => `Assigned to ${name}`,
  chipYou: "Assigned to you",
  /** The toast, with Undo: "Comment 4 assigned to Dana Smith", "Comment T2 assigned to you". */
  assigned: (number: string, name: string) => `Comment ${number} assigned to ${name}`,
  assignedYou: (number: string) => `Comment ${number} assigned to you`,
  unassignedToast: (number: string) => `Comment ${number} unassigned`,
  undo: "Undo",
  /** Rolled back: the stage's "Couldn't change the stage." shape, with Retry. */
  changeFailed: "Couldn't change the assignee.",
  retry: "Retry",
} as const;
