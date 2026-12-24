// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SITE_ACCESS_COPY } from "@/lib/live/site-access-copy";
import type { SiteAccessEntry } from "@/lib/live/site-access-schema";
import { useSiteAccessDialog, type SiteAccessController } from "./use-site-access-dialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({
  fetchSiteAccess: vi.fn(),
  saveSiteAccess: vi.fn(),
  removeSiteAccess: vi.fn(),
}));

vi.mock("@/lib/workspace-client/site-access", () => api);

const SAVED: SiteAccessEntry[] = [
  { kind: "vercel", updatedAt: 1, updatedBy: "Ana", readable: true },
  { kind: "header", updatedAt: 1, updatedBy: null, readable: true, headerName: "X-Preview" },
];

let container: HTMLDivElement;
let root: Root;
let ctrl: SiteAccessController;
const toast = vi.fn();
const onClose = vi.fn();
const onChanged = vi.fn();

/** Hands each render's state to the test. */
function Harness({ onCtrl }: { onCtrl: (next: SiteAccessController) => void }) {
  onCtrl(useSiteAccessDialog({ projectId: "p1", toast, onClose, onChanged }));
  return null;
}

const harness = () =>
  createElement(Harness, {
    onCtrl: (next) => {
      ctrl = next;
    },
  });

async function open(entries: SiteAccessEntry[] = SAVED) {
  api.fetchSiteAccess.mockResolvedValue({ ok: true, value: { entries } });
  await act(async () => {
    root.render(harness());
    await Promise.resolve();
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.clearAllMocks();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("the site access dialog's state", () => {
  it("opens on the saved kinds' rows, with inputs for the rest", async () => {
    await open();
    expect(ctrl.load).toEqual({ status: "ready", entries: SAVED });
    expect(ctrl.modes).toEqual({ vercel: "saved", basic: "empty", header: "saved" });
  });

  it("holds a Clear until Save, and Undo takes it back without a request (F12)", async () => {
    await open();
    act(() => ctrl.clear("vercel"));
    expect(ctrl.modes.vercel).toBe("cleared");
    act(() => ctrl.undo("vercel"));
    expect(ctrl.modes.vercel).toBe("saved");
    expect(api.saveSiteAccess).not.toHaveBeenCalled();
    expect(api.removeSiteAccess).not.toHaveBeenCalled();
  });

  it("sends one PUT per Save with every change, then closes with the check's toast", async () => {
    await open();
    api.saveSiteAccess.mockResolvedValue({
      ok: true,
      value: { entries: [], check: "loads" },
    });
    act(() => {
      ctrl.clear("vercel");
      ctrl.replace("header");
    });
    act(() => {
      ctrl.setValue("headerName", "X-Other");
      ctrl.setValue("headerValue", "v2");
      ctrl.setValue("username", "ana");
      ctrl.setValue("password", "pw");
    });
    await act(async () => {
      await ctrl.save();
    });
    expect(api.saveSiteAccess).toHaveBeenCalledTimes(1);
    expect(api.saveSiteAccess).toHaveBeenCalledWith("p1", {
      vercel: { clear: true },
      basic: { set: { username: "ana", password: "pw" } },
      header: { set: { name: "X-Other", value: "v2" } },
    });
    expect(toast).toHaveBeenCalledWith({ message: SITE_ACCESS_COPY.checked.loads });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledWith("loads");
    expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(
      onChanged.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("says what's wrong on blur only once a section is partly filled, and Save sends nothing then", async () => {
    await open([]);
    act(() => ctrl.blur("username"));
    expect(ctrl.errors.username).toBeUndefined();
    act(() => ctrl.setValue("username", "ana"));
    act(() => ctrl.blur("password"));
    expect(ctrl.errors.password).toBe(SITE_ACCESS_COPY.errors.passwordMissing);
    let invalid: string | null = null;
    await act(async () => {
      invalid = await ctrl.save();
    });
    expect(invalid).toBe("password");
    expect(ctrl.nothingToSave).toBe(false);
    expect(api.saveSiteAccess).not.toHaveBeenCalled();
  });

  it("closes without a request when nothing changed", async () => {
    await open();
    act(() => ctrl.replace("vercel"));
    await act(async () => {
      await ctrl.save();
    });
    expect(api.saveSiteAccess).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(ctrl.nothingToSave).toBe(false);
  });

  it("with nothing saved and nothing typed, has nothing to save and stays open", async () => {
    await open([]);
    expect(ctrl.nothingToSave).toBe(true);
    await act(async () => {
      await ctrl.save();
    });
    expect(api.saveSiteAccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    act(() => ctrl.setValue("secret", "s"));
    expect(ctrl.nothingToSave).toBe(false);
  });

  it("puts a refused header under its field, and says live websites are off in a toast", async () => {
    await open([]);
    act(() => {
      ctrl.setValue("headerName", "X-A");
      ctrl.setValue("headerValue", "v");
    });
    api.saveSiteAccess.mockResolvedValueOnce({
      ok: false,
      status: 422,
      error: "authorization-conflict",
    });
    let invalid: string | null = null;
    await act(async () => {
      invalid = await ctrl.save();
    });
    expect(ctrl.errors.headerName).toBe(SITE_ACCESS_COPY.errors.authorization);
    // Submit focuses the field the refusal went under.
    expect(invalid).toBe("headerName");
    api.saveSiteAccess.mockResolvedValueOnce({ ok: false, status: 403, error: "live-off" });
    await act(async () => {
      await ctrl.save();
    });
    expect(toast).toHaveBeenCalledWith({ message: SITE_ACCESS_COPY.liveOff, tone: "error" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("puts a refused header in the form's alert while its section shows no inputs", async () => {
    await open();
    act(() => {
      ctrl.setValue("username", "ana");
      ctrl.setValue("password", "pw");
    });
    api.saveSiteAccess.mockResolvedValueOnce({
      ok: false,
      status: 422,
      error: "authorization-conflict",
    });
    let invalid: string | null = "unset";
    await act(async () => {
      invalid = await ctrl.save();
    });
    expect(invalid).toBeNull();
    expect(ctrl.formError).toBe(SITE_ACCESS_COPY.errors.authorization);
  });

  it("shows the no-key line in place of the sections (503)", async () => {
    api.fetchSiteAccess.mockResolvedValue({ ok: false, status: 503, error: "unavailable" });
    await act(async () => {
      root.render(harness());
      await Promise.resolve();
    });
    expect(ctrl.load).toEqual({ status: "blocked", message: SITE_ACCESS_COPY.unavailable });
  });

  it("removes every kind, then closes with W18's toast", async () => {
    await open();
    api.removeSiteAccess.mockResolvedValue({ ok: true, value: undefined });
    await act(async () => {
      await ctrl.remove();
    });
    expect(toast).toHaveBeenCalledWith({ message: SITE_ACCESS_COPY.removeConfirm.done });
    expect(onChanged).toHaveBeenCalledWith("removed");
  });
});
