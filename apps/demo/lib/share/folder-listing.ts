import { shareBlobSrc } from "../routes";
import { toClientBrand } from "./brand";
import { folderEntryToken } from "./folder-token";
import { live, shareClosure, shareReviewEndsAt } from "./service";
import type { ShareStore } from "./store";
import type {
  FolderClientEntry,
  FolderClientView,
  FolderEntryKind,
  FolderEntryRecord,
  FolderLinkRecord,
  SharedSource,
} from "./types";

/** What a project is made from, as its tile's type tag says it. */
function entryKind(source: SharedSource): FolderEntryKind {
  return source.kind === "url" ? "website" : source.origin;
}

/**
 * One project as the folder's guests list it, from its own review link's copy. A project whose
 * link has a password shows its name and kind only (B3): no picture, counts, state or sign-off,
 * so nothing a guest wrote there leaves it before its password is entered.
 */
function clientEntry(
  { key, share, counts, thumbKey }: FolderEntryRecord,
  folderToken: string,
  now: number,
): FolderClientEntry {
  const { name, source } = share.project;
  const kind = entryKind(source);
  if (share.password) return { key, name, kind, locked: true };
  const token = folderEntryToken(folderToken, key);
  return {
    key,
    name,
    kind,
    locked: false,
    pages: source.kind === "pages" ? source.pages.length : 1,
    thumb: thumbKey && shareBlobSrc(token, thumbKey),
    counts,
    closure: shareClosure(share, now),
    reviewEndsAt: shareReviewEndsAt(share),
    signOff: share.signOff ? { name: share.signOff.name, at: share.signOff.at } : null,
  };
}

/**
 * A folder link as its guest with `folderToken` sees it at `now`: the company, the folder's
 * name, the folder link's client name, and the projects on it by name. Never an id, and never a
 * project link's client name (D9).
 */
export async function folderClientView(
  store: ShareStore,
  link: FolderLinkRecord,
  folderToken: string,
  now: number,
): Promise<FolderClientView> {
  const [brand, entries] = await Promise.all([
    store.folderBrand(link.id),
    store.folderEntries(link.id),
  ]);
  return {
    brand: toClientBrand(brand),
    folderName: link.folderName,
    clientName: link.clientName,
    entries: entries
      .filter((entry) => live(entry.share, now) !== null)
      .map((entry) => clientEntry(entry, folderToken, now)),
  };
}
