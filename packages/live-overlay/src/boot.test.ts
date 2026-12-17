import { beforeEach, describe, expect, it, vi } from "vitest";
import { boot } from "./boot";
import { startOverlay } from "./overlay";
import { installShim } from "./shim";

vi.mock("./shim", () => ({ installShim: vi.fn(() => ({ onHistoryChange: vi.fn() })) }));
vi.mock("./overlay", () => ({ startOverlay: vi.fn() }));

const CONFIG = {
  appOrigin: "https://squintreview.app",
  expiresAt: 1_900_000_000_000,
  upstreamOrigin: "https://acme.example",
};

type BootWindow = Parameters<typeof boot>[0];

/** A page on its own, in the app's frame, or in a frame of another page in that frame. */
function page(config: unknown, framed: boolean, depth: 1 | 2 = 1): BootWindow {
  const win: Record<string, unknown> = { __SQUINT_LIVE__: config };
  const app = {};
  win.parent = framed ? (depth === 1 ? app : { parent: app }) : win;
  win.top = framed ? app : win;
  return win as unknown as BootWindow;
}

beforeEach(() => {
  vi.mocked(installShim).mockClear();
  vi.mocked(startOverlay).mockClear();
});

describe("boot", () => {
  it("shims and starts the overlay in a frame", () => {
    const win = page(CONFIG, true);
    boot(win);
    expect(installShim).toHaveBeenCalledExactlyOnceWith(win, CONFIG);
    expect(startOverlay).toHaveBeenCalledOnce();
  });

  it("shims a ticket host opened on its own, and posts nothing (D-e)", () => {
    boot(page(CONFIG, false));
    expect(installShim).toHaveBeenCalledOnce();
    expect(startOverlay).not.toHaveBeenCalled();
  });

  it("shims a page framed deeper than the viewer's frame, and starts nothing there", () => {
    boot(page(CONFIG, true, 2));
    expect(installShim).toHaveBeenCalledOnce();
    expect(startOverlay).not.toHaveBeenCalled();
  });

  it("does nothing without a config", () => {
    boot(page(undefined, true));
    expect(installShim).not.toHaveBeenCalled();
    expect(startOverlay).not.toHaveBeenCalled();
  });

  it("starts nothing twice when the script runs again", () => {
    vi.mocked(installShim).mockReturnValueOnce(null);
    boot(page(CONFIG, true));
    expect(startOverlay).not.toHaveBeenCalled();
  });
});
