import { describe, expect, it } from "vitest";
import { detectIntegrityFault, evaluateBothDirections, evaluateTrendGates } from "./trendGates.js";
import type { Bar } from "../types.js";

function bar(minutesFromStart: number, close: number, high: number, low: number, volume = 1000): Bar {
  const totalMinutes = 14 * 60 + minutesFromStart; // arbitrary anchor, well past market open — only relative spacing matters here
  const hh = String(((Math.floor(totalMinutes / 60) % 24) + 24) % 24).padStart(2, "0");
  const mm = String(((totalMinutes % 60) + 60) % 60).padStart(2, "0");
  return { time: `2026-01-20T${hh}:${mm}:00Z`, open: close, high, low, close, volume };
}

/** A clean, monotonic uptrend — M1-M3 (30m) and T1-T4 (15m) are trivially satisfied by any such series long enough to warm up EMA21/EMA50. */
function uptrend(n: number, stepMinutes: number, startPrice: number, stepSize: number): Bar[] {
  const bars: Bar[] = [];
  for (let i = 0; i < n; i++) {
    const base = startPrice + i * stepSize;
    bars.push(bar(i * stepMinutes, base + stepSize / 2, base + stepSize, base, 1000));
  }
  return bars;
}

function downtrend(n: number, stepMinutes: number, startPrice: number, stepSize: number): Bar[] {
  const bars: Bar[] = [];
  for (let i = 0; i < n; i++) {
    const base = startPrice - i * stepSize;
    bars.push(bar(i * stepMinutes, base - stepSize / 2, base, base - stepSize, 1000));
  }
  return bars;
}

/**
 * The 5m timeframe needs RSI inside [55,75] — NOT pinned at an extreme —
 * while still trending strongly enough for ADX>=25, so a pure monotonic
 * series doesn't work (RSI pins near 100). This "two steps up, one step
 * back" sawtooth nets upward while keeping RSI moderate. Verified
 * empirically (not hand-derived — Wilder RSI/ADX by hand over 50 bars
 * isn't practical) to produce all 18/18 passing for d=+1 at these exact
 * parameters; see the file-level comment on `BULLISH_5M` below before
 * changing them.
 */
function sawtoothUp(n: number, upStep: number, downStep: number, downEvery: number): Bar[] {
  const bars: Bar[] = [];
  let price = 600;
  for (let i = 0; i < n; i++) {
    const isDown = (i + 1) % downEvery === 0;
    const close = isDown ? price - downStep : price + upStep;
    const open = price;
    const high = Math.max(open, close) + 0.05;
    const low = Math.min(open, close) - 0.05;
    bars.push(bar(i * 5, close, high, low, 1000));
    price = close;
  }
  return bars;
}

function sawtoothDown(n: number, downStep: number, upStep: number, upEvery: number): Bar[] {
  const bars: Bar[] = [];
  let price = 600;
  for (let i = 0; i < n; i++) {
    const isUp = (i + 1) % upEvery === 0;
    const close = isUp ? price + upStep : price - downStep;
    const open = price;
    const high = Math.max(open, close) + 0.05;
    const low = Math.min(open, close) - 0.05;
    bars.push(bar(i * 5, close, high, low, 1000));
    price = close;
  }
  return bars;
}

/**
 * Spec section 4 forbids computing VWAP independently from aggregated 5m
 * bars — it must come from the 1-minute stream. This derives a 1m series
 * by linearly interpolating between each 5m bar's close, with the LAST
 * sub-bar of bucket i landing on the exact same timestamp as bars5m[i]
 * (bucket 0's sub-bars get negative minute labels, which is harmless here —
 * only relative spacing/alignment matters, not real market-hours semantics).
 * This keeps the already-verified 5m-level EMA/RSI/ADX fixtures unchanged
 * and only adds a VWAP-consistent 1m companion series.
 */
function build1mFromCloses(bars5m: Bar[]): Bar[] {
  const out: Bar[] = [];
  const closes = [bars5m[0].open, ...bars5m.map((b) => b.close)];
  for (let i = 0; i < bars5m.length; i++) {
    const from = closes[i];
    const to = closes[i + 1];
    for (let sub = 1; sub <= 5; sub++) {
      const prevFrac = (sub - 1) / 5;
      const frac = sub / 5;
      const open = from + (to - from) * prevFrac;
      const close = from + (to - from) * frac;
      const high = Math.max(open, close) + 0.02;
      const low = Math.min(open, close) - 0.02;
      const minute = i * 5 - 5 + sub;
      out.push(bar(minute, close, high, low, bars5m[i].volume / 5));
    }
  }
  return out;
}

