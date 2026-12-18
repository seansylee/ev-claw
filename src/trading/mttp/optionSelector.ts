/**
 * MTTP v4.0 spec section 9: contract eligibility filter + deterministic
 * ranking/tie-break. Cross-symbol (SPY vs QQQ) arbitration is a separate
 * concern (portfolioArbiter.ts) — this module only picks the best contract
 * within a single already-fetched candidate list for one symbol/direction.
 */
import type { OptionContract } from "./types.js";

export interface SelectorInput {
  type: "CALL" | "PUT";
  underlyingMid: number;
  now: Date;
  maxQuoteAgeMs?: number;
  maxRelativeSpread?: number;
  deltaMin?: number;
  deltaMax?: number;
}

const DEFAULT_MAX_QUOTE_AGE_MS = 5000;
const DEFAULT_MAX_RELATIVE_SPREAD = 0.02;
const DEFAULT_DELTA_MIN = 0.65;
const DEFAULT_DELTA_MAX = 0.8;

export function relativeSpread(c: OptionContract): number {
  const mid = (c.ask + c.bid) / 2;
  return mid > 0 ? (c.ask - c.bid) / mid : Infinity;
}

export function isEligibleContract(c: OptionContract, input: SelectorInput): boolean {
  if (c.multiplier !== 100) return false;
  if (c.type !== input.type) return false;

  const deltaMin = input.deltaMin ?? DEFAULT_DELTA_MIN;
  const deltaMax = input.deltaMax ?? DEFAULT_DELTA_MAX;
  if (input.type === "CALL") {
    if (!(c.strike < input.underlyingMid)) return false;
    if (!(c.delta >= deltaMin && c.delta <= deltaMax)) return false;
  } else {
    if (!(c.strike > input.underlyingMid)) return false;
    if (!(c.delta <= -deltaMin && c.delta >= -deltaMax)) return false;
  }

  if (!(c.bid > 0)) return false;
  if (!(c.ask >= c.bid)) return false;
  if (!(c.askSize >= 1)) return false;

  const quoteAgeMs = input.now.getTime() - Date.parse(c.quoteTimestamp);
  if (quoteAgeMs < 0) return false; // no future timestamps
  if (quoteAgeMs > (input.maxQuoteAgeMs ?? DEFAULT_MAX_QUOTE_AGE_MS)) return false;

  if (relativeSpread(c) > (input.maxRelativeSpread ?? DEFAULT_MAX_RELATIVE_SPREAD)) return false;

  return true;
}

function compareContracts(a: OptionContract, b: OptionContract): number {
  const spreadDiff = relativeSpread(a) - relativeSpread(b);
  if (spreadDiff !== 0) return spreadDiff;

  const deltaDiff = Math.abs(Math.abs(a.delta) - 0.7) - Math.abs(Math.abs(b.delta) - 0.7);
  if (deltaDiff !== 0) return deltaDiff;

  const sizeDiff = b.askSize - a.askSize; // descending
  if (sizeDiff !== 0) return sizeDiff;

  return a.contractId < b.contractId ? -1 : a.contractId > b.contractId ? 1 : 0;
}

/** No fallback to a wider spread, 0DTE, or another delta range — returns undefined if nothing qualifies. */
export function selectContract(contracts: OptionContract[], input: SelectorInput): OptionContract | undefined {
  const eligible = contracts.filter((c) => isEligibleContract(c, input));
  if (eligible.length === 0) return undefined;
  return [...eligible].sort(compareContracts)[0];
}
