/** A page's summary under its title ("9 folders · 13 projects"): small plain text, dots between. */
export const SUMMARY_LIST = "flex flex-wrap gap-x-1.5 text-meta text-ink-2";

/** The dot trails its item, so a wrapped line never starts with one. */
export const SUMMARY_ITEM =
  "inline-flex items-center gap-1 not-last:after:ml-0.5 not-last:after:content-['·']";
