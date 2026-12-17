import { asciiLower } from "../ascii";
import { domString, lockProperty, nativeAccessor, nativeMethod, replaceMethod } from "./lock";
import {
  createMetaGuard,
  guardMetaProperties,
  isMetaAttribute,
  type MetaGuard,
} from "./referrer-meta";

/**
 * Keeps the ticket host out of every Referer the page sends (B2). The proxy
 * already sends `Referrer-Policy: no-referrer`, puts the same meta first in
 * <head> and strips the site's own policies from its HTML; what's left is a
 * policy set at run time, on an element, a `<meta name="referrer">`
 * (referrer-meta.ts) or a request (network.ts). Elements: setting
 * `referrerPolicy` does nothing, and `referrerpolicy` is never set through
 * `setAttribute`, `setAttributeNS`, attribute nodes (`setAttributeNode`,
 * `attributes.setNamedItem`, `Attr.value`). Each name and namespace is
 * converted once, so a value can't read one way to the check and another to
 * the browser. A MutationObserver removes the attribute wherever else it
 * appears (markup parsed later, `innerHTML`, an attribute node's
 * `nodeValue` or `textContent`). The observer runs after the change, so an
 * element that starts loading in the same task may still use the policy it
 * was given: best effort (R22).
 */

export const REFERRER_POLICY = "no-referrer";

const ATTRIBUTE = "referrerpolicy";

/** Elements whose `referrerPolicy` decides what their own requests send. */
const ELEMENTS = [
  "HTMLAnchorElement",
  "HTMLAreaElement",
  "HTMLImageElement",
  "HTMLScriptElement",
  "HTMLLinkElement",
  "HTMLIFrameElement",
] as const;

type ReferrerWindow = Window & typeof globalThis;

/** `setAttribute` is hot, so the length is checked before anything is lower-cased. */
function isPolicyAttribute(name: string): boolean {
  return name.length === ATTRIBUTE.length && asciiLower(name) === ATTRIBUTE;
}

/** A namespace argument as the DOM reads it: null, undefined and "" are all no namespace. */
function namespaceOf(namespace: unknown): string | null {
  if (namespace === null || namespace === undefined) return null;
  const text = domString(namespace);
  return text === "" ? null : text;
}

/** `referrerPolicy` reads as before (the attribute, now always absent) and ignores writes. */
function lockElementProperties(win: ReferrerWindow): void {
  for (const name of ELEMENTS) {
    const prototype = (win[name] as { prototype: object } | undefined)?.prototype;
    const read = prototype && nativeAccessor(prototype, "referrerPolicy").get;
    if (!prototype || !read) continue;
    lockProperty(prototype, "referrerPolicy", {
      get(this: Element) {
        return read.call(this);
      },
      set() {},
    });
  }
}

/** `setAttribute` and `setAttributeNS` skip `referrerpolicy`; every other attribute goes through. */
function ignorePolicyAttributes(win: ReferrerWindow, meta: MetaGuard): void {
  const element = win.Element.prototype;
  const setAttribute = nativeMethod(element, "setAttribute");
  const setAttributeNS = nativeMethod(element, "setAttributeNS");
  if (!setAttribute || !setAttributeNS) return;
  replaceMethod(element, "setAttribute", function (this: Element, name: unknown, value: unknown) {
    const text = domString(name);
    if (isPolicyAttribute(text)) return;
    setAttribute.call(this, text, value);
    if (isMetaAttribute(text)) meta.guard(this);
  });
  replaceMethod(
    element,
    "setAttributeNS",
    function (this: Element, namespace: unknown, name: unknown, value: unknown) {
      const space = namespaceOf(namespace);
      const text = domString(name);
      const local = text.slice(text.indexOf(":") + 1);
      if (space === null && isPolicyAttribute(local)) return;
      setAttributeNS.call(this, space, text, value);
      if (space === null && isMetaAttribute(local)) meta.guard(this);
    },
  );
}

