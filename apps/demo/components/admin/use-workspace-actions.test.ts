import { describe, expect, it, vi } from "vitest";
import { ADMIN_COPY } from "./admin-copy";
import { failureToast } from "./use-workspace-actions";

const COPY = ADMIN_COPY.workspaces;

describe("failureToast", () => {
  it("offers Try again for a failure that may pass", () => {
    const retry = vi.fn();
    const toast = failureToast("offline", retry);
    expect(toast).toMatchObject({ message: COPY.errors.offline, tone: "error" });
    expect(toast.action?.label).toBe(COPY.retry);
    toast.action?.onAction();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("offers nothing to retry without a live domain, since it can only fail again", () => {
    const toast = failureToast("not-configured", vi.fn());
    expect(toast).toEqual({ message: COPY.errors["not-configured"], tone: "error" });
    expect(COPY.errors["not-configured"]).toBe(
      "No live domain is set up on this deployment, so live websites can't be turned on. Nothing changed.",
    );
  });
});
