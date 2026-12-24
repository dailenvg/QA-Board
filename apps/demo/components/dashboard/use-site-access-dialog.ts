"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import type {
  SiteAccessCheck,
  SiteAccessEntry,
  SiteAccessKind,
} from "@/lib/live/site-access-schema";
import {
  fetchSiteAccess,
  removeSiteAccess,
  saveSiteAccess,
} from "@/lib/workspace-client/site-access";
import type { ToastInput } from "../ui/ToastProvider";
import {
  EMPTY_VALUES,
  SECTION_FIELDS,
  blurError,
  changeOf,
  firstInvalid,
  modesOf,
  saveErrors,
  showsInputs,
  type FieldErrors,
  type FieldValues,
  type SectionModes,
  type SiteAccessField,
} from "./site-access-form";

const COPY = SITE_ACCESS_COPY;

/** How long a Save says "Saving…" before it says the site is being checked (W16e). */
export const CHECKING_AFTER_MS = 800;

/**
 * The saved kinds: loading, didn't load (Try again), can't be had here (the
 * key is missing, 503, or live websites went off: one line and Close), or in.
 */
export type SiteAccessLoad =
  | { status: "loading" }
  | { status: "error" }
  | { status: "blocked"; message: string }
  | { status: "ready"; entries: readonly SiteAccessEntry[] };

/** What a Save is doing: sending, then (by its words only) checking the site. */
export type SavePhase = "saving" | "checking" | null;

interface Options {
  projectId: string;
  toast: (toast: ToastInput) => void;
  /** Closes the dialog (after a Save or a Remove that went through, too). */
  onClose: () => void;
  /** After a Save or a Remove went through and the dialog closed: what uses the site tries again (U19). */
  onChanged?: (check: SiteAccessCheck | "removed") => void;
}

/** What a refusal of the saved kinds means for the dialog. */
function blockedBy(status: number, error: string): SiteAccessLoad {
  if (status === 503) return { status: "blocked", message: COPY.unavailable };
  if (status === 403 && error === "live-off") {
    return { status: "blocked", message: COPY.liveOffOpen };
  }
  return { status: "error" };
}

/**
 * The site access dialog's state (D36): the saved kinds, each section's mode
 * and inputs, errors on blur, and one `PUT` per Save. A Clear waits for Save,
 * so Undo can take it back (F12). The values typed never leave this hook but
 * in the Save's request.
 */