/**
 * Attribute nodes: `setAttributeNode(NS)` and `attributes.setNamedItem(NS)`
 * drop a `referrerpolicy` node (answering null, as for a new attribute), and
 * `Attr.value` doesn't set one. A meta's `name` or `content` set this way is
 * guarded as through `setAttribute`.
 */
function ignorePolicyNodes(win: ReferrerWindow, meta: MetaGuard): void {
  const attr = win.Attr?.prototype;
  const nodeMap = win.NamedNodeMap?.prototype;
  if (!attr || !nodeMap) return;
  const localName = nativeAccessor(attr, "localName").get;
  const namespaceURI = nativeAccessor(attr, "namespaceURI").get;
  const ownerElement = nativeAccessor(attr, "ownerElement").get;
  if (!localName || !namespaceURI || !ownerElement) return;
  /** The attribute's name when it has no namespace (the only ones that matter here), else null. */
  const plainName = (node: unknown): string | null =>
    node instanceof win.Attr && namespaceURI.call(node) === null
      ? domString(localName.call(node))
      : null;

  const wrap = (
    prototype: object,
    key: string,
    owner: (self: unknown, node: unknown) => unknown,
  ) => {
    const native = nativeMethod(prototype, key);
    if (!native) return;
    lockProperty(prototype, key, {
      value: function (this: unknown, node: unknown) {
        const name = plainName(node);
        if (name !== null && isPolicyAttribute(name)) return null;
        const replaced = native.call(this, node);
        if (name !== null && isMetaAttribute(name)) meta.guard(owner(this, node));
        return replaced;
      },
    });
  };
  const elementOwner = (self: unknown) => self;
  const nodeOwner = (_self: unknown, node: unknown) => ownerElement.call(node);
  wrap(win.Element.prototype, "setAttributeNode", elementOwner);
  wrap(win.Element.prototype, "setAttributeNodeNS", elementOwner);
  wrap(nodeMap, "setNamedItem", nodeOwner);
  wrap(nodeMap, "setNamedItemNS", nodeOwner);

  const { get, set } = nativeAccessor(attr, "value");
  if (!get || !set) return;
  lockProperty(attr, "value", {
    get(this: Attr) {
      return get.call(this);
    },
    set(this: Attr, value: unknown) {
      const name = plainName(this);
      if (name !== null && isPolicyAttribute(name)) return;
      set.call(this, value);
      if (name !== null && isMetaAttribute(name)) meta.guard(ownerElement.call(this));
    },
  });
}

/** Removes `referrerpolicy` from one element and guards it, in case it's a referrer meta. */
function cleanElement(element: Element, meta: MetaGuard): void {
  if (element.hasAttribute(ATTRIBUTE)) element.removeAttribute(ATTRIBUTE);
  meta.guard(element);
}

/** The same for an added node and everything in it. */
function cleanTree(node: Node, meta: MetaGuard): void {
  if (node.nodeType !== 1) return;
  const element = node as Element;
  cleanElement(element, meta);
  element.querySelectorAll(`[${ATTRIBUTE}], meta`).forEach((each) => cleanElement(each, meta));
}

/**
 * Removes `referrerpolicy` from every element that gets it later, and guards
 * every referrer meta added or changed later, however it got there.
 */
export function watchPolicyAttributes(win: ReferrerWindow, meta: MetaGuard): MutationObserver {
  const observer = new win.MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") cleanElement(record.target as Element, meta);
      else record.addedNodes.forEach((node) => cleanTree(node, meta));
    }
  });
  observer.observe(win.document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [ATTRIBUTE, "name", "content"],
  });
  return observer;
}

export function installReferrerShim(win: ReferrerWindow): void {
  lockElementProperties(win);
  const meta = createMetaGuard(win) ?? { guard: () => undefined };
  ignorePolicyAttributes(win, meta);
  ignorePolicyNodes(win, meta);
  guardMetaProperties(win, meta);
  watchPolicyAttributes(win, meta);
}
