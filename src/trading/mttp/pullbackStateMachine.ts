/**
 * MTTP v4.0 spec section 7: the pullback state machine for ONE (symbol,
 * direction) instance, advanced one finalized 1-minute bar at a time. Pure
 * and DB-agnostic by design — the caller (a future scan job, M8) is
 * responsible for persisting `PullbackMachineState` via
 * db/repositories/mttpSetups.ts and supplying each bar's already-computed
 * indicator values as `BarContext`.
 *
 * Only covers sections 7.1-7.3 (arm, start, track/validate/freeze). What
 * happens in AWAITING_CONFIRMATION (section 8.2's 3-bar confirmation
 * window) is a separate concern — see entryTriggers/t1Combined.ts — so
 * `advance` leaves AWAITING_CONFIRMATION and later states untouched.
 */
import type { Direction, SetupState } from "./types.js";

export interface PullbackMachineState {
  state: SetupState;
  pullbackHigh?: number;
  pullbackLow?: number;
  pullbackBarCount?: number;
  pullbackVolumeSum?: number;
  pullbackVolumeRatio?: number;
  pullbackStartTime?: string;
  pullbackEndTime?: string;
  counterEmaSeen?: boolean;
  prePullbackMeanVolume?: number;
}

export const SCANNING_STATE: PullbackMachineState = { state: "SCANNING" };

export interface BarContext {
  direction: Direction;
  /** Combined result of globalGates + trendGates for this direction, this bar. */
  globalAndTrendGatesPass: boolean;
  barTime: string;
  prevClose: number | undefined;
  prevEma9: number | undefined;
  closeNow: number;
  ema9Now: number | undefined;
  ema21Now: number | undefined;
  highNow: number;
  lowNow: number;
  volumeNow: number;
  /** Session VWAP (1-minute-derived — never recomputed from aggregated bars) at this bar's close. */
  vwapNow: number | undefined;
  /** Latest completed 5m EMA21 as of this bar's close. */
  ema21_5mNow: number | undefined;
  /** Mean volume of the 3 completed bars preceding a WOULD-BE pullback start (excluding the start bar itself). Only consumed if a pullback actually starts this bar. */
  prePullbackMeanVolume: number | undefined;
}

const MIN_PULLBACK_BARS = 2;
const MAX_PULLBACK_BARS = 8;
const MAX_VOLUME_RATIO = 0.8;

function protectionHolds(d: Direction, close: number, vwap: number | undefined, ema21_5m: number | undefined): boolean {
  if (vwap === undefined || ema21_5m === undefined) return false;
  return d * (close - vwap) > 0 && d * (close - ema21_5m) > 0;
}

/**
 * Advances ONE (symbol, direction) instance by one finalized bar.
 * `canArm` gates ONLY the SCANNING->TREND_CONFIRMED transition (spec
 * section 7.1: "no new setup can arm while a portfolio order or position
 * exists") — it does not affect an already-armed/tracking instance, which
 * is governed solely by `globalAndTrendGatesPass`.
 */
export function advance(current: PullbackMachineState, canArm: boolean, ctx: BarContext): PullbackMachineState {
  const d = ctx.direction;

  if (current.state === "SCANNING") {
    if (canArm && ctx.globalAndTrendGatesPass) return { state: "TREND_CONFIRMED" };
    return current;
  }

  if (current.state === "TREND_CONFIRMED") {
    if (!ctx.globalAndTrendGatesPass) return { state: "INVALIDATED" };

    if (ctx.prevClose === undefined || ctx.prevEma9 === undefined || ctx.ema9Now === undefined) return current;
    const started = d * (ctx.prevClose - ctx.prevEma9) > 0 && d * (ctx.closeNow - ctx.ema9Now) <= 0;
    if (!started) return current;

    if (!protectionHolds(d, ctx.closeNow, ctx.vwapNow, ctx.ema21_5mNow)) return { state: "INVALIDATED" };
    if (ctx.prePullbackMeanVolume === undefined || ctx.prePullbackMeanVolume <= 0) return { state: "INVALIDATED" };
    if (ctx.ema21Now === undefined) return { state: "INVALIDATED" };

    return {
      state: "PULLBACK_TRACKING",
      pullbackHigh: ctx.highNow,
      pullbackLow: ctx.lowNow,
      pullbackBarCount: 1,
      pullbackVolumeSum: ctx.volumeNow,
      pullbackStartTime: ctx.barTime,
      pullbackEndTime: ctx.barTime,
      counterEmaSeen: d * (ctx.ema9Now - ctx.ema21Now) <= 0,
      prePullbackMeanVolume: ctx.prePullbackMeanVolume,
    };
  }

  if (current.state === "PULLBACK_TRACKING") {
    if (!ctx.globalAndTrendGatesPass) return { state: "INVALIDATED" };
    if (!protectionHolds(d, ctx.closeNow, ctx.vwapNow, ctx.ema21_5mNow)) return { state: "INVALIDATED" };
    if (ctx.ema9Now === undefined || ctx.ema21Now === undefined) return { state: "INVALIDATED" };

    const count = (current.pullbackBarCount ?? 0) + 1;
    const high = Math.max(current.pullbackHigh as number, ctx.highNow);
    const low = Math.min(current.pullbackLow as number, ctx.lowNow);
    const volumeSum = (current.pullbackVolumeSum ?? 0) + ctx.volumeNow;
    const counterEmaSeen = Boolean(current.counterEmaSeen) || d * (ctx.ema9Now - ctx.ema21Now) <= 0;
    const prePullbackMeanVolume = current.prePullbackMeanVolume as number;
    const volumeRatio = volumeSum / count / prePullbackMeanVolume;

    const qualifies = count >= MIN_PULLBACK_BARS && count <= MAX_PULLBACK_BARS && counterEmaSeen && volumeRatio <= MAX_VOLUME_RATIO;
    if (qualifies) {
      return {
        state: "AWAITING_CONFIRMATION",
        pullbackHigh: high,
        pullbackLow: low,
        pullbackBarCount: count,
        pullbackVolumeSum: volumeSum,
        pullbackVolumeRatio: volumeRatio,
        pullbackStartTime: current.pullbackStartTime,
        pullbackEndTime: ctx.barTime,
        counterEmaSeen,
        prePullbackMeanVolume,
      };
    }
    if (count >= MAX_PULLBACK_BARS) {
      // Bar #8 didn't qualify — invalidate immediately, never extend the range.
      return { state: "INVALIDATED" };
    }
    return {
      state: "PULLBACK_TRACKING",
      pullbackHigh: high,
      pullbackLow: low,
      pullbackBarCount: count,
      pullbackVolumeSum: volumeSum,
      pullbackVolumeRatio: volumeRatio, // carried for audit visibility even when not (yet) qualifying
      pullbackStartTime: current.pullbackStartTime,
      pullbackEndTime: ctx.barTime,
      counterEmaSeen,
      prePullbackMeanVolume,
    };
  }

  // AWAITING_CONFIRMATION and beyond: owned by entryTriggers/t1Combined.ts, orderLifecycle.ts, etc.
  return current;
}
