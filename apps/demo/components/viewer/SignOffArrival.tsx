"use client";

import { useState } from "react";
import { useSignOffSighting } from "@/lib/squiggy/use-sign-off-sighting";
import type { Project } from "@/lib/store/types";

/**
 * Says a client's sign-off that arrives while the viewer is open, once, to
 * screen readers ("{Name} finished the review."): an always-present status,
 * so it's heard when the workspace's next read brings it (the priority
 * status's way). One there on arrival isn't news; the bar shows it. Squiggy
 * reacts the first time this browser sees it.
 */
export function SignOffArrival({ project }: { project: Project }) {
  const signOff = project.share?.signOff;
  const [seen, setSeen] = useState(signOff?.id ?? null);
  const [said, setSaid] = useState("");
  if ((signOff?.id ?? null) !== seen) {
    setSeen(signOff?.id ?? null);
    setSaid(signOff ? `${signOff.name} finished the review.` : "");
  }
  useSignOffSighting([project]);
  return (
    <p role="status" className="sr-only" data-testid="sign-off-arrival">
      {said}
    </p>
  );
}
