import { describe, expect, it } from "vitest";
import {
  evaluateCallEntry,
  evaluateExit,
  fiveMinConfirmationHolds,
  findPullback,
  higherTimeframeTrendHolds,
} from "./mttpStrategy.js";
import { atr } from "./indicators.js";
import type { Bar } from "./types.js";

function minutesAgo(n: number): string {
  return new Date(Date.UTC(2026, 0, 14, 15, 0, 0) - n * 60_000).toISOString();
}

/** A steady, moderate uptrend (small up/down steps, so RSI lands around a moderate band, not pinned near 100). */
function makeUptrendBars(count: number, startPrice: number, intervalMinutes: number, pad = 0.05): Bar[] {
  const bars: Bar[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const step = i % 3 === 2 ? -0.15 : 0.35; // two up-steps, one small pullback, repeating
    const open = price;
    price = price + step;
    const close = price;
    const high = Math.max(open, close) + pad;
    const low = Math.min(open, close) - pad;
    bars.push({ time: minutesAgo((count - i) * intervalMinutes), open, high, low, close, volume: 10_000 });
  }
  return bars;
}

/**
 * A choppy/flat opening phase (anchors session VWAP near basePrice) followed
 * by a moderate recent uptrend — needed for the 5-min timeframe specifically,
 * since section B checks price isn't overextended vs. VWAP+2*ATR, which a
 * pure multi-hour uptrend (no flat anchor) would always fail realistically.
 */
function makeFlatThenTrendBars(count: number, basePrice: number, intervalMinutes: number, trendBars: number): Bar[] {
  const bars: Bar[] = [];
  let price = basePrice;
  const flatBars = count - trendBars;
  for (let i = 0; i < count; i++) {
    const step = i < flatBars ? (i % 2 === 0 ? 0.3 : -0.3) : (i - flatBars) % 3 === 2 ? -0.3 : 0.45;
    const open = price;
    price = price + step;
    const close = price;
    const high = Math.max(open, close) + 0.6;
    const low = Math.min(open, close) - 0.6;
    bars.push({ time: minutesAgo((count - i) * intervalMinutes), open, high, low, close, volume: 10_000 });
  }
  return bars;
}

/**
 * Builds a complete 1-minute series ending in a valid pullback-then-breakout:
 * a run-up, an 8-candle deepening pullback (long/deep enough for 1m EMA9 to
 * actually cross below EMA21 — a 21-period EMA has real lag, so this needs
 * more than a token dip), then a breakout candle sized relative to the
 * series' own ATR (pad=1.0 keeps ATR large enough that the recovery move
 * needed to cross EMA9 back above EMA21 still fits under the "no giant
 * candle" <=2*ATR range cap — found via a parameter search, see PLAN.md).
 */
function makeCallSetupBars1m(): Bar[] {
  const pad = 1.0;
  const bars1m = makeUptrendBars(40, 400, 1, pad);
  const runupEnd = bars1m.at(-1)!.close;

  const pullback: Bar[] = [];
  let p = runupEnd;
  const declineSteps = [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.6];
  for (let k = 0; k < declineSteps.length; k++) {
    const open = p;
    p -= declineSteps[k];
    pullback.push({
      time: minutesAgo(declineSteps.length + 2 - k),
      open,
      high: open + pad,
      low: p - pad,
      close: p,
      volume: 3000 - k * 150, // lighter than the run-up's 10,000
    });
  }

  // findPullback never looks at the array's own last bar (only bars before
  // it, via gap>=1), so probe with a dummy last bar first to learn the real
  // detected pullback.high/low (it searches nearest-gap/shortest-length
  // first, so it may match a shorter sub-window than the full 8 candles),
  // then build the real breakout candle relative to that.
  const lastClose = pullback.at(-1)!.close;
  const dummyLast: Bar = { time: minutesAgo(1), open: lastClose, high: lastClose, low: lastClose, close: lastClose, volume: 1 };
  const bars5mForProbe = makeFlatThenTrendBars(40, 400, 5, 14);
  const probe = [...bars1m, ...pullback, dummyLast];
  const detected = findPullback(probe, bars5mForProbe);
  if (!detected) throw new Error("test fixture broke: expected findPullback to detect a pullback here");

  const atrNow = atr(probe, 14).at(-2) ?? 0.1;
  const breakout: Bar = {
    time: minutesAgo(1),
    open: detected.low + pad * 0.3,
    high: detected.high + 0.5 * atrNow + pad * 0.3,
    low: detected.low,
    close: detected.high + 0.5 * atrNow,
    volume: 20_000, // well above the 20-bar average
  };

  return [...bars1m, ...pullback, breakout];
}

