import { describe, expect, it } from "vitest";
import type { ShimWindow } from "../test/fake-realm";
import { installServiceWorkerShim } from "./service-worker";

describe("service workers (D26)", () => {
  it("refuses every registration, for good", async () => {
    class ServiceWorkerContainer {
      register() {
        return Promise.resolve("registered");
      }
    }
    const win = { ServiceWorkerContainer, DOMException } as unknown as ShimWindow;
    installServiceWorkerShim(win);
    await expect(new ServiceWorkerContainer().register()).rejects.toMatchObject({
      name: "SecurityError",
    });
    expect(() => {
      ServiceWorkerContainer.prototype.register = () => Promise.resolve("again");
    }).toThrow(TypeError);
  });
});
