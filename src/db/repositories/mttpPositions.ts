import { getDb } from "../client.js";
import type { Direction, ExitReason, MttpSymbol } from "../../trading/mttp/types.js";

export type EntryOrderState = "PENDING" | "FILLED" | "CANCELED" | "REJECTED";
export type ExitState = "NONE" | "EXIT_PENDING" | "CLOSED";

export interface MttpPositionRow {
  id: number;
  setup_id: string;
  symbol: MttpSymbol;
  direction: Direction;
  contract_id: string;
  option_type: "CALL" | "PUT";
  strike: number;
  expiration: string;
  delta: number | null;
  entry_order_state: EntryOrderState;
  entry_submitted_at: number | null;
  entry_limit_price: number | null;
  entry_fill_price: number | null;
  entry_fill_quantity: number | null;
  entry_filled_at: number | null;
  technical_stop: number | null;
  signal_atr: number | null;
  exit_state: ExitState;
  exit_reason: ExitReason | null;
  exit_fill_price: number | null;
  exit_filled_at: number | null;
  realized_pnl: number | null;
  created_at: number;
  updated_at: number;
}

export function createPendingPosition(params: {
  setupId: string;
  symbol: MttpSymbol;
  direction: Direction;
  contractId: string;
  optionType: "CALL" | "PUT";
  strike: number;
  expiration: string;
  delta?: number;
  entryLimitPrice: number;
  technicalStop: number;
  signalAtr: number;
}): number {
  const now = Date.now();
  const result = getDb()
    .prepare(
      `INSERT INTO mttp_positions (
         setup_id, symbol, direction, contract_id, option_type, strike, expiration, delta,
         entry_order_state, entry_submitted_at, entry_limit_price, technical_stop, signal_atr,
         exit_state, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, 'NONE', ?, ?)`
    )
    .run(
      params.setupId,
      params.symbol,
      params.direction,
      params.contractId,
      params.optionType,
      params.strike,
      params.expiration,
      params.delta ?? null,
      now,
      params.entryLimitPrice,
      params.technicalStop,
      params.signalAtr,
      now,
      now
    );
  return Number(result.lastInsertRowid);
}

export function getPosition(id: number): MttpPositionRow | undefined {
  return getDb().prepare(`SELECT * FROM mttp_positions WHERE id = ?`).get(id) as unknown as MttpPositionRow | undefined;
}

export function getOpenPosition(setupId: string): MttpPositionRow | undefined {
  return getDb()
    .prepare(`SELECT * FROM mttp_positions WHERE setup_id = ? AND exit_state != 'CLOSED' ORDER BY id DESC LIMIT 1`)
    .get(setupId) as unknown as MttpPositionRow | undefined;
}

export function recordEntryFill(id: number, fillPrice: number, fillQuantity: number, filledAt: number): void {
  getDb()
    .prepare(
      `UPDATE mttp_positions SET entry_order_state = 'FILLED', entry_fill_price = ?, entry_fill_quantity = ?,
         entry_filled_at = ?, updated_at = ? WHERE id = ?`
    )
    .run(fillPrice, fillQuantity, filledAt, Date.now(), id);
}

export function cancelEntry(id: number): void {
  getDb()
    .prepare(`UPDATE mttp_positions SET entry_order_state = 'CANCELED', updated_at = ? WHERE id = ?`)
    .run(Date.now(), id);
}

export function latchExit(id: number, reason: ExitReason): void {
  getDb()
    .prepare(`UPDATE mttp_positions SET exit_state = 'EXIT_PENDING', exit_reason = ?, updated_at = ? WHERE id = ?`)
    .run(reason, Date.now(), id);
}

export function closePosition(id: number, fillPrice: number, filledAt: number, realizedPnl: number): void {
  getDb()
    .prepare(
      `UPDATE mttp_positions SET exit_state = 'CLOSED', exit_fill_price = ?, exit_filled_at = ?,
         realized_pnl = ?, updated_at = ? WHERE id = ?`
    )
    .run(fillPrice, filledAt, realizedPnl, Date.now(), id);
}