describe("higherTimeframeTrendHolds", () => {
  it("holds for a sustained uptrend on both 30m and 15m", () => {
    const bars30m = makeUptrendBars(40, 400, 30);
    const bars15m = makeUptrendBars(70, 400, 15);
    expect(higherTimeframeTrendHolds(bars30m, bars15m)).toBe(true);
  });

  it("does not hold for a sustained downtrend", () => {
    const bars30m = makeUptrendBars(40, 400, 30).map((b) => ({ ...b, close: 800 - b.close, open: 800 - b.open }));
    const bars15m = makeUptrendBars(70, 400, 15).map((b) => ({ ...b, close: 800 - b.close, open: 800 - b.open }));
    expect(higherTimeframeTrendHolds(bars30m, bars15m)).toBe(false);
  });

  it("does not hold with insufficient history", () => {
    expect(higherTimeframeTrendHolds(makeUptrendBars(5, 400, 30), makeUptrendBars(5, 400, 15))).toBe(false);
  });
});

describe("fiveMinConfirmationHolds", () => {
  it("holds for a flat-then-moderate-uptrend 5m series", () => {
    const bars5m = makeFlatThenTrendBars(40, 400, 5, 14);
    expect(fiveMinConfirmationHolds(bars5m)).toBe(true);
  });

  it("does not hold for a flat/choppy series with no trend (ADX too low)", () => {
    const bars: Bar[] = [];
    let price = 400;
    for (let i = 0; i < 40; i++) {
      price += i % 2 === 0 ? 0.1 : -0.1;
      bars.push({ time: minutesAgo((40 - i) * 5), open: price, high: price + 0.1, low: price - 0.1, close: price, volume: 10_000 });
    }
    expect(fiveMinConfirmationHolds(bars)).toBe(false);
  });

  it("does not hold when price has run too far above VWAP relative to ATR (overextended)", () => {
    const bars5m = makeUptrendBars(40, 400, 5); // pure multi-hour uptrend, no flat anchor
    expect(fiveMinConfirmationHolds(bars5m)).toBe(false);
  });
});

describe("evaluateCallEntry end-to-end", () => {
  it("fires a CALL signal for a constructed clean pullback-and-breakout setup", () => {
    const bars30m = makeUptrendBars(40, 400, 30);
    const bars15m = makeUptrendBars(70, 400, 15);
    const bars5m = makeFlatThenTrendBars(40, 400, 5, 14);
    const bars1m = makeCallSetupBars1m();

    const signal = evaluateCallEntry(bars1m, bars5m, bars15m, bars30m);

    expect(signal).not.toBeNull();
    if (signal) {
      expect(signal.entryPrice).toBe(bars1m.at(-1)!.close);
      expect(signal.stopPrice).toBeLessThan(signal.entryPrice);
      expect(signal.targetPrice).toBeGreaterThan(signal.entryPrice);
      // 1R symmetric: target - entry === entry - stop
      expect(signal.targetPrice - signal.entryPrice).toBeCloseTo(signal.entryPrice - signal.stopPrice, 6);
    }
  });

  it("does not fire when there's no pullback at all (straight run-up, no setup)", () => {
    const bars30m = makeUptrendBars(40, 400, 30);
    const bars15m = makeUptrendBars(70, 400, 15);
    const bars5m = makeFlatThenTrendBars(40, 400, 5, 14);
    const bars1m = makeUptrendBars(40, 400, 1, 1.0);
    expect(evaluateCallEntry(bars1m, bars5m, bars15m, bars30m)).toBeNull();
  });

  it("does not fire when the higher-timeframe trend (section A) doesn't hold, even with a valid pullback/breakout", () => {
    const bars30m = makeUptrendBars(40, 400, 30).map((b) => ({ ...b, close: 800 - b.close, open: 800 - b.open }));
    const bars15m = makeUptrendBars(70, 400, 15).map((b) => ({ ...b, close: 800 - b.close, open: 800 - b.open }));
    const bars5m = makeFlatThenTrendBars(40, 400, 5, 14);
    const bars1m = makeCallSetupBars1m();
    expect(evaluateCallEntry(bars1m, bars5m, bars15m, bars30m)).toBeNull();
  });
});

describe("evaluateExit", () => {
  const entryTime = new Date(Date.UTC(2026, 0, 14, 15, 0, 0)).toISOString();
  const position = { entryPrice: 100, stopPrice: 99, targetPrice: 101, entryTime };

  function barsAt(close: number): Bar[] {
    return [{ time: entryTime, open: close, high: close + 0.1, low: close - 0.1, close, volume: 1000 }];
  }

  it("exits at target once price reaches it", () => {
    const now = new Date(Date.parse(entryTime) + 5 * 60_000);
    expect(evaluateExit(position, barsAt(101.5), now)).toBe("target");
  });

  it("exits at stop once price reaches it", () => {
    const now = new Date(Date.parse(entryTime) + 5 * 60_000);
    expect(evaluateExit(position, barsAt(98.5), now)).toBe("stop");
  });

  it("exits on the 15-minute time stop even if price is between stop and target", () => {
    const now = new Date(Date.parse(entryTime) + 16 * 60_000);
    expect(evaluateExit(position, barsAt(100.2), now)).toBe("time");
  });

  it("does not exit when within time, between stop/target, and price is fine", () => {
    const now = new Date(Date.parse(entryTime) + 5 * 60_000);
    // A single flat bar makes VWAP == close, so no vwap_violation either.
    expect(evaluateExit(position, barsAt(100.2), now)).toBeNull();
  });
});
