/**
 * RESEARCH-ONLY (spec section 8.4). T3_EMA_CROSS: B=EMA9[t]. Event:
 * EMA9 crosses above/below EMA21 AND d*(C[t]-B)>0 on the same bar. No
 * event latching, same common quality gates as T1_PRICE_ONLY/T2.
 */
import type { EntryCandidate, MttpSymbol } from "../../types.js";
import { checkInvalidation, commonQualityPasses, computeExtensionMetrics, technicalStop, type CommonBarInputs } from "./common.js";

export interface T3BarInputs extends CommonBarInputs {
  prevEma9: number | undefined;
  prevEma21: number | undefined;
  ema9: number | undefined;
  ema21: number | undefined;
}

export type T3Result = { outcome: "INVALIDATED"; reason: string } | { outcome: "WAITING" } | { outcome: "CANDIDATE"; candidate: EntryCandidate };

export function evaluateT3EmaCrossBar(barIndex: number, symbol: MttpSymbol, setupId: string, barTime: string, ctx: T3BarInputs): T3Result {
  const invalidation = checkInvalidation(ctx);
  if (invalidation.invalidated) return { outcome: "INVALIDATED", reason: invalidation.reason };

  const d = ctx.direction;
  if (ctx.ema9 === undefined || ctx.ema21 === undefined || ctx.prevEma9 === undefined || ctx.prevEma21 === undefined) {
    return barIndex >= 3 ? { outcome: "INVALIDATED", reason: "CONFIRMATION_EXPIRED" } : { outcome: "WAITING" };
  }

  const crossed = d * (ctx.prevEma9 - ctx.prevEma21) <= 0 && d * (ctx.ema9 - ctx.ema21) > 0;
  const boundary = ctx.ema9;
  const event = crossed && d * (ctx.close - boundary) > 0;
  const metrics = computeExtensionMetrics(ctx, boundary);

  if (event && commonQualityPasses(ctx, metrics)) {
    const signalAtr = ctx.atr1m as number;
    const candidate: EntryCandidate = {
      triggerId: "T3_EMA_CROSS",
      setupId,
      symbol,
      direction: d,
      signalTimestamp: barTime,
      signalClose: ctx.close,
      signalAtr,
      entryBoundary: boundary,
      pullbackHigh: ctx.pullbackHigh,
      pullbackLow: ctx.pullbackLow,
      technicalStop: technicalStop(d, ctx.pullbackHigh, ctx.pullbackLow, signalAtr),
    };
    return { outcome: "CANDIDATE", candidate };
  }

  if (barIndex >= 3) return { outcome: "INVALIDATED", reason: "CONFIRMATION_EXPIRED" };
  return { outcome: "WAITING" };
}
