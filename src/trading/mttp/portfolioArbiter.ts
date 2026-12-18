/**
 * MTTP v4.0 spec section 9: when SPY and QQQ both emit a candidate in the
 * same batch, rank by lowest relative spread, then SPY before QQQ, then
 * canonical contract ID — exactly one winner, no runner-up substitution if
 * it later fails final checks.
 *
 * KNOWN GAP: mttpV4ScanJob.ts's current scan loop processes (symbol,
 * direction) sequentially and persists each entry to the DB immediately,
 * so the existing portfolio lock (hasAnyOtherOrderOrPosition) already
 * prevents a double-entry if both symbols qualify in the same tick — but
 * the "winner" today is simply whichever iteration runs first (SPY+1,
 * SPY-1, QQQ+1, QQQ-1), not the spread-ranked winner this module computes.
 * This module is correct and tested; wiring the scan job to collect all
 * candidates from one tick before submitting (rather than submitting
 * immediately per iteration) is a follow-up, not done here.
 */
import { relativeSpread } from "./optionSelector.js";
import type { EntryCandidate, MttpSymbol, OptionContract } from "./types.js";

export interface ArbitrationCandidate {
  symbol: MttpSymbol;
  contract: OptionContract;
  candidate: EntryCandidate;
}

function compare(a: ArbitrationCandidate, b: ArbitrationCandidate): number {
  const spreadDiff = relativeSpread(a.contract) - relativeSpread(b.contract);
  if (spreadDiff !== 0) return spreadDiff;

  if (a.symbol !== b.symbol) return a.symbol === "SPY" ? -1 : 1;

  return a.contract.contractId < b.contract.contractId ? -1 : a.contract.contractId > b.contract.contractId ? 1 : 0;
}

/** Exactly one winner (or undefined for an empty batch) — never a runner-up list to fall back to. */
export function selectWinningCandidate(candidates: ArbitrationCandidate[]): ArbitrationCandidate | undefined {
  if (candidates.length === 0) return undefined;
  return [...candidates].sort(compare)[0];
}
