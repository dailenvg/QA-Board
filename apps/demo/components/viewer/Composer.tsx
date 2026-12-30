"use client";

import { AnimatePresence, motion, useIsPresent } from "motion/react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { TOUCH_ONLY_QUERY } from "@/lib/app-layout";
import { fadeOnly, usePopVariants } from "@/lib/motion";
import { SHARE_LIMITS } from "@/lib/share/limits";
import type { CommentPriority } from "@/lib/store/types";
import { useMediaQuery } from "@/lib/use-media-query";
import { Button } from "../ui/Button";
import { FieldError } from "../ui/FieldError";
import { Icon } from "../ui/Icon";
import { FIELD_CLASS } from "../ui/field-styles";
import { Switch } from "../ui/Switch";
import type { MentionPick } from "./mention-picks";
import { MentionPicker } from "./MentionPicker";
import { ComposerSendNote } from "./ComposerSendNote";
import { CopyDraftText } from "./CopyDraftText";
import { clipsOf, composerOffset, visibleBounds, type ComposerOffset } from "./popover-side";
import { PriorityField } from "./PriorityField";
import { composerKey } from "./send-key";
import type { Draft, PinPoint } from "./types";
import { useMentionPeople } from "./use-mention-people";
import { useMentionQuery } from "./use-mention-query";
import { usePanelDock } from "./use-panel-dock";

interface ComposerProps {
  draft: Draft;
  /** Where its pin is now, when that isn't where it was placed: a live draft follows its element. */
  at?: PinPoint;
  /**
   * Its pin isn't on the stage, as for a draft kept to copy (W54): after a live send was refused
   * (a member's note says live websites are off, a guest's gives no reason), or after a restore
   * with no live site to go back to or a place that didn't parse. It stands in the corner, the
   * docked composer's place on phones, with no pin to point at.
   */
  floating?: boolean;
  authorName: string | null;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onChange: (body: string) => void;
  /** The name as it's typed, so it stays with the draft. */
  onAuthorChange: (author: string) => void;
  /** The priority as it's picked (missing for none), so it stays with the draft. */
  onPriorityChange: (priority: CommentPriority | undefined) => void;
  /**
   * The team's composer only: the "Team only" switch (057), so it stays with the draft. A
   * guest's has none.
   */
  onTeamOnlyChange?: (teamOnly: boolean) => void;
  /** Each person picked from the mention picker (the team's), so the picks stay with the draft. */
  onMentionPicksChange?: (picks: MentionPick[]) => void;
  onSubmit: (body: string, author: string) => void;
  onCancel: () => void;
  /** Docked to the bottom (phones): its box once open, so a live draft's element is kept above. */
  onDock?: (box: DOMRect) => void;
}

const NAME_MISSING = "Add your name so others know who commented.";

/**
 * The cap of the composer docked to the bottom (12px in from the top and bottom, or clear of the
 * screen's edges), which the keyboard can only lower. With a name field and Priority it can outgrow a short phone
 * screen once the keyboard is up; it then scrolls, so Priority and Post stay reachable.
 */
const DOCKED_MAX = "var(--dock-max)";

/**
 * Docked to a side, the fields scroll above Cancel and Post, which stay at the panel's bottom.
 * Beside them, not under them: where the panel's rounded edge crosses a pixel, a line of what
 * passes under would show. The fields keep room for the comment's; in a panel without it (very
 * large text with the keyboard open), the panel scrolls too, to Cancel and Post.
 */
const SIDE_LAYOUT = {
  form: "h-full",
  fields: "-mx-4 -mt-4 flex min-h-23 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-4 pb-3",
  actions: "-mx-4 -mb-4 shrink-0 border-t border-line px-4 py-2",
} as const;

/** Everywhere else, it's one column that scrolls as a whole, if at all. */
const LAYOUT = { form: "gap-3", fields: "contents", actions: "" } as const;

/**
 * A send still busy after this long says it's taking longer than usual: about when waiting
 * stops holding attention. A UI threshold only; the send's own retries and timeouts are `sendDraft`'s.
 */
const SLOW_SEND_MS = 10_000;
const SLOW_SEND = "Taking longer than usual. Keep this page open until your comment is posted.";

