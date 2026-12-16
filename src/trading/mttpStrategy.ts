/**
 * MTTP playbook (MTTP_1K_PLAYBOOK.md) sections 6 (CALL checklist) and 8
 * (exits), implemented as exact, deterministic arithmetic on OHLCV bars —
 * not an LLM judging a chart. PUT/short setups are NOT implemented (see
 * PLAN.md) — Mode A CALL-only, consistent with shorting not being safely
 * assumable on the account.
 *
 * KNOWN GAP: section 6E's "no prior-day high/low, opening-range level, or
 * 5-min swing high sits between entry and target" obstruction check is NOT
 * implemented — it needs prior-day daily bars and opening-range tracking
 * this module doesn't have. Entries below do NOT check for this. Flagged
 * here and in PLAN.md deliberately rather than silently skipped.
 *
 * All bar arrays must be CLOSED candles only, oldest first, with any
 * still-forming current candle already excluded by the caller.
 */
import { adxDmi, atr, ema, rsi, sessionVwap, slopeUp, volumeSma } from "./indicators.js";
import type { Bar } from "./types.js";

export interface CallSignal {
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  pullbackHigh: number;
  pullbackLow: number;
  reasons: string[];
}

interface Computed {
  ema9: (number | undefined)[];
  ema21: (number | undefined)[];
  ema50?: (number | undefined)[];
  rsi14: (number | undefined)[];
  vwap?: (number | undefined)[];
  atr14: (number | undefined)[];
  adx?: ReturnType<typeof adxDmi>;
  volMa20?: (number | undefined)[];
}

function computeFor(bars: Bar[], opts: { withVwap?: boolean; withEma50?: boolean; withAdx?: boolean; withVolMa?: boolean } = {}): Computed {
  const closes = bars.map((b) => b.close);
  return {
    ema9: ema(closes, 9),
    ema21: ema(closes, 21),
    ema50: opts.withEma50 ? ema(closes, 50) : undefined,
    rsi14: rsi(closes, 14),
    vwap: opts.withVwap ? sessionVwap(bars) : undefined,
    atr14: atr(bars, 14),
    adx: opts.withAdx ? adxDmi(bars, 14) : undefined,
    volMa20: opts.withVolMa ? volumeSma(bars, 20) : undefined,
  };
}

const last = <T>(arr: T[]): T => arr[arr.length - 1];
const idx = (bars: Bar[]) => bars.length - 1;

/** Section 6A: 30-min and 15-min higher-timeframe trend, both must hold. */
export function higherTimeframeTrendHolds(bars30m: Bar[], bars15m: Bar[]): boolean {
  if (bars30m.length < 22 || bars15m.length < 51) return false;

  const c30 = computeFor(bars30m);
  const i30 = idx(bars30m);
  const trend30 =
    (c30.ema9[i30] ?? 0) > (c30.ema21[i30] ?? Infinity) &&
    slopeUp(c30.ema21, i30) === true &&
    last(bars30m).close > (c30.ema21[i30] ?? Infinity);

  const c15 = computeFor(bars15m, { withEma50: true });
  const i15 = idx(bars15m);
  const trend15 =
    (c15.ema9[i15] ?? 0) > (c15.ema21[i15] ?? Infinity) &&
    (c15.ema21[i15] ?? 0) > (c15.ema50![i15] ?? Infinity) &&
    slopeUp(c15.ema21, i15) === true &&
    last(bars15m).close > (c15.ema21[i15] ?? Infinity) &&
    (c15.rsi14[i15] ?? 0) >= 50;

  return trend30 && trend15;
}

/** Section 6B: 5-min confirmation. */
export function fiveMinConfirmationHolds(bars5m: Bar[]): boolean {
  if (bars5m.length < 30) return false;

  const c = computeFor(bars5m, { withVwap: true, withAdx: true });
  const i = idx(bars5m);
  const vwapNow = c.vwap![i];
  const atrNow = c.atr14[i];
  if (vwapNow === undefined || atrNow === undefined) return false;

  const closeAboveVwapAndRising = last(bars5m).close > vwapNow && slopeUp(c.vwap!, i) === true;
  const emaTrend = (c.ema9[i] ?? 0) > (c.ema21[i] ?? Infinity) && slopeUp(c.ema21, i) === true;
  const adxOk = (c.adx![i].adx ?? 0) >= 25 && (c.adx![i].plusDi ?? 0) > (c.adx![i].minusDi ?? Infinity);
  const rsiOk = (c.rsi14[i] ?? 0) >= 55 && (c.rsi14[i] ?? 100) <= 75;
  const notOverextended = last(bars5m).close <= vwapNow + 2 * atrNow;
  const notChoppy = countVwapCrosses(bars5m, c.vwap!, 6) < 3; // last 30 min = 6 bars of 5-min

  return closeAboveVwapAndRising && emaTrend && adxOk && rsiOk && notOverextended && notChoppy;
}

