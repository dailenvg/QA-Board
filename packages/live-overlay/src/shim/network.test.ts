import { describe, expect, it, vi } from "vitest";
import type { ShimWindow } from "../test/fake-realm";
import { installNetworkShim } from "./network";

const UPSTREAM = "https://acme.example";

class FakeRequest {
  readonly url: string;
  readonly referrerPolicy: string;
  constructor(input: unknown, init?: RequestInit) {
    this.url = input instanceof FakeRequest ? input.url : new URL(String(input), BASE).href;
    this.referrerPolicy = init?.referrerPolicy ?? "";
  }
}
const BASE = "https://tabc.live.squintreview.app/";

function realm() {
  const fetch = vi.fn((_input: unknown, _init?: RequestInit) => Promise.resolve("done"));
  const opens: unknown[][] = [];
  class XMLHttpRequest {
    open(...args: unknown[]) {
      opens.push(args);
    }
  }
  const win = {
    Request: FakeRequest,
    fetch,
    XMLHttpRequest,
    document: { baseURI: BASE },
  } as unknown as ShimWindow;
  installNetworkShim(win, UPSTREAM);
  return { win, fetch, opens, XMLHttpRequest };
}

describe("fetch (D2, B2)", () => {
  it("sends every fetch with no referrer, whatever the page asks for", async () => {
    const { win, fetch } = realm();
    await win.fetch("/api/items", { referrerPolicy: "unsafe-url", method: "POST" });
    const init = fetch.mock.calls[0]?.[1];
    expect(init?.referrerPolicy).toBe("no-referrer");
    expect(init?.method).toBe("POST");
    await win.fetch("/x");
    expect(fetch.mock.calls[1]?.[1]?.referrerPolicy).toBe("no-referrer");
  });

  it("reads a Request passed as the init on the Request itself", async () => {
    const { win, fetch } = realm();
    class Init {
      #method = "PATCH";
      get method() {
        return this.#method;
      }
    }
    await win.fetch("/x", new Init());
    expect(fetch.mock.calls[0]?.[1]?.method).toBe("PATCH");
  });

  it("keeps options the page's init inherits", async () => {
    const { win, fetch } = realm();
    const init = Object.create({ method: "PUT" }) as RequestInit;
    await win.fetch("/x", init);
    expect(fetch.mock.calls[0]?.[1]?.method).toBe("PUT");
  });

  it("makes only the site's own absolute URLs relative", async () => {
    const { win, fetch } = realm();
    await win.fetch("https://acme.example/api/items?q=1");
    await win.fetch(new URL("https://acme.example/b"));
    await win.fetch("https://cdn.example/c");
    await win.fetch("http://acme.example/d");
    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "/api/items?q=1",
      "/b",
      "https://cdn.example/c",
      "http://acme.example/d",
    ]);
  });

  it("rebuilds a Request aimed at the site on the ticket host", async () => {
    const { win, fetch } = realm();
    const request = new FakeRequest("https://acme.example/r");
    await win.fetch(request as unknown as Request);
    expect((fetch.mock.calls[0]?.[0] as FakeRequest).url).toBe(`${BASE}r`);
  });
});

describe("Request (B2)", () => {
  it("is built with no referrer, and is still a Request", () => {
    const { win } = realm();
    const request = new win.Request("https://acme.example/x", { referrerPolicy: "unsafe-url" });
    expect(request.referrerPolicy).toBe("no-referrer");
    expect(request.url).toBe(`${BASE}x`);
    expect(request instanceof win.Request).toBe(true);
    expect(request instanceof FakeRequest).toBe(true);
    expect(FakeRequest.prototype.constructor).toBe(win.Request);
  });
});

describe("XMLHttpRequest.open (D2)", () => {
  it("makes the site's own URLs relative and keeps the page's argument count", () => {
    const { win, opens } = realm();
    const xhr = new win.XMLHttpRequest();
    xhr.open("GET", "https://acme.example/a");
    xhr.open("GET", "https://cdn.example/b", true, "user", "pass");
    expect(opens).toEqual([
      ["GET", "/a"],
      ["GET", "https://cdn.example/b", true, "user", "pass"],
    ]);
  });
});
