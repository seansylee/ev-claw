/**
 * Fetches OHLCV bars from Robinhood's get_equity_historicals directly via
 * mcpClient.ts (server-side, no model involved — same reasoning as
 * tradingGuard.ts: this is mechanical data retrieval, not a judgment call).
 *
 * Verified live against the real response shape (see PLAN.md): bars come
 * back as {data:{results:[{bars:[{begins_at, open_price, close_price,
 * high_price, low_price, volume, session}]}]}}, with prices as STRINGS.
 *
 * 30m/15m bars may span many days (section A doesn't use VWAP, so crossing
 * days is fine). 5m/1m bars MUST be restricted to today's regular session
 * only — sessionVwap() assumes every passed bar belongs to one session.
 */
import { callRobinhoodTool } from "../integrations/robinhood/mcpClient.js";
import { todayMarketOpenUtc } from "./marketClock.js";
import type { Bar } from "./types.js";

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

/** Drops a trailing bar that hasn't fully closed yet, per its own interval duration. */
export function dropIncompleteLastBar(bars: Bar[], intervalMinutes: number, now: Date): Bar[] {
  if (bars.length === 0) return bars;
  const last = bars[bars.length - 1];
  const barEnd = Date.parse(last.time) + intervalMinutes * 60_000;
  return barEnd <= now.getTime() ? bars : bars.slice(0, -1);
}

async function fetchHistoricals(params: {
  interval: string;
  startTime: string;
  intervalMinutes: number;
  now: Date;
}): Promise<Bar[]> {
  const result = (await callRobinhoodTool("get_equity_historicals", {
    symbols: ["SPY"],
    interval: params.interval,
    bounds: "regular",
    start_time: params.startTime,
    end_time: params.now.toISOString(),
  })) as HistoricalsResponse;

  const rawBars = result?.data?.results?.[0]?.bars ?? [];
  const bars = rawBars.map(toBar);
  return dropIncompleteLastBar(bars, params.intervalMinutes, params.now);
}

export interface AllTimeframeBars {
  bars1m: Bar[];
  bars5m: Bar[];
  bars15m: Bar[];
  bars30m: Bar[];
}

/** Today's 5-minute bars only — enough for evaluateExit(), without fetching all four timeframes. */
export async function fetch5mBars(now: Date): Promise<Bar[]> {
  return fetchHistoricals({ interval: "5minute", startTime: todayMarketOpenUtc(now).toISOString(), intervalMinutes: 5, now });
}

export async function fetchAllTimeframes(now: Date): Promise<AllTimeframeBars> {
  const todayOpen = todayMarketOpenUtc(now).toISOString();
  const multiDayStart = new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000).toISOString(); // ~20 calendar days back

  const [bars1m, bars5m, bars15m, bars30m] = await Promise.all([
    fetchHistoricals({ interval: "minute", startTime: todayOpen, intervalMinutes: 1, now }),
    fetchHistoricals({ interval: "5minute", startTime: todayOpen, intervalMinutes: 5, now }),
    fetchHistoricals({ interval: "15minute", startTime: multiDayStart, intervalMinutes: 15, now }),
    fetchHistoricals({ interval: "30minute", startTime: multiDayStart, intervalMinutes: 30, now }),
  ]);

  return { bars1m, bars5m, bars15m, bars30m };
}
