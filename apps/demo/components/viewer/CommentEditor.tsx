"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { SHARE_LIMITS } from "@/lib/share/limits";
import type { EditRefusal } from "@/lib/viewer-backend/backend";
import { FormAlert } from "../auth/FormAlert";
import { Button } from "../ui/Button";
import { FieldError } from "../ui/FieldError";
import { FIELD_CLASS } from "../ui/field-styles";
import { mentionsToSend, picksFor } from "./mention-picks";
import { MentionPicker } from "./MentionPicker";
import { savesOnModEnter } from "./send-key";
import { useMentionPeople } from "./use-mention-people";
import { useMentionQuery } from "./use-mention-query";

/** What an empty edit says on the team's own comments, which they can delete instead. */
export const EMPTY_TEAM_EDIT = "A comment can't be empty. Delete it instead.";
/** A client can't delete their comment (D7), so theirs offers the old words instead. */
export const EMPTY_CLIENT_EDIT =
  "A comment can't be empty. Type something, or cancel to keep the old text.";

interface CommentEditorProps {
  initialBody: string;
  /** Who the words mention now (person keys): kept while their "@Name" stays. */
  initialMentions?: readonly string[];
  /** New words, and who they mention when that changed (else undefined: the set stays). */
  onSave: (body: string, mentions?: string[]) => void;
  onCancel: () => void;
  /**
   * Waiting for the server (a client's edit): the text is read-only, Save
   * reads "Saving…", and neither button nor shortcut does anything.
   */
  pending?: boolean;
  /**
   * Why the last save didn't go through, shown in the editor so the typed
   * text stays. A `final` one can't be retried: Save goes, Cancel becomes
   * Close, and focus moves to it.
   */
  error?: EditRefusal | null;
  /** What an empty edit says; the team's suggests deleting instead. */
  emptyMessage?: string;
  /** The field's label: "Edit comment", or "Edit reply" in a thread. */
  label?: string;
}

/**
 * Inline edit form, for a comment or a reply. Ctrl/Cmd+Enter saves (never an input method's
 * Enter), Escape cancels. In the
 * team's viewer, "@" suggests people to mention (`MentionPicker`); while it's open, Enter and
 * Escape are the picker's.
 */
export function CommentEditor({
  initialBody,
  initialMentions = [],
  onSave,
  onCancel,
  pending = false,
  error = null,
  emptyMessage = EMPTY_TEAM_EDIT,
  label = "Edit comment",
}: CommentEditorProps) {
  const [body, setBody] = useState(initialBody);
  const [empty, setEmpty] = useState<string | null>(null);
  const fieldId = useId();
  const errorId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const stopWatchingViewport = useRef<(() => void) | null>(null);
  // An editor removed while focused never blurs.
  useEffect(() => () => stopWatchingViewport.current?.(), []);
  const final = error?.final === true;
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const people = useMentionPeople();
  const [initialPicks] = useState(() => picksFor(initialMentions, people));
  const mention = useMentionQuery({
    value: body,
    onChange: setBody,
    people,
    fieldRef,
    initialPicks,
    readOnly: pending,
  });

  useEffect(() => {
    if (final) closeRef.current?.focus();
    // The alert pushes the buttons down: in the phone's short sheet, keep Save in reach to retry.
    else if (error) buttonsRef.current?.scrollIntoView({ block: "nearest" });
  }, [final, error]);

  const save = (event?: FormEvent) => {
    event?.preventDefault();
    if (pending || final) return;
    if (!body.trim()) {
      setEmpty(emptyMessage);
      return;
    }
    onSave(
      body,
      mention.enabled ? mentionsToSend(body, mention.picks, initialMentions) : undefined,
    );
  };

  const cancel = () => {
    if (!pending) onCancel();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention.onKeyDown(event)) return;
    const { key, shiftKey, metaKey, ctrlKey, keyCode, nativeEvent } = event;
    const composing = nativeEvent.isComposing;
    if (savesOnModEnter({ key, shiftKey, metaKey, ctrlKey, keyCode, isComposing: composing })) {
      event.preventDefault();
      save();
    }
  };

  // On the form, not just the field: Escape also works once focus is on Close or Save.
  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  };

  return (
    <form
      onSubmit={save}
      onKeyDown={onFormKeyDown}
      noValidate
      aria-busy={pending || undefined}
      className="flex flex-col gap-2 p-2"
    >
      <label htmlFor={fieldId} className="px-1 text-meta font-semibold">
        {label}
      </label>
      <div ref={anchorRef} className="relative">
        <textarea
          ref={fieldRef}
          id={fieldId}
          autoFocus
          required
          rows={3}
          maxLength={SHARE_LIMITS.body}
          value={body}
          readOnly={pending}
          aria-invalid={empty ? true : undefined}
          aria-describedby={errorId}
          {...mention.fieldProps}
          onChange={(event) => {
            setBody(event.target.value);
            mention.noteCaret(event.currentTarget);
            setEmpty(null);
          }}
          onFocus={(event) => {
            mention.fieldProps.onFocus?.();
            const field = event.currentTarget;
            field.setSelectionRange(body.length, body.length);
            // On a phone the keyboard is about to cover the lower half: keep the field in view,
            // and again once it's up and the visible area has shrunk.
            field.scrollIntoView({ block: "nearest" });
            stopWatchingViewport.current?.();
            const viewport = window.visualViewport;
            if (!viewport) return;
            const keepInView = () => field.scrollIntoView({ block: "nearest" });
            viewport.addEventListener("resize", keepInView);
            stopWatchingViewport.current = () => viewport.removeEventListener("resize", keepInView);
          }}
          onBlur={() => {
            mention.fieldProps.onBlur?.();
            // A desktop viewport never resizes, so the listener goes when the field does.
            stopWatchingViewport.current?.();
            stopWatchingViewport.current = null;
          }}
          onKeyDown={onKeyDown}
          className={`${FIELD_CLASS} resize-y py-2`}
        />
        {mention.enabled ? <MentionPicker picker={mention.picker} anchorRef={anchorRef} /> : null}
      </div>
      {mention.enabled ? (
        <p role="status" className="sr-only" data-testid="mention-status">
          {mention.status}
        </p>
      ) : null}
      <FieldError id={errorId} message={empty} />
      {/* -mt-2 cancels the form's gap while the live region is empty, so no stray 8px. */}
      <FormAlert
        message={error?.error ?? null}
        testId="comment-edit-alert"
        className="-mt-2 has-[p]:mt-0"
      />
      <div ref={buttonsRef} className="flex justify-end gap-2">
        <Button
          ref={closeRef}
          variant="ghost"
          size="sm"
          onClick={cancel}
          aria-disabled={pending || undefined}
        >
          {final ? "Close" : "Cancel"}
        </Button>
        {final ? null : (
          <Button type="submit" size="sm" aria-disabled={pending || undefined}>
            {pending ? "Saving…" : "Save"}
          </Button>
        )}
      </div>
    </form>
  );
}
