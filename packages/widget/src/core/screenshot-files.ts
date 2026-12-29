/**
 * A copy's images, which it can't load itself: each fetched and written into it. Done here rather
 * than by html-to-image, which waits for an element's background before it asks for the images
 * inside, and never asks again for one that failed.
 */

/** The longest a capture waits to read any one image: the picture goes without a slower one. */
const IMAGE_TIMEOUT_MS = 2_500;
/** The longest it waits, before that, for one the page itself is still without. */
const LATE_IMAGE_TIMEOUT_MS = 1_500;

/** What's drawn for an image that's missing. The name in its address tells it from a page's own. */
export const BLANK =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7#squint";

/** Drawn full size, as only that readies the file, but showing none of it. */
const BEHIND =
  "position:absolute;top:0;left:0;z-index:-1;opacity:.01;clip-path:inset(0 calc(100% - 1px) calc(100% - 1px) 0)";

const IMAGE_STYLES = ["background-image", "mask-image", "-webkit-mask-image"];

export function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Unreadable file"));
    reader.readAsDataURL(blob);
  });
}

async function fetchImage(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
  const file = await response.blob();
  // An error's page isn't an image, and would be drawn as a broken one.
  return response.ok && !file.type.startsWith("text/") ? toDataUrl(file) : BLANK;
}

export interface EmbeddedImages {
  /** What to draw behind the copy for its backgrounds to be there. */
  behind: string;
  /** Whether it has masks that may not be there the first time it's drawn. */
  hasLateMasks: boolean;
}

/**
 * Waits for the page to have an image. A new one of it is complete at once if it does, and
 * otherwise joins the page's own download: asking apart for files that never come would hold
 * every connection to their site, and leave none for the others.
 */
function loadedOnPage(url: string): Promise<void> {
  const image = new Image();
  image.src = url;
  if (image.complete) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Not an image"));
    window.setTimeout(() => reject(new Error("Too slow")), LATE_IMAGE_TIMEOUT_MS);
  }).finally(() => {
    image.src = "";
  });
}

/** Gets files once each, as data URLs, `BLANK` for one that doesn't come. */
function imageLoader(): (url: string) => Promise<string> {
  const files = new Map<string, Promise<string>>();
  const get = async (url: string) => {
    if (url.startsWith("data:")) return url;
    try {
      await loadedOnPage(url);
      return await fetchImage(url);
    } catch {
      return BLANK;
    }
  };
  return (url) => {
    const file = files.get(url) ?? get(url);
    files.set(url, file);
    return file;
  };
}

/**
 * Writes every image of `copy` into it. `posters` are those of its unplayed videos, in order.
 */
export async function embedImages(copy: Element, posters: string[]): Promise<EmbeddedImages> {
  const load = imageLoader();
  const backgrounds = new Set<string>();
  let hasLateMasks = false;

  const embedStyle = async (style: CSSStyleDeclaration, name: string) => {
    let value = style.getPropertyValue(name);
    const urls = Array.from(value.matchAll(/url\("([^#].*?)"\)/g), ([, url]) => url as string);
    const loaded = await Promise.all(urls.map(load));
    loaded.forEach((file, index) => {
      value = value.replace(urls[index] as string, () => file);
      if (/^data:image\/(?!svg)[^,]*;base64,/.test(file) && file !== BLANK) {
        if (name === "background-image") backgrounds.add(file);
        else hasLateMasks = true;
      }
    });
    if (urls.length > 0) style.setProperty(name, value);
  };
  const embedSource = async (element: Element) => {
    // By name: a frame's elements aren't of this window's classes.
    if (element.localName === "img") {
      const image = element as HTMLImageElement;
      const url = image.src === BLANK ? posters.shift() : image.src;
      for (const name of ["srcset", "loading"]) image.removeAttribute(name);
      // Safari draws a page before its large photos are decoded, unless told to wait for them.
      image.decoding = "sync";
      if (url) image.src = await load(url);
    } else if (element.localName === "image") {
      const url = (element as SVGImageElement).href.baseVal;
      if (url) element.setAttribute("href", await load(url));
    }
  };

  await Promise.all(
    [copy, ...copy.querySelectorAll("*")].flatMap((element) => {
      const { style } = element as HTMLElement;
      return [
        embedSource(element),
        ...(style ? IMAGE_STYLES.map((name) => embedStyle(style, name)) : []),
      ];
    }),
  );
  // A background can't be told to wait, but is ready once an image with its file is. A mask isn't.
  const behind = Array.from(
    backgrounds,
    (file) =>
      `<img xmlns="http://www.w3.org/1999/xhtml" style="${BEHIND}" decoding="sync" src="${file}"/>`,
  ).join("");
  return { behind, hasLateMasks };
}
