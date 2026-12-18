/**
 * MTTP v4.0 spec sections 13/16.3/18: deterministic event ordering,
 * dedup, and a replay-mode ExecutionAdapter backed by a pre-loaded dataset
 * instead of live Robinhood calls — so replayEngine.ts and the live scan
 * job (mttpV4ScanJob.ts) share the EXACT SAME decision code, never a
 * separately-reimplemented "replay version" that could silently diverge.
 *
 * OUT OF SCOPE, deliberately: section 16's acceptance-grade historical
 * backtest (80% win rate across 500+ trades on real historical options
 * NBBO quotes) needs a historical-options-data vendor this repo has no
 * integration for and nothing here sources. What's built below is the
 * CORRECT, fully-tested harness — ordering, dedup, no-future-data-leakage,
 * and a replay adapter — ready for whenever that data exists. It is
 * exercised by synthetic data in tests, not real history.
 */
import type { OptionQuoteSnapshot, ExecutionAdapter } from "./executionAdapter.js";
import type { MttpSymbol, OptionContract } from "./types.js";

export type ReplayEventType = "FILL" | "QUOTE" | "BAR" | "TIMER";

/** Spec section 3.4's fixed tie-break order when sources lack a common sequence number. */
const TYPE_PRIORITY: Record<ReplayEventType, number> = { FILL: 0, QUOTE: 1, BAR: 2, TIMER: 3 };

export interface ReplayEvent {
  id: string;
  type: ReplayEventType;
  availabilityTimestampMs: number;
  /** A single global monotonic sequence number, when the data source actually provides one comparable across all event types. Omit if sources don't share one. */
  sourceSequence?: number;
  payload: unknown;
}

/** Removes duplicate events by id, keeping the first occurrence — never lets a late/corrected re-delivery double-process. */
export function dedupeReplayEvents(events: ReplayEvent[]): ReplayEvent[] {
  const seen = new Set<string>();
  const out: ReplayEvent[] = [];
  for (const e of events) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out;
}

/**
 * Sort by availability timestamp, then by a shared source sequence when
 * both events being compared have one; otherwise fall back to the fixed
 * type-priority tie-break (fills, quotes, bars, timers), then original
 * (stable) order as a final deterministic tie-break.
 */
export function sortReplayEvents(events: ReplayEvent[]): ReplayEvent[] {
  return events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => {
      if (a.e.availabilityTimestampMs !== b.e.availabilityTimestampMs) {
        return a.e.availabilityTimestampMs - b.e.availabilityTimestampMs;
      }
      if (a.e.sourceSequence !== undefined && b.e.sourceSequence !== undefined) {
        return a.e.sourceSequence - b.e.sourceSequence;
      }
      const typeDiff = TYPE_PRIORITY[a.e.type] - TYPE_PRIORITY[b.e.type];
      if (typeDiff !== 0) return typeDiff;
      return a.i - b.i;
    })
    .map((x) => x.e);
}

/** No future data: only events whose availability timestamp has arrived by `nowMs`. */
export function visibleAsOf(events: ReplayEvent[], nowMs: number): ReplayEvent[] {
  return events.filter((e) => e.availabilityTimestampMs <= nowMs);
}

/** Canonical replay prep: dedupe, then sort — in that order, so a duplicate can't shift tie-break positions before removal. */
export function prepareReplayEvents(events: ReplayEvent[]): ReplayEvent[] {
  return sortReplayEvents(dedupeReplayEvents(events));
}

export interface ReplayDataset {
  /** Mutated by the replay driver as it advances — the adapter always reads whatever is currently set. */
  optionQuotes: Map<string, OptionQuoteSnapshot>;
  underlyingMid: Map<MttpSymbol, number>;
  contractsBySymbolType: Map<string, OptionContract[]>;
}

export function emptyReplayDataset(): ReplayDataset {
  return { optionQuotes: new Map(), underlyingMid: new Map(), contractsBySymbolType: new Map() };
}

export interface ReplayClock {
  current: Date;
}

/**
 * The SAME ExecutionAdapter shape createLiveExecutionAdapter() implements,
 * backed by `dataset`/`clock` instead of real network calls. A replay
 * driver mutates `clock.current` and `dataset`'s maps as it advances
 * through historical time; every decision module downstream goes through
 * this identically to the live path.
 */
export function createReplayExecutionAdapter(dataset: ReplayDataset, clock: ReplayClock): ExecutionAdapter {
  return {
    clock: { now: () => clock.current },
    quotes: {
      async getOptionQuote(contractId: string) {
        return dataset.optionQuotes.get(contractId);
      },
      async getUnderlyingMid(symbol: MttpSymbol) {
        return dataset.underlyingMid.get(symbol);
      },
    },
    async fetchContracts(symbol: MttpSymbol, type: "CALL" | "PUT") {
      return dataset.contractsBySymbolType.get(`${symbol}|${type}`) ?? [];
    },
  };
}
