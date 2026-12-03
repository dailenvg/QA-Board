import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { SHARE_LIMITS } from "@/lib/share/limits";
import type { Person } from "@/lib/workspace/types";
import { MENTION_COPY, nobodyMatches, peopleCount } from "./mention-copy";
import type { MentionPick } from "./mention-picks";
import {
  dismissalHolds,
  finishedMention,
  insertMention,
  mentionable,
  mentionOptions,
  mentionQueryAt,
  pickerKey,
  type MentionDismissal,
  type MentionOption,
} from "./mention-query";
import { IME_KEY_CODE } from "./send-key";
import { useSettledAnnouncement } from "./use-comment-search";

interface MentionQueryOptions {
  /** The field's words. */
  value: string;
  /** New words, after a pick inserted "@{Name} ". */
  onChange: (value: string) => void;
  /** Who can be mentioned; null where nobody can (a review link): no picker at all. */
  people: readonly Person[] | null;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** The picks to start from: an editor's mentions, or a draft's earlier picks. */
  initialPicks?: readonly MentionPick[];
  /** Each pick as it's made, for a draft that outlives its field. */
  onPicksChange?: (picks: MentionPick[]) => void;
  /** The field takes no typing (a send under way): the picker stays shut. */
  readOnly?: boolean;
}

/** What the open picker shows: the people offered, the active one, and the list's ids. */
export interface MentionPickerState {
  open: boolean;
  listboxId: string;
  optionId: (index: number) => string;
  options: readonly MentionOption[];
  active: number;
  /** The row shown when nobody is offered: nobody matches, or nobody else is here. */
  empty: string | null;
  onChoose: (index: number) => void;
  onHover: (index: number) => void;
}

/**
 * The mention picker on a text field (U20, C3). "@" at a word start opens a listbox of the
 * workspace's other members, filtered by what's typed after it; picking one inserts "@{Name} "
 * and records the pick, so the write can send who the words mention (`mentionsToSend`). The
 * field keeps its textbox role, with `aria-autocomplete`, `aria-controls` and
 * `aria-activedescendant` (`fieldProps`), and focus never leaves it.
 *
 * Escape closes the picker only, and it stays shut for that "@word"; while it's open, Enter
 * never posts or saves (`onKeyDown` answers true when it took the key, and the field's own
 * handler then does nothing). A space with nobody matching closes it; so does the caret leaving
 * the "@word", or the field losing focus.
 */
export function useMentionQuery({
  value,
  onChange,
  people,
  fieldRef,
  initialPicks = [],
  onPicksChange,
  readOnly = false,
}: MentionQueryOptions) {
  const listboxId = useId();
  const [caret, setCaret] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  /** The "@word" closed by Escape or filled in by a pick: shut while it stays (`dismissalHolds`). */
  const [dismissed, setDismissed] = useState<MentionDismissal | null>(null);
  const [activeAt, setActiveAt] = useState({ key: "", index: 0 });
  const [picks, setPicks] = useState<MentionPick[]>(() => [...initialPicks]);
  /** Where the caret goes once the words a pick changed are rendered. */
  const pendingCaret = useRef<number | null>(null);

  // Its "@" deleted or its word changed: an "@" typed there again opens the picker.
  if (dismissed && !dismissalHolds(value, dismissed)) setDismissed(null);
  const enabled = people !== null;
  const token = enabled && caret !== null ? mentionQueryAt(value, caret) : null;
  const options = token && people ? mentionOptions(people, token.query) : [];
  const nobodyElse = people !== null && mentionable(people).length === 0;
  const spaced = token !== null && /\s/u.test(token.query);
  const open =
    token !== null &&
    people !== null &&
    focused &&
    !readOnly &&
    token.start !== dismissed?.start &&
    !finishedMention(people, token) &&
    !(options.length === 0 && spaced);
  const tokenKey = token ? `${token.start}:${token.query}` : "";
  const active = activeAt.key === tokenKey ? Math.min(activeAt.index, options.length - 1) : 0;
  const empty =
    !open || options.length
      ? null
      : nobodyElse
        ? MENTION_COPY.nobodyElse
        : nobodyMatches(token.query);

  useLayoutEffect(() => {
    const next = pendingCaret.current;
    const field = fieldRef.current;
    if (next === null || !field) return;
    pendingCaret.current = null;
    field.setSelectionRange(next, next);
  }, [value, fieldRef]);

  const choose = (index: number) => {
    const option = options[index];
    if (!token || caret === null || !option) return;
    const next = insertMention(value, caret, token, option.person.name);
    if (next.value.length > SHARE_LIMITS.body) return;
    const nextPicks = [...picks, { key: option.person.key, name: option.person.name }];
    setPicks(nextPicks);
    onPicksChange?.(nextPicks);
    setDismissed({ start: token.start, word: option.person.name });
    setCaret(next.caret);
    pendingCaret.current = next.caret;
    onChange(next.value);
  };

  /** Reads the caret from the field: on every change of its words or selection (so it's focused). */
  const noteCaret = (field: HTMLTextAreaElement) => {
    setCaret(field.selectionStart);
    setFocused(true);
  };

  /** The picker's turn at a keydown in the field; true when it took the key. */
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || !token) return false;
    const action = pickerKey(
      {
        key: event.key,
        shiftKey: event.shiftKey,
        // Safari ends a composition with an Enter that says `isComposing` false, keyCode 229
        // (`sendsOnEnter`): that Enter picks the input method's word, never a person.
        isComposing: event.nativeEvent.isComposing || event.keyCode === IME_KEY_CODE,
      },
      { count: options.length, active },
    );
    if (!action) return false;
    event.preventDefault();
    event.stopPropagation();
    if (action.kind === "move") setActiveAt({ key: tokenKey, index: action.index });
    else if (action.kind === "insert") choose(action.index);
    else if (action.kind === "close") setDismissed({ start: token.start, word: token.query });
    return true;
  };

  /** Forgets the picks: the words they were in were sent. */
  const reset = () => {
    setPicks([]);
    setDismissed(null);
  };

  const optionId = (index: number) => `${listboxId}-${index}`;
  const picker: MentionPickerState = {
    open,
    listboxId,
    optionId,
    options,
    active,
    empty,
    onChoose: choose,
    onHover: (index) => setActiveAt({ key: tokenKey, index }),
  };

  /**
   * What the status line says as the list opens and narrows, empty while it's shut: once typing
   * pauses, as the comment search's count is, so a screen reader hears one count rather than one
   * per letter cutting across the letters it echoes. The active person is heard at once anyway.
   */
  const status = useSettledAnnouncement(
    !open ? "" : options.length ? peopleCount(options.length) : (empty ?? ""),
  );

  const fieldProps = enabled
    ? {
        "aria-autocomplete": "list" as const,
        "aria-controls": open ? listboxId : undefined,
        "aria-activedescendant": open && options.length ? optionId(active) : undefined,
        onSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => noteCaret(event.currentTarget),
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
      }
    : {};

  return { enabled, picks, picker, status, fieldProps, noteCaret, onKeyDown, reset };
}
