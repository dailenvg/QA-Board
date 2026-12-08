// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CORAL_RED, MINT_GREEN } from "@/lib/brand-palette";
import { REACTION_IDS, type ReactionId } from "@/lib/reactions/reaction-set";
import { BODY_PATH, BRAND } from "./paths";
import { STICKERS } from "./sticker-art";
import { SquiggySticker, type SquiggyStickerProps } from "./SquiggySticker";
import {
  CLOUD_CIRCLES,
  CLOUD_DOT,
  CLOUD_GAP_WIDTH,
  CLOUD_TRANSFORM,
  HAND_CUFF_PATH,
  HAND_GAP_WIDTH,
  HAND_PATH,
  HAND_SCALE,
  STICKER_EDGE_WIDTH,
  STICKER_VIEWBOX,
  STICKER_WHITE,
  STICKER_YELLOW,
  THUMB_DOWN_TRANSFORM,
  THUMB_UP_TRANSFORM,
} from "./stickers-paths";

// Counts the sticker's renders: each one creates its <svg> element once.
const svgs = vi.hoisted(() => ({ count: 0 }));
vi.mock("react/jsx-dev-runtime", async (importOriginal) => {
  const actual =
    await importOriginal<Record<string, (type: unknown, ...rest: unknown[]) => unknown>>();
  return {
    ...actual,
    jsxDEV: (type: unknown, ...rest: unknown[]) => {
      if (type === "svg") svgs.count += 1;
      return actual.jsxDEV?.(type, ...rest);
    },
  };
});
vi.mock("react/jsx-runtime", async (importOriginal) => {
  const actual =
    await importOriginal<Record<string, (type: unknown, ...rest: unknown[]) => unknown>>();
  const counted =
    (create: ((type: unknown, ...rest: unknown[]) => unknown) | undefined) =>
    (type: unknown, ...rest: unknown[]) => {
      if (type === "svg") svgs.count += 1;
      return create?.(type, ...rest);
    };
  return { ...actual, jsx: counted(actual.jsx), jsxs: counted(actual.jsxs) };
});

function markup(props: SquiggyStickerProps): string {
  return renderToStaticMarkup(createElement(SquiggySticker, props));
}

/** The `data-part`s a sticker draws, in order. */
function parts(reaction: ReactionId, size: 20 | 32 = 20): string[] {
  return [...markup({ reaction, size }).matchAll(/data-part="([^"]+)"/g)].map((m) => m[1] ?? "");
}

/** The markup of one part (the element and everything in it, up to its closing tag). */
function part(html: string, name: string): string {
  const start = html.indexOf(`data-part="${name}"`);
  return start < 0 ? "" : html.slice(start, html.indexOf("</g>", start));
}

