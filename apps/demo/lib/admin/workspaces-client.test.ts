import { afterEach, describe, expect, it, vi } from "vitest";
import { adminWorkspaceApi } from "../routes";
import { setWorkspaceLiveProxy } from "./workspaces-client";

function answer(status: number, body: unknown) {
  const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe("setWorkspaceLiveProxy", () => {
  it("puts the setting on the workspace's live-proxy route", async () => {
    const workspace = { id: "w1", status: "active", liveProxy: true };
    const fetch = answer(200, { workspace });
    await expect(setWorkspaceLiveProxy("w1", true)).resolves.toEqual({ ok: true, workspace });
    expect(fetch).toHaveBeenCalledWith(
      adminWorkspaceApi("w1", "live-proxy"),
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ enabled: true }) }),
    );
  });

  it("reads a 409 without a live domain as not-configured", async () => {
    answer(409, { error: "not-configured" });
    await expect(setWorkspaceLiveProxy("w1", true)).resolves.toEqual({
      ok: false,
      error: "not-configured",
    });
  });

  it("takes any other 409 as a failure", async () => {
    answer(409, { error: "something-else" });
    await expect(setWorkspaceLiveProxy("w1", true)).resolves.toEqual({
      ok: false,
      error: "failed",
    });
  });

  it("reports a request that never reached Squint as offline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("offline"))),
    );
    await expect(setWorkspaceLiveProxy("w1", false)).resolves.toEqual({
      ok: false,
      error: "offline",
    });
  });
});
