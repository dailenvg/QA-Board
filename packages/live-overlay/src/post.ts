import type { OverlayMessage } from "./protocol";

export type Post = (message: OverlayMessage) => void;

/**
 * Posts to the app's viewer: only to `appOrigin`, never `"*"` (§4.10), so a
 * frame that was moved under any other page can't be read. A PNG's buffer
 * is transferred rather than copied.
 */
export function createPost(parent: Window, appOrigin: string): Post {
  return (message) => {
    const transfer = message.type === "capture-result" && "bytes" in message;
    parent.postMessage(message, appOrigin, transfer ? [message.bytes.buffer as ArrayBuffer] : []);
  };
}
