/**
 * RESEARCH-ONLY (spec section 8.5). T4_VWAP_REJECTION: a standalone VWAP
 * retest setup and trigger that REPLACES section 7's pullback detection
 * entirely (higher-timeframe/global VWAP filters still apply). Two phases:
 * retest tracking (this file's `advanceRetest`) freezes a PBH/PBL from a
 * 2-5 bar VWAP retest; then `evaluateT4ConfirmationBar` runs up to 3 bars
 * looking for a VWAP bounce/rejection — no EMA/RSI crossover required.
 */
import type { Direction, EntryCandidate, MttpSymbol } from "../../types.js";

export interface RetestState {
  state: "SCANNING" | "RETEST_TRACKING" | "AWAITING_CONFIRMATION" | "INVALIDATED";
  retestHigh?: number;
  retestLow?: number;
  retestBarCount?: number;
  retestVolumeSum?: number;
  retestStartTime?: string;
  pullbackHigh?: number; // frozen PBH/PBL, once the retest qualifies
  pullbackLow?: number;
}

export const T4_SCANNING_STATE: RetestState = { state: "SCANNING" };

export interface RetestBarContext {
  direction: Direction;
  globalGatesPass: boolean;
  barTime: string;
  close: number;
  high: number;
  low: number;
  volume: number;
  atr1m: number | undefined;
  vwapNow: number | undefined;
  ema21_5mNow: number | undefined;
  /** Only consumed when a retest is starting or when checking the freeze condition. */
  priorThreeBarMeanVolume: number | undefined;
}

const MIN_RETEST_BARS = 2;
const MAX_RETEST_BARS = 5;
const MAX_VOLUME_RATIO = 0.8;

function nearSideWick(ctx: RetestBarContext): number {
  return ctx.direction === 1 ? ctx.low : ctx.high;
}

function isValidRetestStart(ctx: RetestBarContext): boolean {
  const { direction: d, atr1m: a, vwapNow: v, close: c } = ctx;
  if (a === undefined || v === undefined || a <= 0) return false;
  const w = nearSideWick(ctx);
  const closeDist = d * (c - v);
  const wickDist = d * (w - v);
  const directionalClose5m = ctx.ema21_5mNow !== undefined && d * (c - ctx.ema21_5mNow) > 0;
  return closeDist > 0 && closeDist <= 0.5 * a && wickDist <= 0.1 * a && wickDist >= -0.25 * a && directionalClose5m;
}

function retestBarStillValid(ctx: RetestBarContext): boolean {
  if (!ctx.globalGatesPass) return false;
  if (ctx.vwapNow === undefined || ctx.ema21_5mNow === undefined || ctx.atr1m === undefined) return false;
  const d = ctx.direction;
  if (d * (ctx.close - ctx.vwapNow) <= 0) return false;
  if (d * (ctx.close - ctx.ema21_5mNow) <= 0) return false;
  const w = nearSideWick(ctx);
  const wickDist = d * (w - ctx.vwapNow);
  return wickDist >= -0.25 * ctx.atr1m;
}

/** Advances the retest-tracking phase by one finalized bar. */
export function advanceRetest(current: RetestState, ctx: RetestBarContext): RetestState {
  if (current.state === "SCANNING") {
    if (!ctx.globalGatesPass) return current;
    if (!isValidRetestStart(ctx)) return current;
    return {
      state: "RETEST_TRACKING",
      retestHigh: ctx.high,
      retestLow: ctx.low,
      retestBarCount: 1,
      retestVolumeSum: ctx.volume,
      retestStartTime: ctx.barTime,
    };
  }

  if (current.state === "RETEST_TRACKING") {
    if (!retestBarStillValid(ctx)) return { state: "INVALIDATED" };

    const count = (current.retestBarCount ?? 0) + 1;
    const high = Math.max(current.retestHigh as number, ctx.high);
    const low = Math.min(current.retestLow as number, ctx.low);
    const volumeSum = (current.retestVolumeSum ?? 0) + ctx.volume;

    const refVolume = ctx.priorThreeBarMeanVolume;
    const meanRetestVolume = volumeSum / count;
    const qualifies =
      count >= MIN_RETEST_BARS &&
      count <= MAX_RETEST_BARS &&
      refVolume !== undefined &&
      refVolume > 0 &&
      meanRetestVolume / refVolume <= MAX_VOLUME_RATIO;

    if (qualifies) {
      return {
        state: "AWAITING_CONFIRMATION",
        retestHigh: high,
        retestLow: low,
        retestBarCount: count,
        retestVolumeSum: volumeSum,
        retestStartTime: current.retestStartTime,
        pullbackHigh: high,
        pullbackLow: low,
      };
    }
    if (count >= MAX_RETEST_BARS) return { state: "INVALIDATED" };
    return {
      state: "RETEST_TRACKING",
      retestHigh: high,
      retestLow: low,
      retestBarCount: count,
      retestVolumeSum: volumeSum,
      retestStartTime: current.retestStartTime,
    };
  }

  return current;
}