// BULLISH_5M: these exact (n, upStep, downStep, downEvery) = (50, 0.2, 0.15, 2)
// parameters were found by running trendGates.evaluateTrendGates against
// candidates and checking for 18/18 — do not tweak without re-verifying.
const BULLISH_30M = uptrend(40, 30, 600, 0.3);
const BULLISH_15M = uptrend(60, 15, 600, 0.2);
const BULLISH_5M = sawtoothUp(50, 0.2, 0.15, 2);
const BULLISH_1M = build1mFromCloses(BULLISH_5M);

const BEARISH_30M = downtrend(40, 30, 600, 0.3);
const BEARISH_15M = downtrend(60, 15, 600, 0.2);
const BEARISH_5M = sawtoothDown(50, 0.2, 0.15, 2);
const BEARISH_1M = build1mFromCloses(BEARISH_5M);

const RVOL = 1.5;
const TS = "2026-01-20T18:00:00Z";

describe("evaluateTrendGates — textbook fixtures", () => {
  it("a clean bullish fixture passes all 18 gates for d=+1", () => {
    const result = evaluateTrendGates(1, BULLISH_30M, BULLISH_15M, BULLISH_5M, BULLISH_1M, RVOL, TS);
    expect(result.regime).toBe("BULLISH");
    expect(result.passedCount).toBe(18);
    expect(result.gates.every((g) => g.passed)).toBe(true);
  });

  it("the same bullish fixture is NEUTRAL (not BEARISH) for d=-1 — every sign-dependent gate flips", () => {
    const result = evaluateTrendGates(-1, BULLISH_30M, BULLISH_15M, BULLISH_5M, BULLISH_1M, RVOL, TS);
    expect(result.regime).toBe("NEUTRAL");
    const failedIds = result.gates.filter((g) => !g.passed).map((g) => g.id);
    expect(failedIds.sort()).toEqual(
      ["M1", "M2", "M3", "T1", "T2", "T3", "T4", "T5", "S1", "S2", "S3", "S4", "S6", "S7"].sort()
    );
  });

  it("a mirrored bearish fixture passes all 18 gates for d=-1", () => {
    const result = evaluateTrendGates(-1, BEARISH_30M, BEARISH_15M, BEARISH_5M, BEARISH_1M, RVOL, TS);
    expect(result.regime).toBe("BEARISH");
    expect(result.passedCount).toBe(18);
  });

  it("the bearish fixture is NEUTRAL for d=+1", () => {
    const result = evaluateTrendGates(1, BEARISH_30M, BEARISH_15M, BEARISH_5M, BEARISH_1M, RVOL, TS);
    expect(result.regime).toBe("NEUTRAL");
  });
});

describe("evaluateTrendGates — cross-timeframe and missing-data behavior", () => {
  it("requires ALL timeframes to pass: a flat (non-trending) 5m series fails even with a clean 30m/15m uptrend", () => {
    const flat5m: Bar[] = Array.from({ length: 50 }, (_, i) => bar(i * 5, 600, 600.05, 599.95, 1000));
    const flat1m = build1mFromCloses(flat5m);
    const result = evaluateTrendGates(1, BULLISH_30M, BULLISH_15M, flat5m, flat1m, RVOL, TS);
    expect(result.regime).toBe("NEUTRAL");
    // 30m (M1-M3) and 15m (T1-T4) still pass; several 5m gates correctly fail.
    expect(result.gates.filter((g) => g.timeframe === "30m").every((g) => g.passed)).toBe(true);
    expect(result.gates.some((g) => g.timeframe === "5m" && !g.passed)).toBe(true);
  });

  it("fails closed (NEUTRAL, no throw) when there isn't enough history to warm up the longer-period indicators", () => {
    const result = evaluateTrendGates(
      1,
      BULLISH_30M.slice(0, 5),
      BULLISH_15M.slice(0, 5),
      BULLISH_5M.slice(0, 5),
      BULLISH_1M.slice(0, 25),
      undefined,
      TS
    );
    expect(result.regime).toBe("NEUTRAL");
    // EMA21/EMA50/RSI14/ADX14 all need more history than 5 bars — those gates must show as failed, not throw.
    for (const id of ["M1", "T5", "S5", "S8"]) {
      expect(result.gates.find((g) => g.id === id)?.passed).toBe(false);
    }
  });

  it("every gate carries full audit detail (observed/operator/threshold/timeframe/timestamp)", () => {
    const result = evaluateTrendGates(1, BULLISH_30M, BULLISH_15M, BULLISH_5M, BULLISH_1M, RVOL, TS);
    for (const g of result.gates) {
      expect(g.timeframe).toMatch(/^(30m|15m|5m)$/);
      expect(g.timestamp).toBe(TS);
      expect(typeof g.operator).toBe("string");
    }
    expect(result.gates.map((g) => g.id)).toEqual([
      "M1", "M2", "M3", "T1", "T2", "T3", "T4", "T5", "S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10",
    ]);
  });
});

