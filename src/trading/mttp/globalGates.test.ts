import { describe, expect, it } from "vitest";
import { allGlobalGatesPass, evaluateGlobalGates } from "./globalGates.js";
import type { Bar } from "../types.js";

function bar(iso: string, close: number, high: number, low: number, volume = 1000): Bar {
  return { time: iso, open: close, high, low, close, volume };
}

function flat1mBars(n: number, startMinuteEt: number): Bar[] {
  // 2026-01-20 is EST (UTC-5); ET minute m -> UTC hour/minute = m + 5h.
  return Array.from({ length: n }, (_, i) => {
    const totalMin = startMinuteEt + i + 5 * 60;
    const hh = String(Math.floor(totalMin / 60) % 24).padStart(2, "0");
    const mm = String(totalMin % 60).padStart(2, "0");
    return bar(`2026-01-20T${hh}:${mm}:00Z`, 600, 600.05, 599.95, 1000);
  });
}

function flat5mBars(n: number): Bar[] {
  // Moderate range (high-low = 1.0) so ATR(14) comes out comfortably above 0.
  return Array.from({ length: n }, (_, i) => bar(`2026-01-20T${String(14 + i).padStart(2, "0")}:00:00Z`, 600, 600.5, 599.5, 1000));
}

const BASE_INPUTS = {
  now: new Date("2026-01-20T15:00:00Z"), // 10:00 ET, within the entry window
  regularCloseEt: "16:00",
  bars1m: flat1mBars(31, 570), // ends with a slight uptick below, overridden per-test where needed
  bars5m: flat5mBars(20),
  candidateRegime: "BULLISH" as const,
  hasAnyOrderOrPosition: false,
  hasUnresolvedBrokerDiscrepancy: false,
  filledEntriesToday: 0,
  consecutiveNetLosses: 0,
  dataValid: true,
};

describe("G1_ENTRY_WINDOW", () => {
  it("passes at exactly 10:00 ET", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, now: new Date("2026-01-20T15:00:00Z") });
    expect(gates.find((g) => g.id === "G1_ENTRY_WINDOW")?.passed).toBe(true);
  });

  it("fails one minute before 10:00 ET", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, now: new Date("2026-01-20T14:59:00Z") });
    expect(gates.find((g) => g.id === "G1_ENTRY_WINDOW")?.passed).toBe(false);
  });

  it("fails at exactly 11:30 ET (exclusive upper bound)", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, now: new Date("2026-01-20T16:30:00Z") });
    expect(gates.find((g) => g.id === "G1_ENTRY_WINDOW")?.passed).toBe(false);
  });

  it("fails if fewer than 15 minutes remain before the force-exit deadline, even inside the nominal window", () => {
    // regularCloseEt=10:20 -> forceExitDeadline=10:05 -> entries must stop by 09:50. 10:05 ET is nominally
    // "in window" by the 10:00-11:30 clock check alone, but fails the extra runway requirement.
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, now: new Date("2026-01-20T15:05:00Z"), regularCloseEt: "10:20" });
    expect(gates.find((g) => g.id === "G1_ENTRY_WINDOW")?.passed).toBe(false);
  });
});

describe("G2_TREND_GATES_PASS", () => {
  it("passes when the candidate regime is directional", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, candidateRegime: "BULLISH" });
    expect(gates.find((g) => g.id === "G2_TREND_GATES_PASS")?.passed).toBe(true);
  });

  it("fails when the candidate regime is NEUTRAL", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, candidateRegime: "NEUTRAL" });
    expect(gates.find((g) => g.id === "G2_TREND_GATES_PASS")?.passed).toBe(false);
  });
});

describe("G3_CHOP", () => {
  it("passes on a clean, non-choppy VWAP-relative series", () => {
    // Monotonic uptrend -> close stays on one side of the cumulative VWAP almost throughout.
    const bars = Array.from({ length: 35 }, (_, i) => bar(`2026-01-20T${String(15).padStart(2, "0")}:${String(i).padStart(2, "0")}:00Z`, 600 + i * 0.5, 600 + i * 0.5 + 0.1, 600 + i * 0.5 - 0.1, 1000));
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, bars1m: bars });
    expect(gates.find((g) => g.id === "G3_CHOP")?.passed).toBe(true);
  });

  it("fails when price whipsaws across VWAP at least 3 times in the last 30 bars", () => {
    const bars = Array.from({ length: 35 }, (_, i) => {
      const close = i % 2 === 0 ? 601 : 599; // alternates every bar -> many sign flips
      return bar(`2026-01-20T15:${String(i).padStart(2, "0")}:00Z`, close, close + 0.1, close - 0.1, 1000);
    });
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, bars1m: bars });
    expect(gates.find((g) => g.id === "G3_CHOP")?.passed).toBe(false);
  });
});

