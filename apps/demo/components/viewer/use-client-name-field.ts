"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { clientNameError, storedClientName } from "@/lib/share/client-name";
import type { Result } from "@/lib/store/store";
import type { ShareClientNameField } from "./ShareClientNameField";

const NAME_SAVE_FAILED = "The client name didn't save. Check your connection and try again.";
/** How long "Saved" stands in for "Optional" beside the client's name. */
const NAME_SAVED_MS = 3000;

interface Options {
  /** The link the name is for: a draft typed for another link is dropped. */
  linkId: string | null;
  /** The name as the link has it now; null without one. */
  saved: string | null;
  /** Saves who the link is for (blank clears it); resolves with the server's answer. */
  onSave: (name: string) => Promise<Result>;
}

/**
 * Who a link is for, as `ShareClientNameField` edits it: the name as typed (or as saved), saved
 * as the field loses focus or on Enter when it changed, with "Saving…", then "Saved" for a
 * moment, or why it didn't save. Typing on while it saves keeps what was typed.
 */
export function useClientNameField({ linkId, saved, onSave }: Options) {
  // The client's name as typed, for this link; null shows the saved one.
  const [draft, setDraft] = useState<{ linkId: string | null; value: string } | null>(null);
  const [state, setState] = useState<{ status: string; error: string | null }>({
    status: "",
    error: null,
  });
  const value = draft?.linkId === linkId ? draft.value : (saved ?? "");

  // Each save's number: only the latest one's "Saved" fades back to "Optional".
  const save = useRef(0);
  const savedTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
    },
    [],
  );

  const commit = async () => {
    const invalid = clientNameError(value);
    if (invalid) {
      setState({ status: "", error: invalid });
      return;
    }
    if (storedClientName(value) === saved) {
      setDraft(null);
      setState((current) => ({ ...current, error: null }));
      return;
    }
    const number = ++save.current;
    const saving = value;
    setState({ status: "Saving…", error: null });
    const result = await onSave(saving);
    if (number !== save.current) return;
    if (!result.ok) {
      setState({ status: "", error: result.error || NAME_SAVE_FAILED });
      return;
    }
    // Typing on while it saved keeps what was typed; the next blur or Enter saves that.
    setDraft((current) => (current && current.value !== saving ? current : null));
    setState({ status: "Saved", error: null });
    if (savedTimer.current !== null) window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => {
      if (number !== save.current) return;
      setState((current) => (current.status === "Saved" ? { ...current, status: "" } : current));
    }, NAME_SAVED_MS);
  };

  const field: ComponentProps<typeof ShareClientNameField> = {
    value,
    onChange: (next) => {
      setDraft({ linkId, value: next });
      setState((current) => ({
        status: "",
        error: current.error ? clientNameError(next) : null,
      }));
    },
    onCommit: () => void commit(),
    status: state.status,
    error: state.error,
  };
  return { value, field };
}
