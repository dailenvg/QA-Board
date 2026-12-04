import type { Person } from "@/lib/workspace/types";
import { PersonAvatar } from "../ui/PersonAvatar";

/**
 * Before a name in AssignDialog's list (U19): the person's 28px avatar, or for "Unassigned" an
 * empty dashed circle the same size, so every name lines up.
 */
export function AssignLeading({ person }: { person: Pick<Person, "avatarSrc"> | null }) {
  return person ? (
    <PersonAvatar src={person.avatarSrc} size="xs" />
  ) : (
    <span className="size-7 shrink-0 rounded-pill border border-dashed border-line-strong" />
  );
}
