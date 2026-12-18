/**
 * RESEARCH-ONLY. Spec section 8.4's shared evaluation rules for
 * T1_PRICE_ONLY, T2_EMA_RECLAIM, and T3_EMA_CROSS: same pullback/freeze
 * rules as the live T1_COMBINED trigger, same invalidation rules, and the
 * same "common quality gates" (positive directional candle body,
 * strength>=0.70, RVOL>=1.5, positive range<=2*ATR, all global/trend
 * gates, strict directional close vs. latest 5m EMA21) — but NO EMA/RSI
 * crossover requirement, and NO event latching across bars (section 8.4:
 * "If an event fails quality checks, it does not authorize entry on a
 * later bar unless a fresh qualifying event occurs").
 *
 * This module (and everything under entryTriggers/research/) must NEVER be
 * imported by the live scan job — only by an isolated backtest/research
 * configuration, per spec section 8.4's "never OR the triggers together,
 * switch triggers mid-session, or fall back to another trigger."
 */
import type { Direction } from "../../types.js";

export interface CommonBarInputs {
  direction: Direction;
  globalGatesPass: boolean;
  close: number;
  open: number;
  high: number;
  low: number;
  atr1m: number | undefined;
  rvol1m: number | undefined;
  ema21_5mNow: number | undefined;
  pullbackHigh: number;
  pullbackLow: number;
}

export type InvalidationCheck = { invalidated: true; reason: string } | { invalidated: false };

/** Global/trend gate failure, 5m-EMA21 wrong side, or opposite-extreme breach — shared across all common-rule triggers. */
export function checkInvalidation(ctx: CommonBarInputs): InvalidationCheck {
  if (!ctx.globalGatesPass) return { invalidated: true, reason: "TREND_GATE_FAILED" };
  if (ctx.ema21_5mNow === undefined || ctx.direction * (ctx.close - ctx.ema21_5mNow) <= 0) {
    return { invalidated: true, reason: "PULLBACK_BOUNDARY_VIOLATION" };
  }
  const breached = ctx.direction === 1 ? ctx.low < ctx.pullbackLow : ctx.high > ctx.pullbackHigh;
  if (breached) return { invalidated: true, reason: "PULLBACK_BOUNDARY_VIOLATION" };
  return { invalidated: false };
}

export interface ExtensionMetrics {
  extension: number;
  range: number;
  strength: number;
}

export function computeExtensionMetrics(ctx: CommonBarInputs, boundary: number): ExtensionMetrics {
  const d = ctx.direction;
  const extension = d * (ctx.close - boundary);
  const range = ctx.high - ctx.low;
  const strength = range > 0 ? (d === 1 ? (ctx.close - ctx.low) / range : (ctx.high - ctx.close) / range) : 0;
  return { extension, range, strength };
}

/** The common quality gates, independent of which trigger's event fired. */
export function commonQualityPasses(ctx: CommonBarInputs, metrics: ExtensionMetrics): boolean {
  const d = ctx.direction;
  const bodyOk = d * (ctx.close - ctx.open) > 0;
  const strengthOk = metrics.range > 0 && metrics.strength >= 0.7;
  const rangeOk = ctx.atr1m !== undefined && metrics.range <= 2.0 * ctx.atr1m;
  const volumeOk = ctx.rvol1m !== undefined && ctx.rvol1m >= 1.5;
  const extensionOk = metrics.extension > 0 && ctx.atr1m !== undefined && metrics.extension <= 0.75 * ctx.atr1m;
  return bodyOk && strengthOk && rangeOk && volumeOk && extensionOk;
}

export function technicalStop(direction: Direction, pullbackHigh: number, pullbackLow: number, atr1m: number): number {
  return direction === 1 ? pullbackLow - 0.1 * atr1m : pullbackHigh + 0.1 * atr1m;
}
