import { lockProperty } from "./lock";

/**
 * No service workers on ticket hosts (D26): one would outlive the page and
 * answer the host's requests itself, past the proxy. The proxy also refuses
 * every request for a worker script; this makes `register` fail at once.
 */
export function installServiceWorkerShim(win: Window & typeof globalThis): void {
  const container = (win as { ServiceWorkerContainer?: typeof ServiceWorkerContainer })
    .ServiceWorkerContainer;
  if (!container || typeof container.prototype.register !== "function") return;
  const DomException = win.DOMException;
  lockProperty(container.prototype, "register", {
    value: function register() {
      return Promise.reject(
        new DomException("Service workers are turned off on live sites.", "SecurityError"),
      );
    },
  });
}
