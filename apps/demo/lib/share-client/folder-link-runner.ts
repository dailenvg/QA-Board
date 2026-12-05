import type { FolderEntryOutcome } from "../workspace/types";

/**
 * Putting projects on a folder link from the browser (4b-4 §5.3, U28): each project that needs a
 * review link gets one, one at a time, is pushed with its images, and only then is added with
 * that link's share, so guests never see a project whose images haven't landed. Projects already
 * shared are added in one request with the share each was seen with. A failure leaves the rest
 * going; a stop finishes the project on its way and leaves the rest waiting. Pure: the steps
 * come in, so it runs the same against the server or a test's fakes.
 */

/** Why a project couldn't be added, in the words the dialog gives each (§8.7). */
export type AddFailure =
  | "offline"
  | "too-big"
  | "server"
  | "refused"
  | "upload"
  | "not-in-folder"
  | "unlinked"
  | "link-replaced";

/**
 * What's left to do for a project: make its link (`link`), or with the link it has, push and
 * upload to it (`sync`) then add it, or only add it (`add`) with the share it was seen with.
 */
export type LinkTask =
  | { projectId: string; step: "link" }
  | { projectId: string; step: "sync" | "add"; shareId: string };

export type RowState =
  | { kind: "waiting" }
  | { kind: "linking" }
  | { kind: "added" }
  /** `retry`: what Try again does for it; null for a changed link, which is never retried. */
  | { kind: "failed"; reason: AddFailure; retry: LinkTask | null };

export type StepResult<T> = { ok: true; value: T } | { ok: false; reason: AddFailure };

export interface LinkSteps {
  /** Makes and attaches the project's review link; the share it's linked by now. */
  link: (projectId: string) => Promise<StepResult<string>>;
  /** Pushes the project to the link it has now, images included. */
  sync: (projectId: string) => Promise<StepResult<null>>;
  /** Adds projects to the folder link, each with a share (`PUT …/entries`): each one's outcome. */
  add: (
    entries: ReadonlyArray<{ projectId: string; shareId: string }>,
  ) => Promise<StepResult<ReadonlyMap<string, FolderEntryOutcome>>>;
}

export interface RunCallbacks {
  /** A row's state changed. */
  onRow: (projectId: string, state: RowState) => void;
  /** Read before each project that needs linking: true stops before it. */
  stopped: () => boolean;
}

/** What Try again does after an add answered `outcome` for a project seen with `shareId`. */
function retryAfter(outcome: FolderEntryOutcome, projectId: string, shareId: string): LinkTask {
  // Its link was revoked meanwhile: Try again makes a new one.
  return outcome === "unlinked" ? { projectId, step: "link" } : { projectId, step: "add", shareId };
}

/** A row's state after an add's answer for it. */
function added(
  outcomes: ReadonlyMap<string, FolderEntryOutcome>,
  projectId: string,
  shareId: string,
): RowState {
  const outcome = outcomes.get(projectId) ?? "not-in-folder";
  if (outcome === "added") return { kind: "added" };
  return {
    kind: "failed",
    reason: outcome,
    retry: outcome === "link-replaced" ? null : retryAfter(outcome, projectId, shareId),
  };
}

/** The `add` tasks, in one request: each row Added, or why not. */
async function addAll(
  tasks: ReadonlyArray<LinkTask & { step: "add" }>,
  steps: LinkSteps,
  { onRow }: RunCallbacks,
): Promise<void> {
  if (tasks.length === 0) return;
  for (const task of tasks) onRow(task.projectId, { kind: "linking" });
  const answer = await steps.add(tasks.map(({ projectId, shareId }) => ({ projectId, shareId })));
  for (const task of tasks) {
    onRow(
      task.projectId,
      answer.ok
        ? added(answer.value, task.projectId, task.shareId)
        : { kind: "failed", reason: answer.reason, retry: task },
    );
  }
}

type LinkingTask = Exclude<LinkTask, { step: "add" }>;

/**
 * One project that needs linking: its link (unless a Try again resumes after it), then its push
 * with its images, and only then its add.
 */
async function linkOne(task: LinkingTask, steps: LinkSteps): Promise<RowState> {
  const { projectId } = task;
  let shareId: string;
  if (task.step === "link") {
    const linked = await steps.link(projectId);
    if (!linked.ok) return { kind: "failed", reason: linked.reason, retry: task };
    shareId = linked.value;
  } else shareId = task.shareId;
  const synced = await steps.sync(projectId);
  if (!synced.ok) {
    // Linked but not uploaded: Try again picks up the upload, never a second link, unless the
    // link went meanwhile.
    const retry: LinkTask =
      synced.reason === "unlinked"
        ? { projectId, step: "link" }
        : { projectId, step: "sync", shareId };
    return { kind: "failed", reason: synced.reason, retry };
  }
  const answer = await steps.add([{ projectId, shareId }]);
  if (!answer.ok) {
    return { kind: "failed", reason: answer.reason, retry: { projectId, step: "add", shareId } };
  }
  return added(answer.value, projectId, shareId);
}

/**
 * Runs `tasks`: the projects only to add, in one request first, then each that needs linking,
 * in order. Resolves once done, or stopped (the rest stay waiting): whether it was stopped.
 */
export async function runLinking(
  tasks: readonly LinkTask[],
  steps: LinkSteps,
  callbacks: RunCallbacks,
): Promise<{ stopped: boolean }> {
  const adds = tasks.filter((task): task is LinkTask & { step: "add" } => task.step === "add");
  const linking = tasks.filter((task): task is LinkingTask => task.step !== "add");
  for (const task of linking) callbacks.onRow(task.projectId, { kind: "waiting" });
  await addAll(adds, steps, callbacks);
  for (const task of linking) {
    if (callbacks.stopped()) return { stopped: true };
    callbacks.onRow(task.projectId, { kind: "linking" });
    callbacks.onRow(task.projectId, await linkOne(task, steps));
  }
  return { stopped: false };
}

/** Try again's tasks: every failed row's, except a changed link's (never retried blindly). */
export function retryTasks(rows: ReadonlyMap<string, RowState>): LinkTask[] {
  return [...rows.values()].flatMap((row) =>
    row.kind === "failed" && row.retry ? [row.retry] : [],
  );
}
