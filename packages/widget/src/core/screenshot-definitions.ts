/**
 * What a copy's SVGs are drawn from when it's elsewhere on the page: an icon sprite's symbols,
 * gradients, masks. Those are hidden or off the screen, so the copy itself leaves them out.
 */

/** The ids some markup draws from: `href="#icon"`, `fill="url(#shade)"`. */
const REFERENCES = /(?:href="#|url\((?:&quot;|["'])?#)([^"'&)]+)/g;

/** Adds what `copy` draws from and doesn't have, out of `scopes`: the page and its shadow roots. */
export function addDefinitions(copy: Element, scopes: readonly (Document | ShadowRoot)[]): void {
  const seen = new Set<string>();
  const addFor = (markup: string) => {
    for (const [, id = ""] of markup.matchAll(REFERENCES)) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (copy.querySelector(`#${CSS.escape(id)}`)) continue;
      const source = scopes
        .map((scope) => scope.getElementById(id))
        .find((element) => element instanceof SVGElement);
      if (!source) continue;
      const holder = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      // A symbol in a hidden SVG is drawn all the same, but a gradient or a mask isn't.
      const isHidden = source.closest("svg")?.getClientRects().length === 0;
      holder.style.cssText = `position:absolute;width:0;height:0;overflow:hidden;display:${isHidden ? "none" : "block"}`;
      holder.append(source.cloneNode(true));
      copy.append(holder);
      // A gradient's own colors, say, may be another's.
      addFor(holder.outerHTML);
    }
  };
  addFor(copy.outerHTML);
}
