"use client";

import { useId, type KeyboardEvent, type RefObject } from "react";
import { FieldButton } from "../search/FieldButton";
import { FIELD_CLASS } from "../ui/field-styles";
import { Icon } from "../ui/Icon";
import { Kbd } from "../ui/Kbd";
import { COMMENT_SEARCH } from "./comment-search-copy";

interface CommentSearchFieldProps {
  query: string;
  onQuery: (query: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Escape on an empty field: focus moves on, to the list's heading. */
  onLeave: () => void;
}

/**
 * The comments panel's search field (U4, U5), shaped as the workspace search: the magnifier and
 * the placeholder are its visible label, with an sr-only one. Clear (x) while there's a query,
 * else the "/" hint from `md` up. Escape clears a query, then leaves; it never closes the sheet.
 */
export function CommentSearchField({ query, onQuery, inputRef, onLeave }: CommentSearchFieldProps) {
  const inputId = useId();

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    // Handled here: an open pin popover skips an Escape something else took (`defaultPrevented`).
    event.preventDefault();
    if (query) onQuery("");
    else onLeave();
  };

  return (
    <div role="search" aria-label={COMMENT_SEARCH.region} className="px-3">
      <div className="relative">
        <label htmlFor={inputId} className="sr-only">
          {COMMENT_SEARCH.label}
        </label>
        <Icon
          name="search"
          className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted"
        />
        <input
          ref={inputRef}
          id={inputId}
          type="search"
          // The "/" hint is decorative (aria-hidden); this tells assistive tech instead.
          aria-keyshortcuts="/"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder={COMMENT_SEARCH.label}
          data-testid="comment-search-input"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={onKeyDown}
          className={`${FIELD_CLASS} pr-12 pl-11 [&::-webkit-search-cancel-button]:appearance-none`}
        />
        {query ? (
          <FieldButton
            label={COMMENT_SEARCH.clear}
            testId="comment-search-clear"
            onPress={() => {
              onQuery("");
              inputRef.current?.focus();
            }}
          />
        ) : (
          <Kbd className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 max-md:hidden">
            /
          </Kbd>
        )}
      </div>
    </div>
  );
}
