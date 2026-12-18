/**
 * MTTP v4.0 spec section 11: entry order lifecycle decision functions.
 * Pure — no clock/network access of its own. "PAPER" fills are modeled
 * here because Robinhood's MCP exposes no options order-placement tool at
 * all (confirmed during planning), so there is no real order to simulate
 * around; this models the spec's own paper-fill assumptions directly.
 */
import type { Direction } from "./types.js";

const ENTRY_TIMEOUT_MS = 30_000;

export type CancelReason =
  | "TIMEOUT"
  | "ENTRY_WINDOW_END"
  | "RISK_HALT"
  | "GATES_FAILED"
  | "STALE_DATA"
  | "OUT_OF_RANGE"
  | "STOP_ALREADY_BREACHED";

export interface EntryOrderContext {
  submittedAtMs: number;
  nowMs: number;
  direction: Direction;
  entryBoundary: number;
  technicalStop: number;
  signalAtr: number;
  underlyingMid: number | undefined;
  vwapNow: number | undefined;
  globalGatesPass: boolean;
  entryWindowOpen: boolean;
  riskHalted: boolean;
  dataStale: boolean;
}

/**
 * Checked at order-submission-time revalidation AND on every subsequent
 * quote/timer tick while the entry is pending. Returns the cancel reason,
 * or undefined if the order should keep standing.
 */
export function shouldCancelEntry(ctx: EntryOrderContext): CancelReason | undefined {
  if (ctx.nowMs - ctx.submittedAtMs >= ENTRY_TIMEOUT_MS) return "TIMEOUT";
  if (!ctx.entryWindowOpen) return "ENTRY_WINDOW_END";
  if (ctx.riskHalted) return "RISK_HALT";
  if (!ctx.globalGatesPass) return "GATES_FAILED";
  if (ctx.dataStale || ctx.underlyingMid === undefined) return "STALE_DATA";

  const d = ctx.direction;
  const extension = d * (ctx.underlyingMid - ctx.entryBoundary);
  const inRange = extension > 0 && extension <= 0.75 * ctx.signalAtr;
  if (!inRange) return "OUT_OF_RANGE";

  if (ctx.vwapNow !== undefined && d * (ctx.underlyingMid - ctx.vwapNow) <= 0) return "OUT_OF_RANGE";

  const stopBreached = d === 1 ? ctx.underlyingMid <= ctx.technicalStop : ctx.underlyingMid >= ctx.technicalStop;
  if (stopBreached) return "STOP_ALREADY_BREACHED";

  return undefined;
}

export interface FillAttemptContext {
  limit: number;
  observedAsk: number | undefined;
  displayedAskSize: number;
  remainingQuantity: number;
}

export interface FillAttemptResult {
  filled: boolean;
  fillPrice?: number;
  fillQuantity?: number;
}

/**
 * Spec section 11's paper fill model: fill at the observed ask only if
 * ask<=limit and sufficient displayed size exists — never fill using a
 * marketable-but-stale quote, and never exceed the modeled available size.
 */
export function attemptPaperFill(ctx: FillAttemptContext): FillAttemptResult {
  if (ctx.observedAsk === undefined) return { filled: false };
  if (ctx.observedAsk > ctx.limit) return { filled: false };
  if (ctx.displayedAskSize < 1) return { filled: false };
  const fillQuantity = Math.min(ctx.remainingQuantity, ctx.displayedAskSize);
  if (fillQuantity < 1) return { filled: false };
  return { filled: true, fillPrice: ctx.observedAsk, fillQuantity };
}

/** A late fill after a cancellation race belongs to the same position — recompute the weighted average entry. */
export function weightedAverageEntry(fills: Array<{ price: number; quantity: number }>): number {
  const totalQty = fills.reduce((sum, f) => sum + f.quantity, 0);
  if (totalQty <= 0) return 0;
  return fills.reduce((sum, f) => sum + f.price * f.quantity, 0) / totalQty;
}

/** Idempotent order ID, stable for retries of the SAME intended order on the SAME setup. */
export function idempotentOrderId(setupId: string, side: "ENTRY" | "EXIT", attempt: number): string {
  return `${setupId}:${side}:${attempt}`;
}
