import { describe, expect, it } from "vitest";
import { adxDmi, atr, chopCount, ema, rsi, rvol, sessionVwap, sma, slope, slopeDown, slopeUp, volumeSma } from "./indicators.js";
import type { Bar } from "./types.js";

function bar(partial: Partial<Bar> & { high: number; low: number; close: number }): Bar {
  return { time: "2026-01-01T00:00:00Z", open: partial.close, volume: 0, ...partial };
}

describe("sma", () => {
  it("matches a hand-computed sliding window average", () => {
    const out = sma([1, 2, 3, 4, 5], 2);
    expect(out).toEqual([undefined, 1.5, 2.5, 3.5, 4.5]);
  });
});

describe("ema", () => {
  it("matches a hand-computed EMA (seed = SMA of first `period`)", () => {
    // period=3, k=0.5: seed=(10+11+12)/3=11; then 13*.5+11*.5=12; 14*.5+12*.5=13
    const out = ema([10, 11, 12, 13, 14], 3);
    expect(out).toEqual([undefined, undefined, 11, 12, 13]);
  });
});

describe("rsi", () => {
  it("matches a hand-computed Wilder RSI (period=2)", () => {
    // closes=[1,2,1,2,1]; hand-derived via Wilder smoothing: see indicators.test.ts comment.
    const out = rsi([1, 2, 1, 2, 1], 2);
    expect(out[0]).toBeUndefined();
    expect(out[1]).toBeUndefined();
    expect(out[2]).toBeCloseTo(50, 6);
    expect(out[3]).toBeCloseTo(75, 6);
    expect(out[4]).toBeCloseTo(37.5, 6);
  });

  it("is 100 when every change is a gain (avgLoss = 0)", () => {
    const out = rsi([1, 2, 3, 4], 2);
    expect(out[2]).toBe(100);
    expect(out[3]).toBe(100);
  });

  it("is 0 when every change is a loss (avgGain = 0)", () => {
    const out = rsi([4, 3, 2, 1], 2);
    expect(out[2]).toBe(0);
    expect(out[3]).toBe(0);
  });

  it("is 50 when there is no change at all (avgGain = avgLoss = 0)", () => {
    const out = rsi([5, 5, 5, 5], 2);
    expect(out[2]).toBe(50);
    expect(out[3]).toBe(50);
  });
});

describe("atr", () => {
  it("matches a hand-computed Wilder ATR (period=2)", () => {
    const bars = [
      bar({ high: 10, low: 8, close: 9 }),
      bar({ high: 11, low: 9, close: 10 }),
      bar({ high: 12, low: 10, close: 11 }),
      bar({ high: 13, low: 9, close: 10 }), // widens: TR=max(4, |13-11|=2, |9-11|=2)=4
    ];
    const out = atr(bars, 2);
    expect(out[2]).toBeCloseTo(2, 6);
    expect(out[3]).toBeCloseTo(3, 6); // (2*1 + 4) / 2
  });
});

describe("sessionVwap", () => {
  it("matches a hand-computed cumulative typical-price VWAP", () => {
    const bars = [
      bar({ high: 10, low: 8, close: 9, volume: 100 }), // typical=9
      bar({ high: 11, low: 9, close: 10, volume: 200 }), // typical=10
    ];
    const out = sessionVwap(bars);
    expect(out[0]).toBeCloseTo(9, 6);
    expect(out[1]).toBeCloseTo(2900 / 300, 6);
  });
});

describe("volumeSma", () => {
  it("is the SMA of the volume field", () => {
    const bars = [bar({ high: 1, low: 1, close: 1, volume: 10 }), bar({ high: 1, low: 1, close: 1, volume: 20 })];
    expect(volumeSma(bars, 2)).toEqual([undefined, 15]);
  });
});

describe("slopeUp / slopeDown", () => {
  const series = [1, 2, 3, 2, 5];

  it("slopeUp is true when the value rose vs. `lookback` candles ago", () => {
    expect(slopeUp(series, 4, 3)).toBe(true); // 5 > series[1]=2
  });

  it("slopeDown is true when the value fell vs. `lookback` candles ago", () => {
    const falling = [5, 4, 3, 1, 0];
    expect(slopeDown(falling, 4, 3)).toBe(true); // 0 < falling[1]=4
  });

  it("is undefined when there isn't enough history yet", () => {
    expect(slopeUp(series, 1, 3)).toBeUndefined();
  });
});

