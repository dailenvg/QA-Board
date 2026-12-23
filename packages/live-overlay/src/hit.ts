/**
 * What's on top at a point in the viewport, looking past `own`: the overlay's marker layer,
 * whose markers sit over every pin. Inside its shadow root they hit-test as the host itself,
 * so the host is all there is to skip.
 */
export function topAt(doc: Document, x: number, y: number, own: Element | null): Element | null {
  const top = doc.elementFromPoint(x, y);
  if (!own || top !== own) return top;
  return doc.elementsFromPoint(x, y).find((element) => element !== own) ?? null;
}