export interface T4ConfirmationBarContext {
  direction: Direction;
  globalGatesPass: boolean;
  close: number;
  open: number;
  high: number;
  low: number;
  atr1m: number | undefined;
  rvol1m: number | undefined;
  vwapNow: number | undefined;
  ema9: number | undefined;
  ema21: number | undefined;
  ema21_5mNow: number | undefined;
}

export type T4Result =
  | { outcome: "INVALIDATED"; reason: string }
  | { outcome: "WAITING" }
  | { outcome: "CANDIDATE"; candidate: EntryCandidate };

/** Spec section 8.5's bounce/rejection check, run for up to 3 bars after the retest freezes. */
export function evaluateT4ConfirmationBar(
  barIndex: number,
  symbol: MttpSymbol,
  setupId: string,
  barTime: string,
  pullbackHigh: number,
  pullbackLow: number,
  ctx: T4ConfirmationBarContext
): T4Result {
  const d = ctx.direction;
  if (!ctx.globalGatesPass) return { outcome: "INVALIDATED", reason: "TREND_GATE_FAILED" };
  if (ctx.ema21_5mNow === undefined || d * (ctx.close - ctx.ema21_5mNow) <= 0) {
    return { outcome: "INVALIDATED", reason: "PULLBACK_BOUNDARY_VIOLATION" };
  }
  const breached = d === 1 ? ctx.low < pullbackLow : ctx.high > pullbackHigh;
  if (breached) return { outcome: "INVALIDATED", reason: "PULLBACK_BOUNDARY_VIOLATION" };

  const boundary = d === 1 ? pullbackHigh : pullbackLow;
  const extension = d * (ctx.close - boundary);
  const range = ctx.high - ctx.low;
  const strength = range > 0 ? (d === 1 ? (ctx.close - ctx.low) / range : (ctx.high - ctx.close) / range) : 0;

  const bounce =
    extension > 0 &&
    ctx.vwapNow !== undefined &&
    ctx.atr1m !== undefined &&
    d * (ctx.close - ctx.vwapNow) >= 0.25 * ctx.atr1m &&
    ctx.ema9 !== undefined &&
    ctx.ema21 !== undefined &&
    d * (ctx.ema9 - ctx.ema21) > 0;

  const commonQuality =
    d * (ctx.close - ctx.open) > 0 &&
    range > 0 &&
    strength >= 0.7 &&
    ctx.atr1m !== undefined &&
    range <= 2.0 * ctx.atr1m &&
    ctx.rvol1m !== undefined &&
    ctx.rvol1m >= 1.5 &&
    ctx.atr1m !== undefined &&
    extension <= 0.75 * ctx.atr1m;

  if (bounce && commonQuality) {
    const signalAtr = ctx.atr1m as number;
    const candidate: EntryCandidate = {
      triggerId: "T4_VWAP_REJECTION",
      setupId,
      symbol,
      direction: d,
      signalTimestamp: barTime,
      signalClose: ctx.close,
      signalAtr,
      entryBoundary: boundary,
      pullbackHigh,
      pullbackLow,
      technicalStop: d === 1 ? pullbackLow - 0.1 * signalAtr : pullbackHigh + 0.1 * signalAtr,
    };
    return { outcome: "CANDIDATE", candidate };
  }

  if (barIndex >= 3) return { outcome: "INVALIDATED", reason: "CONFIRMATION_EXPIRED" };
  return { outcome: "WAITING" };
}
