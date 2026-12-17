import { nativeMethod, replaceMethod } from "./lock";
import { rewriteInput } from "./upstream-url";

/**
 * `history.pushState` and `replaceState`: the site's absolute URLs made
 * relative (D2; the browser would refuse them as another origin), and a
 * call to `onChange` after each, which the overlay's route reports use.
 */
export function installHistoryShim(
  win: Window & typeof globalThis,
  upstreamOrigin: string,
  onChange: () => void,
): void {
  const prototype = win.History.prototype;
  for (const name of ["pushState", "replaceState"] as const) {
    const native = nativeMethod(prototype, name);
    if (!native) continue;
    replaceMethod(prototype, name, function (this: History) {
      // eslint-disable-next-line prefer-rest-params
      const args = Array.prototype.slice.call(arguments) as unknown[];
      if (args.length > 2 && args[2] !== null && args[2] !== undefined) {
        args[2] = rewriteInput(args[2], upstreamOrigin, win.document.baseURI);
      }
      native.apply(this, args);
      onChange();
    } as History[typeof name]);
  }
}
