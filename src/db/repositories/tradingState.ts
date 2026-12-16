import { getDb } from "../client.js";

export interface TradingStateRow {
  id: 1;
  trading_date: string | null;
  trades_today: number;
  position_open: number;
  position_side: string | null;
  position_entry_price: number | null;
  position_stop_price: number | null;
  position_target_price: number | null;
  position_entry_time: string | null;
  position_quantity: string | null;
  updated_at: number;
}

function ensureRow(): void {
  getDb()
    .prepare(`INSERT INTO trading_state (id, trades_today, position_open, updated_at) VALUES (1, 0, 0, ?) ON CONFLICT(id) DO NOTHING`)
    .run(Date.now());
}

export function getTradingState(): TradingStateRow {
  ensureRow();
  return getDb().prepare(`SELECT * FROM trading_state WHERE id = 1`).get() as unknown as TradingStateRow;
}

/** Returns today's trade count, resetting it to 0 first if the stored date isn't today (ET). */
export function getTradesToday(todayEt: string): number {
  const state = getTradingState();
  if (state.trading_date !== todayEt) {
    getDb()
      .prepare(`UPDATE trading_state SET trading_date = ?, trades_today = 0, updated_at = ? WHERE id = 1`)
      .run(todayEt, Date.now());
    return 0;
  }
  return state.trades_today;
}

export function incrementTradesToday(todayEt: string): void {
  getTradesToday(todayEt); // ensures the date rollover happens first
  getDb()
    .prepare(`UPDATE trading_state SET trades_today = trades_today + 1, updated_at = ? WHERE id = 1`)
    .run(Date.now());
}

export function openPosition(params: {
  side: string;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  entryTime: string;
  quantity: string;
}): void {
  ensureRow();
  getDb()
    .prepare(
      `UPDATE trading_state SET position_open = 1, position_side = ?, position_entry_price = ?, position_stop_price = ?, position_target_price = ?, position_entry_time = ?, position_quantity = ?, updated_at = ? WHERE id = 1`
    )
    .run(params.side, params.entryPrice, params.stopPrice, params.targetPrice, params.entryTime, params.quantity, Date.now());
}

export function closePosition(): void {
  ensureRow();
  getDb()
    .prepare(
      `UPDATE trading_state SET position_open = 0, position_side = NULL, position_entry_price = NULL, position_stop_price = NULL, position_target_price = NULL, position_entry_time = NULL, position_quantity = NULL, updated_at = ? WHERE id = 1`
    )
    .run(Date.now());
}
