import { createElement, type ReactElement } from "react";
import {
  ViewerBackendContext,
  type ViewerBackend,
  type ViewerRole,
} from "@/lib/viewer-backend/backend";
import { PeopleStartContext } from "@/lib/workspace-client/use-workspace-people";
import type { Person } from "@/lib/workspace/types";

export const PEOPLE: Person[] = [
  { key: "k-ana", name: "Ana Ruiz", avatarSrc: null, you: false },
  { key: "k-ben", name: "Ben Ito", avatarSrc: null, you: true },
  { key: "k-cleo", name: "Cleo Park", avatarSrc: null, you: false },
];

/** `element` in a viewer of `role`, inside a workspace with `people`, for a static render. */
export function inViewer(
  element: ReactElement,
  role: ViewerRole = "owner",
  people: Person[] | null = PEOPLE,
): ReactElement {
  return createElement(
    ViewerBackendContext,
    { value: { role } as ViewerBackend },
    createElement(PeopleStartContext, { value: people }, element),
  );
}
