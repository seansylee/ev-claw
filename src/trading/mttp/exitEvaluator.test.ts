import { describe, expect, it } from "vitest";
import { evaluateExit, type ExitCheckContext } from "./exitEvaluator.js";

/** Spec section 12.2's worked CALL example: PBH=602.10, PBL=601.75, ATR=0.18, fill=$3.00. */
function baseCallCtx(overrides: Partial<ExitCheckContext> = {}): ExitCheckContext {
  return {
    dailyLossExceeded: false,
    nowMs: 1000,
    sessionExitDeadlineMs: 1_000_000,
    eventBlackoutActive: false,
    bid: 3.0,
    entryFillPrice: 3.0,
    direction: 1,
    underlyingMid: 602.0,
    pullbackHigh: 602.1,
    pullbackLow: 601.75,
    signalAtr: 0.18,
    latestCompleted5mClose: 602.0,
    vwapAtThatBoundary: 601.0,
    firstFillTimeMs: 0,
    ...overrides,
  };
}

describe("evaluateExit — spec section 12.2 worked CALL example", () => {
  it("no exit when nothing qualifies", () => {
    expect(evaluateExit(baseCallCtx())).toBeUndefined();
  });

  it("TECHNICAL_STOP fires at underlying midpoint <= 601.732", () => {
    expect(evaluateExit(baseCallCtx({ underlyingMid: 601.732 }))).toBe("TECHNICAL_STOP");
    expect(evaluateExit(baseCallCtx({ underlyingMid: 601.733 }))).toBeUndefined();
  });

  it("PREMIUM_STOP fires at bid <= 2.55 (0.85 * 3.00)", () => {
    expect(evaluateExit(baseCallCtx({ bid: 2.55 }))).toBe("PREMIUM_STOP");
    expect(evaluateExit(baseCallCtx({ bid: 2.56 }))).toBeUndefined();
  });

  it("TAKE_PROFIT fires at bid >= 3.225 (1.075 * 3.00)", () => {
    expect(evaluateExit(baseCallCtx({ bid: 3.225 }))).toBe("TAKE_PROFIT");
    expect(evaluateExit(baseCallCtx({ bid: 3.224 }))).toBeUndefined();
  });
});

describe("evaluateExit — spec section 12.3 worked PUT example (mirrored)", () => {
  function basePutCtx(overrides: Partial<ExitCheckContext> = {}): ExitCheckContext {
    return {
      dailyLossExceeded: false,
      nowMs: 1000,
      sessionExitDeadlineMs: 1_000_000,
      eventBlackoutActive: false,
      bid: 3.0,
      entryFillPrice: 3.0,
      direction: -1,
      underlyingMid: 598.0,
      pullbackHigh: 598.25,
      pullbackLow: 597.9,
      signalAtr: 0.18,
      latestCompleted5mClose: 598.0,
      vwapAtThatBoundary: 599.0,
      firstFillTimeMs: 0,
      ...overrides,
    };
  }

  it("TECHNICAL_STOP fires at underlying midpoint >= 598.268 (mirrored)", () => {
    expect(evaluateExit(basePutCtx({ underlyingMid: 598.268 }))).toBe("TECHNICAL_STOP");
    expect(evaluateExit(basePutCtx({ underlyingMid: 598.267 }))).toBeUndefined();
  });

  it("premium target/stop arithmetic is identical for puts — falling underlying doesn't reverse it", () => {
    expect(evaluateExit(basePutCtx({ bid: 2.55 }))).toBe("PREMIUM_STOP");
    expect(evaluateExit(basePutCtx({ bid: 3.225 }))).toBe("TAKE_PROFIT");
  });
});

describe("evaluateExit — remaining exit reasons", () => {
  it("DAILY_RISK_STOP", () => {
    expect(evaluateExit(baseCallCtx({ dailyLossExceeded: true }))).toBe("DAILY_RISK_STOP");
  });

  it("SESSION_EXIT at/after the deadline", () => {
    expect(evaluateExit(baseCallCtx({ nowMs: 1_000_000, firstFillTimeMs: 999_999 }))).toBe("SESSION_EXIT");
    expect(evaluateExit(baseCallCtx({ nowMs: 999_999, firstFillTimeMs: 999_998 }))).toBeUndefined();
  });

  it("EVENT_EXIT", () => {
    expect(evaluateExit(baseCallCtx({ eventBlackoutActive: true }))).toBe("EVENT_EXIT");
  });

  it("VWAP_STOP when the latest completed 5m close is on/wrong side of VWAP", () => {
    expect(evaluateExit(baseCallCtx({ latestCompleted5mClose: 600.0, vwapAtThatBoundary: 601.0 }))).toBe("VWAP_STOP");
    expect(evaluateExit(baseCallCtx({ latestCompleted5mClose: 601.0, vwapAtThatBoundary: 601.0 }))).toBe("VWAP_STOP"); // equality counts as "wrong side"
  });

  it("TIME_STOP at firstFillTime + 900s", () => {
    expect(evaluateExit(baseCallCtx({ firstFillTimeMs: 0, nowMs: 900_000 }))).toBe("TIME_STOP");
    expect(evaluateExit(baseCallCtx({ firstFillTimeMs: 0, nowMs: 899_999 }))).toBeUndefined();
  });
});

describe("evaluateExit — priority ordering when multiple conditions hold simultaneously", () => {
  it("DAILY_RISK_STOP outranks TAKE_PROFIT even when both fire on the same bar", () => {
    const result = evaluateExit(baseCallCtx({ dailyLossExceeded: true, bid: 3.3 }));
    expect(result).toBe("DAILY_RISK_STOP");
  });

  it("TECHNICAL_STOP outranks VWAP_STOP and TIME_STOP", () => {
    const result = evaluateExit(
      baseCallCtx({ underlyingMid: 601.7, latestCompleted5mClose: 600.0, vwapAtThatBoundary: 601.0, firstFillTimeMs: 0, nowMs: 900_000 })
    );
    expect(result).toBe("TECHNICAL_STOP");
  });

  it("PREMIUM_STOP outranks TAKE_PROFIT (can't both be true, but confirms ladder order defensively) and outranks VWAP_STOP", () => {
    const result = evaluateExit(baseCallCtx({ bid: 2.5, latestCompleted5mClose: 600.0, vwapAtThatBoundary: 601.0 }));
    expect(result).toBe("PREMIUM_STOP");
  });
});
