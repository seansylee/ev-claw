/**
 * MTTP v4.0 spec section 8.2: the default — and ONLY live-wired — entry
 * trigger. Operates on a setup already in AWAITING_CONFIRMATION (i.e.
 * pullbackStateMachine.ts has already frozen PBH/PBL). Evaluates at most
 * three confirmation bars; emits an EntryCandidate only when every quality
 * gate passes on the SAME final bar.
 *
 * This file must stay the only trigger imported by the live scan job — the
 * four research-only alternatives (T1_PRICE_ONLY, T2_EMA_RECLAIM,
 * T3_EMA_CROSS, T4_VWAP_REJECTION) live under ./research/ and must never be
 * imported from here or from anything the live path reaches.
 */
import type { Direction, EntryCandidate } from "../types.js";

export interface ConfirmationState {
  pullbackHigh: number;
  pullbackLow: number;
  confirmationBarIndex: number; // 0 before the first confirmation bar is processed
  emaCrossSeen: boolean;
  rsiCrossSeen: boolean;
}

export function initialConfirmationState(pullbackHigh: number, pullbackLow: number): ConfirmationState {
  return { pullbackHigh, pullbackLow, confirmationBarIndex: 0, emaCrossSeen: false, rsiCrossSeen: false };
}

export interface ConfirmationBarContext {
  symbol: EntryCandidate["symbol"];
  direction: Direction;
  setupId: string;
  /** Combined global+trend gates for this direction, this bar — a failure here invalidates immediately. */
  globalGatesPass: boolean;
  barTime: string;
  prevEma9: number | undefined;
  prevEma21: number | undefined;
  prevRsi: number | undefined;
  ema9: number | undefined;
  ema21: number | undefined;
  rsi: number | undefined;
  close: number;
  open: number;
  high: number;
  low: number;
  atr1m: number | undefined;
  rvol1m: number | undefined;
  /** Latest completed 5m EMA21 as of this bar's close. */
  ema21_5mNow: number | undefined;
}

export type ConfirmationResult =
  | { outcome: "INVALIDATED"; reason: string }
  | { outcome: "WAITING"; next: ConfirmationState }
  | { outcome: "CANDIDATE"; candidate: EntryCandidate };

function crossedUp(prev: number | undefined, curr: number | undefined, prevRef: number | undefined, currRef: number | undefined, d: Direction): boolean {
  if (prev === undefined || curr === undefined || prevRef === undefined || currRef === undefined) return false;
  return d * (prev - prevRef) <= 0 && d * (curr - currRef) > 0;
}

/** Advances ONE confirmation bar. Call this at most 3 times per setup; a 3rd non-qualifying bar invalidates. */
export function advanceConfirmation(state: ConfirmationState, ctx: ConfirmationBarContext): ConfirmationResult {
  const d = ctx.direction;

  if (!ctx.globalGatesPass) return { outcome: "INVALIDATED", reason: "TREND_GATE_FAILED" };

  if (ctx.ema21_5mNow === undefined || d * (ctx.close - ctx.ema21_5mNow) <= 0) {
    return { outcome: "INVALIDATED", reason: "PULLBACK_BOUNDARY_VIOLATION" };
  }

  // Opposite-extreme breach: CALL low < PBL, PUT high > PBH. Equality at the frozen extreme alone is allowed.
  const breachedOppositeExtreme = d === 1 ? ctx.low < state.pullbackLow : ctx.high > state.pullbackHigh;
  if (breachedOppositeExtreme) return { outcome: "INVALIDATED", reason: "PULLBACK_BOUNDARY_VIOLATION" };

  const emaCross = crossedUp(ctx.prevEma9, ctx.ema9, ctx.prevEma21, ctx.ema21, d);
  const rsiCross = crossedUp(ctx.prevRsi, ctx.rsi, 50, 50, d);
  const emaCrossSeen = state.emaCrossSeen || emaCross;
  const rsiCrossSeen = state.rsiCrossSeen || rsiCross;
  const confirmationBarIndex = state.confirmationBarIndex + 1;

  const boundary = d === 1 ? state.pullbackHigh : state.pullbackLow;
  const extension = d * (ctx.close - boundary);
  const range = ctx.high - ctx.low;
  const strength = range > 0 ? (d === 1 ? (ctx.close - ctx.low) / range : (ctx.high - ctx.close) / range) : 0;

  const emaAligned = ctx.ema9 !== undefined && ctx.ema21 !== undefined && d * (ctx.ema9 - ctx.ema21) > 0;
  const rsiAligned = ctx.rsi !== undefined && d * (ctx.rsi - 50) > 0;
  const breakout = extension > 0;
  const notExtended = ctx.atr1m !== undefined && extension <= 0.75 * ctx.atr1m;
  const bodyDirectionOk = d * (ctx.close - ctx.open) > 0;
  const strengthOk = range > 0 && strength >= 0.7;
  const rangeOk = ctx.atr1m !== undefined && range <= 2.0 * ctx.atr1m;
  const volumeOk = ctx.rvol1m !== undefined && ctx.rvol1m >= 1.5;

  const allQualify =
    confirmationBarIndex >= 1 &&
    confirmationBarIndex <= 3 &&
    emaCrossSeen &&
    rsiCrossSeen &&
    emaAligned &&
    rsiAligned &&
    breakout &&
    notExtended &&
    bodyDirectionOk &&
    strengthOk &&
    rangeOk &&
    volumeOk;

  if (allQualify) {
    const signalAtr = ctx.atr1m as number;
    const technicalStop = d === 1 ? state.pullbackLow - 0.1 * signalAtr : state.pullbackHigh + 0.1 * signalAtr;
    const candidate: EntryCandidate = {
      triggerId: "T1_COMBINED",
      setupId: ctx.setupId,
      symbol: ctx.symbol,
      direction: d,
      signalTimestamp: ctx.barTime,
      signalClose: ctx.close,
      signalAtr,
      entryBoundary: boundary,
      pullbackHigh: state.pullbackHigh,
      pullbackLow: state.pullbackLow,
      technicalStop,
    };
    return { outcome: "CANDIDATE", candidate };
  }

  if (confirmationBarIndex >= 3) {
    return { outcome: "INVALIDATED", reason: "CONFIRMATION_EXPIRED" };
  }

  return {
    outcome: "WAITING",
    next: { pullbackHigh: state.pullbackHigh, pullbackLow: state.pullbackLow, confirmationBarIndex, emaCrossSeen, rsiCrossSeen },
  };
}