export function useSiteAccessDialog({ projectId, toast, onClose, onChanged }: Options) {
  const [load, setLoad] = useState<SiteAccessLoad>({ status: "loading" });
  const [modes, setModes] = useState<SectionModes>(() => modesOf([]));
  const [values, setValues] = useState<FieldValues>(EMPTY_VALUES);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [phase, setPhase] = useState<SavePhase>(null);
  const [removing, setRemoving] = useState(false);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  /** The saved kinds' answer, into the dialog. */
  const adopt = useCallback((result: Awaited<ReturnType<typeof fetchSiteAccess>>) => {
    if (!live.current) return;
    if (!result.ok) {
      setLoad(blockedBy(result.status, result.error));
      return;
    }
    setLoad({ status: "ready", entries: result.value.entries });
    setModes(modesOf(result.value.entries));
  }, []);

  // The dialog opens loading, and reads the saved kinds once.
  useEffect(() => {
    void fetchSiteAccess(projectId).then(adopt);
  }, [adopt, projectId]);

  const retry = useCallback(() => {
    setLoad({ status: "loading" });
    void fetchSiteAccess(projectId).then(adopt);
  }, [adopt, projectId]);

  const setValue = useCallback((field: SiteAccessField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  }, []);

  const blur = useCallback(
    (field: SiteAccessField) => {
      const error = blurError(field, modes, values) ?? undefined;
      setErrors((current) => (current[field] === error ? current : { ...current, [field]: error }));
    },
    [modes, values],
  );

  /** Moves a section to `mode`, emptying its inputs and errors. */
  const setMode = useCallback((kind: SiteAccessKind, mode: SectionModes[SiteAccessKind]) => {
    setModes((current) => ({ ...current, [kind]: mode }));
    const fields = SECTION_FIELDS[kind];
    setValues((current) => ({ ...current, ...Object.fromEntries(fields.map((f) => [f, ""])) }));
    setErrors((current) => ({
      ...current,
      ...Object.fromEntries(fields.map((f) => [f, undefined])),
    }));
    setFormError(null);
  }, []);

  const finish = useCallback(
    (message: string, change: SiteAccessCheck | "removed") => {
      toast({ message });
      onClose();
      onChanged?.(change);
    },
    [onChanged, onClose, toast],
  );

  /**
   * Refusals that name a field (422) go under it, which is then the field to
   * focus; everything else is a toast (W16j).
   */
  const refused = useCallback(
    (status: number, error: string): SiteAccessField | null => {
      if (status === 422 && (error === "header-denied" || error === "authorization-conflict")) {
        const message =
          error === "header-denied"
            ? COPY.errors.headerNameDenied(values.headerName.trim())
            : COPY.errors.authorization;
        if (!showsInputs(modes.header)) {
          setFormError(message);
          return null;
        }
        setErrors((current) => ({ ...current, headerName: message }));
        return "headerName";
      }
      if (status === 503) {
        setLoad({ status: "blocked", message: COPY.unavailable });
        return null;
      }
      const liveOff = status === 403 && error === "live-off";
      toast({ message: liveOff ? COPY.liveOff : COPY.saveFailed, tone: "error" });
      return null;
    },
    [modes.header, toast, values.headerName],
  );

  const saved = load.status === "ready" && load.entries.length > 0;
  /** Nothing saved and nothing typed: Save has nothing to do, and says so (aria-disabled). */
  const nothingToSave = load.status === "ready" && !saved && changeOf(modes, values) === null;

  /**
   * One Save (D36): checks every partly filled section, then sends what
   * changed. With nothing changed it closes, or with nothing saved either it
   * stays (Cancel is the way out). Returns the field to focus when one needs
   * fixing, else null.
   */
  const save = useCallback(async (): Promise<SiteAccessField | null> => {
    if (phase) return null;
    const found = saveErrors(modes, values);
    const invalid = firstInvalid(found);
    if (invalid) {
      setErrors(found);
      return invalid;
    }
    const change = changeOf(modes, values);
    if (!change) {
      if (saved) onClose();
      return null;
    }
    setFormError(null);
    setPhase("saving");
    const checking = window.setTimeout(() => setPhase("checking"), CHECKING_AFTER_MS);
    const result = await saveSiteAccess(projectId, change);
    window.clearTimeout(checking);
    if (!live.current) return null;
    setPhase(null);
    if (!result.ok) return refused(result.status, result.error);
    finish(COPY.checked[result.value.check], result.value.check);
    return null;
  }, [finish, modes, onClose, phase, projectId, refused, saved, values]);

  /** Remove site access (W18), every kind; false when it didn't go through. */
  const remove = useCallback(async (): Promise<boolean> => {
    if (removing) return false;
    setRemoving(true);
    const result = await removeSiteAccess(projectId);
    if (!live.current) return result.ok;
    setRemoving(false);
    if (result.ok) {
      finish(COPY.removeConfirm.done, "removed");
      return true;
    }
    toast({ message: COPY.removeConfirm.failed, tone: "error" });
    return false;
  }, [finish, projectId, removing, toast]);

  return {
    load,
    retry,
    modes,
    values,
    errors,
    formError,
    phase,
    removing,
    nothingToSave,
    setValue,
    blur,
    replace: (kind: SiteAccessKind) => setMode(kind, "replace"),
    keepSaved: (kind: SiteAccessKind) => setMode(kind, "saved"),
    clear: (kind: SiteAccessKind) => setMode(kind, "cleared"),
    undo: (kind: SiteAccessKind) => setMode(kind, "saved"),
    save,
    remove,
  };
}

export type SiteAccessController = ReturnType<typeof useSiteAccessDialog>;
