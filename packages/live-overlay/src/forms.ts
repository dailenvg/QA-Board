import { asciiLower } from "./ascii";
import { lockProperty, nativeMethod } from "./shim/lock";
import { effectiveTarget, opensNewContext } from "./targets";

/**
 * Form submissions aimed at a new tab (M10): `<form target="_blank">`, a
 * submitter's `formtarget`, a `<base target>`, by a click, Enter,
 * `requestSubmit()` or `form.submit()`. None reaches the browser, which
 * would open the ticket host in that tab. A GET to an http(s) URL becomes
 * `open {url}` with the query the browser would have built (the site's own
 * URLs mapped back to the site); anything else (a POST, a `mailto:` action)
 * is dropped, since there's no way to replay it in another tab. Forms that
 * stay in the frame are left alone. A form's own fields can shadow its
 * properties (`<input name="action">`), so attributes are read through the
 * native `getAttribute`.
 */

type FormWindow = Window & typeof globalThis;
type OpenTab = (href: string) => void;
type Submitter = HTMLElement | null;

/** How a submission would go, read as the browser reads it. */
interface Submission {
  newTab: boolean;
  method: "get" | "post" | "dialog";
  action: string;
}

function methodOf(value: string | null): Submission["method"] {
  const method = asciiLower(value ?? "");
  return method === "post" || method === "dialog" ? method : "get";
}

/** The submission's query, as a GET form builds it: each field's value, a file's name. */
function queryOf(win: FormWindow, form: HTMLFormElement, submitter: Submitter): string {
  const params = new win.URLSearchParams();
  new win.FormData(form, submitter ?? undefined).forEach((value, name) => {
    params.append(name, typeof value === "string" ? value : value.name);
  });
  return params.toString();
}

export function interceptForms(win: FormWindow, openTab: OpenTab): void {
  const getAttribute = nativeMethod(win.Element.prototype, "getAttribute");
  if (!getAttribute) return;
  const attribute = (element: Element, name: string) =>
    getAttribute.call(element, name) as string | null;
  /** The submitter's own `form*` attribute when it has one, else the form's. */
  const either = (form: HTMLFormElement, submitter: Submitter, own: string, formName: string) =>
    (submitter && attribute(submitter, own)) ?? attribute(form, formName);

  const submissionOf = (form: HTMLFormElement, submitter: Submitter): Submission => ({
    newTab: opensNewContext(
      win,
      effectiveTarget(win, either(form, submitter, "formtarget", "target"), attribute),
    ),
    method: methodOf(either(form, submitter, "formmethod", "method")),
    action: either(form, submitter, "formaction", "action") || win.document.URL,
  });

  /** True when the submission would open a new tab: it's then sent to the parent or dropped. */
  const divert = (form: HTMLFormElement, submitter: Submitter): boolean => {
    const submission = submissionOf(form, submitter);
    if (!submission.newTab || submission.method === "dialog") return false;
    if (submission.method === "get") {
      try {
        const url = new win.URL(submission.action, win.document.baseURI);
        if (url.protocol === "https:" || url.protocol === "http:") {
          url.search = queryOf(win, form, submitter);
          openTab(url.href);
        }
      } catch {
        // An action that doesn't parse, or fields that can't be read: dropped.
      }
    }
    return true;
  };

  win.addEventListener(
    "submit",
    (event) => {
      const form = event.target;
      if (!(form instanceof win.HTMLFormElement)) return;
      const submitter = event.submitter;
      // A form submitted without a button is its own submitter: the event says null, or the form.
      if (divert(form, submitter === form ? null : submitter)) event.preventDefault();
    },
    { capture: true },
  );

  const submit = nativeMethod(win.HTMLFormElement.prototype, "submit");
  if (!submit) return;
  lockProperty(win.HTMLFormElement.prototype, "submit", {
    value: function (this: HTMLFormElement) {
      if (!divert(this, null)) submit.call(this);
    },
  });
}