describe("G4_VWAP_EXTENSION", () => {
  it("passes when the latest close is on the trend side of 1m VWAP and within 2x 5m ATR", () => {
    const bars1m = [...flat1mBars(19, 570), bar("2026-01-20T20:00:00Z", 600.2, 600.25, 600.15, 1000)];
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, bars1m, candidateRegime: "BULLISH" });
    expect(gates.find((g) => g.id === "G4_VWAP_EXTENSION")?.passed).toBe(true);
  });

  it("fails when the latest close is far beyond 2x 5m ATR from 1m VWAP", () => {
    const bars1m = [...flat1mBars(19, 570), bar("2026-01-20T20:00:00Z", 650, 650.1, 649.9, 1000)];
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, bars1m, candidateRegime: "BULLISH" });
    expect(gates.find((g) => g.id === "G4_VWAP_EXTENSION")?.passed).toBe(false);
  });

  it("fails when the close is on the WRONG side of VWAP for the candidate direction, regardless of distance", () => {
    const bars1m = [...flat1mBars(19, 570), bar("2026-01-20T20:00:00Z", 599.97, 599.98, 599.96, 1000)];
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, bars1m, candidateRegime: "BULLISH" });
    expect(gates.find((g) => g.id === "G4_VWAP_EXTENSION")?.passed).toBe(false);
  });
});

describe("G5_EVENT_BLACKOUT", () => {
  it("fails exactly at a seeded FOMC rate decision timestamp", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, now: new Date("2026-01-28T19:00:00Z") });
    expect(gates.find((g) => g.id === "G5_EVENT_BLACKOUT")?.passed).toBe(false);
  });

  it("passes at an ordinary time with no listed release nearby", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, now: new Date("2026-01-20T15:00:00Z") });
    expect(gates.find((g) => g.id === "G5_EVENT_BLACKOUT")?.passed).toBe(true);
  });
});

describe("G6_PORTFOLIO_AND_DAILY_LIMITS", () => {
  it("fails when any order or position already exists (the global portfolio lock)", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, hasAnyOrderOrPosition: true });
    expect(gates.find((g) => g.id === "G6_PORTFOLIO_AND_DAILY_LIMITS")?.passed).toBe(false);
  });

  it("fails at the daily filled-entry cap (3)", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, filledEntriesToday: 3 });
    expect(gates.find((g) => g.id === "G6_PORTFOLIO_AND_DAILY_LIMITS")?.passed).toBe(false);
  });

  it("fails at the consecutive-net-loss cap (2)", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, consecutiveNetLosses: 2 });
    expect(gates.find((g) => g.id === "G6_PORTFOLIO_AND_DAILY_LIMITS")?.passed).toBe(false);
  });

  it("passes when clear of the lock and under both daily limits", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, filledEntriesToday: 2, consecutiveNetLosses: 1 });
    expect(gates.find((g) => g.id === "G6_PORTFOLIO_AND_DAILY_LIMITS")?.passed).toBe(true);
  });
});

describe("G7_DATA_AND_OPERATOR", () => {
  it("fails when data is invalid", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, dataValid: false });
    expect(gates.find((g) => g.id === "G7_DATA_AND_OPERATOR")?.passed).toBe(false);
  });

  it("fails under an operator halt", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, operatorHalted: true });
    expect(gates.find((g) => g.id === "G7_DATA_AND_OPERATOR")?.passed).toBe(false);
  });

  it("passes with valid data and no halt", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, operatorHalted: false, dataValid: true });
    expect(gates.find((g) => g.id === "G7_DATA_AND_OPERATOR")?.passed).toBe(true);
  });
});

describe("allGlobalGatesPass", () => {
  it("is true only when every gate passes", () => {
    const bars1m = [...flat1mBars(30, 570), bar("2026-01-20T20:00:00Z", 600.2, 600.25, 600.15, 1000)];
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, bars1m });
    expect(allGlobalGatesPass(gates)).toBe(true);
  });

  it("is false if even one gate fails", () => {
    const gates = evaluateGlobalGates({ ...BASE_INPUTS, hasAnyOrderOrPosition: true });
    expect(allGlobalGatesPass(gates)).toBe(false);
  });
});
