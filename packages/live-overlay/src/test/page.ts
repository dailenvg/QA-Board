import { Window as HappyWindow } from "happy-dom";

/**
 * A fresh happy-dom window for one test, typed as the DOM's own `Window`, so
 * tests use the same types as the code under test. Close it after the test.
 */

export type PageWindow = Window & typeof globalThis;

export interface TestPage {
  win: PageWindow;
  doc: Document;
  close: () => Promise<void>;
}

export const TICKET_ORIGIN = "https://tabc.live.squintreview.app";

export function openPage(
  url = `${TICKET_ORIGIN}/`,
  html = "",
  size: { width: number; height: number } = { width: 1000, height: 800 },
): TestPage {
  const happy = new HappyWindow({ url, ...size });
  const win = happy as unknown as PageWindow;
  win.document.body.innerHTML = html;
  return { win, doc: win.document, close: () => happy.happyDOM.close() };
}

/** Dispatches a bubbling, cancelable mouse or pointer event, as a person's input would be. */
export function fire(target: Element, type: string, init: PointerEventInit = {}): MouseEvent {
  const view = target.ownerDocument.defaultView as PageWindow;
  const Kind = type.startsWith("pointer") ? view.PointerEvent : view.MouseEvent;
  const event = new Kind(type, { bubbles: true, cancelable: true, detail: 1, ...init });
  target.dispatchEvent(event);
  return event;
}

/** A plain event of `type` from the page's own realm. */
export function plainEvent(win: PageWindow, type: string, bubbles = true): Event {
  return new win.Event(type, { bubbles, cancelable: true });
}