function countVwapCrosses(bars: Bar[], vwap: (number | undefined)[], lookback: number): number {
  const start = Math.max(1, bars.length - lookback);
  let crosses = 0;
  for (let i = start; i < bars.length; i++) {
    const prevV = vwap[i - 1];
    const curV = vwap[i];
    if (prevV === undefined || curV === undefined) continue;
    const prevSide = bars[i - 1].close >= prevV;
    const curSide = bars[i].close >= curV;
    if (prevSide !== curSide) crosses++;
  }
  return crosses;
}

export interface Pullback {
  high: number;
  low: number;
  /** Index in bars1m of the last candle of the pullback (not the trigger candle). */
  endIndex: number;
}

/**
 * Section 6C: finds a 2-8 candle pullback ending at the most recent 1-min
 * candle (i.e. "we are right at the end of a pullback as of now"). Returns
 * null if the current bar doesn't qualify as the end of one.
 */
export function findPullback(bars1m: Bar[], bars5m: Bar[]): Pullback | null {
  if (bars1m.length < 30 || bars5m.length < 22) return null;

  const c1 = computeFor(bars1m);
  const c5 = computeFor(bars5m, { withVwap: true });
  const i5 = idx(bars5m);
  const vwap5Now = c5.vwap![i5];
  const ema21_5mNow = c5.ema21[i5];
  if (vwap5Now === undefined || ema21_5mNow === undefined) return null;

  // The pullback must END one of the last few candles — leaving room for a
  // separate trigger candle afterward (section D: "within the next 3 closed
  // candles"). Search nearest-gap-first so a just-completed pullback with a
  // trigger right behind it is found before an older, stale one.
  for (let gap = 1; gap <= 3; gap++) {
    const endIdx = bars1m.length - 1 - gap;
    if (endIdx < 1) continue;

    for (let length = 2; length <= 8; length++) {
      const startIdx = endIdx - length + 1;
      if (startIdx < 1) break;
      const window = bars1m.slice(startIdx, endIdx + 1);

      let dippedToEma9 = false;
      let closedBelowEma9Once = false;
      let touchedOrBelowEma21 = false;
      let violated = false;

      for (let j = startIdx; j <= endIdx; j++) {
        const e9 = c1.ema9[j];
        const e21 = c1.ema21[j];
        if (e9 === undefined || e21 === undefined) {
          violated = true;
          break;
        }
        if (bars1m[j].low <= e9) dippedToEma9 = true;
        if (bars1m[j].close < e9) closedBelowEma9Once = true;
        if (e9 <= e21) touchedOrBelowEma21 = true;
        if (bars1m[j].close < vwap5Now || bars1m[j].close < ema21_5mNow) {
          violated = true;
          break;
        }
      }
      if (violated || !dippedToEma9 || !closedBelowEma9Once || !touchedOrBelowEma21) continue;

      const pullbackVolAvg = average(window.map((b) => b.volume));
      const priorThree = bars1m.slice(Math.max(0, startIdx - 3), startIdx);
      if (priorThree.length < 3) continue;
      const priorVolAvg = average(priorThree.map((b) => b.volume));
      if (pullbackVolAvg >= priorVolAvg) continue;

      return {
        high: Math.max(...window.map((b) => b.high)),
        low: Math.min(...window.map((b) => b.low)),
        endIndex: endIdx,
      };
    }
  }
  return null;
}

