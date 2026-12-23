import { describe, expect, it } from "vitest";
import { commenterColor } from "@/lib/brand-palette";
import type { Comment } from "@/lib/store/types";
import { MARKER_DOT, markerLook, RESOLVED_MARKER } from "./live-markers";

const comment = (patch: Partial<Comment> = {}): Comment => ({
  id: "c1",
  projectId: "p",
  x: 1,
  y: 1,
  body: "Fix it",
  author: "Ana",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
  ...patch,
});

describe("markerLook (D14)", () => {
  it("paints the commenter's color and names the marker by its number, never its author", () => {
    const { hex, ink } = commenterColor("Ana");
    expect(markerLook(comment(), "3")).toEqual({
      id: "c1",
      number: "3",
      label: "Comment 3",
      fill: hex,
      ink,
    });
  });

  it("says when the element is covered or gone (W41)", () => {
    expect(markerLook(comment(), "3", "occluded").label).toBe("Comment 3, covered");
    expect(markerLook(comment(), "3", "missing").label).toBe("Comment 3, element not found");
  });

  it("is green with a Forest edge once resolved", () => {
    expect(markerLook(comment({ status: "resolved" }), "3")).toMatchObject({
      ...RESOLVED_MARKER,
      label: "Comment 3",
    });
  });

  it("draws the priority dot and the team-only lock, but leaves their words out of its name", () => {
    expect(markerLook(comment({ priority: "must", teamOnly: true }), "T1")).toMatchObject({
      number: "T1",
      dot: MARKER_DOT.must,
      lock: true,
      label: "Comment T1",
    });
  });
});
