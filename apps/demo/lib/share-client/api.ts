import type { SentClientInfo } from "../client-info/schema";
import type { ReactionId, Reactions } from "../reactions/reaction-set";
import { EDIT_KEY_HEADER, OWNER_KEY_HEADER } from "../share/http-headers";
import type {
  CapturedSnapshot,
  ClientSignOff,
  ClientView,
  CreatedShare,
  FolderClientView,
  LockedShare,
  PostedComment,
  SharedComment,
  SharedReply,
  ShareChange,
  ShareChanges,
  ShareManifest,
  ShareState,
} from "../share/types";
import type { ReactionTarget } from "../store/actions";
import type { ProjectShare } from "../store/types";
import { fetchInRanges, uploadParts } from "./transfer";

/** `status` 0 means the request never got an answer (offline, aborted). */
export type ApiResult<T> =
  | { ok: true; value: T }
  /** `body`: the refusal as the server sent it, for routes that explain more than `error`. */
  | { ok: false; status: number; error: string; body?: unknown };

/** A JSON API call; never throws. */
export async function call<T>(input: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(input, { cache: "no-store", ...init });
  } catch {
    return { ok: false, status: 0, error: "offline" };
  }
  const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (response.ok) return { ok: true, value: body as T };
  const error =
    typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
      ? body.error
      : "failed";
  return { ok: false, status: response.status, error, body };
}

export const jsonInit = (method: string, body: unknown, headers: Record<string, string> = {}) => ({
  method,
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

const owner = (share: Pick<ProjectShare, "ownerKey">) => ({ [OWNER_KEY_HEADER]: share.ownerKey });
const blobPath = (key: string) => encodeURIComponent(key);

/** The owner's calls: everything needs the owner key. */
export const ownerApi = {
  create: (state: ShareState) => call<CreatedShare>("/api/shares", jsonInit("POST", state)),
  manifest: (share: ProjectShare) =>
    call<ShareManifest>(`/api/shares/${share.id}/manifest`, { headers: owner(share) }),
  change: (share: ProjectShare, change: ShareChange) =>
    call<{ missingBlobs: string[] }>(
      `/api/shares/${share.id}`,
      jsonInit("PATCH", change, owner(share)),
    ),
  /** Uploads in parts of at most 4 MB; resolves with the last part's answer. */
  async upload(share: ProjectShare, key: string, blob: Blob) {
    const parts = uploadParts(blob);
    let result: ApiResult<{ key: string; complete: boolean; size: number }> = {
      ok: false,
      status: 0,
      error: "empty",
    };
    for (const [part, body] of parts.entries()) {
      result = await call(
        `/api/shares/${share.id}/blobs/${blobPath(key)}?part=${part}&parts=${parts.length}`,
        { method: "PUT", headers: owner(share), body },
      );
      if (!result.ok) return result;
    }
    return result;
  },
  pull: (share: ProjectShare) =>
    call<ShareChanges>(`/api/shares/${share.id}/changes?since=${share.cursor}`, {
      headers: owner(share),
    }),
  download: (share: ProjectShare, key: string) =>
    fetchInRanges(`/api/shares/${share.id}/blobs/${blobPath(key)}`, { headers: owner(share) }),
  revoke: (share: Pick<ProjectShare, "id" | "ownerKey">) =>
    call<null>(`/api/shares/${share.id}`, { method: "DELETE", headers: owner(share) }),
};

/** A client's reply as it's sent: its browser's details without the user agent (the server's). */
export interface ClientReplySend {
  id: string;
  body: string;
  author: string;
  clientInfo?: SentClientInfo;
}

/**
 * A comment's post gives up after this, a little past the server's 30 s
 * deadline, so a stalled connection ends in an error to retry instead of
 * leaving the comment posting forever.
 */
export const COMMENT_POST_TIMEOUT_MS = 35_000;

/** A shared link's calls, by its token. */
export function clientApi(token: string) {
  const base = `/api/s/${encodeURIComponent(token)}`;
  return {
    view: () => call<ClientView>(base),
    /** A folder link's list, by its own token (4b-4). */
    folder: () => call<FolderClientView>(`${base}/folder`),
    /** The lock that stands first for this browser now (B3): the folder link's, the project's, or none. */
    lock: () => call<{ locked: LockedShare | null }>(`${base}/unlock`),
    blobUrl: (key: string) => `${base}/blobs/${blobPath(key)}`,
    /** The company's logo at `version` (`ClientBrand.logoVersion`), so a new logo is a new URL. */
    logoUrl: (version: string) => `${base}/brand/logo?v=${encodeURIComponent(version)}`,
    addComment: (form: FormData) =>
      call<PostedComment>(`${base}/comments`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(COMMENT_POST_TIMEOUT_MS),
      }),
    /** The client's edit of their own comment, with the key its post gave back. */
    editComment: (id: string, body: string, editKey: string) =>
      call<SharedComment>(
        `${base}/comments/${encodeURIComponent(id)}`,
        jsonInit("PATCH", { body }, { [EDIT_KEY_HEADER]: editKey }),
      ),
    /** A client's reply to a comment of the link; its time is the server's to set. */
    addReply: (commentId: string, reply: ClientReplySend) =>
      call<SharedReply>(
        `${base}/comments/${encodeURIComponent(commentId)}/replies`,
        jsonInit("POST", reply),
      ),
    /**
     * A guest's reaction on a comment or a reply (`on`, under `name` when they gave one), or off.
     * The target's reactions as the guest now sees them; null for a DELETE answered 204 (this
     * browser has no reactor cookie for the link, so nothing of theirs was there).
     */
    setReaction: (
      target: ReactionTarget,
      reaction: ReactionId,
      on: boolean,
      name: string | null,
    ) => {
      const reply = target.replyId ? `/replies/${encodeURIComponent(target.replyId)}` : "";
      const path = `${base}/comments/${encodeURIComponent(target.commentId)}${reply}/reactions/${reaction}`;
      return call<{ reactions: Reactions } | null>(
        path,
        on ? jsonInit("PUT", name ? { name } : {}) : jsonInit("DELETE", {}),
      );
    },
    /** A live website session for the link's project (D41): `{ src, expiresAt }` or `{ reason }`. */
    live: (signal: AbortSignal) =>
      call<unknown>(`${base}/live`, { ...jsonInit("POST", {}), signal }),
    capture: (width: number, signal: AbortSignal) =>
      call<CapturedSnapshot>(`${base}/capture`, { ...jsonInit("POST", { width }), signal }),
    /** Finishes the review (client sign-off), with the id this press of Finish made. */
    signOff: (input: { id: string; name: string; note?: string }) =>
      call<ClientSignOff>(`${base}/sign-off`, jsonInit("POST", input)),
  };
}

/** The address clients open. */
export function shareUrl(token: string): string {
  return `${window.location.origin}/s/${token}`;
}
