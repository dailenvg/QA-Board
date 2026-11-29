"use client";

import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { newSignOffId, type FinishOutcome } from "@/lib/share-client/finish-review";
import { SHARE_LIMITS } from "@/lib/share/limits";
import { FormAlert } from "../auth/FormAlert";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { FieldError } from "../ui/FieldError";
import { FIELD_CLASS } from "../ui/field-styles";
import { reviewersLeft } from "./finished-copy";

/** What a Finish sends: the id this press made (or its retry's), a name and a note. */
export interface FinishInput {
  id: string;
  name: string;
  note: string;
}

interface FinishReviewDialogProps {
  open: boolean;
  onClose: () => void;
  /** The reviewer's name remembered for this link; null asks for one. */
  authorName: string | null;
  /** The company guests see: it's the one who can reopen the review. */
  company: string;
  /** The link's client comments, any status, and how many are still open. */
  counts: { count: number; open: number };
  /** An unsent comment is kept in this tab: it stays for a Reopen. */
  hasDraft: boolean;
  onFinish: (input: FinishInput) => Promise<FinishOutcome>;
  /** The Finish went through, or someone else's did first: the dialog's work is done. */
  onSettled: (outcome: Exclude<FinishOutcome, { kind: "failed" }>) => void;
}

const NAME_MISSING = "Add your name so others know who finished the review.";

/**
 * "Finish your review": who's finishing (the remembered name, or a field
 * for one), an optional note, and what finishing does, counted from the
 * link's comments. While it's sent the dialog stays up; a failure says why
 * above the buttons and Try again sends the same press again (same id). No
 * helper lines under the fields.
 */
export function FinishReviewDialog(props: FinishReviewDialogProps) {
  const [sending, setSending] = useState(false);
  const description = [
    reviewersLeft(props.counts.count, props.counts.open),
    `Finishing closes this review for everyone with the link until ${props.company} reopens it.`,
    ...(props.hasDraft
      ? [`Your unsent comment stays here in case ${props.company} reopens the review.`]
      : []),
  ].join(" ");
  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title="Finish your review"
      description={description}
      size="sm"
      sheet
      fitKeyboard
      dismissible={!sending}
      testId="finish-review-dialog"
    >
      <FinishForm {...props} sending={sending} setSending={setSending} />
    </Dialog>
  );
}

interface FinishFormProps extends FinishReviewDialogProps {
  sending: boolean;
  setSending: (sending: boolean) => void;
}

/** The dialog's form: mounted with each opening, so a new opening starts a new press. */
function FinishForm({
  authorName,
  onClose,
  onFinish,
  onSettled,
  sending,
  setSending,
}: FinishFormProps) {
  const [editingName, setEditingName] = useState(!authorName);
  const [name, setName] = useState(authorName ?? "");
  const [note, setNote] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  /** The name was typed in: leaving it empty then says so (passing through says nothing). */
  const [nameTyped, setNameTyped] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** The last press that failed: a Try again with the same words reuses its id (D38). */
  const failedTry = useRef<FinishInput | null>(null);
  const nameId = useId();
  const nameErrorId = useId();
  const noteId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (sending) return;
    if (!name.trim()) {
      setEditingName(true);
      setNameError(NAME_MISSING);
      // Cmd/Ctrl+Enter from the note: the field that needs fixing takes focus.
      nameRef.current?.focus();
      return;
    }
    const last = failedTry.current;
    const retry = last && last.name === name && last.note === note;
    const input = { id: retry ? last.id : newSignOffId(), name, note };
    setSending(true);
    setFailure(null);
    const outcome = await onFinish(input);
    setSending(false);
    if (outcome.kind === "failed") {
      failedTry.current = input;
      setFailure(outcome.message);
      return;
    }
    onSettled(outcome);
  };

  const onNoteKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter adds a line; Cmd or Ctrl with it sends.
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    void submit();
  };

  return (
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      aria-busy={sending || undefined}
      className="flex flex-col gap-5"
    >
      {editingName ? (
        <div>
          <label htmlFor={nameId} className="mb-2 block text-body font-semibold">
            Your name
          </label>
          <input
            ref={nameRef}
            id={nameId}
            value={name}
            maxLength={SHARE_LIMITS.author}
            required
            autoComplete="name"
            data-autofocus
            // Also after Change, whose button it replaces, so focus doesn't drop out of the
            // dialog (Composer's way).
            autoFocus
            readOnly={sending}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameErrorId}
            onChange={(event) => {
              setName(event.target.value);
              setNameTyped(true);
              if (nameError) setNameError(null);
            }}
            onBlur={() => {
              if (!name.trim() && nameTyped) setNameError(NAME_MISSING);
            }}
            onKeyDown={(event) => {
              // Enter moves on to the note, rather than finishing without one.
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (name.trim()) noteRef.current?.focus();
              else setNameError(NAME_MISSING);
            }}
            className={FIELD_CLASS}
          />
          <FieldError id={nameErrorId} message={nameError} />
        </div>
      ) : (
        <p className="text-meta text-muted wrap-break-word" data-testid="finish-review-as">
          Finishing as <span className="font-semibold text-ink">{name}</span>
          <button
            type="button"
            onClick={() => setEditingName(true)}
            disabled={sending}
            className="ml-1 inline-flex min-h-11 items-center rounded-kbd px-1 font-semibold text-brand-text hover:underline active:opacity-70 disabled:opacity-50"
          >
            Change
          </button>
        </p>
      )}
      <div>
        <label htmlFor={noteId} className="mb-2 block text-body font-semibold">
          Note (optional)
        </label>
        <textarea
          ref={noteRef}
          id={noteId}
          value={note}
          rows={3}
          maxLength={SHARE_LIMITS.signOffNote}
          readOnly={sending}
          data-autofocus={editingName ? undefined : true}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={onNoteKeyDown}
          className={`${FIELD_CLASS} resize-none`}
          data-testid="finish-review-note"
        />
      </div>
      <FormAlert message={failure} testId="finish-review-error" />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          variant="secondary"
          onClick={sending ? undefined : onClose}
          aria-disabled={sending || undefined}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          aria-disabled={sending || undefined}
          aria-busy={sending || undefined}
          data-testid="finish-review-submit"
        >
          {sending ? "Finishing…" : failure ? "Try again" : "Finish review"}
        </Button>
      </div>
    </form>
  );
}
