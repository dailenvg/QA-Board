import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { LoggableError } from "../auth/http";

/**
 * AES-256-GCM for the few secrets the server has to give back later (a review
 * link's token and owner key, an invite's token, a ClickUp token) or use
 * itself (a project's site access). Each use names its key source
 * (`SealKey`): the secret, and the HKDF salt and info the AES key is derived
 * with, so one secret never yields the same key for two uses (N10). Most uses
 * derive from `AUTH_SECRET` (`authSecretKey`), so there's no extra variable to
 * manage; rotating it makes their sealed values unreadable, which only breaks
 * "copy link" on existing links. Site access derives from `PROJECT_AUTH_KEY`
 * (`siteAccessKey`), with no fallback (D7). `context` is bound in as
 * associated data, so a sealed value only opens for the row and field it was
 * sealed for.
 */

const VERSION = "v1";

/** Where a use's AES key comes from. */
export interface SealKey {
  /** The variable the secret comes from, named in the error when it's missing. */
  name: string;
  secret: string | Uint8Array | null | undefined;
  salt: string;
  info: string;
}

/**
 * The key every `AUTH_SECRET` use has always had (review links, folder links,
 * invites, ClickUp tokens): its salt and info never change, or every value
 * sealed so far stops opening.
 */
export function authSecretKey(secret: string | undefined = process.env.AUTH_SECRET): SealKey {
  return { name: "AUTH_SECRET", secret, salt: "squint", info: "squint/sealed-secrets/v1" };
}

/**
 * A project's site access (D7, 071): `PROJECT_AUTH_KEY`'s 32 bytes as
 * `projectAuthKey` decodes them, or null when it isn't usable, which refuses
 * to seal or open anything.
 */
export function siteAccessKey(key: Uint8Array | null): SealKey {
  return {
    name: "PROJECT_AUTH_KEY",
    secret: key,
    salt: "squint/project-site-access",
    info: "squint/project-site-access/v1",
  };
}

function deriveKey({ name, secret, salt, info }: SealKey): Buffer {
  const missing = typeof secret === "string" ? !secret.trim() : !secret?.length;
  if (missing || !secret) throw new LoggableError(`${name} is not set`);
  return Buffer.from(hkdfSync("sha256", secret, salt, info, 32));
}

/** `v1.<iv>.<ciphertext>.<tag>`, base64url. */
export function sealSecret(plain: string, context: string, key: SealKey = authSecretKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(key), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const sealed = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv, sealed, cipher.getAuthTag()]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(".");
}

/** The plain value; throws a `LoggableError` when it was tampered with or sealed for another context. */
export function openSecret(
  sealed: string,
  context: string,
  key: SealKey = authSecretKey(),
): string {
  const aesKey = deriveKey(key);
  const parts = sealed.split(".");
  const [iv, data, tag] = parts.slice(1).map((part) => Buffer.from(part, "base64url"));
  // Full 12-byte IVs and 16-byte tags only: a truncated tag would be easier to forge.
  if (
    parts.length !== 4 ||
    parts[0] !== VERSION ||
    iv?.length !== 12 ||
    !data ||
    tag?.length !== 16
  ) {
    throw new LoggableError("Unknown sealed format");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", aesKey, iv, { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    throw new LoggableError("Sealed secret did not open");
  }
}
