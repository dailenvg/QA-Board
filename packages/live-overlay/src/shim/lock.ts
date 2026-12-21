/**
 * How the shim puts its patches in place, and what it can't stop. Page
 * scripts share the overlay's origin, so nothing here is a hard boundary.
 * Once a native function or accessor is replaced, this window no longer has
 * the original, so a page that wraps the patched one (as Sentry and other
 * monitoring scripts wrap `fetch` and `XMLHttpRequest`) still goes through
 * the shim.
 *
 * The shim patches this window only. Every other document on the ticket
 * host's origin runs without it: a same-origin `about:blank` or `srcdoc`
 * frame, a `blob:` document the page creates, and SVG or XML documents
 * opened in a frame (the proxy only puts the overlay in HTML). Script in any
 * of them, or script here holding that realm's natives (`frame.contentWindow
 * .fetch`, its `Document.prototype` cookie setter), can write cookies with
 * `Domain=`, send a Referer and call every API unpatched. A service worker
 * still can't be registered from them: `register` runs unpatched there, but
 * the proxy answers every worker script request with a 404, so the
 * registration fails. These residual vectors are R21 and R22 in the plan;
 * they go to the R21 exit-rule review.
 */

/**
 * Redefines `key` on `target` for good: not configurable, and not writable
 * when it's a value, so the patch can't be swapped or deleted later. For
 * prototype accessors and methods sites have no reason to redefine
 * (`Document.prototype.cookie`, `ServiceWorkerContainer.prototype.register`).
 * False when the platform refuses (the property is already locked).
 */
export function lockProperty(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor,
): boolean {
  const current = Object.getOwnPropertyDescriptor(target, key);
  const locked: PropertyDescriptor = {
    ...descriptor,
    configurable: false,
    enumerable: current ? current.enumerable : false,
  };
  if ("value" in descriptor) locked.writable = false;
  try {
    Object.defineProperty(target, key, locked);
    return true;
  } catch {
    return false;
  }
}

/**
 * Replaces a method in place and leaves it writable. For functions that
 * monitoring and polyfill scripts commonly wrap by assignment (`fetch`,
 * `XMLHttpRequest.prototype.open`, `history.pushState`, `window.open`):
 * locking them would throw in those scripts' strict-mode code and break the
 * site, and their wrappers call the shim's version anyway.
 */
export function replaceMethod<T extends object, K extends keyof T>(
  target: T,
  key: K,
  replacement: T[K],
): void {
  const current = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, {
    value: replacement,
    writable: true,
    configurable: true,
    enumerable: current ? current.enumerable : false,
  });
}

/** A native function, kept to call later with the right `this`. */
export type Native = (this: unknown, ...args: unknown[]) => unknown;

function descriptorOf(target: object, key: PropertyKey): PropertyDescriptor | undefined {
  for (let owner: object | null = target; owner; owner = Object.getPrototypeOf(owner) as object) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, key);
    if (descriptor) return descriptor;
  }
  return undefined;
}

/** The function at `target[key]` (own or inherited), before the shim replaces it. */
export function nativeMethod(target: object, key: PropertyKey): Native | undefined {
  const value: unknown = descriptorOf(target, key)?.value;
  return typeof value === "function" ? (value as Native) : undefined;
}

/** The getter and setter of an accessor (own or inherited), before the shim replaces them. */
export function nativeAccessor(
  target: object,
  key: PropertyKey,
): { get: Native | undefined; set: Native | undefined } {
  const descriptor = descriptorOf(target, key) ?? {};
  return {
    get: Reflect.get(descriptor, "get") as Native | undefined,
    set: Reflect.get(descriptor, "set") as Native | undefined,
  };
}

/**
 * A value converted to a string once, as the browser converts a DOMString
 * argument (`toString` and all). Patches convert each argument with this and
 * pass the string on, so a value can't read one way to the shim's check and
 * another to the browser.
 */
export function domString(value: unknown): string {
  return String(value);
}
