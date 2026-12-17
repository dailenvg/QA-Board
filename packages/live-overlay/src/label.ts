import { LIMITS } from "./protocol";

/**
 * A short name for the element a pin sits on (M6, W48): its role in plain
 * words and its accessible name, `button "Start free trial"`; the role alone
 * when it has no name; else its text in quotes. At most `LIMITS.labelLength`
 * characters. It's text from the client's page: the app cleans it again and
 * only ever renders it as text (§4.14).
 */

/** ARIA roles in the words people use (W48: `text field`, not `textbox`). */
const ROLE_WORDS: Record<string, string> = {
  button: "button",
  link: "link",
  heading: "heading",
  textbox: "text field",
  searchbox: "search field",
  combobox: "combo box",
  listbox: "list box",
  checkbox: "checkbox",
  radio: "radio button",
  switch: "switch",
  slider: "slider",
  spinbutton: "number field",
  img: "image",
  tab: "tab",
  menuitem: "menu item",
  option: "option",
  navigation: "navigation",
  main: "main content",
  dialog: "dialog",
  list: "list",
  listitem: "list item",
  table: "table",
  form: "form",
  figure: "figure",
  article: "article",
  region: "section",
};

/** Roles whose name comes from their content when nothing else names them. */
const NAMED_BY_CONTENT = new Set([
  "button",
  "link",
  "heading",
  "tab",
  "menuitem",
  "option",
  "checkbox",
  "radio",
  "switch",
  "listitem",
]);

const INPUT_ROLES: Record<string, string> = {
  button: "button",
  submit: "button",
  reset: "button",
  image: "button",
  checkbox: "checkbox",
  radio: "radio",
  range: "slider",
  number: "spinbutton",
  search: "searchbox",
};

/** Input types with no text to type. */
const NOT_TEXT_INPUTS = new Set(["hidden", "file", "color", "date", "time", "datetime-local"]);

const TAG_ROLES: Record<string, string> = {
  button: "button",
  textarea: "textbox",
  h1: "heading",
  h2: "heading",
  h3: "heading",
  h4: "heading",
  h5: "heading",
  h6: "heading",
  nav: "navigation",
  main: "main",
  dialog: "dialog",
  ul: "list",
  ol: "list",
  li: "listitem",
  table: "table",
  figure: "figure",
  article: "article",
  option: "option",
};

/** Bidi marks, embeddings, overrides and isolates. */
const BIDI = /[؜‎‏‪-‮⁦-⁩]/g;
const CONTROLS = /\p{Cc}/gu;
/** How much of an element's text is read before it's cut (a whole page's text can be huge). */
const TEXT_READ_LIMIT = 1000;

/** Readable text: no control or bidi characters, one space between words. */
export function plainText(text: string): string {
  return text
    .slice(0, TEXT_READ_LIMIT)
    .replace(BIDI, "")
    .replace(CONTROLS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** `table[key]`, never something inherited (`constructor`, `toString`). */
function lookUp(table: Record<string, string>, key: string): string | null {
  return Object.prototype.hasOwnProperty.call(table, key) ? (table[key] ?? null) : null;
}

function implicitRole(element: Element): string | null {
  const tag = element.localName;
  if ((tag === "a" || tag === "area") && element.hasAttribute("href")) return "link";
  if (tag === "img") return element.getAttribute("alt") === "" ? null : "img";
  if (tag === "select") return (element as HTMLSelectElement).multiple ? "listbox" : "combobox";
  if (tag === "form") return element.hasAttribute("aria-label") ? "form" : null;
  if (tag === "section") return element.hasAttribute("aria-label") ? "region" : null;
  if (tag === "input") {
    const type = (element.getAttribute("type") ?? "text").toLowerCase();
    if (NOT_TEXT_INPUTS.has(type)) return null;
    return lookUp(INPUT_ROLES, type) ?? "textbox";
  }
  return lookUp(TAG_ROLES, tag);
}

/** The first token of `role` when it reads as a role word, else the element's own role. */
function roleOf(element: Element): string | null {
  const explicit = (
    (element.getAttribute("role") ?? "").trim().split(/\s+/)[0] ?? ""
  ).toLowerCase();
  return /^[a-z]{1,24}$/.test(explicit) ? explicit : implicitRole(element);
}

function textOf(element: Element | null): string {
  return element ? plainText(element.textContent ?? "") : "";
}

function labelledBy(element: Element): string {
  const ids = (element.getAttribute("aria-labelledby") ?? "").trim().split(/\s+/);
  return ids
    .filter(Boolean)
    .map((id) => textOf(element.ownerDocument.getElementById(id)))
    .filter(Boolean)
    .join(" ");
}

/** The text of a form field's `<label>`s. */
function fieldLabels(element: Element): string {
  const labels = (element as HTMLInputElement).labels;
  if (!labels) return "";
  return Array.prototype.map
    .call(labels, (label: Element) => textOf(label))
    .filter(Boolean)
    .join(" ");
}

function attributeText(element: Element, name: string): string {
  return plainText(element.getAttribute(name) ?? "");
}

/** The accessible name, by the main steps of the accname rules. */
function nameOf(element: Element, role: string | null): string {
  const tag = element.localName;
  const field = tag === "input" || tag === "textarea" || tag === "select";
  const isButtonInput = tag === "input" && role === "button";
  return (
    labelledBy(element) ||
    attributeText(element, "aria-label") ||
    (field && !isButtonInput ? fieldLabels(element) : "") ||
    (tag === "img" || tag === "area" ? attributeText(element, "alt") : "") ||
    (isButtonInput ? attributeText(element, "value") || attributeText(element, "alt") : "") ||
    (role && NAMED_BY_CONTENT.has(role) ? textOf(element) : "") ||
    attributeText(element, "title") ||
    (field ? attributeText(element, "placeholder") : "")
  );
}

/** `prefix` and `"text"`, the text cut with an ellipsis so the whole stays within the cap. */
function quoted(prefix: string, text: string): string {
  const room = LIMITS.labelLength - prefix.length - 2;
  const characters = Array.from(text);
  const fitted =
    characters.length <= room ? text : `${characters.slice(0, Math.max(0, room - 1)).join("")}…`;
  return `${prefix}"${fitted}"`;
}

/** The element's label for the app, or "" when nothing readable names it. */
export function elementLabel(element: Element): string {
  const role = roleOf(element);
  const word = role ? (lookUp(ROLE_WORDS, role) ?? role) : null;
  const name = nameOf(element, role);
  if (word && name) return quoted(`${word} `, name);
  if (word) return word;
  const text = textOf(element);
  return text ? quoted("", text) : "";
}
