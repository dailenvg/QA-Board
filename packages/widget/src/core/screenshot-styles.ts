import { eachCopied } from "./screenshot-nodes";

/**
 * Which styles a capture sets on each element's copy. html-to-image sets every one the browser
 * has, hundreds an element, and in Safari each takes longer the more an element already has: a
 * store's page took 15 s, the app frozen with it. So what every element agrees on is one rule
 * for them all, and only the rest is set on each.
 */

/**
 * Names that say again what another does (`inline-size` for `width`), or that a still picture
 * doesn't show. Custom properties are already worked out in the styles that use them.
 */
const NEEDLESS =
  /(^|-)(inline|block)(-|$)|(start|end)-(start|end)-radius|^(--|animation|transition|cursor|pointer-events)/;

/**
 * The list html-to-image is given. It keeps the first it ever gets, for a page's own use of it
 * too, so it's always this one: short during a capture, whole again after.
 */
const names: string[] = [];

function setNames(list: readonly string[]): void {
  names.splice(0, names.length, ...list);
}

/** The styles of everything copied: each element, its pseudo-elements, and same-site frames'. */
function copiedStyles(root: Element, filter: (node: Node) => boolean): CSSStyleDeclaration[] {
  const styles: CSSStyleDeclaration[] = [];
  const add = (element: Element) => {
    styles.push(getComputedStyle(element));
    for (const pseudo of ["::before", "::after"]) {
      const style = getComputedStyle(element, pseudo);
      if (!/^(none|normal|)$/.test(style.content)) styles.push(style);
    }
  };
  eachCopied(root, filter, (element) => {
    add(element);
    if (element instanceof HTMLIFrameElement) {
      element.contentDocument?.querySelectorAll("body, body *").forEach(add);
    }
  });
  return styles;
}

export interface SharedStyles {
  /** What every copied element agrees on, as one rule for them all. */
  css: string;
  /** What's left to set on each: html-to-image's `includeStyleProperties`. */
  names: string[];
  /** Makes the list whole again, once the copy is made. */
  restore: () => void;
}

export function shareStyles(root: Element, filter: (node: Node) => boolean): SharedStyles {
  const own = getComputedStyle(root);
  const all = Array.from(own);
  const styles = copiedStyles(root, filter);
  const value = (name: string) => own.getPropertyValue(name);
  const wanted = all.filter((name) => !NEEDLESS.test(name));
  // Never `display`: the copy's own stylesheets would show.
  const shared = new Set(
    wanted.filter((name) => {
      const agreed = value(name);
      return name !== "display" && styles.every((style) => style.getPropertyValue(name) === agreed);
    }),
  );
  const declare = (list: Iterable<string>) =>
    Array.from(list, (name) => `${name}:${value(name)}`).join(";");
  setNames(wanted.filter((name) => !shared.has(name)));
  return {
    // An SVG's insides are copied as they are, their styles in their attributes, which may name
    // the page's custom properties.
    css:
      `foreignObject{${declare(all.filter((name) => name.startsWith("--")))}}\n` +
      `foreignObject :not(foreignObject svg *),foreignObject ::before,foreignObject ::after{${declare(shared)}}`,
    names,
    restore: () => setNames(all),
  };
}