function average(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Section 6D: checks whether the MOST RECENT closed 1-min candle is a valid
 * trigger, given a pullback that ended within the last 3 candles. Call this
 * once per scan with the latest bars1m; it only evaluates the current last
 * candle as the potential trigger (the "within 3 candles" requirement is
 * satisfied by the caller re-running findPullback+this each new candle and
 * giving up once the pullback is more than 3 candles stale).
 */
export function triggerHolds(bars1m: Bar[], pullback: Pullback, higherTimeframeOk: boolean): boolean {
  if (!higherTimeframeOk) return false;

  const candlesSincePullback = bars1m.length - 1 - pullback.endIndex;
  if (candlesSincePullback < 1 || candlesSincePullback > 3) return false;

  const c = computeFor(bars1m, { withVolMa: true });
  const i = idx(bars1m);
  const e9 = c.ema9[i];
  const e21 = c.ema21[i];
  const r = c.rsi14[i];
  const a = c.atr14[i];
  const volMa = c.volMa20![i];
  if (e9 === undefined || e21 === undefined || r === undefined || a === undefined || volMa === undefined) {
    return false;
  }

  const candle = last(bars1m);
  const emaCrossUp = e9 > e21;
  const rsiCrossUp = r > 50;
  const isGreen = candle.close > candle.open;
  const range = candle.high - candle.low;
  const closePosition = range === 0 ? 0 : (candle.close - candle.low) / range;
  const closesAbovePullbackHighInTopPortion = candle.close > pullback.high && closePosition >= 0.7;
  const volumeOk = candle.volume >= 1.5 * volMa;
  const rangeOk = range <= 2 * a;
  const notChasing = candle.close <= pullback.high + 0.75 * a;

  return emaCrossUp && rsiCrossUp && isGreen && closesAbovePullbackHighInTopPortion && volumeOk && rangeOk && notChasing;
}

/**
 * Top-level entry evaluation for one scan tick. Returns a signal only if
 * sections A, B, C (pullback just completed, within the last 3 candles),
 * and D (trigger on the current candle) all hold right now.
 *
 * Section E is partially implemented: computes stop/target (1R), but does
 * NOT check for obstructing prior levels — see file header.
 */
export function evaluateCallEntry(bars1m: Bar[], bars5m: Bar[], bars15m: Bar[], bars30m: Bar[]): CallSignal | null {
  const sectionA = higherTimeframeTrendHolds(bars30m, bars15m);
  if (!sectionA) return null;

  const sectionB = fiveMinConfirmationHolds(bars5m);
  if (!sectionB) return null;

  const pullback = findPullback(bars1m, bars5m);
  if (!pullback) return null;

  const sectionD = triggerHolds(bars1m, pullback, sectionA);
  if (!sectionD) return null;

  const atr1m = atr(bars1m, 14);
  const atrNow = atr1m[idx(bars1m)];
  if (atrNow === undefined) return null;

  const entryPrice = last(bars1m).close;
  // Section 6E: R = entry - (pullback low - 0.1*ATR); stop = entry - R; target = entry + R.
  const rDistance = entryPrice - (pullback.low - 0.1 * atrNow);

  return {
    entryPrice,
    stopPrice: entryPrice - rDistance,
    targetPrice: entryPrice + rDistance,
    pullbackHigh: pullback.high,
    pullbackLow: pullback.low,
    reasons: [
      "30m/15m higher-timeframe trend confirmed (section A)",
      "5m VWAP/EMA/ADX/RSI confirmation (section B)",
      `1m pullback detected, high=${pullback.high} low=${pullback.low} (section C)`,
      "breakout trigger candle confirmed (section D)",
    ],
  };
}

export type ExitReason = "target" | "stop" | "time" | "vwap_violation" | "flat_time";

export interface OpenPosition {
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  entryTime: string; // ISO
}

/** Section 8: checks exit conditions for an open long (CALL) position, in priority order. */
export function evaluateExit(position: OpenPosition, bars5m: Bar[], now: Date): ExitReason | null {
  if (now.getTime() - 15 * 60 * 1000 >= Date.parse(position.entryTime)) return "time";

  const latestPrice = last(bars5m)?.close;
  if (latestPrice === undefined) return null;

  if (latestPrice >= position.targetPrice) return "target";
  if (latestPrice <= position.stopPrice) return "stop";

  const c = computeFor(bars5m, { withVwap: true });
  const i = idx(bars5m);
  const vwapNow = c.vwap![i];
  if (vwapNow !== undefined && last(bars5m).close < vwapNow) return "vwap_violation";

  return null;
}
