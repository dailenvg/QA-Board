import { fitsCookieBudget, pageCookie, type PageCookie } from "./cookie-rules";
import { domString, lockProperty, nativeAccessor, nativeMethod } from "./lock";

/**
 * Puts the cookie rules (cookie-rules.ts) on the page's two ways of writing
 * cookies: `document.cookie` and `cookieStore.set`. Reading is untouched.
 * A write over the budget is dropped quietly, as a browser drops a cookie it
 * won't store, with one console warning so the site's developers can tell.
 */

export interface CookieShimOptions {
  /** When the ticket ends (ms since the epoch). */
  expiresAt: number;
  now?: () => number;
}

type CookieWindow = Window & typeof globalThis;

function warnOnce(): () => void {
  let warned = false;
  return () => {
    if (warned) return;
    warned = true;
    console.warn("Squint: a cookie was not stored. Live sites keep under 4 KB of cookies.");
  };
}

export function installCookieShim(win: CookieWindow, options: CookieShimOptions): void {
  const now = options.now ?? (() => Date.now());
  const warn = warnOnce();
  const { get: read, set: write } = nativeAccessor(win.Document.prototype, "cookie");
  if (!read || !write) return;
  const currentCookies = () => String(read.call(win.document));
  const allowed = (cookie: PageCookie) => {
    if (fitsCookieBudget(currentCookies(), cookie)) return true;
    warn();
    return false;
  };
  lockProperty(win.Document.prototype, "cookie", {
    get(this: Document) {
      return read.call(this);
    },
    set(this: Document, value: unknown) {
      const cookie = pageCookie(domString(value), options.expiresAt, now());
      if (allowed(cookie)) write.call(this, cookie.text);
    },
  });
  installCookieStoreShim(win, options.expiresAt, now, allowed);
}

/** `undefined` stays missing (so the browser refuses it as it would); anything else becomes a string, once. */
function text(value: unknown): string | undefined {
  return value === undefined ? undefined : domString(value);
}

/**
 * The fields of a `cookieStore.set` call, each read and converted once, as
 * primitives in a fresh object, so nothing the page passed can answer
 * differently when the browser reads it again. No `domain`. `expires` is the
 * time it ends (Infinity for a session cookie, NaN when it isn't a number,
 * which the browser refuses).
 */
interface StoreWrite {
  init: Record<string, string | number | boolean | undefined>;
  end: number;
}

function storeWrite(args: unknown[]): StoreWrite | null {
  if (args.length >= 2) {
    return { init: { name: domString(args[0]), value: domString(args[1]) }, end: Infinity };
  }
  const given = args[0];
  if ((typeof given !== "object" && typeof given !== "function") || given === null) return null;
  const options = given as Record<string, unknown>;
  const expires = options.expires;
  const init: StoreWrite["init"] = { name: text(options.name), value: text(options.value) };
  const path = text(options.path);
  const sameSite = text(options.sameSite);
  const partitioned = options.partitioned;
  if (path !== undefined) init.path = path;
  if (sameSite !== undefined) init.sameSite = sameSite;
  if (partitioned !== undefined) init.partitioned = Boolean(partitioned);
  return { init, end: expires === undefined || expires === null ? Infinity : Number(expires) };
}

/**
 * `cookieStore.set` without `domain`, its `expires` capped at the ticket's
 * end (none means a session cookie, which gets the ticket's end too), and
 * within the budget. A call the browser would refuse anyway (no options
 * object) goes to it as it is, to be refused.
 */
function installCookieStoreShim(
  win: CookieWindow,
  expiresAt: number,
  now: () => number,
  allowed: (cookie: PageCookie) => boolean,
): void {
  const store = (win as { CookieStore?: typeof CookieStore }).CookieStore;
  const set = store && nativeMethod(store.prototype, "set");
  if (!store || !set) return;
  lockProperty(store.prototype, "set", {
    value: function (this: CookieStore, ...args: unknown[]) {
      const write = storeWrite(args);
      if (!write) return set.call(this, args[0]);
      const { init, end } = write;
      const deletes = end <= now();
      init.expires = deletes ? end : Math.min(end, expiresAt);
      const pair = `${String(init.name)}=${String(init.value)}`;
      if (!allowed({ text: pair, pair, deletes })) return Promise.resolve(undefined);
      return set.call(this, init);
    },
  });
  installCookieDeleteShim(store);
}

/** `cookieStore.delete` without `domain`: a ticket host can't delete a cookie it couldn't have set. */
function installCookieDeleteShim(store: typeof CookieStore): void {
  const remove = nativeMethod(store.prototype, "delete");
  if (!remove) return;
  lockProperty(store.prototype, "delete", {
    value: function (this: CookieStore, nameOrOptions: unknown) {
      if (
        (typeof nameOrOptions !== "object" && typeof nameOrOptions !== "function") ||
        nameOrOptions === null
      ) {
        return remove.call(this, nameOrOptions);
      }
      const options = nameOrOptions as Record<string, unknown>;
      const init: Record<string, string | boolean | undefined> = { name: text(options.name) };
      const path = text(options.path);
      const partitioned = options.partitioned;
      if (path !== undefined) init.path = path;
      if (partitioned !== undefined) init.partitioned = Boolean(partitioned);
      return remove.call(this, init);
    },
  });
}
