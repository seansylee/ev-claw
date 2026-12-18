import { describe, expect, it } from "vitest";
import { advance, SCANNING_STATE, type BarContext, type PullbackMachineState } from "./pullbackStateMachine.js";

function ctx(overrides: Partial<BarContext> = {}): BarContext {
  return {
    direction: 1,
    globalAndTrendGatesPass: true,
    barTime: "2026-01-20T15:00:00Z",
    prevClose: 101,
    prevEma9: 100, // prior close above EMA9
    closeNow: 99,
    ema9Now: 100, // current close at/below EMA9 -> pullback-start cross for d=+1
    ema21Now: 98, // EMA9(100) > EMA21(98) -> counterEmaSeen false on bar 1 by default
    highNow: 100,
    lowNow: 98,
    volumeNow: 500,
    vwapNow: 95, // close(99) > vwap(95) -> protection OK for d=+1
    ema21_5mNow: 90, // close(99) > ema21_5m(90) -> protection OK
    prePullbackMeanVolume: 1000,
    ...overrides,
  };
}

describe("SCANNING -> TREND_CONFIRMED (section 7.1)", () => {
  it("arms when the portfolio is clear and gates pass", () => {
    const next = advance(SCANNING_STATE, true, ctx());
    expect(next.state).toBe("TREND_CONFIRMED");
  });

  it("stays SCANNING if the global portfolio lock blocks arming, even with gates passing", () => {
    const next = advance(SCANNING_STATE, false, ctx());
    expect(next.state).toBe("SCANNING");
  });

  it("stays SCANNING if the gates don't pass", () => {
    const next = advance(SCANNING_STATE, true, ctx({ globalAndTrendGatesPass: false }));
    expect(next.state).toBe("SCANNING");
  });
});

describe("TREND_CONFIRMED (section 7.1/7.2)", () => {
  const armed: PullbackMachineState = { state: "TREND_CONFIRMED" };

  it("invalidates if a gate fails while armed", () => {
    const next = advance(armed, true, ctx({ globalAndTrendGatesPass: false }));
    expect(next.state).toBe("INVALIDATED");
  });

  it("stays TREND_CONFIRMED if no countertrend EMA9 cross has happened yet", () => {
    const next = advance(armed, true, ctx({ prevClose: 101, prevEma9: 100, closeNow: 102, ema9Now: 100 })); // still above EMA9
    expect(next.state).toBe("TREND_CONFIRMED");
  });

  it("starts a pullback (bar #1) on the first countertrend cross, capturing high/low/count/volume", () => {
    const next = advance(armed, true, ctx());
    expect(next.state).toBe("PULLBACK_TRACKING");
    expect(next.pullbackHigh).toBe(100);
    expect(next.pullbackLow).toBe(98);
    expect(next.pullbackBarCount).toBe(1);
    expect(next.pullbackVolumeSum).toBe(500);
    expect(next.pullbackStartTime).toBe("2026-01-20T15:00:00Z");
  });

  it("captures counterEmaSeen=true immediately if bar #1 itself already has EMA9<=EMA21", () => {
    // closeNow must still satisfy the pullback-start cross (<=ema9Now).
    const next = advance(armed, true, ctx({ closeNow: 96, ema9Now: 97, ema21Now: 98 })); // EMA9 <= EMA21 on bar 1
    expect(next.state).toBe("PULLBACK_TRACKING");
    expect(next.counterEmaSeen).toBe(true);
  });

  it("invalidates bar #1 if the VWAP/5mEMA21 protection fails on the very first pullback bar", () => {
    const next = advance(armed, true, ctx({ vwapNow: 999 })); // close(99) no longer above vwap
    expect(next.state).toBe("INVALIDATED");
  });

  it("invalidates bar #1 if there's no positive pre-pullback reference volume", () => {
    const next = advance(armed, true, ctx({ prePullbackMeanVolume: 0 }));
    expect(next.state).toBe("INVALIDATED");
  });
});

