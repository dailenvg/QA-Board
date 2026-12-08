import { moveIndex } from "./use-roving-toolbar";

/**
 * What a key does in the reaction picker (U9): move to an option (Left and Right wrapping, Up
 * and Down as aliases in its single row, Home, End), pick the focused one (Enter, Space: it
 * toggles and closes), or close: Escape hands focus back to Add, Tab lets it move on.
 */
export type PickerKey =
  { kind: "move"; index: number } | { kind: "pick" } | { kind: "close"; returnFocus: boolean };

export function pickerKey(key: string, index: number, count: number): PickerKey | null {
  if (key === "Enter" || key === " ") return { kind: "pick" };
  if (key === "Escape") return { kind: "close", returnFocus: true };
  if (key === "Tab") return { kind: "close", returnFocus: false };
  const next = moveIndex(key, index, count, true);
  return next < 0 ? null : { kind: "move", index: next };
}
