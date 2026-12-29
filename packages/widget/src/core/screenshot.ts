import type { Point } from "./geometry";
import { addDefinitions } from "./screenshot-definitions";
import { BLANK, embedImages } from "./screenshot-files";
import { fontCss } from "./screenshot-fonts";
import { layoutCss } from "./screenshot-layout";
import { createNodeFilter, eachCopied, linkIconsByHref, svgsIn } from "./screenshot-nodes";
import { shareStyles } from "./screenshot-styles";
import { MAX_SCREENSHOT_BYTES } from "./types";

export interface CaptureOptions {
  /** Node, or nodes, to leave out of the capture (the widget host). */
  exclude: Element | readonly Element[];
  maxBytes?: number;
  timeoutMs?: number;
}

export interface ScreenshotOptions extends CaptureOptions {
  /** Optional pin location (viewport coordinates) to mark on the image. */
  marker?: Point | null;
}

/**
 * Why a capture failed: it took too long, the browser wouldn't let the page read it, no size of
 * it fit the budget, or anything else.
 */
export type ScreenshotFailure = "timeout" | "blocked" | "too-large" | "other";

export type ScreenshotResult = { dataUrl: string } | { failed: ScreenshotFailure; error: unknown };

const DOWNSCALE_STEPS = [1, 0.75, 0.5, 0.35, 0.25, 0.15] as const;
const DEFAULT_TIMEOUT_MS = 10_000;
/** The longest a capture waits on the page's fonts, which load together. */
const FONTS_TIMEOUT_MS = 2_500;
/** Longer than Safari takes to decode a large mask, which it leaves out until then. */
const MASKS_MS = 1_000;
const MARKER_COLOR = "#c2410c";

/** Decoded byte length of a base64 data URL. */
export function estimateDataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer = 0;
  const late = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(
      () => reject(new DOMException("Screenshot timed out", "TimeoutError")),
      ms,
    );
  });
  return Promise.race([promise, late]).finally(() => window.clearTimeout(timer));
}

function pageBackground(doc: Document): string {
  for (const element of [doc.body, doc.documentElement]) {
    const color = getComputedStyle(element).backgroundColor;
    if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") return color;
  }
  return "#ffffff";
}

function newCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  return canvas;
}

/**
 * The page's elements on screen, copied with their styles and none of their files. Nothing in
 * here waits for one, so what's measured is what's copied.
 */
