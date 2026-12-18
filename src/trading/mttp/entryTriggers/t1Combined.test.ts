import { describe, expect, it } from "vitest";
import { advanceConfirmation, initialConfirmationState, type ConfirmationBarContext, type ConfirmationState } from "./t1Combined.js";

/**
 * Reproduces spec section 8.3's worked CALL example exactly: frozen
 * PBH=601.42, PBL=601.05, signal ATR=0.20. 10:20 RSI crosses above 50;
 * 10:21 EMA crosses up (but still inside the range, so no breakout yet);
 * 10:22 closes at 601.50 — extension 0.08 (0.40 ATR) — the qualifying
 * breakout bar. Expected technical stop: 601.05 - 0.1*0.20 = 601.03,
 * matching the spec's own figure.
 */
function baseCtx(overrides: Partial<ConfirmationBarContext> = {}): ConfirmationBarContext {
  return {
    symbol: "SPY",
    direction: 1,
    setupId: "setup-1",
    globalGatesPass: true,
    barTime: "2026-01-20T15:22:00Z",
    prevEma9: 601.4,
    prevEma21: 601.35,
    prevRsi: 58,
    ema9: 601.5,
    ema21: 601.4,
    rsi: 60,
    close: 601.5,
    open: 601.46,
    high: 601.51,
    low: 601.47,
    atr1m: 0.2,
    rvol1m: 1.8,
    ema21_5mNow: 600.0,
    ...overrides,
  };
}

function startState(): ConfirmationState {
  const s = initialConfirmationState(601.42, 601.05);
  return { ...s, emaCrossSeen: true, rsiCrossSeen: true }; // both already latched from bars 1-2
}

describe("advanceConfirmation — spec section 8.3 worked CALL example", () => {
  it("walks the full 3-bar sequence: RSI cross (bar1) -> EMA cross, still inside range (bar2) -> qualifying breakout (bar3)", () => {
    let state = initialConfirmationState(601.42, 601.05);

    // Bar 1 (10:20): RSI crosses above 50; EMA not yet crossed; still well inside the range.
    const r1 = advanceConfirmation(state, baseCtx({
      barTime: "2026-01-20T15:20:00Z",
      prevEma9: 601.0, prevEma21: 601.05, prevRsi: 48,
      ema9: 601.0, ema21: 601.05, rsi: 52,
      close: 601.28, open: 601.2, high: 601.3, low: 601.15,
      rvol1m: 1.0,
    }));
    expect(r1.outcome).toBe("WAITING");
    if (r1.outcome !== "WAITING") throw new Error("unreachable");
    expect(r1.next.rsiCrossSeen).toBe(true);
    expect(r1.next.emaCrossSeen).toBe(false);
    state = r1.next;

    // Bar 2 (10:21): EMA crosses up; close still below PBH -> no breakout yet.
    const r2 = advanceConfirmation(state, baseCtx({
      barTime: "2026-01-20T15:21:00Z",
      prevEma9: 601.0, prevEma21: 601.05, prevRsi: 52,
      ema9: 601.4, ema21: 601.35, rsi: 58,
      close: 601.38, open: 601.3, high: 601.4, low: 601.28,
      rvol1m: 1.0,
    }));
    expect(r2.outcome).toBe("WAITING");
    if (r2.outcome !== "WAITING") throw new Error("unreachable");
    expect(r2.next.emaCrossSeen).toBe(true);
    expect(r2.next.rsiCrossSeen).toBe(true);
    state = r2.next;

    // Bar 3 (10:22): the qualifying breakout bar.
    const r3 = advanceConfirmation(state, baseCtx());
    expect(r3.outcome).toBe("CANDIDATE");
    if (r3.outcome !== "CANDIDATE") throw new Error("unreachable");
    expect(r3.candidate.entryBoundary).toBe(601.42);
    expect(r3.candidate.signalClose).toBe(601.5);
    expect(r3.candidate.signalAtr).toBe(0.2);
    expect(r3.candidate.technicalStop).toBeCloseTo(601.03, 6); // matches the spec's own figure
    expect(r3.candidate.triggerId).toBe("T1_COMBINED");
  });
});

