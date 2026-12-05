/**
 * The shapes of a folder link's guest URLs (4b-4 D16), for the server and the browser alike: the
 * list is `/s/<folderToken>`, and a project on it `/s/<folderToken>.<entryKey>`. The folder token
 * is a secret of the same shape as a review link's (43 characters); the entry key is 22 more,
 * opaque and stable while its project is on the link through the same share.
 */

const COMPOSITE = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{22})$/;

export interface FolderEntryToken {
  folderToken: string;
  entryKey: string;
}

/** A project's token on a folder link, split in two; null for any other token. */
export function splitFolderToken(token: string): FolderEntryToken | null {
  const match = COMPOSITE.exec(token);
  return match?.[1] && match[2] ? { folderToken: match[1], entryKey: match[2] } : null;
}

/** The token of a project on a folder link: the folder's, a dot, and the project's entry key. */
export function folderEntryToken(folderToken: string, entryKey: string): string {
  return `${folderToken}.${entryKey}`;
}

/** The folder token a project on a folder link was opened through; the token itself otherwise. */
export function folderTokenOf(token: string): string {
  return splitFolderToken(token)?.folderToken ?? token;
}
