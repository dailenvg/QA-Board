import { afterEach, describe, expect, it } from "vitest";
import { asciiLower } from "./ascii";
import { effectiveTarget, isSelf, opensNewContext } from "./targets";
import { openPage, type TestPage } from "./test/page";

let page: TestPage | undefined;

afterEach(async () => {
  await page?.close();
  page = undefined;
});

function opened(html = "") {
  page = openPage(undefined, html);
  return page;
}

describe("asciiLower", () => {
  it("lower-cases A-Z and nothing else", () => {
    expect(asciiLower("_SeLF")).toBe("_self");
    expect(asciiLower("_blanK")).toBe("_blanK");
  });
});

describe("effectiveTarget", () => {
  it("takes the element's own target, else the first <base target>, else none", () => {
    const { win, doc } = opened();
    expect(effectiveTarget(win, null)).toBe("");
    doc.head.insertAdjacentHTML(
      "beforeend",
      '<base href="/"><base target="pane"><base target="x">',
    );
    expect(effectiveTarget(win, null)).toBe("pane");
    expect(effectiveTarget(win, " _self")).toBe(" _self");
  });

  it("reads a target with a newline and a < as _blank (dangling markup)", () => {
    const { win } = opened();
    expect(effectiveTarget(win, "a\n<b")).toBe("_blank");
    expect(effectiveTarget(win, "a<b")).toBe("a<b");
  });
});

describe("opensNewContext", () => {
  it.each(["", "_self", "_SELF", "_parent", "_Top"])("stays in the frame for %j", (target) => {
    const { win } = opened();
    expect(opensNewContext(win, target)).toBe(false);
  });

  it.each(["_blank", "_BLANK", " _self", "_self ", "\t_top", "_seſf", "nowhere"])(
    "opens a new tab for %j, as the browser does",
    (target) => {
      const { win } = opened();
      expect(opensNewContext(win, target)).toBe(true);
    },
  );

  it("stays for this window's own name and the page's named frames, matched exactly", () => {
    const { win } = opened('<iframe name="pane"></iframe>');
    win.name = "main";
    expect(opensNewContext(win, "main")).toBe(false);
    expect(opensNewContext(win, "pane")).toBe(false);
    expect(opensNewContext(win, "Pane")).toBe(true);
    expect(opensNewContext(win, "pane ")).toBe(true);
  });

  it("matches a same-origin frame by the name its window has now, a cross-origin one by its attribute", () => {
    const { win, doc } = opened('<iframe name="pane"></iframe><iframe name="ad"></iframe>');
    const [own, other] = Array.from(doc.querySelectorAll("iframe"));
    Object.defineProperty(own, "contentWindow", { value: { name: "renamed" } });
    Object.defineProperty(other, "contentWindow", {
      value: {
        get name(): string {
          throw new DOMException("Blocked a frame", "SecurityError");
        },
      },
    });
    expect(opensNewContext(win, "renamed")).toBe(false);
    expect(opensNewContext(win, "pane")).toBe(true);
    expect(opensNewContext(win, "ad")).toBe(false);
  });
});

describe("isSelf", () => {
  it("is the keyword exactly, in any ASCII case", () => {
    expect(isSelf("_SeLf")).toBe(true);
    expect(isSelf("_self ")).toBe(false);
    expect(isSelf(" _self")).toBe(false);
  });
});
