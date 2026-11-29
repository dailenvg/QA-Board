"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useId, useRef, useState } from "react";
import { saveNotificationChoice } from "@/lib/account/notifications-client";
import { fadeOnly, instant, spring } from "@/lib/motion";
import type { SettableChoice } from "@/lib/notify/choices";
import type { NotificationSettings as Settings } from "@/lib/notify/notification-settings";
import type { GuestActivity } from "@/lib/notify/settings";
import { FormAlert } from "../auth/FormAlert";
import { FieldError } from "../ui/FieldError";
import { Icon } from "../ui/Icon";
import { useFlashStatus } from "../viewer/use-flash-status";
import { CHOICES, NOTIFICATIONS_COPY as COPY } from "./notifications-copy";
import { SettingsCard } from "./SettingsCard";

interface NotificationSettingsProps {
  settings: Settings;
}

interface ChoiceCardProps {
  choice: (typeof CHOICES)[number];
  name: string;
  selected: boolean;
  /** Email isn't set up here: the card reads as off and ignores presses. */
  locked: boolean;
  /** The notice the radio is described by, when one shows. */
  noticeId: string | null;
  onChoose: (choice: SettableChoice) => void;
}

/** One radio card: its title and line, a radio mark, and the selected ring that glides between cards. */
function ChoiceCard({ choice, name, selected, locked, noticeId, onChoose }: ChoiceCardProps) {
  const reduce = useReducedMotion();
  const titleId = useId();
  const lineId = useId();
  // Locked reads as disabled, as the kit's aria-disabled controls do (opacity-50). On the
  // contents, not the label, so the label's focus ring keeps its full contrast.
  const dim = locked ? "opacity-50" : "";
  return (
    <label
      data-testid={`notification-choice-${choice.value}`}
      className={`relative flex min-h-11 items-center gap-3 rounded-tile px-4 py-3 pr-12 transition-colors has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus ${
        locked ? "cursor-not-allowed" : "cursor-pointer active:bg-seg"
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
        className={`absolute top-1/2 right-4 grid size-5 -translate-y-1/2 place-items-center rounded-pill ring-2 ring-inset ${
          selected ? "ring-brand-text" : "ring-field-line"
        } ${dim}`}
      >
        {selected ? <span className="size-2 rounded-pill bg-brand-text" /> : null}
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
 * The member's own client activity emails for their workspace, as radio
 * cards that save on change: optimistic, back to the last saved choice with
 * an error if the save fails. Where this copy never sends, a notice says so;
 * where email isn't set up, the choices are also locked.
 */
export function NotificationSettings({ settings }: NotificationSettingsProps) {
  const name = useId();
  const noticeId = useId();
  const errorId = useId();
  const [shown, setShown] = useState<GuestActivity>(settings.guestActivity);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, flashSaved, clearSaved] = useFlashStatus();
  /**
   * What the server last said it holds: where a failed save goes back to.
   * Saves go one at a time (`queue`), so the last answer is what it holds.
   */
  const confirmed = useRef<GuestActivity>(settings.guestActivity);
  /** The latest choice: an older one still waiting is never sent, and its answer never moves the cards. */
  const latest = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const notice = settings.notSending ? COPY.notSending[settings.notSending] : null;
  const locked = settings.notSending === "email";

  /** Sends `choice` once the save before it has answered, unless a newer choice came first. */
  const send = async (choice: SettableChoice, save: number) => {
    if (save !== latest.current) return;
    const outcome = await saveNotificationChoice(settings.workspaceId, choice);
    if (outcome.ok) confirmed.current = outcome.guestActivity;
    if (save !== latest.current) return;
    setSaving(false);
    if (outcome.ok) {
      setShown(outcome.guestActivity);
      flashSaved(COPY.saved);
    } else {
      setShown(confirmed.current);
      setError(COPY.failed);
    }
  };

  const choose = (choice: SettableChoice) => {
    if (locked || choice === shown) return;
    const save = ++latest.current;
    setShown(choice);
    setError(null);
    clearSaved();
    setSaving(true);
    queue.current = queue.current.then(() => send(choice, save));
  };

  return (
    <SettingsCard
      icon="mail"
      title={COPY.title}
      description={
        <>
          <p>{COPY.description(settings.workspaceName, settings.email)}</p>
          <p className="mt-2">{COPY.roleDefault}</p>
        </>
      }
      testId="notification-settings"
    >
      {notice ? (
        <div id={noticeId}>
          <FormAlert tone="note" message={notice} testId="notifications-not-sending" />
        </div>
      ) : null}
      {/*
        The status is positioned against this wrapper, not the fieldset: a fieldset's padding box
        starts partway down its legend, so top-0 inside it wouldn't line up with the legend. No
        aria-busy on the group while saving: screen readers hold back a busy region's changes,
        which would swallow "Saving…".
      */}
      <div className="relative">
        {/* min-w-0: a fieldset's default min-inline-size is min-content (FolderTreePicker). */}
        <fieldset aria-describedby={errorId} className="min-w-0" data-testid="notification-choice">
          {/* pr-20 keeps a longer legend from running under the status beside it. */}
          <legend className="mb-3 block pr-20 text-body font-semibold text-pretty">
            {COPY.legend}
          </legend>
          <div className="flex flex-col gap-2">
            {CHOICES.map((choice) => (
              <ChoiceCard
                key={choice.value}
                choice={choice}
                name={name}
                selected={choice.value === shown}
                locked={locked}
                noticeId={notice ? noticeId : null}
                onChoose={choose}
              />
            ))}
          </div>
          <FieldError id={errorId} message={error} />
        </fieldset>
        <SaveStatus text={saving ? COPY.saving : saved} />
      </div>
    </SettingsCard>
  );
}
