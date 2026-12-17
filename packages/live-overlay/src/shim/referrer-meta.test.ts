import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openPage, type TestPage } from "../test/page";
import { installReferrerShim } from "./referrer";

/**
 * The referrer shim on a whole happy-dom window, installed once for the
 * file: happy-dom shares Element, Attr, NamedNodeMap and HTMLMetaElement
 * between windows, and the shim locks what it patches for good. Every check
 * here is synchronous: through the DOM's own APIs, nothing waits for the
 * MutationObserver.
 */

let page: TestPage;

beforeAll(() => {
  page = openPage();
  installReferrerShim(page.win);
});

afterAll(() => page.close());

beforeEach(() => {
  page.doc.head.innerHTML = '<meta name="referrer" content="no-referrer">';
  page.doc.body.innerHTML = "";
});

/** The `content` of every `<meta name="referrer">` in the document, in order. */
function policies(): Array<string | null> {
  return Array.from(page.doc.querySelectorAll('meta[name="referrer"]')).map((meta) =>
    meta.getAttribute("content"),
  );
}

function proxyMeta(): HTMLMetaElement {
  return page.doc.head.querySelector("meta") as HTMLMetaElement;
}

describe("referrer metas changed at run time (B2)", () => {
  it.each([
    ["the content property", (meta: HTMLMetaElement) => (meta.content = "unsafe-url")],
    ["setAttribute", (meta: HTMLMetaElement) => meta.setAttribute("Content", "unsafe-url")],
    ["setAttributeNS", (meta: HTMLMetaElement) => meta.setAttributeNS(null, "content", "origin")],
    [
      "its attribute node's value",
      (meta: HTMLMetaElement) => ((meta.getAttributeNode("content") as Attr).value = "unsafe-url"),
    ],
    [
      "setAttributeNode",
      (meta: HTMLMetaElement) => {
        const attr = page.doc.createAttribute("content");
        attr.value = "unsafe-url";
        meta.setAttributeNode(attr);
      },
    ],
    [
      "attributes.setNamedItem",
      (meta: HTMLMetaElement) => {
        const attr = page.doc.createAttribute("content");
        attr.value = "unsafe-url";
        meta.attributes.setNamedItem(attr);
      },
    ],
  ])("puts no-referrer back at once when %s changes the proxy's meta", (_case, change) => {
    const meta = proxyMeta();
    change(meta);
    expect(meta.hasAttribute("name")).toBe(false);
    expect(policies()).toEqual(["no-referrer"]);
    expect(page.doc.head.lastElementChild?.getAttribute("content")).toBe("no-referrer");
  });

  it("makes a new meta inert before it's ever connected, however its name is set", () => {
    const byProperty = page.doc.createElement("meta");
    byProperty.content = "unsafe-url";
    byProperty.name = "referrer";
    const byAttribute = page.doc.createElement("meta");
    byAttribute.setAttribute("content", "unsafe-url");
    byAttribute.setAttribute("NAME", " Referrer ");
    page.doc.head.append(byProperty, byAttribute);
    expect(byProperty.hasAttribute("name")).toBe(false);
    expect(byAttribute.hasAttribute("name")).toBe(false);
    expect(policies()).toEqual(["no-referrer"]);
  });

  it("takes a meta whose content comes after its name, and catches it when that content asks for more", () => {
    const meta = page.doc.createElement("meta");
    meta.name = "referrer";
    page.doc.head.append(meta);
    meta.content = "unsafe-url";
    expect(meta.hasAttribute("name")).toBe(false);
    expect(policies()).toEqual(["no-referrer", "no-referrer"]);
  });

  it("leaves a meta asking for no-referrer, and every other meta, alone", () => {
    const meta = page.doc.createElement("meta");
    meta.name = "referrer";
    meta.content = "No-Referrer";
    const description = page.doc.createElement("meta");
    description.name = "description";
    description.content = "A shop";
    page.doc.head.append(meta, description);
    expect(policies()).toEqual(["no-referrer", "No-Referrer"]);
    expect(description.getAttribute("name")).toBe("description");
  });
});

describe("referrerpolicy through attribute nodes (B2)", () => {
  function policyAttr(): Attr {
    const attr = page.doc.createAttribute("referrerpolicy");
    attr.value = "unsafe-url";
    return attr;
  }

  it("drops setAttributeNode, setAttributeNodeNS and setNamedItem(NS) of referrerpolicy", () => {
    const img = page.doc.createElement("img");
    expect(img.setAttributeNode(policyAttr())).toBeNull();
    expect(img.setAttributeNodeNS(policyAttr())).toBeNull();
    expect(img.attributes.setNamedItem(policyAttr())).toBeNull();
    expect(img.attributes.setNamedItemNS(policyAttr())).toBeNull();
    expect(img.hasAttribute("referrerpolicy")).toBe(false);
  });

  it("never gives a referrerpolicy attribute node a value", () => {
    const attr = page.doc.createAttribute("referrerpolicy");
    attr.value = "unsafe-url";
    expect(attr.value).not.toBe("unsafe-url");
  });

  it("still sets every other attribute node", () => {
    const img = page.doc.createElement("img");
    const alt = page.doc.createAttribute("alt");
    alt.value = "Logo";
    img.setAttributeNode(alt);
    expect(img.getAttribute("alt")).toBe("Logo");
  });
});
