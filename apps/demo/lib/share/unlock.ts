import { verifyPassword } from "../auth/password";
import type { Database } from "../db/database";
import { folderPassId } from "./folder-access";
import { issueGuestPass, type GuestPass } from "./guest-pass";
import {
  addressKey,
  claimPasswordAttempt,
  releasePasswordClaim,
  type PasswordAttemptKey,
} from "./password-attempts";
import type { FolderLinkRecord, SharePassword, ShareRecord } from "./types";

export type UnlockResult =
  /** `pass` is null for a link without a password: there's nothing to unlock. */
  | { ok: true; pass: GuestPass | null }
  | { ok: false; reason: "wrong-password" }
  | { ok: false; reason: "rate-limited"; retryAfterSeconds: number };

interface Attempt {
  password: string;
  ip: string;
}

/**
 * A guest's try at a protected link's password, from address `ip`. The try is
 * claimed against the rate limit before Argon2 runs (even the right password
 * waits the limit out); a wrong one stays counted; the right one is released
 * and earns a guest pass (`passId`) for the password as it stands. A link
 * without a password answers ok with no pass, and counts nothing.
 */
async function unlock(
  db: () => Promise<Database>,
  passId: string,
  password: SharePassword | null,
  attempts: (ipHash: string) => PasswordAttemptKey,
  attempt: Attempt,
  now: number,
): Promise<UnlockResult> {
  if (!password) return { ok: true, pass: null };
  const database = await db();
  const key = attempts(addressKey(attempt.ip));
  const claim = await claimPasswordAttempt(database, key, now);
  if (!claim.ok) {
    return { ok: false, reason: "rate-limited", retryAfterSeconds: claim.retryAfterSeconds };
  }
  if (!(await verifyPassword(attempt.password, password.hash))) {
    return { ok: false, reason: "wrong-password" };
  }
  await releasePasswordClaim(database, key, claim.attemptId, now);
  return { ok: true, pass: issueGuestPass({ id: passId, password }, now) };
}

/** A try at a review link's own password (037's attempts): its share's pass. */
export function unlockShare(
  db: () => Promise<Database>,
  share: ShareRecord,
  attempt: Attempt,
  now: number,
): Promise<UnlockResult> {
  return unlock(
    db,
    share.id,
    share.password,
    (ipHash) => ({ shareId: share.id, ipHash }),
    attempt,
    now,
  );
}

/** A try at a folder link's own password (066's attempts): its pass (`folder:<linkId>`). */
export function unlockFolder(
  db: () => Promise<Database>,
  folder: FolderLinkRecord,
  attempt: Attempt,
  now: number,
): Promise<UnlockResult> {
  return unlock(
    db,
    folderPassId(folder.id),
    folder.password,
    (ipHash) => ({ folderLinkId: folder.id, ipHash }),
    attempt,
    now,
  );
}
