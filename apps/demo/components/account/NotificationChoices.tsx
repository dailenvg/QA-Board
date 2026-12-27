"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useId, useRef, useState } from "react";
import { fadeOnly, instant, spring } from "@/lib/motion";
import { FieldError } from "../ui/FieldError";
import { Icon } from "../ui/Icon";
import { useFlashStatus } from "../viewer/use-flash-status";
import { NOTIFICATIONS_COPY as COPY } from "./notifications-copy";

/** One choice as its card shows it. */
export interface NotificationChoice<T extends string> {
  value: T;
  title: string;
  line: string;
}

/** What a save came to: what's saved now, or a failure. */
export type ChoiceSaved<T extends string> = { ok: true; value: T } | { ok: false };

interface NotificationChoicesProps<T extends string> {
  /**
   * The setting's name: the radios' group name and the selected ring's `layoutId`
   * (`notification-choice-${name}`), so two groups on one page never share a ring.
   */
  name: string;
  choices: ReadonlyArray<NotificationChoice<T>>;
  /** What the server holds when the page loads. */
  initial: T;
  save: (choice: T) => Promise<ChoiceSaved<T>>;
  /** The card title's id: the group is labelled by it and its legend ("{title}, Email me"). */
  titleId: string;
  /** Email isn't set up here: the cards read as off and ignore presses. */
  locked: boolean;
  /** The page's notice the radios are described by, when one shows. */
  noticeId: string | null;
}

interface ChoiceCardProps<T extends string> {
  choice: NotificationChoice<T>;
  name: string;
  selected: boolean;
  locked: boolean;
  noticeId: string | null;
  onChoose: (choice: T) => void;
}

/** One radio card: its title and line, a radio mark, and the selected ring that glides between cards. */
function ChoiceCard<T extends string>({
  choice,
  name,
  selected,
  locked,
  noticeId,
  onChoose,
}: ChoiceCardProps<T>) {
  const reduce = useReducedMotion();
  const titleId = useId();
  const lineId = useId();
  // Locked reads as disabled, as the kit's aria-disabled controls do (opacity-50). On the
  // contents, not the label, so the label's focus ring keeps its full contrast.
  const dim = locked ? "opacity-50" : "";
  // Forced colors drop rings (box-shadow) and fills, which leaves the cards, the selected ring and
  // the radio mark invisible: there each card gets a border, and the mark a border and a
  // CanvasText dot (ClickUpPicker's radio). Borders only there, so nothing shifts otherwise.
  return (
    <label
      data-testid={`notification-choice-${choice.value}`}
      className={`relative flex min-h-11 items-center gap-3 rounded-tile px-4 py-3 pr-12 transition-colors has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus forced-colors:border forced-colors:border-[CanvasText] ${
        locked
          ? "cursor-not-allowed"
          : "cursor-pointer pointer-fine:active:bg-seg active:press-tint"
      } ${
        selected
          ? "bg-brand-soft"
          : `bg-card ring-1 ring-line ring-inset ${locked ? "" : "hover:ring-brand-text"}`
      }`}
    >
      {selected ? (
        <motion.span
          layoutId={`notification-choice-${name}`}
          transition={reduce ? instant : spring.snappy}
          className={`pointer-events-none absolute inset-0 rounded-tile ring-2 ring-brand-text ${dim}`}
        />
      ) : null}
      <input
        type="radio"
        name={name}
        value={choice.value}
        checked={selected}
        onChange={() => onChoose(choice.value)}
        aria-labelledby={titleId}
        aria-describedby={[lineId, noticeId].filter(Boolean).join(" ")}
        aria-disabled={locked || undefined}
        className="sr-only"
      />
      {/* A radio mark, so the choice reads without telling the colors apart (WCAG 1.4.1). */}
      <span
        aria-hidden="true"
        className={`absolute top-1/2 right-4 grid size-5 -translate-y-1/2 place-items-center rounded-pill ring-2 ring-inset forced-colors:border-2 forced-colors:border-[CanvasText] ${
          selected ? "ring-brand-text" : "ring-field-line"
        } ${dim}`}
      >
        {selected ? (
          <span className="size-2 rounded-pill bg-brand-text forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none" />
        ) : null}
      </span>
      <span className={`relative flex min-w-0 flex-col gap-1 ${dim}`}>
        <span id={titleId} className="text-body font-semibold">
          {choice.title}
        </span>
        <span id={lineId} className="text-meta text-pretty text-ink-2">
          {choice.line}
        </span>
      </span>
    </label>
  );
}

