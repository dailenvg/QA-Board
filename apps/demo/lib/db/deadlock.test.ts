import { describe, expect, it, vi } from "vitest";
import { DEADLOCK_DETECTED, isDeadlock, retryOnceOnDeadlock } from "./deadlock";

const deadlock = () => Object.assign(new Error("deadlock detected"), { code: DEADLOCK_DETECTED });

describe("isDeadlock", () => {
  it("tells Postgres's deadlock (40P01) from any other error", () => {
    expect(isDeadlock(deadlock())).toBe(true);
    expect(isDeadlock(Object.assign(new Error("unique"), { code: "23505" }))).toBe(false);
    expect(isDeadlock(new Error("down"))).toBe(false);
    expect(isDeadlock(null)).toBe(false);
  });
});

describe("retryOnceOnDeadlock", () => {
  it("runs the transaction once when it goes through", async () => {
    const transaction = vi.fn().mockResolvedValue("set");
    expect(await retryOnceOnDeadlock(transaction)).toBe("set");
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it("runs it again after one deadlock, and answers the second run", async () => {
    const transaction = vi.fn().mockRejectedValueOnce(deadlock()).mockResolvedValue("set");
    expect(await retryOnceOnDeadlock(transaction)).toBe("set");
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it("throws a second deadlock rather than trying a third time", async () => {
    const second = deadlock();
    const transaction = vi.fn().mockRejectedValueOnce(deadlock()).mockRejectedValueOnce(second);
    await expect(retryOnceOnDeadlock(transaction)).rejects.toBe(second);
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it("never runs it again after any other error", async () => {
    const down = new Error("down");
    const transaction = vi.fn().mockRejectedValue(down);
    await expect(retryOnceOnDeadlock(transaction)).rejects.toBe(down);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
