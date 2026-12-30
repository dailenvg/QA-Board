"use client";

import { useState } from "react";
import type { Project } from "@/lib/store/types";
import { useWorkspaceIdentity } from "@/lib/workspace-client/workspace-identity";
import { ClickUpLogo } from "../account/ClickUpLogo";
import { Button } from "../ui/Button";
import { ClickUpDialog } from "./ClickUpDialog";
import { CLICKUP_SEND_COPY } from "./clickup-send-copy";
import { useTopBarItem } from "./top-bar-items";
import { useClickUpSend } from "./use-clickup-send";

const COPY = CLICKUP_SEND_COPY;

/**
 * The viewer's ClickUp button (beside Share, as it looks: icon only on
 * phones, named for screen readers) and its Send to ClickUp window, which
 * stays open after a send to say what's left: pasting the link in ClickUp. On
 * a phone held sideways, an item of the bar's "..." menu opens it.
 */
export function ClickUpControl({ project, sender }: { project: Project; sender: string }) {
  const workspaceId = useWorkspaceIdentity()?.id ?? null;
  const [open, setOpen] = useState(false);
  const send = useClickUpSend({ workspaceId, projectId: project.id });

  const start = () => {
    setOpen(true);
    send.start();
  };
  useTopBarItem("clickup", {
    label: COPY.buttonLabel,
    icon: "send",
    onSelect: start,
    testId: "top-bar-clickup",
  });

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        onClick={start}
        className="max-sm:size-11 max-sm:px-0 sideways-phone:hidden"
        aria-label={COPY.buttonLabel}
        title={COPY.buttonLabel}
        aria-haspopup="dialog"
        data-testid="clickup-button"
      >
        <ClickUpLogo className="size-5" />
        <span className="max-sm:sr-only">{COPY.button}</span>
      </Button>
      <ClickUpDialog
        open={open}
        onClose={() => setOpen(false)}
        project={{ id: project.id, name: project.name }}
        sender={sender}
        send={send}
      />
    </>
  );
}
