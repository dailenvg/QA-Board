import type { BlobSource } from "../blob-store/blob-source";
import type { Project, SquintData } from "../store/types";
import type { Person } from "../workspace/types";
import { collectExport } from "./collect";
import { downloadBlob } from "./download";
import { toJson } from "./json";
import { toMarkdown } from "./markdown";
import { exportFileName } from "./paths";
import type { ExportAudience, ExportMarker } from "./types";
import { buildZip } from "./zip";

export type ExportFormat = "zip" | "markdown" | "json";

/**
 * Builds the export in `format` for `audience` (the team's, or one for a client, D14) and
 * downloads it, the team's naming assignees and mentions from `people`, and Markdown marking
 * those who reacted by `marker` (W33). Returns the file name.
 */
export async function exportProject(
  data: SquintData,
  project: Project,
  format: ExportFormat,
  blobs: BlobSource,
  audience: ExportAudience = "team",
  people: readonly Pick<Person, "key" | "name">[] = [],
  marker?: ExportMarker,
): Promise<string> {
  const now = Date.now();
  const { document, files } = await collectExport(data, project, now, blobs, audience, people);
  const at = new Date(now);
  if (format === "markdown") {
    const fileName = exportFileName(project.name, at, "md", audience);
    const markdown = toMarkdown(document, { withFiles: false, marker });
    downloadBlob(new Blob([markdown], { type: "text/markdown;charset=utf-8" }), fileName);
    return fileName;
  }
  if (format === "json") {
    const fileName = exportFileName(project.name, at, "json", audience);
    const json = toJson(document, { withFiles: false });
    downloadBlob(new Blob([json], { type: "application/json" }), fileName);
    return fileName;
  }
  const fileName = exportFileName(project.name, at, "zip", audience);
  const zip = await buildZip(
    toMarkdown(document, { withFiles: true, marker }),
    toJson(document, { withFiles: true }),
    files,
  );
  downloadBlob(zip, fileName);
  return fileName;
}