describe("PULLBACK_TRACKING (section 7.3)", () => {
  const tracking: PullbackMachineState = {
    state: "PULLBACK_TRACKING",
    pullbackHigh: 100,
    pullbackLow: 98,
    pullbackBarCount: 1,
    pullbackVolumeSum: 500,
    pullbackStartTime: "2026-01-20T15:00:00Z",
    pullbackEndTime: "2026-01-20T15:00:00Z",
    counterEmaSeen: false,
    prePullbackMeanVolume: 1000,
  };

  it("invalidates on a global/trend gate failure mid-pullback", () => {
    const next = advance(tracking, true, ctx({ globalAndTrendGatesPass: false }));
    expect(next.state).toBe("INVALIDATED");
  });

  it("invalidates on a VWAP/5mEMA21 protection violation mid-pullback", () => {
    const next = advance(tracking, true, ctx({ ema21_5mNow: 999 })); // close no longer above 5m EMA21
    expect(next.state).toBe("INVALIDATED");
  });

  it("accumulates high/low/volume and latches counterEmaSeen once true, even if a later bar doesn't re-trigger it", () => {
    // bar 2: EMA9<=EMA21 -> sets counterEmaSeen true. volumeNow=1200 keeps the
    // cumulative ratio (500+1200)/2/1000=0.85 above 0.80, so it does NOT freeze yet.
    const bar2 = advance(tracking, true, ctx({ ema9Now: 97, ema21Now: 98, highNow: 101, lowNow: 97, volumeNow: 1200 }));
    expect(bar2.state).toBe("PULLBACK_TRACKING");
    expect(bar2.counterEmaSeen).toBe(true);
    expect(bar2.pullbackHigh).toBe(101); // max(100,101)
    expect(bar2.pullbackLow).toBe(97); // min(98,97)
    expect(bar2.pullbackBarCount).toBe(2);
    expect(bar2.pullbackVolumeSum).toBe(1700); // 500+1200

    // bar 3: EMA9>EMA21 again (no fresh cross) -> counterEmaSeen must remain true (latched).
    const bar3 = advance(bar2, true, ctx({ ema9Now: 101, ema21Now: 99, volumeNow: 900 }));
    expect(bar3.counterEmaSeen).toBe(true);
  });

  it("freezes to AWAITING_CONFIRMATION at the earliest bar where count>=2, counterEmaSeen, and volume ratio <=0.80", () => {
    // bar 2: counterEmaSeen becomes true, and (500+50)/2 / 1000 = 0.275 <= 0.80 -> qualifies.
    const bar2 = advance(tracking, true, ctx({ ema9Now: 97, ema21Now: 98, volumeNow: 50 }));
    expect(bar2.state).toBe("AWAITING_CONFIRMATION");
    expect(bar2.pullbackBarCount).toBe(2);
    expect(bar2.pullbackVolumeRatio).toBeCloseTo(0.275, 6);
  });

  it("does not freeze while counterEmaSeen is still false, even if the volume ratio already qualifies", () => {
    // bar 2: EMA9 still above EMA21 (no counter-trend EMA alignment yet), tiny volume.
    const bar2 = advance(tracking, true, ctx({ ema9Now: 100, ema21Now: 90, volumeNow: 10 }));
    expect(bar2.state).toBe("PULLBACK_TRACKING");
  });

  it("treats exactly 0.80 volume ratio as qualifying (inclusive boundary)", () => {
    // (500+300)/2 / 1000 = 0.40 -> not exactly 0.80; construct precisely: need (sum/count)/mean == 0.80.
    // sum=500 (bar1) + volumeNow; count=2; mean=1000 -> want (500+volumeNow)/2/1000 = 0.80 -> volumeNow = 2*0.8*1000-500 = 1100.
    const bar2 = advance(tracking, true, ctx({ ema9Now: 97, ema21Now: 98, volumeNow: 1100 }));
    expect(bar2.pullbackVolumeRatio).toBeCloseTo(0.8, 6);
    expect(bar2.state).toBe("AWAITING_CONFIRMATION");
  });

  it("fails to freeze just above the 0.80 ratio boundary", () => {
    const bar2 = advance(tracking, true, ctx({ ema9Now: 97, ema21Now: 98, volumeNow: 1101 }));
    expect(bar2.pullbackVolumeRatio).toBeGreaterThan(0.8);
    expect(bar2.state).toBe("PULLBACK_TRACKING");
  });

  it("invalidates immediately if bar #8 still doesn't qualify, rather than extending the range", () => {
    let state: PullbackMachineState = { ...tracking, pullbackBarCount: 7, counterEmaSeen: false, pullbackVolumeSum: 10000, prePullbackMeanVolume: 1000 };
    // bar 8: still no counterEmaSeen -> can't qualify regardless of volume ratio.
    const bar8 = advance(state, true, ctx({ ema9Now: 100, ema21Now: 90, volumeNow: 10 }));
    expect(bar8.state).toBe("INVALIDATED");
  });
});

describe("states owned by other modules", () => {
  it("passes AWAITING_CONFIRMATION through untouched (owned by entryTriggers/t1Combined.ts)", () => {
    const state: PullbackMachineState = { state: "AWAITING_CONFIRMATION", pullbackHigh: 100, pullbackLow: 98 };
    const next = advance(state, true, ctx());
    expect(next).toEqual(state);
  });
});
