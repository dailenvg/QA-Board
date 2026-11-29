"use client";

import { projectCommentHref } from "@/lib/comment-link";
import { isArchived } from "@/lib/store/archive";
import { useSquint } from "@/lib/store/use-squint";
import { ViewerBackendContext } from "@/lib/viewer-backend/backend";
import { serverBackend } from "@/lib/viewer-backend/server-backend";
import { WorkspaceError } from "../app-state/WorkspaceError";
import { ArchivedBanner } from "./ArchivedBanner";
import { ClickUpControl } from "./ClickUpControl";
import { FolderBackLink } from "./FolderBackLink";
import { ReviewStateNotice } from "./ReviewStateNotice";
import { SignOffArrival } from "./SignOffArrival";
import { ShareControl } from "./ShareControl";
import { StageMenu } from "./StageMenu";
import { ViewerNotFound } from "./ViewerNotFound";
import { ViewerSkeleton } from "./ViewerSkeleton";
import { ViewerView } from "./ViewerView";

/**
 * The owner's viewer: skeleton until the workspace loads, then the project, a
 * not-found state, or the workspace's error state. Render it inside
 * `WorkspaceProvider`; changes go through the server backend. An archived
 * project opens as usual under a bar that offers Unarchive; its review link is
 * closed meanwhile, so Share (and the link's sync) and Send to ClickUp wait
 * until it's back. While a client has finished the review, or its link's
 * comments are paused, a bar says so (with Reopen review or Resume for
 * members who manage links). The stage menu sits by the status for
 * every member, archived or not. `sender` is how a ClickUp message names the member.
 */
export function Viewer({ projectId, sender }: { projectId: string; sender: string }) {
  const state = useSquint();
  if (state.status === "loading") return <ViewerSkeleton />;
  if (state.status === "error") return <WorkspaceError reason={state.reason} />;
  const project = state.data.projects.find((entry) => entry.id === projectId);
  if (!project) return <ViewerNotFound />;
  const folder = state.data.folders.find((entry) => entry.id === project.folderId);
  const archived = isArchived(project);
  const decided = project.share?.signOff || project.share?.commentsPausedAt !== undefined;
  return (
    <ViewerBackendContext value={serverBackend}>
      <SignOffArrival project={project} />
      <ViewerView
        key={project.id}
        data={state.data}
        project={project}
        modeScope={project.id}
        commentHref={(commentId) => projectCommentHref(project.id, commentId)}
        leading={<FolderBackLink folder={folder} />}
        stage={<StageMenu project={project} />}
        actions={
          archived ? null : (
            <>
              <ClickUpControl project={project} sender={sender} />
              <ShareControl data={state.data} project={project} />
            </>
          )
        }
        notice={
          archived ? (
            <ArchivedBanner key="archived-banner" project={project} />
          ) : decided ? (
            <ReviewStateNotice key="review-state-notice" project={project} />
          ) : null
        }
      />
    </ViewerBackendContext>
  );
}
