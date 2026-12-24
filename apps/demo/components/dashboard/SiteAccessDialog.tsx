"use client";

import { AnimatePresence, motion } from "motion/react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import {
  SITE_ACCESS_KINDS,
  type SiteAccessCheck,
  type SiteAccessEntry,
} from "@/lib/live/site-access-schema";
import { useSwapVariants } from "@/lib/motion";
import { emitSquiggy } from "@/lib/squiggy/events";
import { useMediaQuery } from "@/lib/use-media-query";
import { useNow } from "@/lib/use-now";
import { FormAlert } from "../auth/FormAlert";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Skeleton } from "../ui/Skeleton";
import { useToast } from "../ui/ToastProvider";
import { RemoveSiteAccessDialog } from "./RemoveSiteAccessDialog";
import type { SiteAccessField } from "./site-access-form";
import { SiteAccessSection } from "./SiteAccessSection";
import { useSiteAccessDialog, type SiteAccessController } from "./use-site-access-dialog";

const COPY = SITE_ACCESS_COPY;

/** Below the `sm` breakpoint, where the Dialog is a bottom sheet. */
const PHONE = "(max-width: 39.999rem)";

/** Focus fell to the page: the control that had it went (Try again, as what's saved loads). */
function focusLost(): boolean {
  const active = document.activeElement;
  return !active || active === document.body;
}

/** A control that takes focus as it appears, only when focus was lost (a view swapped in). */
function focusIfLost(element: HTMLElement | null) {
  if (element && focusLost()) element.focus();
}

/** A site access change that went through, for what uses the site to try again (U19). */
export type SiteAccessChanged = SiteAccessCheck | "removed";

interface SiteAccessDialogProps {
  open: boolean;
  /** The https website project it's for (F6); null keeps it closed. */
  project: { id: string; name: string } | null;
  onClose: () => void;
  /** After a Save or Remove went through and the dialog closed. */
  onChanged?: (change: SiteAccessChanged) => void;
  /**
   * After a Save or Remove went through: where focus goes as the dialog
   * closes, for an opener that leaves as the site tries again. Absent, or
   * null, focus goes back to the opener.
   */
  returnFocusAfterChange?: () => HTMLElement | null;
}

/**
 * Site access for a website project (W16, D36): opened from the card menu,
 * the viewer's lock, the protected notice and CaptureFailed. Each opening
 * starts afresh (a new session reads what's saved); the typed values live
 * only as long as it does.
 */
export function SiteAccessDialog({ project, ...props }: SiteAccessDialogProps) {
  const { open } = props;
  const [session, setSession] = useState(open ? 1 : 0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSession((current) => current + 1);
  }
  if (!project || session === 0) return null;
  return <SiteAccessSession key={session} project={project} {...props} />;
}

interface SessionProps extends Omit<SiteAccessDialogProps, "project"> {
  project: { id: string; name: string };
}

function SiteAccessSession({
  open,
  project,
  onClose,
  onChanged,
  returnFocusAfterChange,
}: SessionProps) {
  const toast = useToast();
  const now = useNow();
  const swap = useSwapVariants();
  const formId = useId();
  const [confirming, setConfirming] = useState(false);
  /** Back from the Remove confirm (Cancel, Escape): focus returns to Remove site access. */
  const [backFromRemove, setBackFromRemove] = useState(false);
  const phone = useMediaQuery(PHONE);
  const phoneRef = useRef(phone);
  useEffect(() => {
    phoneRef.current = phone;
  });
  const inputs = useRef<Partial<Record<SiteAccessField, HTMLInputElement | null>>>({});
  /**
   * As the sections appear (after loading, or Try again): focus moves from the window's Close
   * button to the first control, as ClickUpSendForm does; not on phones, where it would raise
   * the keyboard. Lost to the page, it comes here on any screen. Stable, so it runs only on mount.
   */
  const focusSections = useCallback((form: HTMLFormElement | null) => {
    if (!form) return;
    const inDialog = form.closest('[role="dialog"]')?.contains(document.activeElement) ?? false;
    if (!focusLost() && (phoneRef.current || !inDialog)) return;
    form.querySelector<HTMLElement>("input, button")?.focus();
  }, []);
  /** Set as a change goes through, before the dialog's close moves focus (`returnFocus`). */
  const didChange = useRef(false);
  const returnFocus = () => (didChange.current ? (returnFocusAfterChange?.() ?? null) : null);
  const changed = useCallback(
    (change: SiteAccessChanged) => {
      didChange.current = true;
      onChanged?.(change);
      if (change !== "removed") emitSquiggy({ type: "site-access-saved" });
    },
    [onChanged],
  );
  const ctrl = useSiteAccessDialog({ projectId: project.id, toast, onClose, onChanged: changed });
  const { load, phase } = ctrl;
  const entries = load.status === "ready" ? load.entries : [];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const invalid = await ctrl.save();
    if (invalid) inputs.current[invalid]?.focus();
  };

  // The blocked line is read here too: it replaces the skeleton while focus sits on Close, and a
  // line added with its region isn't announced.
  const spoken =
    load.status === "loading"
      ? COPY.loading
      : load.status === "blocked"
        ? load.message
        : phase === "saving"
          ? COPY.saving
          : phase === "checking"
            ? COPY.checking
            : "";

  return (
    <>
      <Dialog
        open={open && !confirming}
        onClose={onClose}
        title={COPY.title(project.name)}
        description={load.status === "blocked" ? undefined : COPY.description}
        testId="site-access-dialog"
        dismissible={phase === null}
        fitKeyboard
        sheet
        size="md"
        returnFocus={returnFocus}
        footer={footerOf({
          ctrl,
          formId,
          onClose,
          onRemove: () => setConfirming(true),
          focusRemove: backFromRemove,
        })}
      >
        {/* Always present, so each change is announced (a region added with its words isn't). */}
        <p role="status" className="sr-only">
          {spoken}
        </p>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={load.status}
            variants={swap}
            initial="hidden"
            animate="visible"
            exit="exit"
            data-state={load.status}
          >
            {load.status === "loading" ? <SectionsSkeleton /> : null}
            {load.status === "error" ? <LoadError onRetry={ctrl.retry} /> : null}
            {load.status === "blocked" ? (
              <p className="text-body text-pretty text-muted" data-testid="site-access-blocked">
                {load.message}
              </p>
            ) : null}
            {load.status === "ready" ? (
              <form
                ref={focusSections}
                id={formId}
                onSubmit={(event) => void submit(event)}
                noValidate
                aria-busy={phase !== null || undefined}
                className="flex flex-col gap-4"
              >
                <FormAlert message={ctrl.formError} testId="site-access-form-error" />
                {SITE_ACCESS_KINDS.map((kind) => (
                  <SiteAccessSection
                    key={kind}
                    kind={kind}
                    mode={ctrl.modes[kind]}
                    entry={entryOf(entries, kind)}
                    values={ctrl.values}
                    errors={ctrl.errors}
                    busy={phase !== null}
                    now={now}
                    inputRef={(field) => (element) => {
                      inputs.current[field] = element;
                    }}
                    onChange={ctrl.setValue}
                    onBlur={ctrl.blur}
                    onReplace={() => ctrl.replace(kind)}
                    onKeepSaved={() => ctrl.keepSaved(kind)}
                    onClear={() => ctrl.clear(kind)}
                    onUndo={() => ctrl.undo(kind)}
                  />
                ))}
              </form>
            ) : null}
          </motion.div>
        </AnimatePresence>
      </Dialog>
      <RemoveSiteAccessDialog
        open={open && confirming}
        pending={ctrl.removing}
        onConfirm={() => void ctrl.remove()}
        onClose={() => {
          setConfirming(false);
          setBackFromRemove(true);
        }}
        returnFocus={returnFocus}
      />
    </>
  );
}

