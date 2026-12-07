export const MB = 1024 * 1024;

/** Every size and length a share accepts (shared by server validation and browser trimming). */
export const SHARE_LIMITS = {
  projectName: 80,
  author: 80,
  body: 5000,
  /** A client sign-off's note (059). */
  signOffNote: 1000,
  fileName: 255,
  url: 2048,
  snapshots: 200,
  comments: 1000,
  /** Replies on one link, the team's and its guests' together (D22). */
  replies: 5000,
  /** Replies under one comment of a link, the team's and its guests' together (D22). */
  repliesPerComment: 200,
  /**
   * Guests' comment reactions on one link, un-reacted ones included (067, D11). Also how many the
   * mirror reads in one run, so one run always reaches the end of a link.
   */
  reactions: 10_000,
  /** Pages of one project (the browser's `MAX_PAGES`). */
  pages: 50,
  /** Longest page edge in px the server accepts (pages are stored at 2400 px at most). */
  pageEdge: 10_000,
  /** JSON bodies (state pushes, comment metadata). */
  jsonBytes: 1 * MB,
  blobBytes: { crop: 2 * MB, snapshot: 8 * MB, page: 15 * MB },
  totalBytes: 40 * MB,
  /**
   * Largest image body in one request or response. Vercel Functions refuse
   * bodies over 4.5 MB, so bigger images travel in parts (uploads) or
   * byte ranges (downloads) of at most this size.
   */
  transferBytes: 4 * MB,
  /** Largest batch of owner changes the browser sends in one request (well under `jsonBytes`). */
  changeBatchBytes: 512 * 1024,
  /**
   * A workspace link's password, in characters: nothing else is asked of it.
   * The cap only keeps a request from making Argon2 hash megabytes.
   */
  password: { min: 8, max: 128 },
} as const;
