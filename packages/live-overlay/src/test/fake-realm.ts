/**
 * Small stand-ins for the browser objects the shim patches. happy-dom shares
 * some prototypes (Element, History, the cookie accessor) between windows,
 * and the shim locks what it patches for good, so shim tests patch these
 * instead: one fresh realm per test. The real browser is the e2e suite's.
 */

export type ShimWindow = Window & typeof globalThis;

/** A cookie jar that keeps what a browser would from each write: name, value, and whether it's deleted. */
export class FakeJar {
  readonly writes: string[] = [];
  private readonly cookies = new Map<string, string>();

  constructor(private readonly now: () => number) {}

  write(text: string): void {
    this.writes.push(text);
    const [pair = "", ...attributes] = text.split(";");
    const equals = pair.indexOf("=");
    const name = equals === -1 ? "" : pair.slice(0, equals).trim();
    const value = equals === -1 ? pair.trim() : pair.slice(equals + 1).trim();
    const expires = attributes
      .map((attribute) => /^\s*expires=(.*)$/i.exec(attribute)?.[1])
      .filter((date): date is string => date !== undefined)
      .map((date) => Date.parse(date));
    if (expires.length > 0 && (expires[expires.length - 1] ?? 0) <= this.now()) {
      this.cookies.delete(name);
    } else this.cookies.set(name, value);
  }

  read(): string {
    const pairs: string[] = [];
    this.cookies.forEach((value, name) => pairs.push(name ? `${name}=${value}` : value));
    return pairs.join("; ");
  }
}

export function cookieRealm(now: () => number) {
  const jar = new FakeJar(now);
  const storeCalls: unknown[] = [];
  const deleteCalls: unknown[] = [];
  class Document {
    get cookie(): string {
      return jar.read();
    }
    set cookie(value: string) {
      jar.write(String(value));
    }
  }
  class CookieStore {
    set(init: unknown): Promise<void> {
      storeCalls.push(init);
      return Promise.resolve();
    }
    delete(init: unknown): Promise<void> {
      deleteCalls.push(init);
      return Promise.resolve();
    }
  }
  const document = new Document();
  const cookieStore = new CookieStore();
  const win = { Document, document, CookieStore, cookieStore } as unknown as ShimWindow;
  return { win, jar, document: document, cookieStore, storeCalls, deleteCalls };
}
