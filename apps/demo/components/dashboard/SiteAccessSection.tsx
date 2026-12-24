"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useRef, type Ref } from "react";
import { SITE_ACCESS_COPY, SITE_ACCESS_SECTIONS } from "@/lib/live/site-access-copy";
import type { SiteAccessEntry, SiteAccessKind } from "@/lib/live/site-access-schema";
import { useSwapVariants } from "@/lib/motion";
import { absoluteTime, relativeTime } from "@/lib/relative-time";
import { AuthField } from "../auth/AuthField";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { BADGE_SHELL, NEUTRAL_BADGE } from "../ui/StatusChip";
import {
  SECTION_FIELDS,
  type FieldErrors,
  type FieldValues,
  type SectionMode,
  type SiteAccessField,
} from "./site-access-form";

const COPY = SITE_ACCESS_COPY;

/** Each input's label, kind of field, and (for a secret) what its Show button names. */
const FIELDS: Record<
  SiteAccessField,
  { label: string; type: "text" | "password"; secretNoun?: string }
> = {
  secret: { label: COPY.labels.secret, type: "password", secretNoun: COPY.secretNouns.secret },
  username: { label: COPY.labels.username, type: "text" },
  password: {
    label: COPY.labels.password,
    type: "password",
    secretNoun: COPY.secretNouns.password,
  },
  headerName: { label: COPY.labels.headerName, type: "text" },
  headerValue: {
    label: COPY.labels.headerValue,
    type: "password",
    secretNoun: COPY.secretNouns.headerValue,
  },
};

interface SiteAccessSectionProps {
  kind: SiteAccessKind;
  mode: SectionMode;
  /** What's saved for the kind, if anything. */
  entry: SiteAccessEntry | undefined;
  values: FieldValues;
  errors: FieldErrors;
  /** A Save is on its way: inputs are read-only and the row's buttons do nothing. */
  busy: boolean;
  now: number;
  /** Registers an input, so a Save that finds a mistake can focus it. */
  inputRef: (field: SiteAccessField) => Ref<HTMLInputElement>;
  onChange: (field: SiteAccessField, value: string) => void;
  onBlur: (field: SiteAccessField) => void;
  onReplace: () => void;
  onKeepSaved: () => void;
  onClear: () => void;
  onUndo: () => void;
}

/**
 * One kind of site access in the dialog (W16c, W49): its saved row, empty
 * inputs (with Keep saved while replacing what's saved), or a Clear waiting
 * for Save with Undo. A change made here moves focus to where it leads, once
 * that has appeared. No lines under fields but errors.
 */
export function SiteAccessSection({
  kind,
  mode,
  entry,
  values,
  errors,
  busy,
  now,
  inputRef,
  onChange,
  onBlur,
  onReplace,
  onKeepSaved,
  onClear,
  onUndo,
}: SiteAccessSectionProps) {
  const swap = useSwapVariants();
  const clearedId = useId();
  const section = SITE_ACCESS_SECTIONS[kind];
  /** Set by a button here, so what replaces it takes focus as it mounts (not on first render). */
  const moved = useRef(false);
  const takeFocus = (element: HTMLElement | null) => {
    if (!element || !moved.current) return;
    moved.current = false;
    element.focus();
  };
  const act = (action: () => void) => () => {
    if (busy) return;
    moved.current = true;
    action();
  };
  const fields = SECTION_FIELDS[kind];

  const body = (() => {
    if (mode === "cleared") {
      return (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p id={clearedId} className="text-body text-muted">
            {COPY.clearedOnSave}
          </p>
          {/* Focus lands here from Clear: the line says what Undo takes back. */}
          <Button
            ref={takeFocus}
            variant="secondary"
            size="sm"
            onClick={act(onUndo)}
            aria-disabled={busy || undefined}
            aria-label={COPY.undoName(section)}
            aria-describedby={clearedId}
            data-testid={`site-access-undo-${kind}`}
          >
            <Icon name="undo" className="size-4" />
            {COPY.undo}
          </Button>
        </div>
      );
    }
    if (mode === "saved" && entry) {
      return (
        <SavedRow
          entry={entry}
          section={section}
          now={now}
          busy={busy}
          focusRef={takeFocus}
          onReplace={act(onReplace)}
          onClear={act(onClear)}
        />
      );
    }
    return (
      <div className="flex flex-col gap-4">
        {fields.map((field, index) => {
          const { label, type, secretNoun } = FIELDS[field];
          const register = inputRef(field);
          return (
            <AuthField
              key={field}
              label={label}
              type={type}
              autoComplete="off"
              autoCapitalize="none"
              name={`site-access-${field}`}
              required={false}
              notAPassword
              secretNoun={secretNoun}
              value={values[field]}
              error={errors[field] ?? null}
              readOnly={busy}
              onChange={(value) => onChange(field, value)}
              onBlur={() => onBlur(field)}
              inputRef={(element) => {
                if (typeof register === "function") register(element);
                if (index === 0) takeFocus(element);
              }}
              testId={`site-access-${field}`}
            />
          );
        })}
        {mode === "replace" ? (
          <div>
            <Button
              variant="secondary"
              size="sm"
              onClick={act(onKeepSaved)}
              aria-disabled={busy || undefined}
              aria-label={COPY.keepSavedName(section)}
              data-testid={`site-access-keep-${kind}`}
            >
              {COPY.keepSaved}
            </Button>
          </div>
        ) : null}
      </div>
    );
  })();

  return (
    <fieldset
      className="flex min-w-0 flex-col gap-3 rounded-card bg-tile p-4 sm:p-5"
      data-testid={`site-access-section-${kind}`}
      data-mode={mode}
    >
      <legend className="sr-only">{section}</legend>
      <p aria-hidden="true" className="text-heading font-semibold">
        {section}
      </p>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={mode} variants={swap} initial="hidden" animate="visible" exit="exit">
          {body}
        </motion.div>
      </AnimatePresence>
    </fieldset>
  );
}

interface SavedRowProps {
  entry: SiteAccessEntry;
  section: string;
  now: number;
  busy: boolean;
  focusRef: (element: HTMLElement | null) => void;
  onReplace: () => void;
  onClear: () => void;
}

/** A saved kind (W49): when and by whom, the header's name, Needs re-entering; Replace, Clear. */
function SavedRow({ entry, section, now, busy, focusRef, onReplace, onClear }: SavedRowProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        {entry.headerName ? (
          <p className="font-mono text-body break-all" data-testid="site-access-header-name">
            {entry.headerName}
          </p>
        ) : null}
        <p className="text-meta text-muted" title={absoluteTime(entry.updatedAt)}>
          {COPY.saved(relativeTime(entry.updatedAt, now), entry.updatedBy)}
        </p>
        {entry.readable ? null : (
          <span
            className={`${BADGE_SHELL} self-start font-semibold ${NEUTRAL_BADGE}`}
            data-testid="site-access-unreadable"
          >
            <Icon name="alert" className="size-3.5" />
            {COPY.unreadable}
          </span>
        )}
      </div>
      <div className="flex gap-2">
        <Button
          ref={focusRef}
          variant="secondary"
          size="sm"
          onClick={onReplace}
          aria-disabled={busy || undefined}
          aria-label={COPY.replaceName(section)}
          data-testid={`site-access-replace-${entry.kind}`}
        >
          {COPY.replace}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onClear}
          aria-disabled={busy || undefined}
          aria-label={COPY.clearName(section)}
          data-testid={`site-access-clear-${entry.kind}`}
        >
          {COPY.clear}
        </Button>
      </div>
    </div>
  );
}
