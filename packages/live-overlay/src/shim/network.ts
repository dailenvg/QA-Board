import { nativeMethod, replaceMethod } from "./lock";
import { REFERRER_POLICY } from "./referrer";
import { rewriteInput } from "./upstream-url";

/**
 * `fetch`, `Request` and `XMLHttpRequest.open`: the site's absolute URLs made
 * relative (D2), and every fetch sent with no referrer whatever the page
 * asks for (B2). XHR has no referrer option of its own; it follows the
 * document's no-referrer policy.
 */

type NetworkWindow = Window & typeof globalThis;

/**
 * The init with `referrerPolicy` forced. A read-through view of the page's
 * own init rather than a copy, so every option the browser reads is still
 * there, inherited ones included, and getters run on the page's object.
 */
function noReferrer(init: unknown): RequestInit {
  if (typeof init !== "object" || init === null) return { referrerPolicy: REFERRER_POLICY };
  return new Proxy(init, {
    get: (target, key): unknown =>
      key === "referrerPolicy" ? REFERRER_POLICY : Reflect.get(target, key),
  });
}

export function installNetworkShim(win: NetworkWindow, upstreamOrigin: string): void {
  const NativeRequest = win.Request;
  const nativeFetch = nativeMethod(win, "fetch");
  const base = () => win.document.baseURI;
  const requestInput = (input: unknown): unknown => {
    if (!(input instanceof NativeRequest)) return rewriteInput(input, upstreamOrigin, base());
    const url = rewriteInput(input.url, upstreamOrigin, base());
    return url === input.url ? input : new NativeRequest(url as string, input);
  };

  if (typeof NativeRequest === "function") {
    const PatchedRequest = new Proxy(NativeRequest, {
      construct(target, args: unknown[], newTarget: () => unknown) {
        return Reflect.construct(
          target,
          [requestInput(args[0]), noReferrer(args[1])],
          newTarget,
        ) as object;
      },
    });
    replaceMethod(win, "Request", PatchedRequest);
    Object.defineProperty(NativeRequest.prototype, "constructor", {
      value: PatchedRequest,
      writable: true,
      configurable: true,
    });
  }

  if (nativeFetch) {
    replaceMethod(win, "fetch", function fetch(input: RequestInfo | URL, init?: RequestInit) {
      return nativeFetch.call(win, requestInput(input), noReferrer(init)) as Promise<Response>;
    });
  }

  const xhr = win.XMLHttpRequest?.prototype;
  const open = xhr && nativeMethod(xhr, "open");
  if (xhr && open) {
    replaceMethod(xhr, "open", function (this: XMLHttpRequest) {
      // Passed on with the page's own argument count: `open(method, url)` is async, but
      // `open(method, url, undefined)` would be a synchronous request.
      // eslint-disable-next-line prefer-rest-params
      const args = Array.prototype.slice.call(arguments) as unknown[];
      args[1] = rewriteInput(args[1], upstreamOrigin, base());
      open.apply(this, args);
    });
  }
}
