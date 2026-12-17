import { describe, expect, it } from "vitest";
import type { ShimWindow } from "../test/fake-realm";
import { openPage } from "../test/page";
import { installReferrerShim, watchPolicyAttributes } from "./referrer";
import { createMetaGuard, type MetaGuard } from "./referrer-meta";

/** An element class with a reflected `referrerPolicy`, as the browser's are. */
function elementClass() {
  return class {
    readonly attributes = new Map<string, string>();
    setAttribute(name: string, value: string) {
      this.attributes.set(name.toLowerCase(), value);
    }
    setAttributeNS(_namespace: string | null, name: string, value: string) {
      this.attributes.set(name.toLowerCase(), value);
    }
    get referrerPolicy(): string {
      return this.attributes.get("referrerpolicy") ?? "";
    }
    set referrerPolicy(value: string) {
      this.attributes.set("referrerpolicy", value);
    }
  };
}

function realm() {
  const Element = elementClass();
  const HTMLImageElement = class extends Element {};
  const HTMLAnchorElement = class extends Element {};
  const page = openPage();
  const win = {
    Element,
    HTMLImageElement,
    HTMLAnchorElement,
    MutationObserver: page.win.MutationObserver,
    document: page.doc,
  } as unknown as ShimWindow;
  installReferrerShim(win);
  return { HTMLImageElement, HTMLAnchorElement, close: page.close };
}

describe("element referrer policies (B2)", () => {
  it("makes img.referrerPolicy and a.referrerPolicy do nothing", async () => {
    const { HTMLImageElement, HTMLAnchorElement, close } = realm();
    const img = new HTMLImageElement();
    img.referrerPolicy = "unsafe-url";
    expect(img.referrerPolicy).toBe("");
    const link = new HTMLAnchorElement();
    link.referrerPolicy = "origin";
    expect(link.attributes.has("referrerpolicy")).toBe(false);
    await close();
  });

  it("ignores setAttribute('referrerpolicy', …) in any case, and nothing else", async () => {
    const { HTMLImageElement, close } = realm();
    const img = new HTMLImageElement();
    img.setAttribute("ReferrerPolicy", "unsafe-url");
    img.setAttributeNS(null, "referrerpolicy", "unsafe-url");
    img.setAttributeNS("", "referrerpolicy", "unsafe-url");
    img.setAttributeNS(undefined as unknown as null, "referrerpolicy", "unsafe-url");
    img.setAttribute("alt", "Logo");
    expect([...img.attributes.keys()]).toEqual(["alt"]);
    await close();
  });

  it("reads an attribute's name and namespace once, so they can't change on the way to the browser", async () => {
    const { HTMLImageElement, close } = realm();
    const img = new HTMLImageElement();
    const shifty = (first: string, then: string) => {
      let reads = 0;
      return { toString: () => (reads++ === 0 ? first : then) } as unknown as string;
    };
    img.setAttribute(shifty("referrerpolicy", "alt"), "unsafe-url");
    img.setAttribute(shifty("data-x", "referrerpolicy"), "unsafe-url");
    img.setAttributeNS(shifty("urn:x", ""), "referrerpolicy", "unsafe-url");
    expect([...img.attributes.keys()]).toEqual(["data-x", "referrerpolicy"]);
    await close();
  });

  it("can't be turned back on by redefining the property", async () => {
    const { HTMLImageElement, close } = realm();
    expect(() =>
      Object.defineProperty(HTMLImageElement.prototype, "referrerPolicy", { value: "x" }),
    ).toThrow(TypeError);
    await close();
  });

  it("removes a referrerpolicy attribute added later, however it got there", async () => {
    const { win, doc, close } = openPage();
    watchPolicyAttributes(win, createMetaGuard(win) as MetaGuard);
    const img = doc.createElement("img");
    doc.body.appendChild(img);
    img.setAttribute("referrerpolicy", "unsafe-url");
    doc.body.insertAdjacentHTML(
      "beforeend",
      '<div><a href="/x" referrerpolicy="unsafe-url">x</a></div><iframe referrerpolicy="origin"></iframe>',
    );
    await new Promise((resolve) => win.setTimeout(resolve, 0));
    expect(doc.querySelectorAll("[referrerpolicy]")).toHaveLength(0);
    await close();
  });

  it("puts the policy back after markup adds a referrer meta, and leaves safe ones be", async () => {
    const { win, doc, close } = openPage();
    doc.head.innerHTML = '<meta name="referrer" content="no-referrer">';
    watchPolicyAttributes(win, createMetaGuard(win) as MetaGuard);
    doc.body.insertAdjacentHTML(
      "beforeend",
      '<div><meta name="Referrer" content="unsafe-url"></div><meta name="referrer" content="no-referrer">',
    );
    await new Promise((resolve) => win.setTimeout(resolve, 0));
    const unsafe = doc.querySelector('meta[content="unsafe-url"]');
    expect(unsafe?.hasAttribute("name")).toBe(false);
    const metas = Array.from(doc.querySelectorAll('meta[name="referrer"]'));
    expect(metas.map((meta) => meta.getAttribute("content"))).toEqual([
      "no-referrer",
      "no-referrer",
      "no-referrer",
    ]);
    expect(doc.head.lastElementChild?.getAttribute("content")).toBe("no-referrer");
    await close();
  });
});
