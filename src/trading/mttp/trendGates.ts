/**
 * MTTP v4.0 spec section 5: the 18 mandatory trend gates (M1-M3 on 30m,
 * T1-T5 on 15m, S1-S10 on 5m), evaluated independently per direction
 * (d=+1 call, d=-1 put). All 18 must pass for a direction to be BULLISH
 * (d=+1) or BEARISH (d=-1); otherwise NEUTRAL. "If both directions ever
 * pass, treat it as an integrity fault and reject both" (section 5) — see
 * `evaluateBothDirections`.
 *
 * RVOL (gate S8) needs 20 prior sessions' volume at the same session-relative
 * 5m interval (spec section 4) — data this module has no way to gather on
 * its own (robinhoodMarketData.ts only fetches today's 5m bars). The caller
 * must supply it already computed (e.g. via indicators.ts's `rvol()`
 * fed from a not-yet-built historical-volume store); `undefined` fails the
 * gate rather than silently passing it.
 */
import { adxDmi, atr, ema, rsi, sessionVwap, slope } from "../indicators.js";
import type { Bar } from "../types.js";
import type { Direction, GateResult, Regime, TrendScanResult } from "./types.js";

const EMA_FAST = 9;
const EMA_SLOW = 21;
const EMA_TREND = 50;
const RSI_PERIOD = 14;
const ATR_PERIOD = 14;
const ADX_PERIOD = 14;
const SLOPE_LOOKBACK = 3;

const last = <T>(arr: T[]): T | undefined => arr[arr.length - 1];
const idx = (arr: unknown[]): number => arr.length - 1;

/** DRSI(r,d) = 50 + d*(r-50) (spec section 5). */
function drsi(rsiValue: number | undefined, d: Direction): number | undefined {
  return rsiValue === undefined ? undefined : 50 + d * (rsiValue - 50);
}

class GateBuilder {
  gates: GateResult[] = [];
  constructor(private timestamp: string) {}

  push(id: string, timeframe: string, passed: boolean, observed: number | boolean | undefined, operator: string, threshold: number | boolean | undefined) {
    this.gates.push({ id, timeframe, passed, observed, operator, threshold, timestamp: this.timestamp });
  }
}

function evaluate30m(g: GateBuilder, bars: Bar[], d: Direction): void {
  const closes = bars.map((b) => b.close);
  const ema9 = ema(closes, EMA_FAST);
  const ema21 = ema(closes, EMA_SLOW);
  const i = idx(bars);
  const e9 = ema9[i];
  const e21 = ema21[i];
  const close = last(bars)?.close;
  const ema21Slope = slope(ema21, i, SLOPE_LOOKBACK);

  const m1 = e9 !== undefined && e21 !== undefined ? d * (e9 - e21) > 0 : false;
  g.push("M1", "30m", m1, e9 !== undefined && e21 !== undefined ? e9 - e21 : undefined, "d*(EMA9-EMA21)>0", 0);

  const m2 = ema21Slope !== undefined ? d * ema21Slope > 0 : false;
  g.push("M2", "30m", m2, ema21Slope, "d*EMA21Slope>0", 0);

  const m3 = close !== undefined && e21 !== undefined ? d * (close - e21) > 0 : false;
  g.push("M3", "30m", m3, close !== undefined && e21 !== undefined ? close - e21 : undefined, "d*(close-EMA21)>0", 0);
}