describe("advanceConfirmation — invalidation conditions", () => {
  it("invalidates immediately on a global/trend gate failure", () => {
    const r = advanceConfirmation(startState(), baseCtx({ globalGatesPass: false }));
    expect(r.outcome).toBe("INVALIDATED");
  });

  it("invalidates when the close is on/wrong side of the latest 5m EMA21", () => {
    const r = advanceConfirmation(startState(), baseCtx({ ema21_5mNow: 601.5 })); // close(601.5) not strictly above
    expect(r.outcome).toBe("INVALIDATED");
  });

  it("invalidates on a strict breach of the frozen opposite extreme (CALL low < PBL)", () => {
    const r = advanceConfirmation(startState(), baseCtx({ low: 601.0 })); // PBL=601.05
    expect(r.outcome).toBe("INVALIDATED");
  });

  it("allows equality at the frozen opposite extreme (wick touches PBL exactly) without invalidating", () => {
    const r = advanceConfirmation(startState(), baseCtx({ low: 601.05 })); // exactly PBL
    expect(r.outcome).not.toBe("INVALIDATED");
  });

  it("invalidates after the 3rd confirmation bar still doesn't qualify", () => {
    const weak = baseCtx({ close: 601.3, open: 601.28, high: 601.32, low: 601.29 }); // never breaks out
    let state = initialConfirmationState(601.42, 601.05);
    const r1 = advanceConfirmation(state, weak);
    if (r1.outcome !== "WAITING") throw new Error("expected WAITING at bar 1");
    const r2 = advanceConfirmation(r1.next, weak);
    if (r2.outcome !== "WAITING") throw new Error("expected WAITING at bar 2");
    const r3 = advanceConfirmation(r2.next, weak);
    expect(r3.outcome).toBe("INVALIDATED");
  });
});

describe("advanceConfirmation — non-invalidating quality-gate boundaries", () => {
  it("a close exactly at the breakout boundary fails the breakout gate (strict >0), but doesn't invalidate the setup", () => {
    const r = advanceConfirmation(startState(), baseCtx({ close: 601.42, open: 601.4, high: 601.43, low: 601.41 }));
    expect(r.outcome).toBe("WAITING");
  });

  it("an extension exactly at 0.75*ATR is still eligible (inclusive boundary)", () => {
    // Construct close as PBH + 0.75*ATR via the SAME arithmetic the
    // implementation uses, rather than a hand-typed decimal — otherwise
    // independent floating-point rounding paths can make a "boundary" value
    // land a hair on either side, which isn't what this test is about.
    const pbh = 601.42;
    const atr = 0.2;
    const close = pbh + 0.75 * atr;
    const r = advanceConfirmation(startState(), baseCtx({ atr1m: atr, close, open: close - 0.07, high: close + 0.01, low: close - 0.05 }));
    expect(r.outcome).toBe("CANDIDATE");
  });

  it("an extension just beyond 0.75*ATR fails the not-extended gate without invalidating", () => {
    const r = advanceConfirmation(startState(), baseCtx({ close: 601.58, open: 601.5, high: 601.59, low: 601.52 }));
    expect(r.outcome).toBe("WAITING");
  });

  it("candle strength below 0.70 fails the strength gate without invalidating", () => {
    // Same close/extension as the qualifying bar, but low pulled down so strength drops to 0.5.
    const r = advanceConfirmation(startState(), baseCtx({ close: 601.5, open: 601.44, high: 601.52, low: 601.48 }));
    expect(r.outcome).toBe("WAITING");
  });

  it("insufficient RVOL fails the volume gate without invalidating", () => {
    const r = advanceConfirmation(startState(), baseCtx({ rvol1m: 1.2 }));
    expect(r.outcome).toBe("WAITING");
  });
});

describe("advanceConfirmation — PUT mirror (spec section 12.3)", () => {
  it("produces the mirrored technical stop for a qualifying PUT breakout", () => {
    // Frozen PBL=597.90, PBH=598.25, signal ATR=0.18 (spec section 12.3).
    const state: ConfirmationState = { pullbackHigh: 598.25, pullbackLow: 597.9, confirmationBarIndex: 0, emaCrossSeen: true, rsiCrossSeen: true };
    const r = advanceConfirmation(state, {
      symbol: "SPY",
      direction: -1,
      setupId: "setup-2",
      globalGatesPass: true,
      barTime: "2026-01-20T15:22:00Z",
      prevEma9: 597.95, prevEma21: 598.05, prevRsi: 40,
      ema9: 597.8, ema21: 598.0, rsi: 35,
      close: 597.82, open: 597.86, high: 597.88, low: 597.8,
      atr1m: 0.18, rvol1m: 1.8, ema21_5mNow: 599.0,
    });
    expect(r.outcome).toBe("CANDIDATE");
    if (r.outcome !== "CANDIDATE") throw new Error("unreachable");
    expect(r.candidate.entryBoundary).toBe(597.9);
    expect(r.candidate.technicalStop).toBeCloseTo(598.268, 6); // PBH + 0.1*ATR = 598.25+0.018
  });
});
