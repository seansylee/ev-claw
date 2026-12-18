import { describe, expect, it } from "vitest";
import { evaluateTrendGates } from "./trendGates.js";
import type { Bar } from "../types.js";

/**
 * Spec section 18's "Symmetry" test category: mirror synthetic OHLC about a
 * constant (H/L exchanged), mirror direction; EMA/RSI/DMI/ATR-driven
 * decisions must mirror exactly. This is a structural property check —
 * unlike trendGates.test.ts's bullish/bearish fixture pair (which just
 * happens to be symmetric by construction), this derives the "bearish"
 * input mechanically from the "bullish" one and asserts gate-for-gate
 * decision equality, which is the actual invariant the spec requires.
 */
function bar(minutesFromStart: number, close: number, high: number, low: number, volume = 1000): Bar {
  const totalMinutes = 14 * 60 + minutesFromStart;
  const hh = String(((Math.floor(totalMinutes / 60) % 24) + 24) % 24).padStart(2, "0");
  const mm = String(((totalMinutes % 60) + 60) % 60).padStart(2, "0");
  return { time: `2026-01-20T${hh}:${mm}:00Z`, open: close, high, low, close, volume };
}

function uptrend(n: number, stepMinutes: number, startPrice: number, stepSize: number): Bar[] {
  const bars: Bar[] = [];
  for (let i = 0; i < n; i++) {
    const base = startPrice + i * stepSize;
    bars.push(bar(i * stepMinutes, base + stepSize / 2, base + stepSize, base, 1000));
  }
  return bars;
}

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

/** Reflects a bar's prices about constant `k` — H/L swap under reflection. */
function mirror(b: Bar, k: number): Bar {
  return { time: b.time, open: 2 * k - b.open, high: 2 * k - b.low, low: 2 * k - b.high, close: 2 * k - b.close, volume: b.volume };
}
function mirrorAll(bars: Bar[], k: number): Bar[] {
  return bars.map((b) => mirror(b, k));
}

const K = 600;
const BULLISH_30M = uptrend(40, 30, 600, 0.3);
const BULLISH_15M = uptrend(60, 15, 600, 0.2);
const BULLISH_5M = sawtoothUp(50, 0.2, 0.15, 2);
const BULLISH_1M = build1mFromCloses(BULLISH_5M);

describe("mirror symmetry (spec section 18)", () => {
  it("reflecting OHLC about a constant and flipping direction produces IDENTICAL gate-by-gate decisions", () => {
    const original = evaluateTrendGates(1, BULLISH_30M, BULLISH_15M, BULLISH_5M, BULLISH_1M, 1.5, "2026-01-20T18:00:00Z");

    const mirrored = evaluateTrendGates(
      -1,
      mirrorAll(BULLISH_30M, K),
      mirrorAll(BULLISH_15M, K),
      mirrorAll(BULLISH_5M, K),
      mirrorAll(BULLISH_1M, K),
      1.5,
      "2026-01-20T18:00:00Z"
    );

    expect(mirrored.regime).toBe("BEARISH");
    expect(mirrored.passedCount).toBe(original.passedCount);
    for (let i = 0; i < original.gates.length; i++) {
      expect(mirrored.gates[i].id).toBe(original.gates[i].id);
      expect(mirrored.gates[i].passed).toBe(original.gates[i].passed);
    }
  });

  it("magnitude-only gates (ADX) are numerically identical under reflection, not just sign-flipped", () => {
    const original = evaluateTrendGates(1, BULLISH_30M, BULLISH_15M, BULLISH_5M, BULLISH_1M, 1.5, "2026-01-20T18:00:00Z");
    const mirrored = evaluateTrendGates(
      -1,
      mirrorAll(BULLISH_30M, K),
      mirrorAll(BULLISH_15M, K),
      mirrorAll(BULLISH_5M, K),
      mirrorAll(BULLISH_1M, K),
      1.5,
      "2026-01-20T18:00:00Z"
    );
    const s5Orig = original.gates.find((g) => g.id === "S5")?.observed as number;
    const s5Mirrored = mirrored.gates.find((g) => g.id === "S5")?.observed as number;
    expect(s5Mirrored).toBeCloseTo(s5Orig, 6);
  });

  it("double-mirroring returns to the original decisions (involution)", () => {
    const once = mirrorAll(BULLISH_5M, K);
    const twice = mirrorAll(once, K);
    for (let i = 0; i < BULLISH_5M.length; i++) {
      expect(twice[i].close).toBeCloseTo(BULLISH_5M[i].close, 6);
      expect(twice[i].high).toBeCloseTo(BULLISH_5M[i].high, 6);
      expect(twice[i].low).toBeCloseTo(BULLISH_5M[i].low, 6);
    }
  });
});
