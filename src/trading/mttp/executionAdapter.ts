/**
 * Shared clock + quote-source abstraction (spec section 18: "inject a
 * replay clock"). orderLifecycle.ts and exitEvaluator.ts never call
 * Date.now() or the Robinhood client directly — only through this — so a
 * future replay engine (M10) can substitute a historical clock/quote
 * source without the live and replayed fill logic silently diverging.
 */
import type { MttpSymbol, OptionContract } from "./types.js";
import { fetchChain, fetchInstruments, fetchQuotes, toOptionContract } from "../robinhoodOptionsData.js";
import { fetchUnderlyingQuoteMid } from "./equityData.js";

export interface Clock {
  now(): Date;
}

export interface OptionQuoteSnapshot {
  bid: number;
  ask: number;
  askSize: number;
  delta: number | undefined;
  quoteTimestamp: string;
}

export interface QuoteSource {
  getOptionQuote(contractId: string): Promise<OptionQuoteSnapshot | undefined>;
  getUnderlyingMid(symbol: MttpSymbol): Promise<number | undefined>;
}

export interface ExecutionAdapter {
  clock: Clock;
  quotes: QuoteSource;
  /** All of chain lookup + instrument listing + quote fetching + normalization, for one symbol/expiration/type. */
  fetchContracts(symbol: MttpSymbol, type: "CALL" | "PUT", expiration: string): Promise<OptionContract[]>;
}

export const systemClock: Clock = { now: () => new Date() };

export function createLiveExecutionAdapter(): ExecutionAdapter {
  return {
    clock: systemClock,
    quotes: {
      async getOptionQuote(contractId: string) {
        const [q] = await fetchQuotes([contractId]);
        if (!q) return undefined;
        return { bid: q.bid, ask: q.ask, askSize: q.askSize, delta: q.delta, quoteTimestamp: q.updatedAt };
      },
      async getUnderlyingMid(symbol: MttpSymbol) {
        return fetchUnderlyingQuoteMid(symbol);
      },
    },
    async fetchContracts(symbol: MttpSymbol, type: "CALL" | "PUT", expiration: string) {
      const chain = await fetchChain(symbol);
      if (!chain) return [];
      const instruments = await fetchInstruments(chain.chainId, expiration, type);
      const quotes = await fetchQuotes(instruments.map((i) => i.instrumentId));
      const quoteById = new Map(quotes.map((q) => [q.instrumentId, q]));
      return instruments
        .map((i) => {
          const q = quoteById.get(i.instrumentId);
          return q ? toOptionContract(symbol, i, q, chain.multiplier) : undefined;
        })
        .filter((c): c is OptionContract => c !== undefined);
    },
  };
}
