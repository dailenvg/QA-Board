"use client";

import type { DialogState } from "@/lib/use-dialog-state";
import type { Folder, Project } from "@/lib/store/types";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { PromptDialog } from "../ui/PromptDialog";
import { LabelDialog } from "./LabelDialog";
import { MoveProjectDialog } from "./MoveProjectDialog";
import { ShareLinkWarning } from "./ShareLinkWarning";
import { SiteAccessDialog } from "./SiteAccessDialog";

interface ProjectDialogsProps {
  folders: readonly Folder[];
  /** Labels in use in the workspace, suggested in the label dialog. */
  labels: readonly string[];
  rename: DialogState<Project>;
  move: DialogState<Project>;
  label: DialogState<Project>;
  siteAccess: DialogState<Project>;
  remove: DialogState<Project>;
  onRename: (project: Project, name: string) => string | null;
  onMove: (project: Project, folderId: string) => void;
  onLabel: (project: Project, label: string | null) => void;
  onDelete: (project: Project) => void;
}

/** What deleting `project` takes, and, with a share link, that its clients lose access and when. */
function DeleteSummary({ project }: { project: Project }) {
  const { share } = project;
  if (!share) {
    return "The project and all its comments will be deleted. You'll have a few seconds to undo it.";
  }
  return (
    <div className="flex flex-col gap-2">
      <p>
        The project and all its comments will be deleted, and its share link will stop working.
        You&apos;ll have a few seconds to undo it.
      </p>
      <ShareLinkWarning reviewEnds={[share.reviewEndsAt]} place="project" />
    </div>
  );
}

/** Rename, move, label, site access and delete dialogs for projects. */
export function ProjectDialogs({
  folders,
  labels,
  rename,
  move,
  label,
  siteAccess,
  remove,
  onRename,
  onMove,
  onLabel,
  onDelete,
}: ProjectDialogsProps) {
  return (
    <>
      <PromptDialog
        open={rename.open}
        onClose={rename.close}
        title="Rename project"
        label="Project name"
        initialValue={rename.payload?.name}
        submitLabel="Save"
        onSubmit={(name) => (rename.payload ? onRename(rename.payload, name) : null)}
      />
      <MoveProjectDialog
        open={move.open}
        project={move.payload}
        folders={folders}
        onClose={move.close}
        onMove={(folderId) => move.payload && onMove(move.payload, folderId)}
      />
      <LabelDialog
        open={label.open}
        project={label.payload}
        labels={labels}
        onClose={label.close}
        onSave={(value) => label.payload && onLabel(label.payload, value)}
      />
      <SiteAccessDialog
        open={siteAccess.open}
        project={siteAccess.payload}
        onClose={siteAccess.close}
      />
      <ConfirmDialog
        open={remove.open}
        onClose={remove.close}
        title={remove.payload ? `Delete ${remove.payload.name}?` : "Delete project?"}
        description={remove.payload ? <DeleteSummary project={remove.payload} /> : ""}
        confirmLabel="Delete project"
        onConfirm={() => remove.payload && onDelete(remove.payload)}
      />
    </>
  );
}
