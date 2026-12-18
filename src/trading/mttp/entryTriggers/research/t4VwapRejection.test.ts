import { describe, expect, it } from "vitest";
import { advanceRetest, evaluateT4ConfirmationBar, T4_SCANNING_STATE, type RetestBarContext, type RetestState } from "./t4VwapRejection.js";

function retestCtx(overrides: Partial<RetestBarContext> = {}): RetestBarContext {
  return {
    direction: 1,
    globalGatesPass: true,
    barTime: "2026-01-20T15:10:00Z",
    close: 600.08,
    high: 600.1,
    low: 599.98,
    volume: 500,
    atr1m: 0.2,
    vwapNow: 600.0,
    ema21_5mNow: 599.0,
    priorThreeBarMeanVolume: 1000,
    ...overrides,
  };
}

describe("T4_VWAP_REJECTION retest tracking", () => {
  it("starts a retest when the close/wick land within the tolerance band around VWAP", () => {
    const next = advanceRetest(T4_SCANNING_STATE, retestCtx());
    expect(next.state).toBe("RETEST_TRACKING");
    expect(next.retestBarCount).toBe(1);
  });

  it("does not start a retest if the close is too far from VWAP", () => {
    const next = advanceRetest(T4_SCANNING_STATE, retestCtx({ close: 600.5 })); // 0.5 > 0.5*ATR(0.1)
    expect(next.state).toBe("SCANNING");
  });

  it("freezes to AWAITING_CONFIRMATION at the earliest qualifying bar (count>=2, volume ratio <=0.80)", () => {
    const started = advanceRetest(T4_SCANNING_STATE, retestCtx());
    const frozen = advanceRetest(started, retestCtx({ close: 600.05, low: 599.97, volume: 500 }));
    expect(frozen.state).toBe("AWAITING_CONFIRMATION");
    expect(frozen.pullbackHigh).toBeDefined();
    expect(frozen.pullbackLow).toBeDefined();
  });

  it("invalidates mid-retest if the close drops to/below VWAP", () => {
    const started = advanceRetest(T4_SCANNING_STATE, retestCtx());
    const next = advanceRetest(started, retestCtx({ close: 599.9 })); // now below VWAP
    expect(next.state).toBe("INVALIDATED");
  });

  it("invalidates at bar 5 if the volume ratio never qualifies", () => {
    let state: RetestState = advanceRetest(T4_SCANNING_STATE, retestCtx());
    const neverQualifies = retestCtx({ close: 600.05, low: 599.97, volume: 5000, priorThreeBarMeanVolume: 1000 }); // ratio stays high
    state = advanceRetest(state, neverQualifies);
    state = advanceRetest(state, neverQualifies);
    state = advanceRetest(state, neverQualifies);
    state = advanceRetest(state, neverQualifies);
    expect(state.state).toBe("INVALIDATED");
  });
});

describe("T4_VWAP_REJECTION confirmation (bounce/rejection)", () => {
  const PBH = 600.1;
  const PBL = 599.97;

  it("emits a candidate on a qualifying bounce: breakout, >=0.25*ATR above VWAP, and bullish EMA alignment", () => {
    // extension = close-PBH = 0.10, within 0.75*ATR=0.15; bounce distance = close-vwap = 0.20 >= 0.25*ATR=0.05.
    const r = evaluateT4ConfirmationBar(1, "SPY", "setup-1", "t1", PBH, PBL, {
      direction: 1,
      globalGatesPass: true,
      close: 600.2,
      open: 600.12,
      high: 600.22,
      low: 600.14,
      atr1m: 0.2,
      rvol1m: 1.8,
      vwapNow: 600.0,
      ema9: 600.18,
      ema21: 600.1,
      ema21_5mNow: 599.0,
    });
    expect(r.outcome).toBe("CANDIDATE");
    if (r.outcome !== "CANDIDATE") throw new Error("unreachable");
    expect(r.candidate.triggerId).toBe("T4_VWAP_REJECTION");
    expect(r.candidate.entryBoundary).toBe(PBH);
  });

  it("does not qualify if the close isn't far enough above VWAP (bounce distance < 0.25*ATR = 0.05)", () => {
    const r = evaluateT4ConfirmationBar(1, "SPY", "setup-1", "t1", PBH, PBL, {
      direction: 1,
      globalGatesPass: true,
      close: 600.15,
      open: 600.12,
      high: 600.16,
      low: 600.11,
      atr1m: 0.2,
      rvol1m: 1.8,
      vwapNow: 600.12, // distance 0.03 < 0.05
      ema9: 600.14,
      ema21: 600.1,
      ema21_5mNow: 599.0,
    });
    expect(r.outcome).toBe("WAITING");
  });

  it("invalidates on a strict opposite-extreme breach (CALL low < PBL)", () => {
    const r = evaluateT4ConfirmationBar(1, "SPY", "setup-1", "t1", PBH, PBL, {
      direction: 1,
      globalGatesPass: true,
      close: 600.3,
      open: 600.2,
      high: 600.32,
      low: 599.9, // below PBL
      atr1m: 0.2,
      rvol1m: 1.8,
      vwapNow: 600.0,
      ema9: 600.25,
      ema21: 600.1,
      ema21_5mNow: 599.0,
    });
    expect(r.outcome).toBe("INVALIDATED");
  });
});
