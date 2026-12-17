import { asciiLower } from "../ascii";
import { lockProperty, nativeAccessor, nativeMethod, type Native } from "./lock";

/**
 * `<meta name="referrer">` added or changed at run time (B2). The browser
 * applies such a meta to the whole document the moment it's connected or
 * changed, and removing it later doesn't undo that; only a later meta does.
 * So when a page makes a referrer meta that asks for anything but
 * `no-referrer` (an empty one asks for nothing), the guard takes its `name` away (so it's inert from then
 * on) and, when it's in the document, appends a fresh
 * `<meta name="referrer" content="no-referrer">`, which puts the policy back.
 * Through the DOM's own APIs (`setAttribute`, the `name` and `content`
 * properties, attribute nodes) that happens before the call returns, so no
 * request in between can carry a Referer. Markup parsed at run time
 * (`innerHTML`, `document.write`) is only seen by the MutationObserver in
 * referrer.ts, after the change: best effort (R22).
 */

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const NAME = "name";
const CONTENT = "content";
const REFERRER = "referrer";
const NO_REFERRER = "no-referrer";

type MetaWindow = Window & typeof globalThis;

/** Whether an attribute name is a meta's `name` or `content` (checked by length first: setAttribute is hot). */
export function isMetaAttribute(name: string): boolean {
  if (name.length !== NAME.length && name.length !== CONTENT.length) return false;
  const lower = asciiLower(name);
  return lower === NAME || lower === CONTENT;
}

function normalized(value: unknown): string {
  return typeof value === "string" ? asciiLower(value.trim()) : "";
}

export interface MetaGuard {
  /** Makes `element` harmless if it's a referrer meta asking for more than `no-referrer`. */
  guard: (element: unknown) => void;
}

/**
 * The natives the guard needs, read before the page can patch them. The
 * document's own are looked up from the document itself, which sits under
 * whichever prototype defines them; no page element can shadow them yet.
 */
function domNatives(win: MetaWindow) {
  const element = win.Element?.prototype;
  const node = win.Node?.prototype;
  if (!element || !node) return null;
  return {
    localName: nativeAccessor(element, "localName").get,
    namespaceURI: nativeAccessor(element, "namespaceURI").get,
    getAttribute: nativeMethod(element, "getAttribute"),
    setAttribute: nativeMethod(element, "setAttribute"),
    removeAttribute: nativeMethod(element, "removeAttribute"),
    isConnected: nativeAccessor(node, "isConnected").get,
    appendChild: nativeMethod(node, "appendChild"),
    createElement: nativeMethod(win.document, "createElement"),
    head: nativeAccessor(win.document, "head").get,
    documentElement: nativeAccessor(win.document, "documentElement").get,
  };
}

type Natives = { [K in keyof NonNullable<ReturnType<typeof domNatives>>]: Native };

function complete(natives: ReturnType<typeof domNatives>): natives is Natives {
  return (
    natives !== null &&
    Object.keys(natives).every((key) => natives[key as keyof Natives] !== undefined)
  );
}

export function createMetaGuard(win: MetaWindow): MetaGuard | null {
  const natives = domNatives(win);
  if (!complete(natives)) return null;
  const { getAttribute, setAttribute, removeAttribute, appendChild, createElement } = natives;

  /** A referrer meta asking for a policy other than no-referrer (one with no content does nothing). */
  const isUnsafeReferrerMeta = (element: unknown): element is Element => {
    if (!(element instanceof win.Element)) return false;
    if (natives.localName.call(element) !== "meta") return false;
    if (natives.namespaceURI.call(element) !== HTML_NAMESPACE) return false;
    if (normalized(getAttribute.call(element, NAME)) !== REFERRER) return false;
    const policy = normalized(getAttribute.call(element, CONTENT));
    return policy !== "" && policy !== NO_REFERRER;
  };

  const restorePolicy = () => {
    const doc = win.document;
    const meta = createElement.call(doc, "meta");
    setAttribute.call(meta, NAME, REFERRER);
    setAttribute.call(meta, CONTENT, NO_REFERRER);
    const parent = natives.head.call(doc) ?? natives.documentElement.call(doc);
    if (parent) appendChild.call(parent, meta);
  };

  return {
    guard(element) {
      if (!isUnsafeReferrerMeta(element)) return;
      removeAttribute.call(element, NAME);
      if (natives.isConnected.call(element)) restorePolicy();
    },
  };
}

/** `meta.name` and `meta.content` still work, and never leave an unsafe referrer meta behind. */
export function guardMetaProperties(win: MetaWindow, meta: MetaGuard): void {
  const prototype = win.HTMLMetaElement?.prototype;
  if (!prototype) return;
  for (const key of [NAME, CONTENT]) {
    const { get, set } = nativeAccessor(prototype, key);
    if (!get || !set) continue;
    lockProperty(prototype, key, {
      get(this: HTMLMetaElement) {
        return get.call(this);
      },
      set(this: HTMLMetaElement, value: unknown) {
        set.call(this, value);
        meta.guard(this);
      },
    });
  }
}
