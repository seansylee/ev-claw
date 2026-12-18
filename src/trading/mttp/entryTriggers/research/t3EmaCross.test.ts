import { describe, expect, it } from "vitest";
import { evaluateT3EmaCrossBar, type T3BarInputs } from "./t3EmaCross.js";

function ctx(overrides: Partial<T3BarInputs> = {}): T3BarInputs {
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
    prevEma9: 601.3,
    prevEma21: 601.35, // prevEma9 <= prevEma21 -> not yet crossed
    ema9: 601.45,
    ema21: 601.4, // now ema9 > ema21 -> crossed this bar
    ...overrides,
  };
}

describe("T3_EMA_CROSS", () => {
  it("emits a candidate when EMA9 crosses EMA21 and the close clears the (moving) EMA9 boundary with quality intact", () => {
    const r = evaluateT3EmaCrossBar(1, "SPY", "setup-1", "t1", ctx());
    expect(r.outcome).toBe("CANDIDATE");
    if (r.outcome !== "CANDIDATE") throw new Error("unreachable");
    expect(r.candidate.triggerId).toBe("T3_EMA_CROSS");
    expect(r.candidate.entryBoundary).toBe(601.45);
  });

  it("does not qualify if EMA9 was already above EMA21 before this bar (no fresh cross)", () => {
    const r = evaluateT3EmaCrossBar(1, "SPY", "setup-1", "t1", ctx({ prevEma9: 601.4, prevEma21: 601.3 }));
    expect(r.outcome).toBe("WAITING");
  });

  it("requires the pullback-range breakout to hold alongside the EMA cross (section 8.4's no-pullback-breakout-required note still keeps the common extension check)", () => {
    // Cross happens, but close doesn't clear EMA9 itself.
    const r = evaluateT3EmaCrossBar(1, "SPY", "setup-1", "t1", ctx({ close: 601.4, open: 601.38, high: 601.42, low: 601.39, ema9: 601.45 }));
    expect(r.outcome).toBe("WAITING");
  });

  it("invalidates after the 3rd bar with no qualifying cross", () => {
    const noCross = ctx({ prevEma9: 601.4, prevEma21: 601.3, ema9: 601.45, ema21: 601.35 });
    evaluateT3EmaCrossBar(1, "SPY", "setup-1", "t1", noCross);
    evaluateT3EmaCrossBar(2, "SPY", "setup-1", "t2", noCross);
    const r3 = evaluateT3EmaCrossBar(3, "SPY", "setup-1", "t3", noCross);
    expect(r3.outcome).toBe("INVALIDATED");
  });
});