describe("evaluateTrendGates — equality-boundary cases (flat series)", () => {
  // A perfectly flat series drives EMA21 slope and VWAP-relative gates to
  // exactly zero, exercising the strict-inequality boundary directly. (EMA9
  // vs EMA21 themselves carry tiny floating-point recursion noise on a
  // constant input, so those specific diff gates are intentionally not
  // asserted here — slope/VWAP/RSI gates are unaffected and give a clean 0.)
  const flat30: Bar[] = Array.from({ length: 40 }, (_, i) => bar(i * 30, 600, 600.05, 599.95, 1000));
  const flat15: Bar[] = Array.from({ length: 60 }, (_, i) => bar(i * 15, 600, 600.05, 599.95, 1000));
  const flat5: Bar[] = Array.from({ length: 50 }, (_, i) => bar(i * 5, 600, 600.05, 599.95, 1000));
  const flat1: Bar[] = build1mFromCloses(flat5);
  const result = evaluateTrendGates(1, flat30, flat15, flat5, flat1, 1.5, TS);
  const byId = Object.fromEntries(result.gates.map((g) => [g.id, g]));

  it("slope gates (M2/T3/S4) fail at exactly zero slope — strict > is correctly exclusive", () => {
    expect(byId.M2.observed).toBe(0);
    expect(byId.M2.passed).toBe(false);
    expect(byId.T3.observed).toBe(0);
    expect(byId.T3.passed).toBe(false);
    expect(byId.S4.observed).toBe(0);
    expect(byId.S4.passed).toBe(false);
  });

  it("S1 (close vs VWAP) and S6 (DMI difference) fail at exactly zero", () => {
    expect(byId.S1.observed).toBe(0);
    expect(byId.S1.passed).toBe(false);
    expect(byId.S6.observed).toBe(0);
    expect(byId.S6.passed).toBe(false);
  });

  it("T5's DRSI>=50 is inclusive: a perfectly flat series (RSI=50) passes T5 but fails S7's [55,75] band", () => {
    expect(byId.T5.observed).toBe(50);
    expect(byId.T5.passed).toBe(true);
    expect(byId.S7.observed).toBe(50);
    expect(byId.S7.passed).toBe(false);
  });
});

describe("detectIntegrityFault / evaluateBothDirections", () => {
  it("flags a fault only when both regimes somehow read as directional", () => {
    expect(detectIntegrityFault("BULLISH", "BEARISH")).toBe(true);
    expect(detectIntegrityFault("BULLISH", "NEUTRAL")).toBe(false);
    expect(detectIntegrityFault("NEUTRAL", "BEARISH")).toBe(false);
    expect(detectIntegrityFault("NEUTRAL", "NEUTRAL")).toBe(false);
  });

  it("under real data, a clean bullish fixture resolves to BULLISH/NEUTRAL with no fault", () => {
    const result = evaluateBothDirections(BULLISH_30M, BULLISH_15M, BULLISH_5M, BULLISH_1M, RVOL, TS);
    expect(result.integrityFault).toBe(false);
    expect(result.bullish.regime).toBe("BULLISH");
    expect(result.bearish.regime).toBe("NEUTRAL");
  });
});
