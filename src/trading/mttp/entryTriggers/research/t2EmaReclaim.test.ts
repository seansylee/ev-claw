import { describe, expect, it } from "vitest";
import { evaluateT2EmaReclaimBar, type T2BarInputs } from "./t2EmaReclaim.js";

function ctx(overrides: Partial<T2BarInputs> = {}): T2BarInputs {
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
    prevClose: 601.3,
    prevEma9: 601.35, // prevClose <= prevEma9 -> reclaim condition satisfied
    ema9: 601.45, // close(601.5) > ema9 -> reclaimed
    ...overrides,
  };
}

describe("T2_EMA_RECLAIM", () => {
  it("emits a candidate when the EMA9 reclaim event and common quality gates land on the same bar", () => {
    const r = evaluateT2EmaReclaimBar(1, "SPY", "setup-1", "t1", ctx());
    expect(r.outcome).toBe("CANDIDATE");
    if (r.outcome !== "CANDIDATE") throw new Error("unreachable");
    expect(r.candidate.triggerId).toBe("T2_EMA_RECLAIM");
    expect(r.candidate.entryBoundary).toBe(601.45); // frozen EMA9, not PBH
    expect(r.candidate.technicalStop).toBeCloseTo(601.05 - 0.1 * 0.2, 6); // still uses PBL
  });

  it("does not qualify without a fresh reclaim event, even if quality gates would otherwise pass", () => {
    // prevClose already above prevEma9 -> no reclaim event this bar.
    const r = evaluateT2EmaReclaimBar(1, "SPY", "setup-1", "t1", ctx({ prevClose: 601.4, prevEma9: 601.3 }));
    expect(r.outcome).toBe("WAITING");
  });

  it("does not latch: a qualifying event on bar 1 that fails quality does not authorize entry on bar 2 without a fresh event", () => {
    // bar 1: reclaim event fires, but RVOL too low -> fails quality.
    const bar1 = ctx({ rvol1m: 1.0 });
    const r1 = evaluateT2EmaReclaimBar(1, "SPY", "setup-1", "t1", bar1);
    expect(r1.outcome).toBe("WAITING");
    // bar 2: no fresh reclaim event (prevClose already above prevEma9 now) even though RVOL recovers.
    const bar2 = ctx({ prevClose: 601.5, prevEma9: 601.45, rvol1m: 1.8 });
    const r2 = evaluateT2EmaReclaimBar(2, "SPY", "setup-1", "t2", bar2);
    expect(r2.outcome).toBe("WAITING");
  });

  it("invalidates after bar 3 with no qualifying event", () => {
    const noEvent = ctx({ prevClose: 601.5, prevEma9: 601.3 }); // already reclaimed before this bar -> no new event
    evaluateT2EmaReclaimBar(1, "SPY", "setup-1", "t1", noEvent);
    evaluateT2EmaReclaimBar(2, "SPY", "setup-1", "t2", noEvent);
    const r3 = evaluateT2EmaReclaimBar(3, "SPY", "setup-1", "t3", noEvent);
    expect(r3.outcome).toBe("INVALIDATED");
  });
});
