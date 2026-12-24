import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import {
  SITE_ACCESS_KINDS,
  SITE_ACCESS_LIMITS,
  bypassSecretProblem,
  headerNameProblem,
  isSendableHeaderValue,
  textProblem,
  type SiteAccessChange,
  type SiteAccessEntry,
  type SiteAccessKind,
} from "@/lib/live/site-access-schema";

const ERRORS = SITE_ACCESS_COPY.errors;

/**
 * Where a section stands in the dialog: nothing saved (its inputs), saved (its
 * row), replacing what's saved (empty inputs and Keep saved), or cleared, which
 * waits for Save so it can be undone (F12, D36).
 */
export type SectionMode = "empty" | "saved" | "replace" | "cleared";

export type SectionModes = Record<SiteAccessKind, SectionMode>;

/** The dialog's inputs, one per value. */
export type SiteAccessField = "secret" | "username" | "password" | "headerName" | "headerValue";

export type FieldValues = Record<SiteAccessField, string>;

export type FieldErrors = Partial<Record<SiteAccessField, string>>;

/** Each section's inputs, in the order they show. */
export const SECTION_FIELDS: Record<SiteAccessKind, readonly SiteAccessField[]> = {
  vercel: ["secret"],
  basic: ["username", "password"],
  header: ["headerName", "headerValue"],
};

export const EMPTY_VALUES: FieldValues = {
  secret: "",
  username: "",
  password: "",
  headerName: "",
  headerValue: "",
};

/** Which kind a field belongs to. */
export function kindOf(field: SiteAccessField): SiteAccessKind {
  return SITE_ACCESS_KINDS.find((kind) => SECTION_FIELDS[kind].includes(field)) ?? "header";
}

/** How the dialog opens: a row for each saved kind, inputs for the rest. */
export function modesOf(entries: readonly SiteAccessEntry[]): SectionModes {
  const saved = new Set(entries.map((entry) => entry.kind));
  return {
    vercel: saved.has("vercel") ? "saved" : "empty",
    basic: saved.has("basic") ? "saved" : "empty",
    header: saved.has("header") ? "saved" : "empty",
  };
}

/** Whether the section shows inputs. */
export function showsInputs(mode: SectionMode): boolean {
  return mode === "empty" || mode === "replace";
}

/** Whether anything is typed in the section's inputs. */
export function hasInput(kind: SiteAccessKind, values: FieldValues): boolean {
  return SECTION_FIELDS[kind].some((field) => values[field] !== "");
}

/** Whether a username and password will be set once this Save is through. */
export function basicAfterSave(modes: SectionModes, values: FieldValues): boolean {
  return modes.basic === "saved" || (showsInputs(modes.basic) && hasInput("basic", values));
}

function textError(value: string, max: number, missing: string, tooLong: string): string | null {
  const problem = textProblem(value, max);
  return problem === "missing" ? missing : problem === "too-long" ? tooLong : null;
}

function headerNameError(name: string, basicSet: boolean): string | null {
  switch (headerNameProblem(name, basicSet)) {
    case "missing":
      return ERRORS.headerNameMissing;
    case "invalid":
      return ERRORS.headerNameInvalid;
    case "denied":
      return ERRORS.headerNameDenied(name.trim());
    case "authorization":
      return ERRORS.authorization;
    case null:
      return null;
  }
}

function headerValueError(value: string): string | null {
  const error = textError(
    value,
    SITE_ACCESS_LIMITS.headerValue,
    ERRORS.headerValueMissing,
    ERRORS.headerValueTooLong,
  );
  if (error) return error;
  return isSendableHeaderValue(value) ? null : ERRORS.headerValueInvalid;
}

/** What's wrong with one field as it's filled (W16h), or null. */
export function fieldError(
  field: SiteAccessField,
  values: FieldValues,
  basicSet: boolean,
): string | null {
  switch (field) {
    case "secret": {
      const problem = bypassSecretProblem(values.secret);
      return problem === "missing"
        ? ERRORS.secretMissing
        : problem === "invalid"
          ? ERRORS.secretInvalid
          : null;
    }
    case "username":
      return textError(
        values.username,
        SITE_ACCESS_LIMITS.username,
        ERRORS.usernameMissing,
        ERRORS.tooLong256,
      );
    case "password":
      return textError(
        values.password,
        SITE_ACCESS_LIMITS.password,
        ERRORS.passwordMissing,
        ERRORS.tooLong256,
      );
    case "headerName":
      return headerNameError(values.headerName, basicSet);
    case "headerValue":
      return headerValueError(values.headerValue);
  }
}

/**
 * The field's error as focus leaves it (W16h): only for a section that's
 * partly filled, so passing through an empty section says nothing.
 */
export function blurError(
  field: SiteAccessField,
  modes: SectionModes,
  values: FieldValues,
): string | null {
  if (!hasInput(kindOf(field), values)) return null;
  return fieldError(field, values, basicAfterSave(modes, values));
}

/** Every error a Save would meet, in the order the fields show. */
export function saveErrors(modes: SectionModes, values: FieldValues): FieldErrors {
  const basicSet = basicAfterSave(modes, values);
  const errors: FieldErrors = {};
  for (const kind of SITE_ACCESS_KINDS) {
    if (!showsInputs(modes[kind]) || !hasInput(kind, values)) continue;
    for (const field of SECTION_FIELDS[kind]) {
      const error = fieldError(field, values, basicSet);
      if (error) errors[field] = error;
    }
  }
  return errors;
}

/** The first field with an error, in the order the fields show. */
export function firstInvalid(errors: FieldErrors): SiteAccessField | null {
  for (const kind of SITE_ACCESS_KINDS) {
    const field = SECTION_FIELDS[kind].find((name) => errors[name]);
    if (field) return field;
  }
  return null;
}

type KindChange<T> = { set: T } | { clear: true };

/** One kind's part of the Save: clear what's cleared, set what's typed, else keep (undefined). */
function partOf<T>(
  kind: SiteAccessKind,
  modes: SectionModes,
  values: FieldValues,
  set: () => T,
): KindChange<T> | undefined {
  if (modes[kind] === "cleared") return { clear: true };
  return showsInputs(modes[kind]) && hasInput(kind, values) ? { set: set() } : undefined;
}

/**
 * The one `PUT` a Save sends (D36), from sections already checked with
 * `saveErrors`; null when it changes nothing (a Replace left empty is kept).
 */
export function changeOf(modes: SectionModes, values: FieldValues): SiteAccessChange | null {
  const vercel = partOf("vercel", modes, values, () => ({ secret: values.secret.trim() }));
  const basic = partOf("basic", modes, values, () => ({
    username: values.username,
    password: values.password,
  }));
  const header = partOf("header", modes, values, () => ({
    name: values.headerName.trim(),
    value: values.headerValue,
  }));
  if (!vercel && !basic && !header) return null;
  return { ...(vercel && { vercel }), ...(basic && { basic }), ...(header && { header }) };
}
