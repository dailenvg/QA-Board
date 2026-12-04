import { personAvatarSrc } from "../../routes";
import { logoVersion } from "../../share/brand";
import type { Queryable } from "../../share/migrate";
import type { Person } from "../types";
import { personKey } from "./person-key";

interface PersonRow {
  id: string;
  name: string | null;
  avatar_key: string | null;
}

/**
 * The workspace's people as the signed-in browser knows them (4b-4 §4.1): its active members
 * (not those whose account is leaving), by name, each by their person key, never a user id, with
 * their photo and whether they're `userId`. Mentions and their filter read it.
 */
export async function listPeople(
  db: Queryable,
  workspaceId: string,
  userId: string,
): Promise<Person[]> {
  const { rows } = await db.query<PersonRow>(
    `SELECT u.id, u.name, avatar.key AS avatar_key
     FROM memberships AS m JOIN users AS u ON u.id = m.user_id AND u.deleted_at IS NULL
     LEFT JOIN user_blobs AS avatar
       ON avatar.user_id = u.id AND avatar.key = u.avatar_blob_key
       AND starts_with(avatar.key, 'user/' || u.id::text || '/avatar/')
     WHERE m.workspace_id = $1
     ORDER BY lower(u.name) NULLS LAST, u.id`,
    [workspaceId],
  );
  return rows.map((row) => {
    const key = personKey(workspaceId, row.id);
    return {
      key,
      name: row.name,
      avatarSrc: row.avatar_key
        ? personAvatarSrc(workspaceId, key, logoVersion(row.avatar_key))
        : null,
      you: row.id === userId,
    };
  });
}

/**
 * The workspace's active members (not those whose account is leaving) by person key, as user ids:
 * how a key the browser sends is turned back into a member. One HMAC per member (a few at most).
 */
export async function activeMembersByKey(
  db: Queryable,
  workspaceId: string,
): Promise<Map<string, string>> {
  const { rows } = await db.query<{ user_id: string }>(
    `SELECT member.user_id FROM memberships AS member
     JOIN users AS u ON u.id = member.user_id AND u.deleted_at IS NULL
     WHERE member.workspace_id = $1`,
    [workspaceId],
  );
  return new Map(rows.map((row) => [personKey(workspaceId, row.user_id), row.user_id]));
}
