import type { ProjectSource } from "@/lib/store/types";
import { projectKind } from "./project-source";
import { TypeTag } from "./TypeTag";

interface ProjectTypeTagProps {
  source: ProjectSource;
}

/** A team card's type pill (`TypeTag`), from what its project was made from. */
export function ProjectTypeTag({ source }: ProjectTypeTagProps) {
  return <TypeTag kind={projectKind(source)} />;
}
