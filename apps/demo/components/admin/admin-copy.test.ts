import { describe, expect, it } from "vitest";
import { ADMIN_COPY, actionLabel } from "./admin-copy";

describe("a moved pin in the audit log (D44)", () => {
  it("names the action and the field, and says where it went to one decimal place", () => {
    expect(actionLabel("comment.moved")).toBe("Moved comment pin");
    expect(ADMIN_COPY.details.fields(["position"])).toBe("Changed: pin position");
    expect(ADMIN_COPY.details.moved({ x: 12.5, y: 40 }, { x: 30.25, y: 41.06 })).toBe(
      "Moved from 12.5%, 40.0% to 30.3%, 41.1%",
    );
  });
});
