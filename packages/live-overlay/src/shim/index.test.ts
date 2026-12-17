import { describe, expect, it, vi } from "vitest";
import type { ShimWindow } from "../test/fake-realm";
import { installShim } from "./index";
import { installCookieShim } from "./cookies";

const history = vi.hoisted(() => ({ changed: () => {} }));

vi.mock("./cookies", () => ({ installCookieShim: vi.fn() }));
vi.mock("./referrer", () => ({ installReferrerShim: vi.fn() }));
vi.mock("./service-worker", () => ({ installServiceWorkerShim: vi.fn() }));
vi.mock("./network", () => ({ installNetworkShim: vi.fn() }));
vi.mock("./history", () => ({
  installHistoryShim: (_win: unknown, _origin: string, onChange: () => void) => {
    history.changed = onChange;
  },
}));

const CONFIG = {
  appOrigin: "https://squintreview.app",
  expiresAt: 1_900_000_000_000,
  upstreamOrigin: "https://acme.example",
};

describe("installShim", () => {
  it("patches a window once, however many times the script runs", () => {
    const win = {} as ShimWindow;
    expect(installShim(win, CONFIG)).not.toBeNull();
    expect(installShim(win, CONFIG)).toBeNull();
    expect(installCookieShim).toHaveBeenCalledOnce();
  });

  it("tells every history listener, and a failing one breaks nothing", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const shim = installShim({} as ShimWindow, CONFIG);
    const after = vi.fn();
    shim?.onHistoryChange(() => {
      throw new Error("boom");
    });
    shim?.onHistoryChange(after);
    expect(() => history.changed()).not.toThrow();
    expect(after).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
  });
});
