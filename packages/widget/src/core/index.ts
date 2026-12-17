/**
 * The widget's DOM logic with no UI and no React: anchoring, selectors,
 * geometry, layout signatures, frame scheduling, element walking and
 * viewport capture. Published as `@pinpoint/widget/core` for code that runs
 * inside other pages, such as Squint's live overlay.
 */
export * from "./anchor";
export * from "./dom";
export * from "./frame-scheduler";
export * from "./geometry";
export * from "./layout-signature";
export * from "./screenshot";
export * from "./selector";
export type { PinAnchor } from "./types";
