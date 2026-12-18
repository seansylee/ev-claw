/**
 * MTTP v4.0 spec section 12: the 8-priority sell-to-close exit ladder,
 * identical for calls and puts (mirrored technical stop). Trigger at the
 * first observed qualifying event; iterates EXIT_REASON_PRIORITY (types.ts)
 * so priority order can never drift from that single authoritative list.
 */
import { EXIT_REASON_PRIORITY, type Direction, type ExitReason } from "./types.js";

export interface ExitCheckContext {
  /** Daily loss has reached/exceeded 0.0075*E0, OR exposure exceeds risk caps because of fills. */
  dailyLossExceeded: boolean;
  nowMs: number;
  /** Scheduled regular-session close minus 15 minutes, in epoch ms. */
  sessionExitDeadlineMs: number;
  eventBlackoutActive: boolean;
  /** Fresh executable option bid — premium/take-profit comparisons use bid, never midpoint or last trade. */
  bid: number | undefined;
  entryFillPrice: number;
  direction: Direction;
  underlyingMid: number | undefined;
  pullbackHigh: number;
  pullbackLow: number;
  signalAtr: number;
  /** Latest completed 5m bar's close, and the 1m-derived VWAP sampled at that same boundary. */
  latestCompleted5mClose: number | undefined;
  vwapAtThatBoundary: number | undefined;
  firstFillTimeMs: number;
}

const GROSS_PREMIUM_STOP_RATIO = 0.85;
const GROSS_TAKE_PROFIT_RATIO = 1.075;
const MAX_HOLD_MS = 900_000;

function technicalStopLevel(ctx: ExitCheckContext): number {
  return ctx.direction === 1 ? ctx.pullbackLow - 0.1 * ctx.signalAtr : ctx.pullbackHigh + 0.1 * ctx.signalAtr;
}

const CHECKS: Record<ExitReason, (ctx: ExitCheckContext) => boolean> = {
  DAILY_RISK_STOP: (ctx) => ctx.dailyLossExceeded,
  SESSION_EXIT: (ctx) => ctx.nowMs >= ctx.sessionExitDeadlineMs,
  EVENT_EXIT: (ctx) => ctx.eventBlackoutActive,
  PREMIUM_STOP: (ctx) => ctx.bid !== undefined && ctx.bid <= GROSS_PREMIUM_STOP_RATIO * ctx.entryFillPrice,
  TECHNICAL_STOP: (ctx) => {
    if (ctx.underlyingMid === undefined) return false;
    const stop = technicalStopLevel(ctx);
    return ctx.direction === 1 ? ctx.underlyingMid <= stop : ctx.underlyingMid >= stop;
  },
  VWAP_STOP: (ctx) => {
    if (ctx.latestCompleted5mClose === undefined || ctx.vwapAtThatBoundary === undefined) return false;
    return ctx.direction * (ctx.latestCompleted5mClose - ctx.vwapAtThatBoundary) <= 0;
  },
  TIME_STOP: (ctx) => ctx.nowMs >= ctx.firstFillTimeMs + MAX_HOLD_MS,
  TAKE_PROFIT: (ctx) => ctx.bid !== undefined && ctx.bid >= GROSS_TAKE_PROFIT_RATIO * ctx.entryFillPrice,
};

/** Returns the highest-priority exit reason whose condition holds, or undefined if none do. */
export function evaluateExit(ctx: ExitCheckContext): ExitReason | undefined {
  for (const reason of EXIT_REASON_PRIORITY) {
    if (CHECKS[reason](ctx)) return reason;
  }
  return undefined;
}
