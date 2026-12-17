import { beforeEach, describe, expect, it } from "vitest";
import { elementLabel } from "./label";
import { LIMITS } from "./protocol";

function first(html: string): Element {
  document.body.innerHTML = html;
  const element = document.body.querySelector("[data-test]") ?? document.body.firstElementChild;
  if (!element) throw new Error("no element");
  return element;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("elementLabel (M6, W48)", () => {
  it.each([
    ["<button data-test>Start free trial</button>", 'button "Start free trial"'],
    ['<a data-test href="/pricing">Pricing</a>', 'link "Pricing"'],
    ["<h2 data-test>Our  plans\n</h2>", 'heading "Our plans"'],
    ['<label for="e">Email</label><input data-test id="e" type="email">', 'text field "Email"'],
    [
      '<input data-test type="search" aria-label="Search the shop">',
      'search field "Search the shop"',
    ],
    ['<input data-test type="submit" value="Send">', 'button "Send"'],
    ['<img data-test src="/a.png" alt="Logo">', 'image "Logo"'],
    [
      '<div data-test role="button" aria-labelledby="n"></div><span id="n">Close</span>',
      'button "Close"',
    ],
    ['<textarea data-test placeholder="Your message"></textarea>', 'text field "Your message"'],
    ['<a data-test href="/" title="Home"><svg></svg></a>', 'link "Home"'],
  ])("names %s", (html, label) => {
    expect(elementLabel(first(html))).toBe(label);
  });

  it("uses the role alone when nothing names it", () => {
    expect(elementLabel(first("<nav data-test><div></div></nav>"))).toBe("navigation");
  });

  it("falls back to the trimmed text in quotes", () => {
    expect(elementLabel(first("<p data-test>  Free shipping‮ on orders </p>"))).toBe(
      '"Free shipping on orders"',
    );
  });

  it("is empty when nothing is readable", () => {
    expect(elementLabel(first("<div data-test>  </div>"))).toBe("");
    expect(elementLabel(first('<img data-test src="/a.png" alt="">'))).toBe("");
  });

  it("never reads an inherited table entry as a role", () => {
    expect(elementLabel(first('<div data-test role="constructor">Hi</div>'))).toBe("constructor");
    expect(elementLabel(first("<toString data-test>Hi</toString>"))).toBe('"Hi"');
  });

  it(`stays within ${LIMITS.labelLength} characters, quotes and all`, () => {
    const label = elementLabel(first(`<button data-test>${"Go ".repeat(100)}</button>`));
    expect(Array.from(label)).toHaveLength(LIMITS.labelLength);
    expect(label.startsWith('button "Go Go')).toBe(true);
    expect(label.endsWith('…"')).toBe(true);
    const text = elementLabel(first(`<p data-test>${"😀".repeat(200)}</p>`));
    expect(Array.from(text)).toHaveLength(LIMITS.labelLength);
  });
});
