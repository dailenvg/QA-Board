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

describe("site access in the audit log (W4)", () => {
  it("names the actions, and the kinds in the dialog's words, lower case after the first", () => {
    expect(actionLabel("project.site_access_set")).toBe("Saved site access");
    expect(actionLabel("project.site_access_cleared")).toBe("Removed site access");
    expect(ADMIN_COPY.details.siteAccess(["vercel", "header"])).toBe(
      "Site access: Vercel protection, custom header",
    );
    expect(ADMIN_COPY.details.siteAccess(["basic"])).toBe("Site access: Username and password");
  });
});
