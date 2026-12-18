/**
 * RESEARCH-ONLY (spec section 8.4). T2_EMA_RECLAIM: B=EMA9[t] (not
 * PBH/PBL). Event: d*(C[t-1]-B[t-1])<=0 AND d*(C[t]-B[t])>0 — a reclaim of
 * the 1m EMA9, not a pullback-range breakout. No event latching: the event
 * and all common quality gates must land on the SAME bar.
 */
import type { EntryCandidate, MttpSymbol } from "../../types.js";
import { checkInvalidation, commonQualityPasses, computeExtensionMetrics, technicalStop, type CommonBarInputs } from "./common.js";

export interface T2BarInputs extends CommonBarInputs {
  prevClose: number | undefined;
  prevEma9: number | undefined;
  ema9: number | undefined;
}

export type T2Result = { outcome: "INVALIDATED"; reason: string } | { outcome: "WAITING" } | { outcome: "CANDIDATE"; candidate: EntryCandidate };

export function evaluateT2EmaReclaimBar(barIndex: number, symbol: MttpSymbol, setupId: string, barTime: string, ctx: T2BarInputs): T2Result {
  const invalidation = checkInvalidation(ctx);
  if (invalidation.invalidated) return { outcome: "INVALIDATED", reason: invalidation.reason };

  const d = ctx.direction;
  if (ctx.ema9 === undefined || ctx.prevClose === undefined || ctx.prevEma9 === undefined) {
    return barIndex >= 3 ? { outcome: "INVALIDATED", reason: "CONFIRMATION_EXPIRED" } : { outcome: "WAITING" };
  }

  const event = d * (ctx.prevClose - ctx.prevEma9) <= 0 && d * (ctx.close - ctx.ema9) > 0;
  const boundary = ctx.ema9; // frozen as entryBoundary at emission, not a moving value during order execution
  const metrics = computeExtensionMetrics(ctx, boundary);

  if (event && commonQualityPasses(ctx, metrics)) {
    const signalAtr = ctx.atr1m as number;
    const candidate: EntryCandidate = {
      triggerId: "T2_EMA_RECLAIM",
      setupId,
      symbol,
      direction: d,
      signalTimestamp: barTime,
      signalClose: ctx.close,
      signalAtr,
      entryBoundary: boundary,
      pullbackHigh: ctx.pullbackHigh,
      pullbackLow: ctx.pullbackLow,
      // Technical stop still uses PBH/PBL even though B is EMA9 (spec section 8.4).
      technicalStop: technicalStop(d, ctx.pullbackHigh, ctx.pullbackLow, signalAtr),
    };
    return { outcome: "CANDIDATE", candidate };
  }

  if (barIndex >= 3) return { outcome: "INVALIDATED", reason: "CONFIRMATION_EXPIRED" };
  return { outcome: "WAITING" };
}