async function copyPage(exclude: ReadonlySet<Node>, fonts: string) {
  const root = document.documentElement;
  // Its own `toSvg` would embed the images too, and never ask again for one that was slow once.
  const { cloneNode } = await import("html-to-image/es/clone-node.js");
  const filter = createNodeFilter(root, exclude);
  // The copy has no scroll position: it's moved up by the page's instead.
  const place = {
    width: `${window.innerWidth}px`,
    height: `${window.innerHeight}px`,
    transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)`,
    transformOrigin: "top left",
  };
  const styles = shareStyles(root, filter);
  const undo = [styles.restore];
  try {
    const css = [fonts, styles.css, layoutCss(root, filter)].join("\n");
    const posters: string[] = [];
    const scopes: (Document | ShadowRoot)[] = [document];
    eachCopied(root, filter, (element) => {
      if (element.shadowRoot) scopes.push(element.shadowRoot);
      if (element instanceof HTMLVideoElement && !element.currentSrc) posters.push(element.poster);
      undo.push(...svgsIn(element).map(linkIconsByHref));
    });
    const copy = (await cloneNode(
      root,
      {
        filter,
        includeStyleProperties: styles.names,
        // A video's poster is blank here, and embedded with the other images.
        imagePlaceholder: BLANK,
        fetchRequestInit: { signal: AbortSignal.abort(new Error("")) },
      },
      true,
    )) as HTMLElement;
    Object.assign(copy.style, place);
    return { copy, css, posters, scopes };
  } finally {
    undo.forEach((step) => step());
  }
}

/** The page's fonts for its copy; none (in an old browser, say) still leaves a picture. */
async function pageFonts(): Promise<string> {
  try {
    const signal = AbortSignal.timeout(FONTS_TIMEOUT_MS);
    return await fontCss((url) => fetch(url, { signal }));
  } catch {
    return "";
  }
}

async function renderViewport(exclude: Element | readonly Element[]): Promise<HTMLCanvasElement> {
  const { innerWidth: width, innerHeight: height } = window;
  const excluded = new Set<Node>(Array.isArray(exclude) ? exclude : [exclude as Element]);
  const { copy, css, posters, scopes } = await copyPage(excluded, await pageFonts());
  addDefinitions(copy, scopes);
  const { behind, hasLateMasks } = await embedImages(copy, posters);
  const style = document.createElement("style");
  style.textContent = css;
  copy.prepend(style);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<foreignObject width="100%" height="100%">` +
    `${new XMLSerializer().serializeToString(copy)}${behind}</foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = newCanvas(width, height);
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  context.fillStyle = pageBackground(document);
  const draw = () => {
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0);
  };
  draw();
  if (hasLateMasks) {
    await new Promise((resolve) => window.setTimeout(resolve, MASKS_MS));
    draw();
  }
  return canvas;
}

function drawMarker(canvas: HTMLCanvasElement, marker: Point): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const scale = canvas.width / window.innerWidth;
  context.beginPath();
  context.arc(marker.x * scale, marker.y * scale, 9 * scale, 0, Math.PI * 2);
  context.fillStyle = MARKER_COLOR;
  context.fill();
  context.lineWidth = 3 * scale;
  context.strokeStyle = "#ffffff";
  context.stroke();
}

function scaled(source: HTMLCanvasElement, factor: number): HTMLCanvasElement {
  if (factor === 1) return source;
  const canvas = newCanvas(source.width * factor, source.height * factor);
  canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function encodeWithinBudget(canvas: HTMLCanvasElement, maxBytes: number): string | null {
  for (const factor of DOWNSCALE_STEPS) {
    const dataUrl = scaled(canvas, factor).toDataURL("image/png");
    if (estimateDataUrlBytes(dataUrl) <= maxBytes) return dataUrl;
  }
  return null;
}

/** What each kind of error says about a capture; any other is `other`. */
const FAILURES: Partial<Record<string, ScreenshotFailure>> = {
  TimeoutError: "timeout",
  SecurityError: "blocked",
  QuotaExceededError: "too-large",
};

/**
 * Captures the visible viewport as a PNG data URL, or says why it couldn't. Never throws. An
 * image or font that's slow, or that the page may not read, is left blank or drawn in the next
 * font rather than failing the whole. `mark` draws on the picture before it's encoded.
 */
export async function captureViewportResult(
  options: CaptureOptions,
  mark?: (canvas: HTMLCanvasElement) => void,
): Promise<ScreenshotResult> {
  try {
    const canvas = await withTimeout(
      renderViewport(options.exclude),
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    mark?.(canvas);
    const dataUrl = encodeWithinBudget(canvas, options.maxBytes ?? MAX_SCREENSHOT_BYTES);
    if (!dataUrl) throw new DOMException("Screenshot over its budget", "QuotaExceededError");
    return { dataUrl };
  } catch (error) {
    // An image that won't load rejects with its event, which has no name.
    return { failed: FAILURES[(error as Error | null)?.name ?? ""] ?? "other", error };
  }
}

/**
 * `captureViewportResult` for a caller that sends its comment either way: null, with a warning in
 * the console, when it failed.
 */
export async function captureViewport(options: ScreenshotOptions): Promise<string | null> {
  const { marker } = options;
  const result = await captureViewportResult(options, (canvas) => {
    if (marker) drawMarker(canvas, marker);
  });
  if ("dataUrl" in result) return result.dataUrl;
  console.warn("[pinpoint] Screenshot failed; submitting without it.", result.error);
  return null;
}
