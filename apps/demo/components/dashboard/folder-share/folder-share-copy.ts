import type { AddFailure } from "@/lib/share-client/folder-link-runner";

/** How many projects, as the folder link's words count them. */
export const projects = (count: number) => (count === 1 ? "1 project" : `${count} projects`);

/** A folder's guest link, as the team shares it (4b-4 §8.7, PR 6b). */
export const FOLDER_SHARE_COPY = {
  menuItem: "Share folder",
  button: "Share",
  buttonLabel: "Share folder",
  buttonLinked: "Share folder, link is on",
  summaryChip: "Shared",
  title: "Share folder with clients",
  linkCreated: "Link created.",
  linkLabel: "Shareable folder link",

  /** View 1's description, one paragraph. */
  before: (folder: string, count: number) =>
    count === 0
      ? `One link lists the projects in ${folder} that you add to it, and clients open each one from there. Subfolders aren't included, and clients see the folder's name as it is now.`
      : `${folder} has ${projects(count)}. One link lists the ones you tick, and clients open each one from there. Subfolders aren't included, and clients see the folder's name as it is now.`,
  /** The Add view's description, before the sentences both views share. */
  adding: (folder: string, count: number) =>
    count === 1
      ? `1 project in ${folder} isn't on its link yet. Clients see only the ones you add.`
      : `${count} projects in ${folder} aren't on its link yet. Clients see only the ones you add.`,
  bothWays:
    "A project that's already shared keeps its review link and review window, and goes on this link only if you tick it. Its comments then show to the clients of both links, in both directions.",
  newWindow: "New links take the review window below.",
  needsLink: (count: number) => `Needs a link (${count})`,
  alreadyShared: (count: number) => `Already shared (${count})`,
  newLink: "New link",
  sharedWith: (client: string) => `Shared with ${client}`,
  clientComments: (count: number) =>
    count === 1 ? "1 client comment" : `${count} client comments`,
  password: "Password",
  finished: "Review finished",
  linkChanged: "Its review link changed",
  windowTitle: "Review window for new links",
  emptyFolder: (folder: string) => `No projects in ${folder} yet. Once there are, add them here.`,
  cancel: "Cancel",
  create: "Create link",
  creating: "Creating…",
  add: (count: number) => `Add ${projects(count)}`,
  addingButton: "Adding…",
  createFailed: "The folder link wasn't created. Check your connection and try again.",
  exists: "Someone already created a link for this folder.",
  refused: "You can no longer create or change share links.",
  tryAgain: "Try again",

  /** The Add's result, in the dialog's status. */
  addedStatus: (added: number, replaced: number) => {
    const done =
      added === 0
        ? ""
        : added === 1
          ? "Added 1 project to the folder link."
          : `Added ${added} projects to the folder link.`;
    const changed =
      replaced === 0
        ? ""
        : replaced === 1
          ? "1 project wasn't added because its review link changed."
          : `${replaced} projects weren't added because their review links changed.`;
    return [done, changed].filter(Boolean).join(" ");
  },

  progress: (index: number, total: number) => `Linking project ${index} of ${total}…`,
  progressLabel: "Linking projects",
  progressValue: (done: number, total: number) => `${done} of ${total} linked`,
  stop: "Stop linking",
  stopped: "Linking stopped.",
  waiting: "Waiting",
  linking: "Linking…",
  added: "Added",
  couldNotAdd: "Couldn't add",
  rowAdded: (project: string) => `${project} added.`,
  rowFailed: (project: string) => `${project} couldn't be added.`,
  someFailed: (count: number) =>
    count === 1 ? "1 project couldn't be added." : `${count} projects couldn't be added.`,

  loading: "Loading projects…",
  loadFailed: (folder: string) =>
    `The projects in ${folder} didn't load. Check your connection and try again.`,

  ready: "Clients open each project on this link from one page. Subfolders aren't included.",
  onLink: (count: number) => `On the link (${count})`,
  noneOnLink: "No projects on the link yet.",
  remove: "Remove",
  removeLabel: (project: string) => `Remove ${project} from the folder link`,
  removed: "Removed",
  undo: "Undo",
  undoLabel: (project: string) => `Undo removing ${project}`,
  removedStatus: (project: string) => `${project} removed from the folder link.`,
  backStatus: (project: string) => `${project} is back on the folder link.`,
  removeFailed: "Couldn't remove it.",
  removeFailedStatus: (project: string) => `Couldn't remove ${project} from the folder link.`,
  retry: "Retry",
  retryRemoveLabel: (project: string) => `Retry removing ${project}`,
  undoFailed: "Couldn't put it back.",
  undoFailedStatus: (project: string) => `Couldn't put ${project} back on the folder link.`,
  retryUndoLabel: (project: string) => `Retry putting ${project} back`,
  undoReplacedStatus: (project: string) =>
    `${project} wasn't put back because its review link changed. It's now under Not on the link yet.`,
  notOnLink: "Not on the link yet",
  notOnLinkSummary: (count: number) =>
    count === 1 ? "1 project isn't on it yet." : `${count} projects aren't on it yet.`,
  notOnLinkAsk: (count: number, owner: string) =>
    count === 1
      ? `1 project isn't on it yet. Ask ${owner} to add it.`
      : `${count} projects aren't on it yet. Ask ${owner} to add them.`,
  addAside: "Add",
  /** Under the invite step's Send while no project on the link takes comments (D6, PR 8). */
  inviteNoComments:
    "No project on this link takes comments right now, so clients can only view. You can still send it.",
  /**
   * Why Send is off while no project is on the link and some wait to go on it (with Add), read
   * with it; also the server's `empty`.
   */
  inviteEmpty: "This link has no projects yet. Add one to send it.",
  /**
   * The same while the folder has none to add: none directly in it, or only archived or trashed
   * ones (subfolders' projects never go on its link).
   */
  inviteEmptyFolder:
    "This folder has no projects to share yet. Once there's one, add it to the link to send it.",
  /** View 3's second step (U29, PR 7): the project dialog's title, with the folder's password line. */
  settingsStep: "Settings",
  /** After "On since {date}: " (§8.9). */
  passwordOn: "guests enter it to see the list. Protected projects ask for theirs too.",
  revoke: "Revoke link",
  revoking: "Revoking…",
  done: "Done",
  revokeTitle: "Revoke this folder link?",
  revokeBody:
    "The folder link stops working for clients. Each project's own review link keeps working, with its comments.",
  revokedStatus: "Folder link revoked. Each project's review link still works.",
  revokeFailed: "The folder link wasn't revoked. Check your connection and try again.",
  noLinkAsk: (owner: string) => `This folder has no link yet. Ask ${owner} to create one.`,
  /** Above View 1 when a setting found the link gone (404), and in the dialog's status. */
  goneAfterSetting:
    "This folder link no longer works. It was revoked, or the server no longer has it. Create a new link to share again.",
  /** The same after a Send. */
  goneAfterSend:
    "This folder link no longer works, so nothing was sent. It was revoked, or the server no longer has it. Create a new link to share again.",

  noticeRegion: "Folder link",
  notice: (count: number) =>
    count === 1
      ? "1 project in this folder isn't on its link yet."
      : `${count} projects in this folder aren't on its link yet.`,
  noticeAdd: "Add",
  hideNotice: "Hide notice",
  cardChip: "Not on folder link",
} as const;

/** A row's short reason under "Couldn't add" (§8.7). */
export function failureReason(reason: AddFailure, folder: string): string {
  switch (reason) {
    case "offline":
      return "No connection";
    case "too-big":
      return "Too big to share";
    case "server":
      return "Squint couldn't save it";
    case "refused":
      return "You can't share projects now";
    case "upload":
      return "Images didn't finish uploading";
    case "not-in-folder":
      return `Moved out of ${folder}`;
    case "unlinked":
      return "Its review link was revoked";
    case "link-replaced":
      return FOLDER_SHARE_COPY.linkChanged;
  }
}
