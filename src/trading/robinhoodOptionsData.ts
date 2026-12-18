/**
 * Options-data wrapper over Robinhood's remote MCP, mirroring
 * robinhoodMarketData.ts's style: thin fetch functions delegating to pure,
 * unit-tested parsers. Verified live (read-only, no risk) against the real
 * API on 2026-12-16 before writing this — see the spike notes below.
 *
 * Confirmed response shapes:
 *   get_option_chains({symbols:[...]}) ->
 *     {data:{chains:[{id, symbol, expiration_dates:[...], trade_value_multiplier, ...}]}}
 *   get_option_instruments({chain_id, expiration_dates:[date], type, state}) ->
 *     {data:{instruments:[{id, chain_id, expiration_date, strike_price, type, state, tradability, ...}]}}
 *   get_option_quotes({instrument_ids:[...]}) ->
 *     {data:{results:[{quote:{instrument_id, ask_price, ask_size, bid_price, bid_size,
 *       delta, implied_volatility, updated_at, ...}}]}}
 * All numeric fields arrive as STRINGS (same pattern as get_equity_historicals).
 * `get_option_quotes` does NOT accept a `symbols` param — confirmed it
 * rejects that shape; `instrument_ids` is what works. There is no
 * options-order-placement tool anywhere in the MCP surface, confirming
 * this engine can only ever simulate fills against these live quotes.
 */
import { callRobinhoodTool } from "../integrations/robinhood/mcpClient.js";
import type { MttpSymbol, OptionContract } from "./mttp/types.js";

export interface ChainInfo {
  chainId: string;
  symbol: MttpSymbol;
  expirationDates: string[];
  multiplier: number;
}

interface RawChainsResponse {
  data?: { chains?: Array<{ id: string; symbol: string; expiration_dates?: string[]; trade_value_multiplier?: string }> };
}

export function parseChainResponse(raw: unknown, symbol: MttpSymbol): ChainInfo | undefined {
  const chain = (raw as RawChainsResponse)?.data?.chains?.[0];
  if (!chain) return undefined;
  return {
    chainId: chain.id,
    symbol,
    expirationDates: chain.expiration_dates ?? [],
    multiplier: Number(chain.trade_value_multiplier ?? "100"),
  };
}

export async function fetchChain(symbol: MttpSymbol): Promise<ChainInfo | undefined> {
  const raw = await callRobinhoodTool("get_option_chains", { symbols: [symbol] });
  return parseChainResponse(raw, symbol);
}

export interface InstrumentInfo {
  instrumentId: string;
  chainId: string;
  expirationDate: string;
  strike: number;
  type: "CALL" | "PUT";
  tradable: boolean;
}

interface RawInstrumentsResponse {
  data?: {
    instruments?: Array<{
      id: string;
      chain_id: string;
      expiration_date: string;
      strike_price: string;
      type: "call" | "put";
      tradability?: string;
    }>;
  };
}

export function parseInstrumentsResponse(raw: unknown): InstrumentInfo[] {
  const instruments = (raw as RawInstrumentsResponse)?.data?.instruments ?? [];
  return instruments.map((i) => ({
    instrumentId: i.id,
    chainId: i.chain_id,
    expirationDate: i.expiration_date,
    strike: Number(i.strike_price),
    type: i.type === "call" ? "CALL" : "PUT",
    tradable: i.tradability === "tradable",
  }));
}

export async function fetchInstruments(chainId: string, expirationDate: string, type: "CALL" | "PUT"): Promise<InstrumentInfo[]> {
  const raw = await callRobinhoodTool("get_option_instruments", {
    chain_id: chainId,
    expiration_dates: [expirationDate],
    type: type === "CALL" ? "call" : "put",
    state: "active",
  });
  return parseInstrumentsResponse(raw);
}

export interface OptionQuoteData {
  instrumentId: string;
  bid: number;
  ask: number;
  bidSize: number;
  askSize: number;
  delta: number | undefined;
  updatedAt: string;
}

interface RawQuotesResponse {
  data?: {
    results?: Array<{
      quote?: {
        instrument_id: string;
        bid_price: string;
        ask_price: string;
        bid_size: number;
        ask_size: number;
        delta?: string;
        updated_at: string;
      };
    }>;
  };
}

export function parseQuotesResponse(raw: unknown): OptionQuoteData[] {
  const results = (raw as RawQuotesResponse)?.data?.results ?? [];
  return results
    .map((r) => r.quote)
    .filter((q): q is NonNullable<typeof q> => q !== undefined)
    .map((q) => ({
      instrumentId: q.instrument_id,
      bid: Number(q.bid_price),
      ask: Number(q.ask_price),
      bidSize: q.bid_size,
      askSize: q.ask_size,
      delta: q.delta !== undefined ? Number(q.delta) : undefined,
      updatedAt: q.updated_at,
    }));
}

export async function fetchQuotes(instrumentIds: string[]): Promise<OptionQuoteData[]> {
  const raw = await callRobinhoodTool("get_option_quotes", { instrument_ids: instrumentIds });
  return parseQuotesResponse(raw);
}

/** Joins an instrument + its quote into the engine's provider-agnostic Contract shape. */
export function toOptionContract(symbol: MttpSymbol, instrument: InstrumentInfo, quote: OptionQuoteData, multiplier: number): OptionContract | undefined {
  if (quote.delta === undefined) return undefined;
  return {
    contractId: instrument.instrumentId,
    symbol,
    type: instrument.type,
    strike: instrument.strike,
    expiration: instrument.expirationDate,
    delta: quote.delta,
    bid: quote.bid,
    ask: quote.ask,
    askSize: quote.askSize,
    multiplier: multiplier as 100,
    quoteTimestamp: quote.updatedAt,
  };
}