describe("SquiggySticker's art", () => {
  it.each([
    ["love", ["edge", "body", "heart-eyes"]],
    ["agree", ["edge", "body", "open-eyes", "thumb-up"]],
    ["hmm", ["edge", "body", "glance-eyes", "cloud"]],
    ["wow", ["edge", "body", "star-eyes"]],
    ["good", ["edge", "body", "check-eyes"]],
    ["dislike", ["edge", "body", "worried-eyes", "thumb-down"]],
  ] as const)("draws %s's own parts, in order", (reaction, expected) => {
    expect(parts(reaction)).toEqual(expected);
  });

  it("paints every body Squint blue but Dislike's, which is the theme's danger red", () => {
    for (const id of REACTION_IDS) {
      const body = id === "dislike" ? "var(--danger)" : BRAND.body;
      expect(markup({ reaction: id, size: 20 }), id).toContain(`style="color:${body}"`);
      expect(markup({ reaction: id, size: 20 }), id).toContain(
        `<path data-part="body" d="${BODY_PATH}" fill="currentColor"`,
      );
    }
  });

  it("die-cuts every sticker with one white edge round the body and its prop", () => {
    for (const id of REACTION_IDS) {
      const edge = part(markup({ reaction: id, size: 20 }), "edge");
      expect(edge, id).toContain(`fill="${STICKER_WHITE}" stroke="${STICKER_WHITE}"`);
      expect(edge, id).toContain(`stroke-width="${STICKER_EDGE_WIDTH}"`);
    }
  });

  it("keylines red hearts in white, and draws yellow stars and Mint checks", () => {
    expect(part(markup({ reaction: "love", size: 20 }), "heart-eyes")).toContain(
      `fill="${CORAL_RED}" stroke="${STICKER_WHITE}"`,
    );
    expect(part(markup({ reaction: "wow", size: 20 }), "star-eyes")).toContain(
      `fill="${STICKER_YELLOW}"`,
    );
    expect(part(markup({ reaction: "good", size: 20 }), "check-eyes")).toContain(
      `stroke="${MINT_GREEN}"`,
    );
  });

  it("draws marks in white on the blue, and in --card on Dislike's red", () => {
    expect(STICKERS.agree.mark).toBe(STICKER_WHITE);
    expect(part(markup({ reaction: "agree", size: 20 }), "open-eyes")).toContain(
      `fill:${STICKER_WHITE}`,
    );
    const worried = part(markup({ reaction: "dislike", size: 20 }), "worried-eyes");
    expect(worried).toContain("fill:var(--card)");
    expect(worried).not.toContain(STICKER_WHITE);
  });

  it.each([
    ["agree", "thumb-up", STICKER_WHITE],
    ["dislike", "thumb-down", "var(--card)"],
  ] as const)(
    "draws %s's hand white like the cloud: a gap in its mark color, then the body's outline",
    (reaction, name, gap) => {
      const html = markup({ reaction, size: 20 });
      const hand = html.slice(html.indexOf(`data-part="${name}"`));
      const gapAt = hand.indexOf(`fill:${gap};stroke:${gap}`);
      const outlineAt = hand.indexOf('fill="currentColor" stroke="currentColor"');
      expect(gapAt).toBeGreaterThan(-1);
      expect(outlineAt).toBeGreaterThan(gapAt);
      expect(hand).toContain(`<g style="fill:${STICKER_WHITE}"><path d="${HAND_PATH}">`);
      expect(hand).toContain(`d="${HAND_CUFF_PATH}"`);
      expect(part(html, "edge")).toContain(
        `stroke-width="${(STICKER_EDGE_WIDTH + HAND_GAP_WIDTH) / HAND_SCALE}"`,
      );
    },
  );

  it("draws the cloud's trailing dot at 32px only", () => {
    const dot = `cx="${CLOUD_DOT.cx}" cy="${CLOUD_DOT.cy}" r="${CLOUD_DOT.r}"`;
    expect(markup({ reaction: "hmm", size: 20 })).not.toContain(dot);
    expect(markup({ reaction: "hmm", size: 32 })).toContain(dot);
  });

  it("draws no two reactions alike", () => {
    const drawn = REACTION_IDS.map((id) =>
      markup({ reaction: id, size: 20 }).replace(/data-reaction="\w+"/, ""),
    );
    expect(new Set(drawn).size).toBe(REACTION_IDS.length);
  });

  it("draws at its size, hidden from assistive tech", () => {
    const html = markup({ reaction: "hmm", size: 32, className: "shrink-0" });
    expect(html).toMatch(/^<svg [^>]*width="32" height="32"/);
    expect(html).toContain(`viewBox="${STICKER_VIEWBOX}"`);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('class="shrink-0"');
  });
});

type Box = { left: number; top: number; right: number; bottom: number };

/** An SVG transform list of translate, rotate and scale, as a point mapping (rightmost first). */
function placement(transform: string) {
  const steps = [...transform.matchAll(/(translate|rotate|scale)\(([^)]*)\)/g)].map(
    ([, op = "", args = ""]) => ({
      op,
      n: args
        .trim()
        .split(/[\s,]+/)
        .map(Number),
    }),
  );
  const map = (x: number, y: number) =>
    steps.reduceRight<readonly [number, number]>(
      ([px, py], { op, n: [a = 0, b] }) => {
        if (op === "translate") return [px + a, py + (b ?? 0)];
        if (op === "scale") return [px * a, py * (b ?? a)];
        const t = (a * Math.PI) / 180;
        return [px * Math.cos(t) - py * Math.sin(t), px * Math.sin(t) + py * Math.cos(t)];
      },
      [x, y],
    );
  const scale = steps
    .filter(({ op }) => op === "scale")
    .reduce((product, { n: [a = 1] }) => product * Math.abs(a), 1);
  return { map, scale };
}

/** Points along a circular arc (SVG's A with equal radii and no rotation) from x0,y0. */
function arcPoints(x0: number, y0: number, n: number[]): Array<[number, number]> {
  const [radius = 0, , , large = 0, sweep = 0, x = 0, y = 0] = n;
  const hx = (x0 - x) / 2;
  const hy = (y0 - y) / 2;
  const r = Math.max(radius, Math.hypot(hx, hy));
  const along =
    (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (r * r) / (hx * hx + hy * hy) - 1));
  const cx = along * hy + (x0 + x) / 2;
  const cy = -along * hx + (y0 + y) / 2;
  const start = Math.atan2(y0 - cy, x0 - cx);
  let turn = Math.atan2(y - cy, x - cx) - start;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  return Array.from({ length: 21 }, (_, i) => {
    const t = start + (turn * i) / 20;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)] as [number, number];
  });
}