function evaluate15m(g: GateBuilder, bars: Bar[], d: Direction): void {
  const closes = bars.map((b) => b.close);
  const ema9 = ema(closes, EMA_FAST);
  const ema21 = ema(closes, EMA_SLOW);
  const ema50 = ema(closes, EMA_TREND);
  const rsi14 = rsi(closes, RSI_PERIOD);
  const i = idx(bars);
  const e9 = ema9[i];
  const e21 = ema21[i];
  const e50 = ema50[i];
  const close = last(bars)?.close;
  const ema21Slope = slope(ema21, i, SLOPE_LOOKBACK);
  const r = rsi14[i];
  const dr = drsi(r, d);

  const t1 = e9 !== undefined && e21 !== undefined ? d * (e9 - e21) > 0 : false;
  g.push("T1", "15m", t1, e9 !== undefined && e21 !== undefined ? e9 - e21 : undefined, "d*(EMA9-EMA21)>0", 0);

  const t2 = e21 !== undefined && e50 !== undefined ? d * (e21 - e50) > 0 : false;
  g.push("T2", "15m", t2, e21 !== undefined && e50 !== undefined ? e21 - e50 : undefined, "d*(EMA21-EMA50)>0", 0);

  const t3 = ema21Slope !== undefined ? d * ema21Slope > 0 : false;
  g.push("T3", "15m", t3, ema21Slope, "d*EMA21Slope>0", 0);

  const t4 = close !== undefined && e21 !== undefined ? d * (close - e21) > 0 : false;
  g.push("T4", "15m", t4, close !== undefined && e21 !== undefined ? close - e21 : undefined, "d*(close-EMA21)>0", 0);

  const t5 = dr !== undefined ? dr >= 50 : false;
  g.push("T5", "15m", t5, dr, "DRSI>=50", 50);
}

/**
 * Spec section 4: "Do not calculate independent VWAPs from aggregated
 * typical prices." VWAP is ONE continuous series built from the 1-minute
 * stream; the 5m timeframe only SAMPLES it at 5m-boundary timestamps (which
 * candleAggregator.ts guarantees line up exactly with bars5m's own `time`).
 */
function sampleVwapAt5mBoundaries(bars1m: Bar[], bars5m: Bar[]): (number | undefined)[] {
  const vwap1m = sessionVwap(bars1m);
  const indexByTime = new Map(bars1m.map((b, i) => [b.time, i]));
  return bars5m.map((b) => {
    const i = indexByTime.get(b.time);
    return i === undefined ? undefined : vwap1m[i];
  });
}

function evaluate5m(g: GateBuilder, bars: Bar[], bars1m: Bar[], d: Direction, rvol5m: number | undefined): void {
  const closes = bars.map((b) => b.close);
  const ema9 = ema(closes, EMA_FAST);
  const ema21 = ema(closes, EMA_SLOW);
  const rsi14 = rsi(closes, RSI_PERIOD);
  const atr14 = atr(bars, ATR_PERIOD);
  const vwap = sampleVwapAt5mBoundaries(bars1m, bars);
  const dmi = adxDmi(bars, ADX_PERIOD);
  const i = idx(bars);

  const e9 = ema9[i];
  const e21 = ema21[i];
  const close = last(bars)?.close;
  const ema21Slope = slope(ema21, i, SLOPE_LOOKBACK);
  const r = rsi14[i];
  const dr = drsi(r, d);
  const a = atr14[i];
  const v = vwap[i];
  const vwapSlope = slope(vwap, i, SLOPE_LOOKBACK);
  const adxNow = dmi[i]?.adx;
  const plusDi = dmi[i]?.plusDi;
  const minusDi = dmi[i]?.minusDi;

  const s1 = close !== undefined && v !== undefined ? d * (close - v) > 0 : false;
  g.push("S1", "5m", s1, close !== undefined && v !== undefined ? close - v : undefined, "d*(close-VWAP)>0", 0);

  const s2 = vwapSlope !== undefined ? d * vwapSlope > 0 : false;
  g.push("S2", "5m", s2, vwapSlope, "d*VWAPSlope>0", 0);

  const s3 = e9 !== undefined && e21 !== undefined ? d * (e9 - e21) > 0 : false;
  g.push("S3", "5m", s3, e9 !== undefined && e21 !== undefined ? e9 - e21 : undefined, "d*(EMA9-EMA21)>0", 0);

  const s4 = ema21Slope !== undefined ? d * ema21Slope > 0 : false;
  g.push("S4", "5m", s4, ema21Slope, "d*EMA21Slope>0", 0);

  const s5 = adxNow !== undefined ? adxNow >= 25 : false;
  g.push("S5", "5m", s5, adxNow, "ADX>=25", 25);

  const s6 = plusDi !== undefined && minusDi !== undefined ? d * (plusDi - minusDi) > 0 : false;
  g.push("S6", "5m", s6, plusDi !== undefined && minusDi !== undefined ? plusDi - minusDi : undefined, "d*(plusDI-minusDI)>0", 0);

  const s7 = dr !== undefined ? dr >= 55 && dr <= 75 : false;
  g.push("S7", "5m", s7, dr, "55<=DRSI<=75", undefined);

  const s8 = rvol5m !== undefined ? rvol5m >= 1.2 : false;
  g.push("S8", "5m", s8, rvol5m, "RVOL>=1.2", 1.2);

  const s9 = e9 !== undefined && e21 !== undefined && a !== undefined ? Math.abs(e9 - e21) >= 0.1 * a : false;
  g.push("S9", "5m", s9, e9 !== undefined && e21 !== undefined ? Math.abs(e9 - e21) : undefined, "abs(EMA9-EMA21)>=0.10*ATR", a !== undefined ? 0.1 * a : undefined);

  const s10 = close !== undefined && v !== undefined && a !== undefined ? Math.abs(close - v) <= 2.0 * a : false;
  g.push("S10", "5m", s10, close !== undefined && v !== undefined ? Math.abs(close - v) : undefined, "abs(close-VWAP)<=2.0*ATR", a !== undefined ? 2.0 * a : undefined);
}