/** Send's label: what it's doing while busy (a screenshot that needed another try says so). */
function sendLabel({ sending, error }: Draft): string {
  if (sending === "screenshot") return "Adding screenshot…";
  if (sending) return "Posting…";
  return error ? "Retry" : "Post";
}

/** A first guess from the pin's position, refined once the composer can be measured. */
function placement({ x, y }: PinPoint): string {
  const horizontal = x > 60 ? "calc(-100% - 0.5rem)" : "2.75rem";
  const vertical = y > 55 ? "calc(-100% + 0.5rem)" : "-2.25rem";
  return `${horizontal} ${vertical}`;
}

/**
 * Where the composer goes beside its pin inside what the stage shows (`composerOffset`). Its
 * height is its form's and padding, so a mention list hanging past it, or its own cap, never
 * changes the answer.
 */
function measure(node: HTMLElement, form: HTMLElement, { x, y }: PinPoint): ComposerOffset | null {
  const layer = node.offsetParent?.getBoundingClientRect();
  if (!layer || layer.width === 0) return null;
  const bounds = visibleBounds(clipsOf(node), {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  const anchor = {
    x: layer.left + (layer.width * x) / 100,
    y: layer.top + (layer.height * y) / 100,
  };
  const style = window.getComputedStyle(node);
  const height = form.offsetHeight + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  return composerOffset(bounds, anchor, { width: node.offsetWidth, height });
}

function sameOffset(a: ComposerOffset, b: ComposerOffset): boolean {
  return a.x === b.x && a.y === b.y && a.room === b.room && a.capped === b.capped;
}

/**
 * Keeps the composer beside its pin and inside the stage, its Post in view: before paint, and
 * again (once a frame at most) as the stage scrolls, the window resizes, the form grows (an
 * error, the name field) or the pin moves (a live draft follows its element). Null while docked
 * or floating, or until measured.
 */
function useComposerOffset(
  nodeRef: RefObject<HTMLElement | null>,
  formRef: RefObject<HTMLElement | null>,
  anchored: boolean,
  { x, y }: PinPoint,
): ComposerOffset | null {
  const [offset, setOffset] = useState<ComposerOffset | null>(null);
  useLayoutEffect(() => {
    const node = nodeRef.current;
    const form = formRef.current;
    if (!anchored || !node || !form) return;
    const update = () => {
      const measured = measure(node, form, { x, y });
      if (measured) {
        setOffset((current) => (current && sameOffset(current, measured) ? current : measured));
      }
    };
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    update();
    const stage = node.closest("main");
    stage?.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const growth = new ResizeObserver(schedule);
    growth.observe(form);
    // A pinch can zoom the surface with nothing to scroll, which moves the pin too.
    if (node.offsetParent) growth.observe(node.offsetParent);
    return () => {
      cancelAnimationFrame(frame);
      stage?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      growth.disconnect();
    };
  }, [nodeRef, formRef, anchored, x, y]);
  return anchored ? offset : null;
}

/**
 * New-comment popover anchored to the draft pin (docked to the bottom on small
 * screens, or to the side away from the pin on a phone held sideways: `usePanelDock`).
 * Enter posts, Shift+Enter adds a line, Escape cancels. In the team's
 * viewer, "@" suggests people to mention (`MentionPicker`); while it's open,
 * Enter and Escape are the picker's.
 */
export function Composer({
  draft,
  at = draft,
  floating = false,
  authorName,
  textareaRef,
  onChange,
  onAuthorChange,
  onPriorityChange,
  onTeamOnlyChange,
  onMentionPicksChange,
  onSubmit,
  onCancel,
  onDock,
}: ComposerProps) {
  const variants = usePopVariants();
  const present = useIsPresent();
  const dockRef = useRef<HTMLDivElement>(null);
  const { dock, dockClass, dockOrigin } = usePanelDock(dockRef, floating ? null : at, DOCKED_MAX);
  const docked = dock !== null;
  /** Docked to a side, it's too short to show whole: Cancel and Post stay at its bottom. */
  const sideDocked = docked && dock !== "bottom";
  const layout = sideDocked ? SIDE_LAYOUT : LAYOUT;
  const formRef = useRef<HTMLFormElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (dock !== "bottom" || !onDock) return;
    // After its first frame, once it's laid out where it docks.
    const frame = requestAnimationFrame(() => {
      if (dockRef.current) onDock(dockRef.current.getBoundingClientRect());
    });
    return () => cancelAnimationFrame(frame);
  }, [dock, onDock]);
  // Beside its pin, it's kept on the stage: the live site's stage never scrolls to reveal it.
  const offset = useComposerOffset(dockRef, formRef, !docked && !floating, at);
  const capped = offset?.capped === true;
  // A composer that scrolls would clip the mention list: it opens fixed, above the composer.
  const scrolls = docked || floating || capped;
  // A composer fading out can outlive the next one's mount: it only clears the ref if it still holds its own.
  const attachTextarea = useCallback(
    (node: HTMLTextAreaElement | null) => {
      textareaRef.current = node;
      return () => {
        if (textareaRef.current === node) textareaRef.current = null;
      };
    },
    [textareaRef],
  );
  const [author, setAuthor] = useState(draft.author ?? authorName ?? "");
  const [editingName, setEditingName] = useState(!authorName);
  const [error, setError] = useState<{ field: "name" | "body"; message: string } | null>(null);
  const titleId = useId();
  const nameId = useId();
  const nameErrorId = useId();
  const bodyId = useId();
  const errorId = useId();
  const sendErrorId = useId();
  const cancelHintId = useId();
  const keysId = useId();
  const teamOnlyId = useId();
  const teamOnlyLabelId = useId();
  const teamOnly = draft.teamOnly === true;
  const sending = draft.sending !== false;
  const anchorRef = useRef<HTMLDivElement>(null);
  const mention = useMentionQuery({
    value: draft.body,
    onChange,
    people: useMentionPeople(),
    fieldRef: textareaRef,
    initialPicks: draft.mentionPicks,
    onPicksChange: onMentionPicksChange,
    readOnly: sending,
  });
  const nameError = error?.field === "name" ? error.message : null;
  const bodyError = error?.field === "body" ? error.message : null;
  // With Post always in reach, what stopped it can be scrolled out of sight: bring that back.
  useEffect(() => {
    if (!sideDocked) return;
    const problem = error
      ? error.field === "name"
        ? nameErrorId
        : errorId
      : draft.error || draft.liveOff
        ? sendErrorId
        : null;
    if (problem) document.getElementById(problem)?.scrollIntoView({ block: "nearest" });
  }, [sideDocked, error, draft.error, draft.liveOff, nameErrorId, errorId, sendErrorId]);
  /**
   * A kept draft can't be posted (W54): Enter moves to Copy text, so no hint. Nor for an on-screen
   * keyboard, on phones and tablets.
   */
  const touchOnly = useMediaQuery(TOUCH_ONLY_QUERY);
  const showsKeys = !draft.liveOff && !docked && !touchOnly;
  // The field's description: a kept draft's note (W54), as focus lands here; else the keys
  // line, wherever it's shown.
  const describedBy = draft.liveOff
    ? `${errorId} ${sendErrorId}`
    : showsKeys
      ? `${errorId} ${keysId}`
      : errorId;

  // A long send (a slow or stalled network can take minutes before Retry) says it's still going.
  const [slow, setSlow] = useState(false);
  if (slow && !sending) setSlow(false);
  useEffect(() => {
    if (!sending) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_SEND_MS);
    return () => window.clearTimeout(timer);
  }, [sending]);
  /**
   * What screen readers hear: the send starting, a screenshot retry, and then that it's slow,
   * said once instead of at every step after. Focus often stays in the comment field (Enter posts), where
   * Send's label changes aren't read.
   */
  const status = !sending ? "" : slow ? SLOW_SEND : sendLabel(draft);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (draft.sending) return;
    // A kept draft can't be posted (W54): Enter takes focus to what it offers instead.
    if (draft.liveOff) {
      copyRef.current?.focus();
      return;
    }
    if (!author.trim()) {
      setEditingName(true);
      setError({ field: "name", message: NAME_MISSING });
      return;
    }
    if (!draft.body.trim()) {
      setError({ field: "body", message: "Write a comment first." });
      return;
    }
    onSubmit(draft.body, author);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const action = composerKey({
      key: event.key,
      shiftKey: event.shiftKey,
      isComposing: event.nativeEvent.isComposing,
      keyCode: event.keyCode,
      inField:
        event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement,
    });
    if (!action) return;
    event.preventDefault();
    if (action === "post") {
      submit();
      return;
    }
    event.stopPropagation();
    if (!draft.sending) onCancel();
  };

  return (
    <motion.div
      ref={dockRef}
      role="dialog"
      aria-labelledby={titleId}
      data-testid="composer"
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      onClick={(event) => event.stopPropagation()}
      style={
        docked || floating
          ? { transformOrigin: dockOrigin }
          : {
              left: `${at.x}%`,
              top: `${at.y}%`,
              translate: offset ? `${offset.x}px ${offset.y}px` : placement(at),
              maxHeight: capped ? offset?.room : undefined,
              // It pops from the side its pin is on.
              transformOrigin: offset ? `${offset.x < 0 ? "right" : "left"} top` : undefined,
            }
      }
      className={`z-40 rounded-card bg-panel ${present ? "pointer-events-auto" : "pointer-events-none"} p-4 shadow-pop ring-1 ring-line ${
        docked
          ? `${dockClass} max-h-(--dock-max)`
          : floating
            ? "fixed right-safe-4 bottom-safe-4 max-h-[calc(100dvh-max(1rem,var(--safe-top))-max(1rem,var(--safe-bottom)))] w-76 overflow-y-auto overscroll-contain"
            : `absolute w-76 ${capped ? "overflow-y-auto overscroll-contain" : ""}`
      }`}
    >
      <form
        ref={formRef}
        onSubmit={submit}
        noValidate
        className={`flex flex-col ${layout.form}`}
        onKeyDown={onKeyDown}
      >
        <div data-testid="composer-fields" className={layout.fields}>
          <h2 id={titleId} className="text-body font-bold">
            {onTeamOnlyChange && teamOnly ? "New team-only comment" : "New comment"}
          </h2>
          {editingName ? (
            <div>
              <label htmlFor={nameId} className="mb-1 block text-meta font-semibold">
                Your name
              </label>
              <input
                id={nameId}
                value={author}
                maxLength={80}
                required
                autoComplete="name"
                // Whenever it appears: on a first visit, after Change (whose button it
                // replaces, so focus would drop to the page), and when a post finds no name.
                autoFocus
                // The post already carries the name: a change typed now would be lost.
                readOnly={sending}
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameErrorId}
                onChange={(event) => {
                  setAuthor(event.target.value);
                  onAuthorChange(event.target.value);
                  setError((current) => (current?.field === "name" ? null : current));
                }}
                onBlur={() => {
                  if (!author.trim()) setError({ field: "name", message: NAME_MISSING });
                }}
                className={FIELD_CLASS}
              />
              <FieldError id={nameErrorId} message={nameError} />
            </div>
          ) : (
            <p className="text-meta text-muted">
              Posting as <span className="font-semibold text-ink">{author}</span>
              <button
                type="button"
                onClick={() => setEditingName(true)}
                className="ml-1 inline-flex min-h-11 items-center rounded-kbd px-1 font-semibold text-brand-text hover:underline active:opacity-70"
              >
                Change
              </button>
            </p>
          )}
          <div>
            <label htmlFor={bodyId} className="mb-1 block text-meta font-semibold">
              Comment
            </label>
            <div ref={anchorRef} className="relative">
              <textarea
                id={bodyId}
                ref={attachTextarea}
                value={draft.body}
                rows={3}
                maxLength={SHARE_LIMITS.body}
                required
                autoFocus={Boolean(authorName)}
                // The post already carries the text: words typed while it's sent would be lost.
                readOnly={sending}
                placeholder="What should change here?"
                aria-invalid={bodyError ? true : undefined}
                aria-describedby={describedBy}
                {...mention.fieldProps}
                onChange={(event) => {
                  onChange(event.target.value);
                  mention.noteCaret(event.currentTarget);
                  setError((current) => (current?.field === "body" ? null : current));
                }}
                onKeyDown={mention.onKeyDown}
                className={`${FIELD_CLASS} resize-none py-2`}
              />
              {mention.enabled ? (
                <MentionPicker
                  picker={mention.picker}
                  anchorRef={anchorRef}
                  dockRef={scrolls ? dockRef : undefined}
                />
              ) : null}
            </div>
            <FieldError id={errorId} message={bodyError} />
            {showsKeys ? (
              <p id={keysId} className="mt-2 text-label text-muted">
                Enter to post · Shift+Enter for a new line
              </p>
            ) : null}
          </div>
          <PriorityField
            value={draft.priority}
            // The post already carries the priority: one picked while it's sent would be lost.
            onChange={(priority) => {
              if (!sending) onPriorityChange(priority);
            }}
          />
          {onTeamOnlyChange ? (
            // No negative margin: the Switch's track fills its 44px target, edge to edge.
            <div className="flex min-h-11 items-center justify-between gap-3">
              <label
                id={teamOnlyLabelId}
                htmlFor={teamOnlyId}
                className="flex min-h-11 flex-1 cursor-pointer items-center gap-2 text-meta font-semibold"
              >
                <Icon name="lock" className="size-4 shrink-0" />
                Team only
              </label>
              <Switch
                id={teamOnlyId}
                checked={teamOnly}
                onChange={() => onTeamOnlyChange(!teamOnly)}
                labelledBy={teamOnlyLabelId}
                // The post already carries the choice: one changed while it's sent would be lost.
                inactive={sending}
                testId="composer-team-only"
              />
            </div>
          ) : null}
          {/* Always present, so each change is announced (a region added with its words isn't). */}
          <p role="status" className="sr-only" data-testid="composer-status">
            {status}
          </p>
          {mention.enabled ? (
            <p role="status" className="sr-only" data-testid="mention-status">
              {mention.status}
            </p>
          ) : null}
          {/* Hidden from screen readers: the status above has said it. */}
          <AnimatePresence initial={false}>
            {slow ? (
              <motion.p
                key="slow"
                aria-hidden="true"
                data-testid="composer-slow"
                variants={fadeOnly}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="flex items-start gap-2 text-meta text-muted"
              >
                <Icon name="clock" className="mt-0.5 size-4 shrink-0" />
                {SLOW_SEND}
              </motion.p>
            ) : null}
          </AnimatePresence>
          <AnimatePresence initial={false} mode="wait">
            {draft.liveOff || draft.error ? (
              <ComposerSendNote
                key={draft.liveOff ? "kept" : "error"}
                draft={draft}
                id={sendErrorId}
              />
            ) : null}
          </AnimatePresence>
        </div>
        <div
          data-testid="composer-actions"
          className={`flex items-center justify-end gap-2 ${layout.actions}`}
        >
          {/*
           * Wraps rather than squeezing Send into a two-line pill if a busy label such as
           * "Adding screenshot…" and Cancel don't fit on one row (the 304px popover, or the docked
           * composer on a narrow phone).
           */}
          <div className="flex flex-wrap justify-end gap-2">
            {/*
             * While posting, Cancel waits: a cancelled draft must never still arrive.
             * If the post fails, Cancel discards it as usual.
             */}
            <Button
              variant="ghost"
              size="sm"
              aria-disabled={sending || undefined}
              aria-describedby={sending ? cancelHintId : undefined}
              onClick={sending ? undefined : onCancel}
            >
              Cancel
            </Button>
            {sending ? (
              <span id={cancelHintId} className="sr-only">
                Wait for the comment to finish posting.
              </span>
            ) : null}
            {/* A draft that can't be sent as it is offers its text instead (W54). */}
            {draft.liveOff ? (
              <CopyDraftText ref={copyRef} text={draft.body} describedBy={sendErrorId} />
            ) : (
              // aria-disabled, not disabled: focus stays put, so Retry is right here on failure.
              <Button
                type="submit"
                size="sm"
                className="whitespace-nowrap"
                aria-disabled={sending || undefined}
                aria-busy={sending || undefined}
                aria-describedby={draft.error ? sendErrorId : undefined}
              >
                {sendLabel(draft)}
              </Button>
            )}
          </div>
        </div>
      </form>
    </motion.div>
  );
}
