/**
 * Standard technical indicator formulas (Wilder's smoothing where that's the
 * convention — RSI, ATR, ADX/DMI), computed directly from OHLCV bars. Pure
 * functions, no I/O, deliberately so the MTTP playbook's entry/exit rules
 * (mttpStrategy.ts) can be evaluated by exact arithmetic rather than asking
 * a model to eyeball numbers from a chart. Each returns an array aligned
 * index-for-index with the input bars; positions without enough history
 * yet are `undefined`.
 *
 * NOT backtested against real market data — these are implemented from the
 * standard published formulas and unit tested against hand-computed
 * reference values, but the first time this runs against live bars is
 * still the first real-world exercise of this code.
 */
import type { Bar } from "./types.js";

export function sma(values: number[], period: number): (number | undefined)[] {
  const out: (number | undefined)[] = new Array(values.length).fill(undefined);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): (number | undefined)[] {
  const out: (number | undefined)[] = new Array(values.length).fill(undefined);
  const k = 2 / (period + 1);
  if (values.length < period) return out;

  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  out[period - 1] = seed / period;

  for (let i = period; i < values.length; i++) {
    out[i] = values[i] * k + (out[i - 1] as number) * (1 - k);
  }
  return out;
}

/** Wilder's RSI. */
export function rsi(closes: number[], period = 14): (number | undefined)[] {
  const out: (number | undefined)[] = new Array(closes.length).fill(undefined);
  if (closes.length <= period) return out;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const change = closes[i] - closes[i - 1];
    if (change > 0) avgGain += change;
    else avgLoss += -change;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = rsiFromAverages(avgGain, avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = rsiFromAverages(avgGain, avgLoss);
  }
  return out;
}

function rsiFromAverages(avgGain: number, avgLoss: number): number {
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function trueRange(bar: Bar, prevClose: number | undefined): number {
  if (prevClose === undefined) return bar.high - bar.low;
  return Math.max(bar.high - bar.low, Math.abs(bar.high - prevClose), Math.abs(bar.low - prevClose));
}

/** Wilder's ATR. */
export function atr(bars: Bar[], period = 14): (number | undefined)[] {
  const out: (number | undefined)[] = new Array(bars.length).fill(undefined);
  if (bars.length <= period) return out;

  const trs = bars.map((b, i) => trueRange(b, i > 0 ? bars[i - 1].close : undefined));

  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trs[i];
  out[period] = sum / period;

  for (let i = period + 1; i < bars.length; i++) {
    out[i] = ((out[i - 1] as number) * (period - 1) + trs[i]) / period;
  }
  return out;
}

export interface AdxDmi {
  adx: number | undefined;
  plusDi: number | undefined;
  minusDi: number | undefined;
}

/** Wilder's ADX/+DI/-DI. */
export function adxDmi(bars: Bar[], period = 14): AdxDmi[] {
  const out: AdxDmi[] = bars.map(() => ({ adx: undefined, plusDi: undefined, minusDi: undefined }));
  if (bars.length <= period * 2) return out;

  const plusDm: number[] = [0];
  const minusDm: number[] = [0];
  const trs: number[] = [0];
  for (let i = 1; i < bars.length; i++) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    plusDm.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDm.push(downMove > upMove && downMove > 0 ? downMove : 0);
    trs.push(trueRange(bars[i], bars[i - 1].close));
  }

  let smoothedPlusDm = plusDm.slice(1, period + 1).reduce((a, b) => a + b, 0);
  let smoothedMinusDm = minusDm.slice(1, period + 1).reduce((a, b) => a + b, 0);
  let smoothedTr = trs.slice(1, period + 1).reduce((a, b) => a + b, 0);

  const dx: (number | undefined)[] = new Array(bars.length).fill(undefined);
  const setDiAdx = (i: number) => {
    const plusDi = smoothedTr === 0 ? 0 : (100 * smoothedPlusDm) / smoothedTr;
    const minusDi = smoothedTr === 0 ? 0 : (100 * smoothedMinusDm) / smoothedTr;
    out[i].plusDi = plusDi;
    out[i].minusDi = minusDi;
    dx[i] = plusDi + minusDi === 0 ? 0 : (100 * Math.abs(plusDi - minusDi)) / (plusDi + minusDi);
  };
  setDiAdx(period);

  for (let i = period + 1; i < bars.length; i++) {
    smoothedPlusDm = smoothedPlusDm - smoothedPlusDm / period + plusDm[i];
    smoothedMinusDm = smoothedMinusDm - smoothedMinusDm / period + minusDm[i];
    smoothedTr = smoothedTr - smoothedTr / period + trs[i];
    setDiAdx(i);
  }

  let adxSum = 0;
  for (let i = period; i < period * 2 && i < dx.length; i++) adxSum += dx[i] as number;
  const adxStart = period * 2 - 1;
  if (adxStart < bars.length) out[adxStart].adx = adxSum / period;

  for (let i = adxStart + 1; i < bars.length; i++) {
    out[i].adx = ((out[i - 1].adx as number) * (period - 1) + (dx[i] as number)) / period;
  }
  return out;
}

/** Session VWAP. Callers must pass ONLY today's regular-session bars, oldest first. */
export function sessionVwap(bars: Bar[]): (number | undefined)[] {
  const out: (number | undefined)[] = new Array(bars.length).fill(undefined);
  let cumPv = 0;
  let cumVol = 0;
  for (let i = 0; i < bars.length; i++) {
    const typicalPrice = (bars[i].high + bars[i].low + bars[i].close) / 3;
    cumPv += typicalPrice * bars[i].volume;
    cumVol += bars[i].volume;
    out[i] = cumVol === 0 ? undefined : cumPv / cumVol;
  }
  return out;
}

export function volumeSma(bars: Bar[], period = 20): (number | undefined)[] {
  return sma(
    bars.map((b) => b.volume),
    period
  );
}

/** "Slope up/down" per the playbook: value now vs. the value N completed candles ago. */
export function slopeUp(series: (number | undefined)[], index: number, lookback = 3): boolean | undefined {
  const now = series[index];
  const then = series[index - lookback];
  if (now === undefined || then === undefined) return undefined;
  return now > then;
}

export function slopeDown(series: (number | undefined)[], index: number, lookback = 3): boolean | undefined {
  const now = series[index];
  const then = series[index - lookback];
  if (now === undefined || then === undefined) return undefined;
  return now < then;
}
