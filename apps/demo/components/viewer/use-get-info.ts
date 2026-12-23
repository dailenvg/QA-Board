import type { Comment, Reply, SquintData } from "@/lib/store/types";
import { useDialogState } from "@/lib/use-dialog-state";
import type { InfoSubject } from "./GetInfoDialog";
import { liveInfoRows } from "./live-pin-copy";

/** Browser details open on a comment or a reply, by its id, so they close once it's gone. */
type Inspected = { kind: "comment" | "reply"; id: string; subject: InfoSubject };

/** What Get info reads from a comment or a reply. */
function infoOf({ clientInfo, fromClient }: Pick<Reply, "clientInfo" | "fromClient">) {
  return { ...(clientInfo ? { clientInfo } : {}), ...(fromClient ? { fromClient } : {}) };
}

interface GetInfoOptions {
  data: SquintData;
  projectId: string;
  /** The project's pin numbers by comment id: a comment missing from it is gone. */
  numbers: ReadonlyMap<string, unknown>;
  /** A comment's number as shown now ("4", "T2"). */
  numberOf: (id: string) => string;
}

/**
 * Get info, the team's: whose browser details are open, named as when it opened. Asking for a
 * comment's or a reply's shows them; they close by themselves once that comment or reply is
 * deleted (here, in another tab, by the owner).
 */
export function useGetInfo({ data, projectId, numbers, numberOf }: GetInfoOptions) {
  /** Whose browser details are open (Get info, the team's), named as when it opened. */
  const inspecting = useDialogState<Inspected>();
  // A comment or reply deleted while its details are open (here, in another tab, by the owner)
  // takes them with it; the dialog leaves named as it was opened.
  const inspected = inspecting.open ? inspecting.payload : null;
  if (
    inspected &&
    !(inspected.kind === "comment"
      ? numbers.has(inspected.id)
      : data.replies.some((reply) => reply.id === inspected.id && reply.projectId === projectId))
  ) {
    inspecting.close();
  }
  const getInfo = (comment: Comment) =>
    inspecting.show({
      kind: "comment",
      id: comment.id,
      subject: {
        ...infoOf(comment),
        caption: `Comment ${numberOf(comment.id)} by ${comment.author}`,
        ...(comment.live ? { placed: liveInfoRows(comment.live) } : {}),
      },
    });
  const getReplyInfo = (reply: Reply) =>
    inspecting.show({
      kind: "reply",
      id: reply.id,
      subject: { ...infoOf(reply), caption: `Reply by ${reply.author}` },
    });

  return { inspecting, getInfo, getReplyInfo };
}