describe("adxDmi", () => {
  it("shows +DI dominant and a meaningfully positive ADX in a clean, sustained uptrend", () => {
    // Steadily rising highs/lows with no down-days: a textbook strong-uptrend
    // shape. Exact Wilder ADX arithmetic by hand is impractical to verify
    // here, so this checks the directional properties that must hold.
    const bars: Bar[] = [];
    for (let i = 0; i < 40; i++) {
      const base = 100 + i;
      bars.push(bar({ high: base + 1, low: base - 0.5, close: base + 0.5 }));
    }
    const out = adxDmi(bars, 14);
    const last = out[out.length - 1];
    expect(last.plusDi).toBeDefined();
    expect(last.minusDi).toBeDefined();
    expect(last.adx).toBeDefined();
    expect(last.plusDi as number).toBeGreaterThan(last.minusDi as number);
    expect(last.adx as number).toBeGreaterThan(20);
  });

  it("is undefined before there are at least 2x the period of bars", () => {
    const bars: Bar[] = Array.from({ length: 10 }, (_, i) => bar({ high: 10 + i, low: 9 + i, close: 9.5 + i }));
    const out = adxDmi(bars, 14);
    expect(out[out.length - 1].adx).toBeUndefined();
  });
});

describe("slope", () => {
  it("returns the signed delta vs. `lookback` entries ago", () => {
    const series = [1, 2, 3, 2, 5];
    expect(slope(series, 4, 3)).toBe(3); // 5 - series[1]=2
    expect(slope(series, 3, 2)).toBe(0); // series[3]=2 - series[1]=2
  });

  it("is undefined when there isn't enough history yet", () => {
    const series = [1, 2, 3, 2, 5];
    expect(slope(series, 1, 3)).toBeUndefined();
  });
});

describe("chopCount", () => {
  // VWAP pinned flat at 10; closes alternate above/below it so every bar's
  // sign flips from the previous one: lookback=4 means 4 bars -> 3 adjacent
  // comparisons -> 3 changes.
  it("counts sign changes between adjacent bars, zeros excluded, over the lookback window", () => {
    const bars: Bar[] = [11, 9, 11, 9].map((close) => bar({ high: close, low: close, close }));
    const vwapSeries = bars.map(() => 10);
    expect(chopCount(bars, vwapSeries, 4)).toBe(3);
  });

  it("excludes a bar that closes exactly on VWAP from the sign sequence instead of invalidating the window", () => {
    const closes = [11, 10, 9]; // middle bar is exactly on VWAP (sign 0, removed)
    const bars: Bar[] = closes.map((close) => bar({ high: close, low: close, close }));
    const vwapSeries = bars.map(() => 10);
    // After removing the zero: signs = [+1, -1] -> 1 change.
    expect(chopCount(bars, vwapSeries, 3)).toBe(1);
  });

  it("is undefined if any bar in the lookback window lacks a valid VWAP sample", () => {
    const bars: Bar[] = [11, 9, 11].map((close) => bar({ high: close, low: close, close }));
    const vwapSeries: (number | undefined)[] = [10, undefined, 10];
    expect(chopCount(bars, vwapSeries, 3)).toBeUndefined();
  });

  it("is undefined if fewer than `lookback` bars exist yet", () => {
    const bars: Bar[] = [11, 9].map((close) => bar({ high: close, low: close, close }));
    const vwapSeries = bars.map(() => 10);
    expect(chopCount(bars, vwapSeries, 3)).toBeUndefined();
  });
});

describe("rvol", () => {
  it("divides current volume by the mean of the last 20 same-interval prior-session volumes", () => {
    const history = Array.from({ length: 20 }, () => 100);
    expect(rvol(150, history)).toBeCloseTo(1.5, 6);
  });

  it("is undefined with fewer than 20 prior observations", () => {
    const history = Array.from({ length: 19 }, () => 100);
    expect(rvol(150, history)).toBeUndefined();
  });

  it("is undefined when the mean of prior volumes is not positive", () => {
    const history = Array.from({ length: 20 }, () => 0);
    expect(rvol(150, history)).toBeUndefined();
  });
});