/** Evaluates all 18 gates for ONE direction. Does not apply the both-directions-pass integrity check — use `evaluateBothDirections` for that. */
export function evaluateTrendGates(
  direction: Direction,
  bars30m: Bar[],
  bars15m: Bar[],
  bars5m: Bar[],
  bars1m: Bar[],
  rvol5m: number | undefined,
  timestamp: string
): TrendScanResult {
  const g = new GateBuilder(timestamp);
  evaluate30m(g, bars30m, direction);
  evaluate15m(g, bars15m, direction);
  evaluate5m(g, bars5m, bars1m, direction, rvol5m);

  const passedCount = g.gates.filter((gate) => gate.passed).length;
  const allPass = passedCount === g.gates.length;
  const regime: Regime = allPass ? (direction === 1 ? "BULLISH" : "BEARISH") : "NEUTRAL";

  return { regime, gates: g.gates, passedCount, totalCount: g.gates.length };
}

export interface BothDirectionsResult {
  bullish: TrendScanResult;
  bearish: TrendScanResult;
  integrityFault: boolean;
}

/**
 * Isolated so it's directly testable: under real, deterministically-computed
 * indicator values this can never actually trigger (the same strict-sign
 * gates can't both hold for +1 and -1 on the same data), but it's still a
 * defensive, explicitly-specified integrity check, not dead code.
 */
export function detectIntegrityFault(bullishRegime: Regime, bearishRegime: Regime): boolean {
  return bullishRegime === "BULLISH" && bearishRegime === "BEARISH";
}

/** Spec section 5: "If both directions ever pass, treat it as an integrity fault and reject both." */
export function evaluateBothDirections(
  bars30m: Bar[],
  bars15m: Bar[],
  bars5m: Bar[],
  bars1m: Bar[],
  rvol5m: number | undefined,
  timestamp: string
): BothDirectionsResult {
  const bullish = evaluateTrendGates(1, bars30m, bars15m, bars5m, bars1m, rvol5m, timestamp);
  const bearish = evaluateTrendGates(-1, bars30m, bars15m, bars5m, bars1m, rvol5m, timestamp);
  const integrityFault = detectIntegrityFault(bullish.regime, bearish.regime);

  if (integrityFault) {
    return {
      bullish: { ...bullish, regime: "NEUTRAL" },
      bearish: { ...bearish, regime: "NEUTRAL" },
      integrityFault: true,
    };
  }
  return { bullish, bearish, integrityFault: false };
}
