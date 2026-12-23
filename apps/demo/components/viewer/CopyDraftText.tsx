"use client";

import { useLayoutEffect, type RefObject } from "react";
import { Button } from "../ui/Button";
import { useToast } from "../ui/ToastProvider";
import { LIVE_COMMENT_COPY } from "./live-comment-copy";

interface CopyDraftTextProps {
  text: string;
  /** The composer's note saying why (W54), read with the button. */
  describedBy?: string;
  /** The button, so the composer can move focus here (Enter in the kept draft). */
  ref: RefObject<HTMLButtonElement | null>;
}

/**
 * Copies a draft's words that can't be sent (W54), and says how it went. The
 * write starts inside the tap, before anything is awaited: Safari refuses the
 * clipboard once the tap's activation is spent. It takes Post's place when the
 * send is refused: focus that was on Post, and so dropped to the page, comes here.
 */
export function CopyDraftText({ text, describedBy, ref }: CopyDraftTextProps) {
  const toast = useToast();
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, [ref]);
  const copy = () => {
    let writing: Promise<void>;
    try {
      writing = navigator.clipboard.writeText(text);
    } catch {
      // No clipboard at all (an insecure context): the same as a refusal.
      writing = Promise.reject(new Error("no clipboard"));
    }
    writing.then(
      () => toast({ message: LIVE_COMMENT_COPY.copied }),
      () => toast({ tone: "error", message: LIVE_COMMENT_COPY.copyFailed }),
    );
  };
  return (
    <Button
      ref={ref}
      size="sm"
      className="whitespace-nowrap"
      aria-describedby={describedBy}
      onClick={copy}
      data-testid="copy-draft-text"
    >
      {LIVE_COMMENT_COPY.copyText}
    </Button>
  );
}
