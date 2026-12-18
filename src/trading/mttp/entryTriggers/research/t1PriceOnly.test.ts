import { describe, expect, it } from "vitest";
import { evaluateT1PriceOnlyBar } from "./t1PriceOnly.js";
import type { CommonBarInputs } from "./common.js";

function ctx(overrides: Partial<CommonBarInputs> = {}): CommonBarInputs {
  return {
    direction: 1,
    globalGatesPass: true,
    close: 601.5,
    open: 601.46,
    high: 601.51,
    low: 601.47,
    atr1m: 0.2,
    rvol1m: 1.8,
    ema21_5mNow: 600.0,
    pullbackHigh: 601.42,
    pullbackLow: 601.05,
    ...overrides,
  };
}

describe("T1_PRICE_ONLY", () => {
  it("emits a candidate on the first bar that clears the common quality gates — no EMA/RSI recovery required", () => {
    const r = evaluateT1PriceOnlyBar(1, "SPY", "setup-1", "2026-01-20T15:20:00Z", ctx());
    expect(r.outcome).toBe("CANDIDATE");
    if (r.outcome !== "CANDIDATE") throw new Error("unreachable");
    expect(r.candidate.triggerId).toBe("T1_PRICE_ONLY");
    expect(r.candidate.entryBoundary).toBe(601.42);
  });

  it("stays WAITING if the close hasn't broken out yet, and invalidates after bar 3", () => {
    const inside = ctx({ close: 601.3, open: 601.28, high: 601.32, low: 601.29 });
    const r1 = evaluateT1PriceOnlyBar(1, "SPY", "setup-1", "t1", inside);
    expect(r1.outcome).toBe("WAITING");
    const r2 = evaluateT1PriceOnlyBar(2, "SPY", "setup-1", "t2", inside);
    expect(r2.outcome).toBe("WAITING");
    const r3 = evaluateT1PriceOnlyBar(3, "SPY", "setup-1", "t3", inside);
    expect(r3.outcome).toBe("INVALIDATED");
  });

  it("invalidates immediately on a strict opposite-extreme breach", () => {
    const r = evaluateT1PriceOnlyBar(1, "SPY", "setup-1", "t1", ctx({ low: 601.0 }));
    expect(r.outcome).toBe("INVALIDATED");
  });
});
