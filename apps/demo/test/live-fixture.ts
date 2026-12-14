import type { CommentLive } from "@/lib/live/comment-live";

/** A pin placed on the live site, as the overlay reports it and the server keeps it. */
export const LIVE: CommentLive = {
  route: "/pricing?plan=pro#faq",
  anchor: {
    selector: "#plans > li:nth-child(2)",
    xPct: 10,
    yPct: 20,
    viewportXPct: 30,
    viewportYPct: 40,
    label: "Pro plan",
  },
  viewport: { width: 768, height: 1024 },
  breakpoint: "tablet",
};
