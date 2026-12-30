import { reviewLinkPath } from "@/lib/share-client/reviewer-name";
import { folderTokenOf } from "@/lib/share/folder-token";
import { ButtonLink } from "../ui/ButtonLink";
import { Icon } from "../ui/Icon";
import { FOLDER_COPY } from "./folder-copy";

interface FolderListLinkProps {
  /** The project's token on the folder link (`<folderToken>.<entryKey>`). */
  token: string;
  /** The folder's name, for the link's full name. */
  folder: string;
}

/**
 * The way back to a folder link's list from a project opened on it (U36, W17), in the team's
 * back link's shape: "All projects" from 640px, the chevron alone below
 * and on a phone held sideways, always named in full.
 */
export function FolderListLink({ token, folder }: FolderListLinkProps) {
  return (
    <ButtonLink
      href={reviewLinkPath(folderTokenOf(token))}
      variant="ghost"
      size="sm"
      className="px-3"
      ariaLabel={FOLDER_COPY.backLabel(folder)}
      testId="folder-list-link"
    >
      <Icon name="chevronLeft" className="size-5" />
      <span className="hidden sm:inline sideways-phone:hidden">{FOLDER_COPY.allProjects}</span>
    </ButtonLink>
  );
}
