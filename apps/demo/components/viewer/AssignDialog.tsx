"use client";

import { useId, useMemo, useState, type FormEvent } from "react";
import type { Result } from "@/lib/store/store";
import type { Comment } from "@/lib/store/types";
import { NOT_A_MEMBER } from "@/lib/workspace-client/mutations";
import type { Person } from "@/lib/workspace/types";
import { FormAlert } from "../auth/FormAlert";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ASSIGN_COPY as COPY } from "./assign-copy";
import { AssignLeading } from "./AssignLeading";
import { ClickUpPicker } from "./ClickUpPicker";
import type { ClickUpOption } from "./clickup-options";

/** From this many people up, the list gets a filter field (D27, U19). */
const SEARCH_FROM = 9;

interface AssignDialogProps {
  open: boolean;
  /** The comment being assigned, as the store has it now; null once it's gone. */
  comment: Comment | null;
  /** Its number as shown ("4", "T2"). */
  number: string;
  /** The workspace's people: everyone with a name can be picked. */
  people: readonly Person[];
  /** Changes each time the dialog opens, so it starts again from the comment's assignee. */
  session: number;
  onClose: () => void;
  /** Saves the pick (null: nobody); the dialog is closed once it's saved. */
  onSave: (comment: Comment, assignee: string | null) => Promise<Result>;
}

/**
 * Why the last save didn't go: it didn't reach the server (when assigning, or unassigning), or
 * the person left meanwhile.
 */
type Failure = { kind: "failed"; unassigning: boolean } | { kind: "not-a-member"; name: string };

/**
 * A save on its way, and whether it unassigns: read when it was sent, since the store shows the
 * change at once (and the button keeps its words while the dialog leaves).
 */
interface Sending {
  unassigning: boolean;
}

/** The people who can be picked: everyone with a name, the viewer marked "(you)". */
export function assignOptions(people: readonly Person[]): ClickUpOption[] {
  return people.flatMap((person) =>
    person.name
      ? [{ id: person.key, label: person.you ? COPY.yourRow(person.name) : person.name }]
      : [],
  );
}

/** What the dialog's main button says: Assign or Unassign, sending, or Try again after a failure. */
export function submitLabel(
  sending: Sending | null,
  unassigning: boolean,
  failure: Failure | null,
): string {
  if (sending) return sending.unassigning ? COPY.submit.unassigning : COPY.submit.assigning;
  if (failure?.kind === "failed") return COPY.submit.retry;
  return unassigning ? COPY.submit.unassign : COPY.submit.assign;
}

/** The FormAlert's words for `failure`. */
export function failureMessage(failure: Failure | null): string | null {
  if (!failure) return null;
  if (failure.kind === "not-a-member") return COPY.notMember(failure.name);
  return failure.unassigning ? COPY.failed.unassign : COPY.failed.assign;
}

/**
 * "Assign…" / "Reassign…" from a comment's More (U19, §8.5): a radio list of the workspace's
 * people under "Unassigned", the current assignee checked, filterable from 9 people up. Assign (or
 * Unassign) waits for the server: once saved, the dialog closes and a toast says so with Undo. A
 * save that failed stays open with Try again; someone who left meanwhile is named, and the list
 * (read again as the store rolls back) no longer has them.
 */
export function AssignDialog({
  open,
  comment,
  number,
  people,
  session,
  onClose,
  onSave,
}: AssignDialogProps) {
  const current = comment?.assignee ?? null;
  const [picked, setPicked] = useState<string | null>(current);
  const [sending, setSending] = useState<Sending | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // Each opening starts from the comment's assignee as it is then.
  const [seen, setSeen] = useState(session);
  if (seen !== session) {
    setSeen(session);
    setPicked(current);
    setSending(null);
    setFailure(null);
  }
  const options = useMemo(() => assignOptions(people), [people]);
  const byKey = useMemo(() => new Map(people.map((person) => [person.key, person])), [people]);
  const formId = useId();
  const unassigning = picked === null && current !== null;

  const pick = (key: string | null) => {
    setPicked(key);
    setFailure(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending || !comment) return;
    setSending({ unassigning });
    setFailure(null);
    const result = await onSave(comment, picked);
    // Saved: the dialog is leaving, and its button keeps saying what it did meanwhile.
    if (result.ok) return;
    setSending(null);
    if (result.error === NOT_A_MEMBER) {
      setFailure({ kind: "not-a-member", name: (picked && byKey.get(picked)?.name) || "" });
      // Back to the assignee it had when this save started, as the store's rollback put it.
      setPicked(current);
    } else setFailure({ kind: "failed", unassigning });
  };

  const footer = (
    <div className="flex items-center justify-end gap-3">
      <Button variant="secondary" size="sm" onClick={onClose}>
        {COPY.cancel}
      </Button>
      <Button
        type="submit"
        form={formId}
        size="sm"
        aria-disabled={sending !== null || undefined}
        className="max-sm:flex-1"
        data-testid="assign-submit"
      >
        {submitLabel(sending, unassigning, failure)}
      </Button>
    </div>
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={COPY.title(number)}
      size="sm"
      sheet
      fitKeyboard
      testId="assign-dialog"
      footer={footer}
    >
      <form id={formId} onSubmit={(event) => void submit(event)}>
        <FormAlert
          message={failureMessage(failure)}
          testId="assign-alert"
          className="has-[p]:mb-4"
        />
        <ClickUpPicker
          label={COPY.group}
          searchPlaceholder={COPY.search}
          options={options}
          value={picked}
          onChange={pick}
          noneLabel={COPY.unassigned}
          leading={(option) => <AssignLeading person={byKey.get(option.id) ?? null} />}
          searchable={options.length >= SEARCH_FROM}
          autoFocus
          listClassName="max-h-[min(30rem,50dvh)]"
          empty=""
          noMatch={COPY.noMatch}
          testId="assign-picker"
        />
      </form>
    </Dialog>
  );
}
