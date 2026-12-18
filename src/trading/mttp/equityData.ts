/**
 * Multi-symbol (SPY+QQQ) equity bar fetcher for the v4.0 engine — a sibling
 * to v3.1's robinhoodMarketData.ts (kept untouched), parameterized by
 * symbol since v4.0 scans both underlyings. Same verified response shape
 * and STRING-encoded prices as robinhoodMarketData.ts.
 */
import { callRobinhoodTool } from "../../integrations/robinhood/mcpClient.js";
import { dropIncompleteLastBar } from "../robinhoodMarketData.js";
import type { Bar } from "../types.js";
import type { MttpSymbol } from "./types.js";

interface RawBar {
  begins_at: string;
  open_price: string;
  close_price: string;
  high_price: string;
  low_price: string;
  volume: number;
}

interface HistoricalsResponse {
  data?: { results?: Array<{ bars?: RawBar[] }> };
}

function toBar(raw: RawBar): Bar {
  return {
    time: raw.begins_at,
    open: Number(raw.open_price),
    high: Number(raw.high_price),
    low: Number(raw.low_price),
    close: Number(raw.close_price),
    volume: raw.volume,
  };
}

async function fetchHistoricals(symbol: MttpSymbol, params: { interval: string; startTime: string; intervalMinutes: number; now: Date }): Promise<Bar[]> {
  const result = (await callRobinhoodTool("get_equity_historicals", {
    symbols: [symbol],
    interval: params.interval,
    bounds: "regular",
    start_time: params.startTime,
    end_time: params.now.toISOString(),
  })) as HistoricalsResponse;

  const rawBars = result?.data?.results?.[0]?.bars ?? [];
  return dropIncompleteLastBar(rawBars.map(toBar), params.intervalMinutes, params.now);
}

export interface AllTimeframeBars {
  bars1m: Bar[];
  bars5m: Bar[];
  bars15m: Bar[];
  bars30m: Bar[];
}

export async function fetchAllTimeframes(symbol: MttpSymbol, todayOpenIso: string, now: Date): Promise<AllTimeframeBars> {
  const multiDayStart = new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000).toISOString();

  const [bars1m, bars5m, bars15m, bars30m] = await Promise.all([
    fetchHistoricals(symbol, { interval: "minute", startTime: todayOpenIso, intervalMinutes: 1, now }),
    fetchHistoricals(symbol, { interval: "5minute", startTime: todayOpenIso, intervalMinutes: 5, now }),
    fetchHistoricals(symbol, { interval: "15minute", startTime: multiDayStart, intervalMinutes: 15, now }),
    fetchHistoricals(symbol, { interval: "30minute", startTime: multiDayStart, intervalMinutes: 30, now }),
  ]);

  return { bars1m, bars5m, bars15m, bars30m };
}

export async function fetchUnderlyingQuoteMid(symbol: MttpSymbol): Promise<number | undefined> {
  const result = (await callRobinhoodTool("get_equity_quotes", { symbols: [symbol] })) as {
    data?: { results?: Array<{ quote?: { bid_price?: string; ask_price?: string } }> };
  };
  const quote = result?.data?.results?.[0]?.quote;
  if (!quote?.bid_price || !quote.ask_price) return undefined;
  return (Number(quote.bid_price) + Number(quote.ask_price)) / 2;
}
