import { SQUINT_BRAND, toClientBrand } from "@/lib/share/brand";
import { SHARE_LIMITS } from "@/lib/share/limits";
import { shareExpiresAt } from "@/lib/share/retention";
import { DEFAULT_REVIEW_WINDOW_HOURS, reviewDeadline } from "@/lib/share/review-window";
import type {
  ClientView,
  SharedComment,
  SharedReply,
  SharedSnapshot,
  ShareRecord,
  ShareState,
} from "@/lib/share/types";

export const SNAPSHOT: SharedSnapshot = {
  id: "snap-1",
  width: 1280,
  height: 3000,
  createdAt: 1_000,
  sourceUrl: "https://acme.example/",
};

export const COMMENT: SharedComment = {
  id: "c-1",
  x: 10,
  y: 20,
  body: "Tighten the hero.",
  author: "Ana",
  status: "active",
  createdAt: 2_000,
  updatedAt: 2_000,
  snapshotId: "snap-1",
  crop: { rect: { x: 0, y: 0, width: 640, height: 400 } },
};

/** A team member's reply to `COMMENT`, as the owner pushes it. */
export const REPLY: SharedReply = {
  id: "r-1",
  commentId: "c-1",
  body: "On it.",
  author: "Ben",
  createdAt: 3_000,
};

/** The reply caps the service gives `ShareStore.addClientReply` (D22). */
export const REPLY_CAPS = {
  link: SHARE_LIMITS.replies,
  comment: SHARE_LIMITS.repliesPerComment,
} as const;

export const STATE: ShareState = {
  project: { name: "Acme", source: { kind: "url", url: "https://acme.example/" } },
  snapshots: [SNAPSHOT],
  comments: [COMMENT],
  replies: [],
};

/** An anonymous share, so it always has a deletion date. */
export const RECORD = {
  id: "share-1",
  tokenHash: "a".repeat(64),
  ownerKeyHash: "b".repeat(64),
  project: STATE.project,
  createdAt: 1,
  updatedAt: 1,
  expiresAt: shareExpiresAt(STATE.project, 1),
  reviewWindowHours: DEFAULT_REVIEW_WINDOW_HOURS,
  password: null,
  clientName: null,
} satisfies ShareRecord;

/** What a client of `RECORD` sees. */
export const VIEW: ClientView = {
  ...STATE,
  brand: toClientBrand(SQUINT_BRAND),
  clientName: null,
  reviewEndsAt: reviewDeadline(RECORD.createdAt, RECORD.reviewWindowHours),
  reviewWindowHours: RECORD.reviewWindowHours,
  reviewExtended: false,
  commentsPaused: false,
  signOff: null,
  expiresAt: RECORD.expiresAt,
  folder: null,
  live: false,
};

/** The smallest valid PNG and JPEG headers, padded: enough for type sniffing. */
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
export const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);

/**
 * A reviewer-name memory kept in a list, for client store tests: `saved` is
 * every name remembered, and `legacy` is carried over once, as from the old key.
 */
export function namesInMemory(legacy: string | null = null) {
  const saved: string[] = [];
  let old = legacy;
  return {
    saved,
    save: (name: string) => void saved.push(name),
    carryOver() {
      const name = old;
      old = null;
      if (name) saved.push(name);
      return name;
    },
  };
}
