"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState, type FormEvent } from "react";
import { unsubscribeByToken } from "@/lib/account/notifications-client";
import { useSwapVariants } from "@/lib/motion";
import type { UnsubscribeKind } from "@/lib/notify/choices";
import { ACCOUNT_NOTIFICATIONS_HREF } from "@/lib/routes";
import { AuthPanel } from "../auth/AuthPanel";
import { FormAlert } from "../auth/FormAlert";
import { TextLink } from "../auth/TextLink";
import { Button } from "../ui/Button";
import { ButtonLink } from "../ui/ButtonLink";
import { UNSUBSCRIBE_COPY as COPY } from "./unsubscribe-copy";

/** What the page knew when it loaded; `emails`, which emails the link stops. */
export type UnsubscribeStart =
  /** A working link: the workspace whose emails it stops. */
  | { kind: "ask"; workspaceName: string; emails: UnsubscribeKind }
  | { kind: "invalid" }
  /** Reading the link failed: the button can still try. */
  | { kind: "unavailable"; emails: UnsubscribeKind };

interface UnsubscribeConfirmProps {
  token: string;
  start: UnsubscribeStart;
}

type Shown =
  | {
      kind: "ask";
      workspaceName: string | null;
      emails: UnsubscribeKind;
      initialError: string | null;
    }
  | { kind: "done"; workspaceName: string; emails: UnsubscribeKind }
  | { kind: "invalid" };

function initial(start: UnsubscribeStart): Shown {
  if (start.kind === "invalid") return { kind: "invalid" };
  return start.kind === "ask"
    ? { kind: "ask", workspaceName: start.workspaceName, emails: start.emails, initialError: null }
    : { kind: "ask", workspaceName: null, emails: start.emails, initialError: COPY.failed };
}

interface AskPanelProps {
  token: string;
  /** Null when the page couldn't read the link: the line that names it is left out. */
  workspaceName: string | null;
  emails: UnsubscribeKind;
  initialError: string | null;
  onDone: (workspaceName: string, emails: UnsubscribeKind) => void;
  onInvalid: () => void;
}

/** The question and its one button; a failed try shows its error, and the button tries again. */
function AskPanel({
  token,
  workspaceName,
  emails,
  initialError,
  onDone,
  onInvalid,
}: AskPanelProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(initialError);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const outcome = await unsubscribeByToken(token);
    setPending(false);
    if (outcome.kind === "done") onDone(outcome.workspaceName, outcome.emails);
    else if (outcome.kind === "invalid") onInvalid();
    else setError(COPY.failed);
  };
  return (
    <AuthPanel
      title={COPY.ask.title[emails]}
      description={workspaceName === null ? null : COPY.ask.line[emails](workspaceName)}
      mood={pending ? "thinking" : error ? "surprised" : "idle"}
    >
      {/* A press before hydration reloads this page with its token, changing nothing. */}
      <form
        onSubmit={(event) => void submit(event)}
        aria-busy={pending}
        className="flex flex-col gap-5"
        data-testid="unsubscribe-form"
      >
        <input type="hidden" name="t" value={token} />
        <FormAlert message={error} testId="unsubscribe-error" />
        <Button type="submit" aria-disabled={pending || undefined} data-testid="unsubscribe">
          {pending ? COPY.ask.pending : COPY.ask.button}
        </Button>
      </form>
    </AuthPanel>
  );
}

/**
 * The page an email's Unsubscribe link opens. Opening it changes nothing
 * (mail scanners open links too); its button turns the emails off, only the
 * kind its link names (client activity, or mentions and assignments). Then
 * it says so and leads to the email settings. It never shows an address.
 */
export function UnsubscribeConfirm({ token, start }: UnsubscribeConfirmProps) {
  const variants = useSwapVariants();
  const [shown, setShown] = useState<Shown>(() => initial(start));
  const [afterSubmit, setAfterSubmit] = useState(false);
  const swapTo = (next: Shown) => {
    setAfterSubmit(true);
    setShown(next);
  };

  return (
    // overflow-x-clip: the swap slides the whole full-width page 12 px sideways, which would
    // otherwise widen the document for a moment and let a phone pan or show a scrollbar.
    <div className="overflow-x-clip">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={shown.kind}
          variants={variants}
          initial="hidden"
          animate="visible"
          exit="exit"
          data-testid="unsubscribe-page"
          data-state={shown.kind}
        >
          {shown.kind === "ask" ? (
            <AskPanel
              token={token}
              workspaceName={shown.workspaceName}
              emails={shown.emails}
              initialError={shown.initialError}
              onDone={(workspaceName, emails) => swapTo({ kind: "done", workspaceName, emails })}
              onInvalid={() => swapTo({ kind: "invalid" })}
            />
          ) : shown.kind === "done" ? (
            <AuthPanel
              title={COPY.done.title}
              description={COPY.done.line[shown.emails](shown.workspaceName)}
              mood="happy"
              focusTitle
            >
              <ButtonLink href={ACCOUNT_NOTIFICATIONS_HREF} testId="unsubscribe-settings">
                {COPY.done.settings}
              </ButtonLink>
            </AuthPanel>
          ) : (
            <AuthPanel
              title={COPY.invalid.title}
              description={COPY.invalid.line}
              mood="thinking"
              focusTitle={afterSubmit}
              footer={
                <TextLink href={ACCOUNT_NOTIFICATIONS_HREF}>{COPY.invalid.settings}</TextLink>
              }
            />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