function entryOf(entries: readonly SiteAccessEntry[], kind: SiteAccessEntry["kind"]) {
  return entries.find((entry) => entry.kind === kind);
}

interface FooterProps {
  ctrl: SiteAccessController;
  formId: string;
  onClose: () => void;
  onRemove: () => void;
  /** Back from the Remove confirm: Remove site access takes focus as the dialog reopens. */
  focusRemove: boolean;
}

/**
 * The dialog's actions (W16e): with the sections, Remove site access when
 * anything's saved, Cancel and Save; without them (no key, live websites
 * off), Close. On phones Remove takes a row of its own above Cancel and Save,
 * so the sticky footer stays two rows tall (not three) beside the keyboard,
 * Save nearest the thumb; the order on screen is the Tab order.
 */
function footerOf({ ctrl, formId, onClose, onRemove, focusRemove }: FooterProps): ReactNode {
  const { load, phase } = ctrl;
  if (load.status === "blocked") {
    return (
      <div className="flex justify-end">
        {/* Swapped in after Try again took focus with it: Close takes it back (focusIfLost). */}
        <Button
          ref={focusIfLost}
          size="sm"
          onClick={onClose}
          className="max-sm:flex-1"
          data-autofocus
        >
          {COPY.close}
        </Button>
      </div>
    );
  }
  if (load.status !== "ready") return undefined;
  const busy = phase !== null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
      {load.entries.length > 0 ? (
        <Button
          variant="danger-ghost"
          size="sm"
          onClick={busy ? undefined : onRemove}
          aria-disabled={busy || undefined}
          className="max-sm:w-full sm:mr-auto"
          data-autofocus={focusRemove || undefined}
          data-testid="site-access-remove"
        >
          <Icon name="trash" className="size-4" />
          {COPY.remove}
        </Button>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        onClick={busy ? undefined : onClose}
        aria-disabled={busy || undefined}
        className="max-sm:flex-1"
      >
        {COPY.cancel}
      </Button>
      <Button
        type="submit"
        form={formId}
        size="sm"
        busy={busy}
        // Nothing saved and nothing typed: unavailable, and the dialog stays (Cancel leaves).
        aria-disabled={ctrl.nothingToSave || undefined}
        className="max-sm:flex-1"
        data-testid="site-access-save"
      >
        {phase === "checking" ? COPY.checking : phase === "saving" ? COPY.saving : COPY.save}
      </Button>
    </div>
  );
}

/** The three sections' stand-ins while what's saved loads; the live line says it's loading. */
function SectionsSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-4" data-testid="site-access-loading">
      {SITE_ACCESS_KINDS.map((kind) => (
        <div key={kind} className="flex flex-col gap-3 rounded-card bg-tile p-4 sm:p-5">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-11 w-full rounded-field" />
        </div>
      ))}
    </div>
  );
}

/** What's saved didn't load: say so, with Try again, which takes focus if focus was lost. */
function LoadError({ onRetry }: { onRetry: () => void }) {
  const retry = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) retry.current?.focus();
  }, []);
  return (
    <div
      className="flex flex-col items-center gap-3 py-2 text-center"
      data-testid="site-access-load-error"
    >
      <p role="alert" className="max-w-sm text-body text-pretty text-muted">
        {COPY.loadFailed}
      </p>
      <Button ref={retry} variant="secondary" onClick={onRetry} className="max-sm:w-full">
        <Icon name="refresh" className="size-4" />
        {COPY.retry}
      </Button>
    </div>
  );
}