/** Points along a path of M, H, V, L, C, A and Z (absolute), its curves and arcs sampled. */
function pathPoints(d: string): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let x = 0;
  let y = 0;
  for (const [, command = "", args = ""] of d.matchAll(/([MLHVACZ])([^MLHVACZ]*)/g)) {
    const n = (args.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (command === "H") x = n[0] ?? x;
    else if (command === "V") y = n[0] ?? y;
    else if (command === "A") {
      points.push(...arcPoints(x, y, n));
      [x, y] = [n[5] ?? x, n[6] ?? y];
    } else if (command === "C") {
      for (let i = 0; i + 5 < n.length; i += 6) {
        const [x1 = 0, y1 = 0, x2 = 0, y2 = 0, x3 = 0, y3 = 0] = n.slice(i, i + 6);
        for (let t = 0.05; t <= 1.0001; t += 0.05) {
          const u = 1 - t;
          points.push([
            u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
            u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
          ]);
        }
        [x, y] = [x3, y3];
      }
      continue;
    } else if (command === "Z") continue;
    else {
      for (let i = 0; i + 1 < n.length; i += 2) points.push([n[i] ?? 0, n[i + 1] ?? 0]);
      [x, y] = points.at(-1) ?? [x, y];
      continue;
    }
    points.push([x, y]);
  }
  return points;
}

/** Points round a circle, which bound it closely however it's turned. */
function circlePoints({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  return Array.from({ length: 36 }, (_, i) => {
    const t = (i * Math.PI) / 18;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)] as [number, number];
  });
}

function grow(box: Box, by: number): Box {
  return { left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by };
}

function boxOf(points: ReadonlyArray<readonly [number, number]>): Box {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
}

describe("SquiggySticker's box", () => {
  const [left = 0, top = 0, width = 0, height = 0] = STICKER_VIEWBOX.split(" ").map(Number);
  const view: Box = { left, top, right: left + width, bottom: top + height };
  const inside = (box: Box) =>
    box.left >= view.left &&
    box.top >= view.top &&
    box.right <= view.right &&
    box.bottom <= view.bottom;
  /** Outside the cloud: half the die-cut edge, or half the gap round it, whichever is wider. */
  const cloudHalo = Math.max(STICKER_EDGE_WIDTH, CLOUD_GAP_WIDTH) / 2;
  /** Outside a hand: its gap, then the die-cut edge beyond it. */
  const handHalo = (STICKER_EDGE_WIDTH + HAND_GAP_WIDTH) / 2;

  it("fits the body and its white edge", () => {
    expect(inside(grow(boxOf(pathPoints(BODY_PATH)), STICKER_EDGE_WIDTH / 2))).toBe(true);
  });

  it("fits the thought cloud, its trailing dot and its edge", () => {
    const { map } = placement(CLOUD_TRANSFORM);
    const circles = [...CLOUD_CIRCLES, CLOUD_DOT];
    const box = boxOf(circles.flatMap(circlePoints).map(([x, y]) => map(x, y)));
    expect(inside(grow(box, cloudHalo))).toBe(true);
  });

  it.each([
    ["thumbs up", THUMB_UP_TRANSFORM],
    ["thumbs down", THUMB_DOWN_TRANSFORM],
  ])("fits the %s hand, its gap and its edge", (_name, transform) => {
    const { map, scale } = placement(transform);
    expect(scale).toBe(HAND_SCALE);
    const hand = [HAND_PATH, HAND_CUFF_PATH].flatMap(pathPoints);
    expect(inside(grow(boxOf(hand.map(([x, y]) => map(x, y))), handHalo))).toBe(true);
  });
});

describe("SquiggySticker's memo", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

  afterEach(() => act(() => root.render(null)));

  it("skips a render when its props are equal, and renders again when they change", () => {
    const props: SquiggyStickerProps = { reaction: "wow", size: 20 };
    act(() => root.render(createElement(SquiggySticker, { ...props })));
    const first = svgs.count;
    expect(first).toBeGreaterThan(0);

    act(() => root.render(createElement(SquiggySticker, { ...props })));
    expect(svgs.count).toBe(first);

    act(() => root.render(createElement(SquiggySticker, { ...props, reaction: "good" })));
    expect(svgs.count).toBe(first + 1);
    expect(container.querySelector("svg")?.getAttribute("data-reaction")).toBe("good");
  });
});
