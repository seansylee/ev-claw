import { describe, expect, it } from "vitest";
import { attemptPaperFill, idempotentOrderId, shouldCancelEntry, weightedAverageEntry, type EntryOrderContext } from "./orderLifecycle.js";

function ctx(overrides: Partial<EntryOrderContext> = {}): EntryOrderContext {
  return {
    submittedAtMs: 1_000_000,
    nowMs: 1_000_000,
    direction: 1,
    entryBoundary: 601.42,
    technicalStop: 601.03,
    signalAtr: 0.2,
    underlyingMid: 601.5,
    vwapNow: 600.0,
    globalGatesPass: true,
    entryWindowOpen: true,
    riskHalted: false,
    dataStale: false,
    ...overrides,
  };
}

describe("shouldCancelEntry", () => {
  it("does not cancel a healthy, in-range pending entry", () => {
    expect(shouldCancelEntry(ctx())).toBeUndefined();
  });

  it("cancels at the 30-second timeout", () => {
    expect(shouldCancelEntry(ctx({ nowMs: 1_030_000 }))).toBe("TIMEOUT");
    expect(shouldCancelEntry(ctx({ nowMs: 1_029_999 }))).toBeUndefined();
  });

  it("cancels when the entry window ends", () => {
    expect(shouldCancelEntry(ctx({ entryWindowOpen: false }))).toBe("ENTRY_WINDOW_END");
  });

  it("cancels on a risk halt", () => {
    expect(shouldCancelEntry(ctx({ riskHalted: true }))).toBe("RISK_HALT");
  });

  it("cancels if a global/trend gate fails", () => {
    expect(shouldCancelEntry(ctx({ globalGatesPass: false }))).toBe("GATES_FAILED");
  });

  it("cancels on stale or missing underlying data", () => {
    expect(shouldCancelEntry(ctx({ dataStale: true }))).toBe("STALE_DATA");
    expect(shouldCancelEntry(ctx({ underlyingMid: undefined }))).toBe("STALE_DATA");
  });

  it("cancels if the midpoint leaves the valid entryBoundary extension interval", () => {
    expect(shouldCancelEntry(ctx({ underlyingMid: 601.42 }))).toBe("OUT_OF_RANGE"); // exactly at boundary, extension=0
    expect(shouldCancelEntry(ctx({ underlyingMid: 601.7 }))).toBe("OUT_OF_RANGE"); // extension=0.28 > 0.75*0.2=0.15
  });

  it("cancels if the midpoint is no longer on the trend side of VWAP", () => {
    expect(shouldCancelEntry(ctx({ underlyingMid: 601.5, vwapNow: 601.6 }))).toBe("OUT_OF_RANGE");
  });

  it("cancels if the midpoint already touches or breaches the technical stop", () => {
    expect(shouldCancelEntry(ctx({ underlyingMid: 601.03, entryBoundary: 601.0 }))).toBe("STOP_ALREADY_BREACHED");
  });
});

describe("attemptPaperFill", () => {
  it("fills at the observed ask when ask<=limit and size is sufficient", () => {
    const result = attemptPaperFill({ limit: 3.0, observedAsk: 3.0, displayedAskSize: 5, remainingQuantity: 1 });
    expect(result).toEqual({ filled: true, fillPrice: 3.0, fillQuantity: 1 });
  });

  it("never reprices upward: an ask above the limit does not fill", () => {
    const result = attemptPaperFill({ limit: 3.0, observedAsk: 3.01, displayedAskSize: 5, remainingQuantity: 1 });
    expect(result.filled).toBe(false);
  });

  it("does not fill with no displayed size", () => {
    const result = attemptPaperFill({ limit: 3.0, observedAsk: 3.0, displayedAskSize: 0, remainingQuantity: 1 });
    expect(result.filled).toBe(false);
  });

  it("caps the fill quantity at the modeled available displayed size", () => {
    const result = attemptPaperFill({ limit: 3.0, observedAsk: 3.0, displayedAskSize: 1, remainingQuantity: 3 });
    expect(result).toEqual({ filled: true, fillPrice: 3.0, fillQuantity: 1 });
  });

  it("does not fill with no quote observed", () => {
    const result = attemptPaperFill({ limit: 3.0, observedAsk: undefined, displayedAskSize: 5, remainingQuantity: 1 });
    expect(result.filled).toBe(false);
  });
});

describe("weightedAverageEntry", () => {
  it("computes the volume-weighted average across a late-fill race", () => {
    const avg = weightedAverageEntry([
      { price: 3.0, quantity: 1 },
      { price: 3.05, quantity: 1 }, // a later fill from a cancellation race
    ]);
    expect(avg).toBeCloseTo(3.025, 6);
  });

  it("is 0 for no fills", () => {
    expect(weightedAverageEntry([])).toBe(0);
  });
});

describe("idempotentOrderId", () => {
  it("is stable for the same (setupId, side, attempt) and distinct otherwise", () => {
    expect(idempotentOrderId("setup-1", "ENTRY", 1)).toBe(idempotentOrderId("setup-1", "ENTRY", 1));
    expect(idempotentOrderId("setup-1", "ENTRY", 1)).not.toBe(idempotentOrderId("setup-1", "EXIT", 1));
    expect(idempotentOrderId("setup-1", "ENTRY", 1)).not.toBe(idempotentOrderId("setup-1", "ENTRY", 2));
  });
});
