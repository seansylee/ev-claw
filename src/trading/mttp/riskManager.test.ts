import { describe, expect, it } from "vitest";
import { computeDailyBudget, computeRemainingDailyRisk, computeSizing, dailyLimitsOk } from "./riskManager.js";

describe("computeDailyBudget / computeRemainingDailyRisk", () => {
  it("daily budget is 0.75% of E0", () => {
    expect(computeDailyBudget(100000)).toBeCloseTo(750, 6);
  });

  it("remaining daily risk shrinks with realized losses but profits never enlarge it", () => {
    expect(computeRemainingDailyRisk(100000, -200)).toBeCloseTo(550, 6);
    expect(computeRemainingDailyRisk(100000, 500)).toBeCloseTo(750, 6); // profit doesn't raise the cap above dailyBudget
  });

  it("never goes negative even if realized losses exceed the daily budget", () => {
    expect(computeRemainingDailyRisk(100000, -1000)).toBe(0);
  });
});

describe("dailyLimitsOk", () => {
  it("passes well within all three limits", () => {
    expect(dailyLimitsOk(100000, -100, 1, 0)).toBe(true);
  });

  it("fails once daily loss reaches the budget (strict <)", () => {
    expect(dailyLimitsOk(100000, -750, 0, 0)).toBe(false); // exactly at budget
    expect(dailyLimitsOk(100000, -749, 0, 0)).toBe(true); // just under
  });

  it("fails at 3 filled entries", () => {
    expect(dailyLimitsOk(100000, 0, 3, 0)).toBe(false);
    expect(dailyLimitsOk(100000, 0, 2, 0)).toBe(true);
  });

  it("fails at 2 consecutive net losses", () => {
    expect(dailyLimitsOk(100000, 0, 0, 2)).toBe(false);
    expect(dailyLimitsOk(100000, 0, 0, 1)).toBe(true);
  });
});

describe("computeSizing — spec section 10's worked example", () => {
  it("matches the spec's own numbers exactly: E0=100000, ask=3.00, fees=0.65/side, remainingDailyRisk=750 -> 1 contract, plannedLoss~46.30, fullLossCost~301.30", () => {
    const result = computeSizing({
      E0: 100000,
      ask: 3.0,
      feeIn: 0.65,
      feeOut: 0.65,
      availableBuyingPower: 1_000_000, // adequate cash, not binding
      displayedAskSize: 1000, // adequate size, not binding
      remainingDailyRisk: 750,
    });
    expect(result.quantity).toBe(1);
    expect(result.plannedLoss).toBeCloseTo(46.3, 6);
    expect(result.fullLossCost).toBeCloseTo(301.3, 6);
  });

  it("two contracts would exceed the premium budget at this price (spec's own note)", () => {
    // 0.5% of E0=100000 is $500; entryCost for 2 contracts = 2*300.65=601.30 > 500.
    const result = computeSizing({
      E0: 100000,
      ask: 3.0,
      feeIn: 0.65,
      feeOut: 0.65,
      availableBuyingPower: 1_000_000,
      displayedAskSize: 1000,
      remainingDailyRisk: 10000, // not the binding constraint here
    });
    expect(result.quantity).toBeLessThan(2);
  });

  it("rejects (quantity 0) when remaining daily risk can't cover even one contract's full-loss cost", () => {
    const result = computeSizing({
      E0: 100000,
      ask: 3.0,
      feeIn: 0.65,
      feeOut: 0.65,
      availableBuyingPower: 1_000_000,
      displayedAskSize: 1000,
      remainingDailyRisk: 100, // < fullLossCost (301.30)
    });
    expect(result.quantity).toBe(0);
  });

  it("rejects when available buying power can't cover even one contract", () => {
    const result = computeSizing({
      E0: 100000,
      ask: 3.0,
      feeIn: 0.65,
      feeOut: 0.65,
      availableBuyingPower: 100, // < entryCost (300.65)
      displayedAskSize: 1000,
      remainingDailyRisk: 10000,
    });
    expect(result.quantity).toBe(0);
  });

  it("caps quantity at the displayed ask size, even if every dollar-based bound would allow more", () => {
    const result = computeSizing({
      E0: 10_000_000, // huge equity so dollar bounds aren't binding
      ask: 0.5,
      feeIn: 0.1,
      feeOut: 0.1,
      availableBuyingPower: 10_000_000,
      displayedAskSize: 3,
      remainingDailyRisk: 1_000_000,
    });
    expect(result.quantity).toBe(3);
  });
});
