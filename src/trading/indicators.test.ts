import { describe, expect, it } from "vitest";
import { adxDmi, atr, ema, rsi, sessionVwap, sma, slopeDown, slopeUp, volumeSma } from "./indicators.js";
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
