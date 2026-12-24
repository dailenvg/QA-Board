import { idSchema } from "../workspace/schemas";
import { clampWidth } from "./types";

const MAX_URL_LENGTH = 2048;

/** A workspace's project the capture is of, so its site access can apply (D38). */
export interface CaptureProject {
  workspaceId: string;
  projectId: string;
}

export type CaptureInput =
  { ok: true; url: URL; width: number; project: CaptureProject | null } | { ok: false };

/** `workspaceId` and `projectId` both, or neither; anything else is no request at all. */
function projectOf(workspaceId: unknown, projectId: unknown): CaptureProject | null | false {
  if (workspaceId === undefined && projectId === undefined) return null;
  if (typeof workspaceId !== "string" || typeof projectId !== "string") return false;
  const valid = idSchema.safeParse(workspaceId).success && idSchema.safeParse(projectId).success;
  return valid ? { workspaceId, projectId } : false;
}

const INVALID: CaptureInput = { ok: false };

/**
 * Validates a capture request body: an http(s) URL without credentials, a
 * numeric width, and optionally the workspace's project it's of.
 */
export function parseCaptureInput(body: unknown): CaptureInput {
  if (typeof body !== "object" || body === null) return INVALID;
  const { url, width, workspaceId, projectId } = body as Record<string, unknown>;
  const project = projectOf(workspaceId, projectId);
  if (project === false) return INVALID;
  if (typeof url !== "string" || url.length > MAX_URL_LENGTH) return INVALID;
  if (typeof width !== "number" || !Number.isFinite(width)) return INVALID;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return INVALID;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return INVALID;
  if (parsed.username || parsed.password) return INVALID;
  return { ok: true, url: parsed, width: clampWidth(width), project };
}
