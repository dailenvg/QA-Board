import { describe, expect, it } from "vitest";
import {
  afterRoute,
  currentRoute,
  MAX_LIVE_HISTORY,
  startHistory,
  stepRoute,
} from "./use-live-history";

function visit(...routes: string[]) {
  return routes.slice(1).reduce(afterRoute, startHistory(routes[0] ?? "/"));
}

describe("the live frame's route list", () => {
  it("adds each new page, and steps back and forward through them", () => {
    const history = visit("/", "/pricing", "/team");
    expect(currentRoute(history)).toBe("/team");
    expect(stepRoute(history, -1)).toBe("/pricing");
    expect(stepRoute(history, 1)).toBeNull();
    const back = afterRoute(history, "/pricing");
    expect(currentRoute(back)).toBe("/pricing");
    expect(stepRoute(back, 1)).toBe("/team");
    expect(currentRoute(afterRoute(back, "/team"))).toBe("/team");
  });

  it("drops the pages ahead when a new one is opened from further back", () => {
    const back = afterRoute(visit("/", "/pricing", "/team"), "/pricing");
    const branched = afterRoute(back, "/about");
    expect(branched.entries).toEqual(["/", "/pricing", "/about"]);
    expect(stepRoute(branched, 1)).toBeNull();
  });

  it("ignores the same route reported twice", () => {
    const history = visit("/", "/pricing");
    expect(afterRoute(history, "/pricing")).toBe(history);
  });

  it("keeps the newest routes only", () => {
    const routes = Array.from({ length: MAX_LIVE_HISTORY + 10 }, (_, index) => `/p${index}`);
    const history = visit(...routes);
    expect(history.entries).toHaveLength(MAX_LIVE_HISTORY);
    expect(currentRoute(history)).toBe(routes.at(-1));
    expect(history.entries[0]).toBe("/p10");
  });

  it("has nothing to step to at either end of a fresh session", () => {
    const history = startHistory("/");
    expect(stepRoute(history, -1)).toBeNull();
    expect(stepRoute(history, 1)).toBeNull();
  });
});
