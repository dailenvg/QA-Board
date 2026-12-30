/**
 * The first of `elements` that's on screen, which can take focus: each layout hides controls the
 * others show. Null when none is.
 */
export function firstShown(
  ...elements: ReadonlyArray<HTMLElement | null | undefined>
): HTMLElement | null {
  return elements.find((element) => element && element.getClientRects().length > 0) ?? null;
}
