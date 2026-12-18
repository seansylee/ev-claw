/**
 * RESEARCH-ONLY (spec section 8.4). T1_PRICE_ONLY: close above PBH (or
 * below PBL) WITHOUT the default trigger's mandatory EMA/RSI recovery.
 * Event: d*(C[t]-B)>0 where B=PBH/PBL — identical to the common extension
 * check, so there's no separate event flag to track; this bar qualifies
 * the instant the common quality gates (which include that extension
 * check) all pass. No latching across bars (section 8.4).
 */
import type { EntryCandidate, MttpSymbol } from "../../types.js";
import { checkInvalidation, commonQualityPasses, computeExtensionMetrics, technicalStop, type CommonBarInputs } from "./common.js";

export type T1PriceOnlyResult = { outcome: "INVALIDATED"; reason: string } | { outcome: "WAITING" } | { outcome: "CANDIDATE"; candidate: EntryCandidate };

export function evaluateT1PriceOnlyBar(
  barIndex: number,
  symbol: MttpSymbol,
  setupId: string,
  barTime: string,
  ctx: CommonBarInputs
): T1PriceOnlyResult {
  const invalidation = checkInvalidation(ctx);
  if (invalidation.invalidated) return { outcome: "INVALIDATED", reason: invalidation.reason };

  const boundary = ctx.direction === 1 ? ctx.pullbackHigh : ctx.pullbackLow;
  const metrics = computeExtensionMetrics(ctx, boundary);

  if (commonQualityPasses(ctx, metrics)) {
    const signalAtr = ctx.atr1m as number;
    const candidate: EntryCandidate = {
      triggerId: "T1_PRICE_ONLY",
      setupId,
      symbol,
      direction: ctx.direction,
      signalTimestamp: barTime,
      signalClose: ctx.close,
      signalAtr,
      entryBoundary: boundary,
      pullbackHigh: ctx.pullbackHigh,
      pullbackLow: ctx.pullbackLow,
      technicalStop: technicalStop(ctx.direction, ctx.pullbackHigh, ctx.pullbackLow, signalAtr),
    };
    return { outcome: "CANDIDATE", candidate };
  }

  if (barIndex >= 3) return { outcome: "INVALIDATED", reason: "CONFIRMATION_EXPIRED" };
  return { outcome: "WAITING" };
}
