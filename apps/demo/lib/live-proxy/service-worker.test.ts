import { describe, expect, it } from "vitest";
import { refuseServiceWorker } from "./service-worker";

describe("refuseServiceWorker", () => {
  it.each(["script", "SCRIPT", ""])(
    "answers 404 to a worker script fetch (Service-Worker: %s)",
    (value) => {
      const response = refuseServiceWorker(new Headers({ "service-worker": value }));
      expect(response?.status).toBe(404);
      expect(response?.headers.get("cache-control")).toBe("no-store");
    },
  );

  it("lets every other request through", () => {
    expect(refuseServiceWorker(new Headers({ accept: "text/html" }))).toBeNull();
  });
});
