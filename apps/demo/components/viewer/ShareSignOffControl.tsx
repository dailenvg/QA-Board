"use client";

import { useId } from "react";
import type { ProjectShare } from "@/lib/store/types";
import { useNow } from "@/lib/use-now";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { ShareSettingRow } from "./ShareSettingRow";
import { SignOffHistory } from "./SignOffHistory";
import { NOT_FINISHED, quoted, signOffSummary } from "./sign-off-copy";

interface ShareSignOffControlProps {
  projectId: string;
  share: ProjectShare;
  /** The row's last result (a Reopen), said for a moment; empty otherwise. */
  status: string;
  onReopen: () => void;
  /** The link is on its way out (revoking): nothing can change. */
  disabled: boolean;
}

/**
 * The Share window's first setting while a client has finished the review,
 * or there's any history (U9): who finished, when, the counts and their
 * note, with Reopen beside it; then "Earlier sign-offs". Reopen's result is
 * said in the row's always-present status, not a toast: the window hides the
 * toasts.
 */
export function ShareSignOffControl({
  projectId,
  share,
  status,
  onReopen,
  disabled,
}: ShareSignOffControlProps) {
  const titleId = useId();
  const summaryId = useId();
  const now = useNow();
  const { signOff } = share;
  const earlier = (share.signOffCount ?? 0) - (signOff ? 1 : 0);
  return (
    <section aria-labelledby={titleId} className="flex w-full flex-col">
      <ShareSettingRow
        icon="finish"
        titleId={titleId}
        title="Client sign-off"
        summary={
          <span className="wrap-break-word" data-testid="share-sign-off-state">
            {signOff ? signOffSummary(signOff, now) : NOT_FINISHED}
          </span>
        }
        summaryId={summaryId}
        testId="share-sign-off-row"
        aside={
          signOff ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={disabled ? undefined : onReopen}
              aria-disabled={disabled || undefined}
              aria-describedby={summaryId}
              data-reopen
              data-return-focus="signoff"
              data-testid="share-sign-off-reopen"
            >
              <Icon name="refresh" className="size-4" />
              Reopen
            </Button>
          ) : undefined
        }
      >
        {signOff?.note ? (
          <p
            className="text-meta whitespace-pre-line text-ink-2 wrap-break-word"
            data-testid="share-sign-off-note"
          >
            {quoted(signOff.note)}
          </p>
        ) : null}
        {earlier > 0 ? <SignOffHistory projectId={projectId} count={earlier} /> : null}
        {/* Always present and empty until a Reopen, so it's heard; under the row, as the review
            window's status is, since its sentences don't fit beside the title on a phone. */}
        <p
          role="status"
          className="text-meta text-muted empty:sr-only"
          data-testid="share-sign-off-status"
        >
          {status}
        </p>
      </ShareSettingRow>
    </section>
  );
}
