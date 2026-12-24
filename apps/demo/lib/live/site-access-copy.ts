import type { SiteAccessCheck, SiteAccessKind } from "./site-access-schema";

/**
 * What site access says (W7e, W16, W17, W18, W28, W49, W50, W51), in the
 * dialogs, the card menu, the StageBar's lock, the notice row and
 * CaptureFailed. Client-safe.
 */

/** W16c: each kind's section, as the dialog titles it and the audit log names it (W4). */
export const SITE_ACCESS_SECTIONS: Record<SiteAccessKind, string> = {
  vercel: "Vercel protection",
  basic: "Username and password",
  header: "Custom header",
};

export const SITE_ACCESS_COPY = {
  /** W28: the card menu item, and the lock's name and tooltip. */
  edit: "Edit site access",
  /** W7e, W17: the button where a login is in the way. */
  add: "Add site access",
  /** W16a. */
  title: (project: string) => `Site access for ${project}`,
  /** W16b: the dialog's one intro. */
  description:
    "If the site asks for a login, add a way in. Squint uses it only to load this site. Saved values are encrypted and can't be viewed again.",
  /** W16d. */
  labels: {
    secret: "Bypass secret",
    username: "Username",
    password: "Password",
    headerName: "Header name",
    headerValue: "Header value",
  },
  /** W51: what each secret field's Show / Hide button names, sr-only after the visible word. */
  secretNouns: {
    secret: "bypass secret",
    password: "password",
    headerValue: "header value",
  },
  /** W16e. */
  save: "Save site access",
  saving: "Saving…",
  checking: "Checking the site…",
  cancel: "Cancel",
  remove: "Remove site access",
  /** W16f: no key (503), in place of the sections. */
  unavailable: "Site access isn't available on this server right now.",
  close: "Close",
  /** W16h: errors on blur, only for a section that's partly filled. */
  errors: {
    secretMissing: "Enter the bypass secret.",
    secretInvalid: "A bypass secret is 32 letters and numbers. Copy it again from Vercel.",
    usernameMissing: "Enter a username.",
    passwordMissing: "Enter a password.",
    tooLong256: "Use 256 characters or fewer.",
    headerNameMissing: "Enter a header name.",
    headerNameInvalid:
      "That isn't a valid header name. Use letters, numbers and hyphens, like X-Preview-Token.",
    headerNameDenied: (name: string) => `Squint can't send a ${name} header. Use another one.`,
    authorization:
      "Your username and password already use the Authorization header. Clear them, or use another header.",
    headerValueMissing: "Enter a header value.",
    headerValueTooLong: "Use 2,048 characters or fewer.",
    /**
     * Beside W16h (Writer, PR 5): a value with a line break, another control or a character
     * outside Latin-1 can't be sent as a header.
     */
    headerValueInvalid:
      "That header value has a line break or a character Squint can't send. Copy it again as one line.",
  },
  /** W16j: failure toasts. */
  saveFailed: "Site access wasn't saved. Check your connection and try again.",
  liveOff: "Live websites are off for this workspace, so site access can't be saved.",
  /** W16j's live-off line for the dialog as it opens (403), in place of the sections, with Close. */
  liveOffOpen: "Live websites are off for this workspace, so site access can't be changed.",
  /** W49: a saved row. */
  saved: (time: string, name: string | null) =>
    name ? `Saved ${time} by ${name}` : `Saved ${time}`,
  unreadable: "Needs re-entering",
  replace: "Replace",
  clear: "Clear",
  keepSaved: "Keep saved",
  clearedOnSave: "Cleared when you save",
  undo: "Undo",
  /** W49: the row buttons' names, with their section. */
  replaceName: (section: string) => `Replace ${section}`,
  clearName: (section: string) => `Clear ${section}`,
  keepSavedName: (section: string) => `Keep saved ${section}`,
  /** Undo's name, so up to three read apart, as folder links' `Undo removing {project}`. */
  undoName: (section: string) => `Undo clearing ${section}`,
  /** W50: after a save and its check. */
  checked: {
    loads: "Site access saved. The site loads now.",
    login:
      "Site access saved, but the site still asks for a login. Check the details and replace them.",
    unknown: "Site access saved. Squint couldn't check the site just now.",
  } satisfies Record<SiteAccessCheck, string>,
  /** W17: CaptureFailed's login-page message, beside the button, for members whose capture would use it. */
  captureLoginPage:
    "Squint got a sign-in page instead of the site's content. Add site access so Squint can get past it.",
  /** W18. */
  removeConfirm: {
    title: "Remove site access?",
    body: "Squint won't be able to get past the site's login, so the live site may stop loading. Any member can add site access again.",
    confirm: "Remove site access",
    pending: "Removing…",
    cancel: "Cancel",
    done: "Site access removed.",
    failed: "Site access wasn't removed. Check your connection and try again.",
  },
  /** Read while the saved kinds load (sr-only). */
  loading: "Loading site access…",
  /** The saved kinds didn't load: the dialog says so, with Try again. */
  loadFailed: "Site access didn't load. Check your connection and try again.",
  retry: "Try again",
} as const;