/**
 * "Saving…", then "Saved" with a check for a moment, beside the legend. Each
 * word fades out before the next fades in (`wait`), so the region never holds
 * both and "Saved" doesn't vanish at once when it clears.
 */
function SaveStatus({ text }: { text: string }) {
  return (
    <span
      role="status"
      data-testid="notifications-status"
      className="absolute top-0 right-0 flex items-center text-meta text-muted"
    >
      <AnimatePresence initial={false} mode="wait">
        {text ? (
          <motion.span
            key={text}
            variants={fadeOnly}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={`flex items-center gap-1 ${text === COPY.saved ? "text-resolved-text" : ""}`}
          >
            {text === COPY.saved ? <Icon name="check" className="size-4 shrink-0" /> : null}
            {text}
          </motion.span>
        ) : null}
      </AnimatePresence>
    </span>
  );
}

/**
 * One email setting as radio cards that save on change: optimistic, back to
 * the last saved choice with an error if the save fails, with its own
 * "Saving…" and "Saved" beside its legend.
 */
export function NotificationChoices<T extends string>({
  name,
  choices,
  initial,
  save,
  titleId,
  locked,
  noticeId,
}: NotificationChoicesProps<T>) {
  const legendId = useId();
  const errorId = useId();
  const [shown, setShown] = useState<T>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, flashSaved, clearSaved] = useFlashStatus();
  /**
   * What the server last said it holds: where a failed save goes back to.
   * Saves go one at a time (`queue`), so the last answer is what it holds.
   */
  const confirmed = useRef<T>(initial);
  /** The latest choice: an older one still waiting is never sent, and its answer never moves the cards. */
  const latest = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());

  /** Sends `choice` once the save before it has answered, unless a newer choice came first. */
  const send = async (choice: T, attempt: number) => {
    if (attempt !== latest.current) return;
    const outcome = await save(choice);
    if (outcome.ok) confirmed.current = outcome.value;
    if (attempt !== latest.current) return;
    setSaving(false);
    if (outcome.ok) {
      setShown(outcome.value);
      flashSaved(COPY.saved);
    } else {
      setShown(confirmed.current);
      setError(COPY.failed);
    }
  };

  const choose = (choice: T) => {
    if (locked || choice === shown) return;
    const attempt = ++latest.current;
    setShown(choice);
    setError(null);
    clearSaved();
    setSaving(true);
    queue.current = queue.current.then(() => send(choice, attempt));
  };

  return (
    // The status is positioned against this wrapper, not the fieldset: a fieldset's padding box
    // starts partway down its legend, so top-0 inside it wouldn't line up with the legend. No
    // aria-busy on the group while saving: screen readers hold back a busy region's changes,
    // which would swallow "Saving…".
    <div className="relative">
      {/* min-w-0: a fieldset's default min-inline-size is min-content (FolderTreePicker). */}
      <fieldset
        aria-labelledby={`${titleId} ${legendId}`}
        aria-describedby={errorId}
        className="min-w-0"
        data-testid="notification-choice"
      >
        {/* pr-20 keeps a longer legend from running under the status beside it. */}
        <legend id={legendId} className="mb-3 block pr-20 text-body font-semibold text-pretty">
          {COPY.legend}
        </legend>
        <div className="flex flex-col gap-2">
          {choices.map((choice) => (
            <ChoiceCard
              key={choice.value}
              choice={choice}
              name={name}
              selected={choice.value === shown}
              locked={locked}
              noticeId={noticeId}
              onChoose={choose}
            />
          ))}
        </div>
        <FieldError id={errorId} message={error} />
      </fieldset>
      <SaveStatus text={saving ? COPY.saving : saved} />
    </div>
  );
}
