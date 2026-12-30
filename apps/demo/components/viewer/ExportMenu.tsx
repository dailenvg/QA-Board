"use client";

import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { useBlobSource, type BlobSource } from "@/lib/blob-store/blob-source";
import { exportProject, type ExportFormat } from "@/lib/export/export-project";
import type { ExportAudience, ExportMarker } from "@/lib/export/types";
import type { Project, SquintData } from "@/lib/store/types";
import { useWorkspaceAccess } from "@/lib/workspace-client/use-workspace-access";
import { useWorkspacePeople } from "@/lib/workspace-client/use-workspace-people";
import type { Person } from "@/lib/workspace/types";
import { buttonClass } from "../ui/button-styles";
import { Menu, type MenuHandle } from "../ui/Menu";
import type { MenuItem } from "../ui/menu-item";
import { useToast, type ToastInput } from "../ui/ToastProvider";
import { useCommentPeople } from "./comment-people";
import { useTopBarItem, useTopBarItems } from "./top-bar-items";

interface ExportMenuProps {
  data: SquintData;
  project: Project;
  commentCount: number;
  /**
   * The team's viewer: the menu has a "For your team" group and, while any comment is one
   * clients see, a "For your client" one (U8). A guest's menu stays as it is.
   */
  team?: boolean;
  /** Opens this menu from elsewhere, such as the deletion notice's Export button. */
  handle?: Ref<MenuHandle>;
}

const NO_COMMENTS = "Add a comment first. There's nothing to export yet.";
const BUSY = "Preparing your export…";

interface ExportRun {
  data: SquintData;
  project: Project;
  format: ExportFormat;
  audience: ExportAudience;
  /** The workspace's people, naming a team export's assignees and mentions. */
  people: readonly Person[];
  /** Who a Markdown export marks among those who reacted (W33). */
  marker: ExportMarker;
  blobs: BlobSource;
  toast: (toast: ToastInput) => void;
  setBusy: (busy: boolean) => void;
}

/**
 * One export, reported by toast. A module-level function, so the failure
 * toast's Retry can call it again without a component closure referring to itself.
 */
function runExport(job: ExportRun): void {
  const { data, project, format, audience, people, marker, blobs, toast, setBusy } = job;
  setBusy(true);
  exportProject(data, project, format, blobs, audience, people, marker)
    .then((fileName) => toast({ message: `Downloaded ${fileName}` }))
    .catch(() =>
      toast({
        tone: "error",
        message: "The export didn't work.",
        action: { label: "Retry", onAction: () => runExport(job) },
      }),
    )
    .finally(() => setBusy(false));
}

const TEAM_GROUP = "For your team";
const CLIENT_GROUP = "For your client";

/**
 * The menu's items: a ZIP with screenshots, or bare Markdown or JSON, as one list for a guest;
 * in the team's viewer, those "For your team", then a ZIP and Markdown "For your client"
 * (D14), left out while every comment is team only.
 */
function exportItems(
  run: (format: ExportFormat, audience: ExportAudience) => void,
  team: boolean,
  forClient: boolean,
): MenuItem[] {
  const group = team ? TEAM_GROUP : undefined;
  const teamItems: MenuItem[] = [
    {
      label: "ZIP (Markdown + JSON + screenshots)",
      icon: "fileArchive",
      group,
      onSelect: () => run("zip", "team"),
    },
    { label: "Markdown", icon: "fileText", group, onSelect: () => run("markdown", "team") },
    { label: "JSON", icon: "fileJson", group, onSelect: () => run("json", "team") },
  ];
  if (!team || !forClient) return teamItems;
  return [
    ...teamItems,
    {
      id: "client-zip",
      label: "ZIP (Markdown + JSON + screenshots)",
      icon: "fileArchive",
      group: CLIENT_GROUP,
      testId: "export-client-zip",
      onSelect: () => run("zip", "client"),
    },
    {
      id: "client-markdown",
      label: "Markdown",
      icon: "fileText",
      group: CLIENT_GROUP,
      testId: "export-client-markdown",
      onSelect: () => run("markdown", "client"),
    },
  ];
}

/**
 * Top-bar Export menu: a ZIP with screenshots, or bare Markdown or JSON; the team's has a client's
 * too. On a phone held sideways, the bar's "..." menu opens it.
 */
export function ExportMenu({ data, project, commentCount, team = false, handle }: ExportMenuProps) {
  const toast = useToast();
  const blobs = useBlobSource();
  const people = useWorkspacePeople() ?? [];
  const workspaceName = useWorkspaceAccess()?.name ?? null;
  const { teamCompany } = useCommentPeople();
  const [busy, setBusy] = useState(false);
  const forClient = data.comments.some(
    (comment) => comment.projectId === project.id && !comment.teamOnly,
  );

  // The file reads like the screen it came from: the team's marks clients, a client's file (and
  // a guest's own) marks the team, by the company's name (W33).
  const markerFor = (audience: ExportAudience): ExportMarker =>
    team ? { audience, teamCompany: workspaceName } : { audience: "client", teamCompany };

  const run = (format: ExportFormat, audience: ExportAudience) =>
    runExport({
      data,
      project,
      format,
      audience,
      people,
      marker: markerFor(audience),
      blobs,
      toast,
      setBusy,
    });

  const bar = useTopBarItems();
  const menu = useRef<MenuHandle>(null);
  useImperativeHandle(handle, () => ({
    open: (from) => menu.current?.open(from),
    close: () => menu.current?.close(),
  }));
  const empty = commentCount === 0;
  useTopBarItem("export", {
    label: busy ? "Exporting…" : empty ? "Export (no comments yet)" : "Export",
    icon: "download",
    disabled: empty,
    busy,
    onSelect: () => menu.current?.open(bar?.trigger()),
    testId: "top-bar-export",
  });

  return (
    <>
      <Menu
        // While busy the name says so too, not only the status message.
        label={busy ? "Exporting comments…" : "Export comments"}
        icon="download"
        text={busy ? "Exporting…" : "Export"}
        testId="export-menu"
        handle={menu}
        disabledReason={empty ? NO_COMMENTS : busy ? BUSY : null}
        // Phones: why it's unavailable anchors to the top bar's right edge, not the trigger, so it
        // can't run off the left side of a 375px screen (the menu itself is a sheet).
        className="max-sm:static sideways-phone:hidden"
        triggerClassName={`${buttonClass("secondary", "sm")} max-sm:size-11 max-sm:px-0`}
        items={exportItems(run, team, forClient)}
      />
      {/* The trigger's name also changes while busy; this status tells screen readers work started. */}
      <span role="status" className="sr-only">
        {busy ? BUSY : ""}
      </span>
    </>
  );
}
